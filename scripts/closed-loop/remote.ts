// GitHub の綴りから答えを読む判定。読み取りと遣り取りは入口が持ち、ここは受け取った文字列
// だけから答えを出す —— `.git` の remote からの送出先と、`gh` が返した URL からの issue 番号。
//
// **送出先を設定で持たない。**このリポジトリが押している先そのものへ送るのが、
// 「所見は issue トラッカーへ」（[`.agents/README.md`](../../.agents/README.md#closed-loop)）
// が指す唯一の宛先である。別の設定項目で宛先を持つと、**リポジトリと無関係な先へ送れる形**が
// 生まれ、境界の議論がその項目の値に移ってしまう。

/** 送出先として読む URL の始まり。`//` を省いた綴りは、`URL` と Git で読み方が違うので受け付けない。 */
const REMOTE_URL = /^(?:https|ssh):\/\//i;

/** GitHub が、SSH を HTTPS のポートで受ける所。 */
const SSH_OVER_HTTPS_PORT = "ssh://ssh.github.com:443";

/** `git rev-parse --local-env-vars` が挙げる、リポジトリの選び方や設定を変える変数。 */
const GIT_LOCAL_VARIABLES: readonly string[] = [
  "GIT_ALTERNATE_OBJECT_DIRECTORIES",
  "GIT_CONFIG",
  "GIT_CONFIG_PARAMETERS",
  "GIT_CONFIG_COUNT",
  "GIT_OBJECT_DIRECTORY",
  "GIT_DIR",
  "GIT_WORK_TREE",
  "GIT_IMPLICIT_WORK_TREE",
  "GIT_GRAFT_FILE",
  "GIT_INDEX_FILE",
  "GIT_NO_REPLACE_OBJECTS",
  "GIT_REPLACE_REF_BASE",
  "GIT_PREFIX",
  "GIT_SHALLOW_FILE",
  "GIT_COMMON_DIR",
];

/**
 * remote の URL から `owner/repo` を導く。
 *
 * @remarks
 * git が持つ綴りは 1 つではありません —— `https://`、`ssh://`、`git@host:owner/repo` の
 * 3 つを読みます。**GitHub 以外のホストは送出先にしません**。宛先が `.git` に在ることは、
 * それが GitHub であることを意味しないためで、判断できないものを既定へ倒すと
 * 「送ったつもりで届いていない」か「知らない先へ送る」のどちらかになります。
 *
 * @param url - remote の URL
 * @returns `owner/repo`。GitHub 以外か読めない綴りなら null
 */
export function toRepoSlug(url: string): string | null {
  const location = locationOf(url.trim());

  if (location === null || !isGitHub(location.host)) {
    return null;
  }

  const segments = location.path
    .split("/")
    .filter((segment) => segment !== "")
    .map((segment, index, all) =>
      index === all.length - 1 ? segment.replace(/\.git$/, "") : segment,
    )
    .filter((segment) => segment !== "");

  const [owner, repo] = segments;
  if (
    segments.length !== 2 ||
    owner === undefined ||
    repo === undefined ||
    !/^[a-zA-Z0-9-]+$/.test(owner) ||
    !/^[a-zA-Z0-9_.-]+$/.test(repo) ||
    repo === "." ||
    repo === ".."
  ) {
    return null;
  }

  return segments.join("/");
}

/**
 * GitHub のホストか。企業向けの `github.<会社>.com` は別物なので通さない。
 *
 * @param host - ホスト名
 * @returns `github.com` なら真
 */
function isGitHub(host: string): boolean {
  return host.toLowerCase() === "github.com";
}

/**
 * remote の綴りからホストとパスを取り出す。
 *
 * @param url - 前後の空白を除いた綴り
 * @returns ホストとパス。GitHub との通信に使わない方式やポートか、読めない綴りなら null
 */
function locationOf(url: string): { readonly host: string; readonly path: string } | null {
  const [, scpHost, scpPath] = /^[^@/:]+@([^:/]+):(.+)$/.exec(url) ?? [];

  if (scpHost !== undefined && scpPath !== undefined) {
    return { host: scpHost, path: scpPath };
  }

  if (!REMOTE_URL.test(url)) {
    return null;
  }

  try {
    const { protocol, hostname, port, pathname } = new URL(url);
    const authority = `${protocol}//${hostname}:${port}`.toLowerCase();

    if (authority === SSH_OVER_HTTPS_PORT) {
      return { host: "github.com", path: pathname };
    }

    // 方式の既定のポートは、https では `URL` が空にし、ssh では綴りのまま残す。
    return port === "" || (port === "22" && protocol === "ssh:")
      ? { host: hostname, path: pathname }
      : null;
  } catch {
    return null;
  }
}

/**
 * `origin` が指す GitHub のリポジトリを決める。
 *
 * @remarks
 * 取得先、すべての push 先、設定に書かれた値が同じリポジトリを指すときだけ答えます。食い違うときに
 * どれかを選ぶと、持ち主の意図と違う公開先になりえます。設定に書かれた値が GitHub の綴りとして
 * 読めないときは、Git の別名とみなし、開いた後の宛先だけで決めます。
 *
 * @param git - 引数を渡すと標準出力を返す git の実行
 * @returns `owner/repo`。1 つに決まらないか、git が失敗したら null
 */
export function originSlug(git: (args: readonly string[]) => string): string | null {
  try {
    const fetched = toRepoSlug(git(["remote", "get-url", "origin"]));
    const pushed = linesOf(git(["remote", "get-url", "--push", "--all", "origin"])).map(toRepoSlug);
    const declared = linesOf(git(["config", "--get-all", "remote.origin.url"]))
      .map(toRepoSlug)
      .filter((slug) => slug !== null);

    return fetched !== null &&
      pushed.length > 0 &&
      [...pushed, ...declared].every((slug) => slug?.toLowerCase() === fetched.toLowerCase())
      ? fetched
      : null;
  } catch {
    return null;
  }
}

/**
 * git の出力を、空行を除いた行に分ける。
 *
 * @param output - git の標準出力
 * @returns 空でない行
 */
function linesOf(output: string): readonly string[] {
  return output.split("\n").filter((line) => line.trim() !== "");
}

/**
 * git を走らせた場所が、作業ツリーの根か。
 *
 * @remarks
 * `.git` の無い場所で走らせると、git は親をたどって別のリポジトリを答えます。
 *
 * @param git - 引数を渡すと標準出力を返す git の実行
 * @returns 根なら真。根でないか、git が失敗したら偽
 */
export function isCheckoutRoot(git: (args: readonly string[]) => string): boolean {
  try {
    return git(["rev-parse", "--show-prefix"]).trim() === "";
  } catch {
    return false;
  }
}

/** ここを作業ツリーとして読めないときに出す文。 */
export const CHECKOUT_UNREADABLE =
  "Git がここを作業ツリーの根として読めません。clone か worktree の根にあるか確かめてください。所有者の違いで止まる場合は、環境変数ではなく Git の設定ファイルの safe.directory で許可してください";

/** 宛先を決められないときに出す文。remote の URL は認証情報を含みうるので載せない。 */
export const ORIGIN_UNRESOLVED =
  "origin から、読み書きする GitHub のリポジトリを 1 つに決められません。取得先と push 先が同じリポジトリを指すか確かめてください";

/** GitHub が `origin` と別の名前で答えたときに出す文。答えた名前は載せない。 */
export const ORIGIN_RENAMED =
  "origin の名前が、GitHub の答えたリポジトリの名前と違います。origin の取得先と push 先を、いまの名前に直してください";

/**
 * リポジトリを問い合わせた応答から、GitHub が使っている名前を読む。
 *
 * @param raw - GitHub が返した JSON
 * @returns `owner/repo`
 * @throws 名前を読めないとき
 */
export function repositoryNameFrom(raw: string): string {
  const answer: unknown = JSON.parse(raw);
  const name: unknown =
    typeof answer === "object" && answer !== null ? Reflect.get(answer, "full_name") : undefined;

  if (typeof name !== "string") {
    throw new SyntaxError("リポジトリの名前を読めません");
  }

  return name;
}

/**
 * 実行した場所のリポジトリを git に選ばせる環境を作る。
 *
 * @param env - 引き継いだ環境
 * @returns リポジトリの選び方や設定を変える変数を除いた写し
 */
export function gitEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return without(env, GIT_LOCAL_VARIABLES);
}

/**
 * 引数で渡した宛先だけを gh に使わせる環境を作る。
 *
 * @param env - 引き継いだ環境
 * @returns 宛先を変える変数を除き、ホストを固定し、対話を止めた写し。認証は残す
 */
export function githubEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return {
    ...without(env, [...GIT_LOCAL_VARIABLES, "GH_REPO"]),
    GH_HOST: "github.com",
    GH_PROMPT_DISABLED: "1",
  };
}

/**
 * 環境から変数を除いた写しを作る。
 *
 * @param env - 元の環境
 * @param names - 除く変数の名前
 * @returns 写し。元の環境は変えない
 */
function without(env: NodeJS.ProcessEnv, names: readonly string[]): NodeJS.ProcessEnv {
  const kept = { ...env };
  for (const name of names) Reflect.deleteProperty(kept, name);

  return kept;
}

/**
 * GitHub の Issue URL が、送出先の Issue を指すか。
 *
 * @param url - GitHub が返した Issue の URL
 * @param slug - 送出先の `owner/repo`
 * @returns 送出先の Issue なら真
 */
export function isIssueOf(url: string, slug: string): boolean {
  return url.toLowerCase().startsWith(`https://github.com/${slug.toLowerCase()}/issues/`);
}

/**
 * GitHub の Issue URL から番号を取り出す。
 *
 * @param url - GitHub が返した Issue の URL
 * @param slug - 照合する送出先。省略時は GitHub の Issue URL であることを確認する
 * @returns issue 番号
 * @throws URL が不正か指定した送出先と一致しないとき
 */
export function issueNumberFrom(url: string, slug?: string): number {
  const match = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/issues\/([1-9]\d*)$/i.exec(url);
  const number = Number(match?.[2]);
  if (
    !Number.isSafeInteger(number) ||
    (slug !== undefined && match?.[1]?.toLowerCase() !== slug.toLowerCase())
  ) {
    throw new TypeError("URL から issue の番号を読めない");
  }

  return number;
}
