import { createHash, randomUUID } from "node:crypto";

import { z } from "zod";

import {
  approvalBarrier,
  type Comparison,
  type ImageChange,
} from "../../../baseline/lib/comparison.js";
import {
  type AcceptedImage,
  type PostResult,
  type ReviewComment,
  type ReviewSubmission,
  type Verdict,
  versionAt,
} from "../../../baseline/lib/review-comment.js";
import { type Gh, isNotFound, type Repositories, reasonOf, shaAt } from "./collect.js";

const APPROVAL_LABEL = "baseline-approve";

/** GitHub が受け取る、コメント 1 件の長さの上限（文字）。 */
const COMMENT_LIMIT = 65_536;

/** 投稿したコメントに埋める印。画面には出ず、送り直したときに、もう投稿したものを見分ける。 */
const MARKER = /^<!-- vrt-compare:([0-9a-f]{64}) -->$/gm;

/** 承認の状況に埋める印。前は状況の中身、後ろは投稿 1 回ごとに違う値で、届いたかを見分ける。 */
const STATUS_MARKER = /^<!-- vrt-compare-status:([0-9a-f]{64}):([0-9a-f-]{36}) -->$/gm;

const HEADING = "### 基準画像へのコメント";

/** 書いた文の囲み。文の中に書き写された印を数えないように、読む前に取り除く。 */
const FENCED = /^(`{3,})text\n[\s\S]*?\n\1$/gm;

/** GitHub が断ったことが確かな失敗。これ以外は、届いたかが分からない。 */
const REFUSED = /\(HTTP 4\d\d\)/;

const REMOVE_ATTEMPTS = 3;

const NOTHING = "送るものがありません。コメントを書くか、画像を承認してください。";

const UNSURE =
  "コメントが GitHub に届いたかを確かめられませんでした。二重に付かないように、送り直しません。PR を開いて確かめてください。届いていなければ、make vrt-compare を起動し直してから送ってください。";

const judgement = z.object({
  kind: z.enum(["approved", "withdrawn", "other-images", "undetermined", "missing"]),
  recorded: z.boolean(),
  message: z.string(),
});

/** 判定と、ラベルを付け直してよいか。付け直してよいのは、前の画像に付いたと分かるときだけである。 */
export type Judgement = Verdict & { readonly replaceable: boolean };

/**
 * 判定のコマンドの `--json` の出力を読む。
 *
 * @param output - 標準出力
 * @returns 判定
 * @throws 読めないとき
 */
export function readJudgement(output: string): Judgement {
  const { kind, recorded, message } = judgement.parse(JSON.parse(output));

  return {
    approved: kind === "approved",
    replaceable: recorded && kind !== "approved" && kind !== "undetermined",
    message,
  };
}

/**
 * 判定のコマンドの失敗から、「承認されていない」という判定の出力を読む。
 *
 * @param error - 投げられた値
 * @returns 標準出力
 * @throws 判定まで進めなかった失敗のとき
 */
export function refusalIn(error: unknown): string {
  if (error instanceof Error && "code" in error && error.code === 1 && "stdout" in error) {
    return String(error.stdout);
  }
  throw error;
}

/** 投稿に使うもの。 */
export type ReviewSources = {
  readonly gh: Gh;
  readonly repositories: Repositories;
  /** いまの PR の状態で、比較を作り直す。 */
  readonly comparison: (pullRequest: number) => Promise<Comparison>;
  readonly judge: (pullRequest: number, head: string) => Promise<Judgement>;
  /** ラベルを外し直すまでの間を空ける。 */
  readonly pause: () => Promise<void>;
};

/** PR への書き込み。同時には 1 つしか進めず、重なった呼び出しは断る。 */
export type ReviewWriter = {
  readonly post: (shown: Comparison, submission: ReviewSubmission) => Promise<PostResult>;
  /** PR に承認の状況を投稿したことがあるか。 */
  readonly hasStatus: (pullRequest: number) => Promise<boolean>;
};

/** この起動で投稿したものと、届いたかが分からないもの。GitHub の一覧に出るのが遅れても、二重に付けないために持つ。`unsure` は、印ごとに、届いたか分からない投稿の値を持つ。 */
type Ledger = {
  readonly sent: Set<string>;
  readonly unsure: Map<string, string>;
  readonly statuses: Map<number, PostedStatus>;
};

/** PR にもう付いている印。`statuses` は古い順に並ぶ。 */
type Posted = {
  readonly marks: ReadonlySet<string>;
  readonly statuses: readonly PostedStatus[];
};

/** 投稿した承認の状況。`posting` は、投稿 1 回ごとに違う値。 */
type PostedStatus = { readonly mark: string; readonly posting: string };

/** 比較の全部の画像と、そのうち承認した画像の位置。 */
export type ApprovalStatus = {
  readonly images: readonly ImageChange[];
  readonly accepted: ReadonlySet<string>;
  /** この投稿を見分ける値。 */
  readonly posting: string;
};

/**
 * PR への書き込みを作る。
 *
 * @param sources - 投稿に使うもの
 * @returns 書き込み
 */
export function createReviewWriter(sources: ReviewSources): ReviewWriter {
  const ledger: Ledger = { sent: new Set(), unsure: new Map(), statuses: new Map() };
  let writing = false;

  return {
    post: async (shown, submission) => {
      if (writing) {
        throw new Error("前の投稿がまだ終わっていません。少し待ってから送ってください。");
      }
      writing = true;
      try {
        return await postReview(sources, ledger, shown, submission);
      } finally {
        writing = false;
      }
    },
    hasStatus: async (pullRequest) => {
      const endpoint = commentsOf(sources.repositories, pullRequest);

      return (
        ledger.statuses.has(pullRequest) ||
        (await postedMarks(sources.gh, endpoint)).statuses.length > 0
      );
    },
  };
}

/**
 * 承認した画像が、どれも、見せた比較の画像と中身まで同じか。
 *
 * @param shown - 見せた比較
 * @param accepted - 承認した画像
 * @returns 同じなら true
 */
export function matchesShown(shown: Comparison, accepted: readonly AcceptedImage[]): boolean {
  const images = new Map(shown.images.map((image) => [image.path, image]));

  return (
    new Set(accepted.map(({ path }) => path)).size === accepted.length &&
    accepted.every(({ path, before, after }) => {
      const image = images.get(path);

      return image?.before === before && image.after === after;
    })
  );
}

/**
 * コメントと承認の状況を投稿し、全部を承認していればラベルも付ける。
 *
 * @param sources - 投稿に使うもの
 * @param ledger - この起動で投稿したもの
 * @param shown - 見せた比較
 * @param submission - 送るもの
 * @returns 投稿の結果
 */
async function postReview(
  sources: ReviewSources,
  ledger: Ledger,
  shown: Comparison,
  { comments, accepted }: ReviewSubmission,
): Promise<PostResult> {
  let commented = false;
  let fresh: number | null = null;
  let labelKept: boolean | null = false;
  const approvable = approvalBarrier(shown) === null;
  const complete = accepted.length === shown.images.length;
  /** ここまでに済んだことをまとめる。 */
  const outcome = () => ({
    commented,
    posted: fresh !== null,
    comments: fresh ?? 0,
    labelKept,
  });
  try {
    labelKept =
      approvable &&
      !complete &&
      (await isLabelled(sources.gh, labelsOf(sources, shown.pullRequest)).catch(() => null));
    fresh = await postComments(sources, ledger, shown, { comments, accepted });
    commented = true;
    const attached =
      approvable && complete
        ? await attachApproval(sources, shown)
        : { labelled: false, verdict: null };

    return { ...outcome(), ...attached, failure: null };
  } catch (error) {
    return { ...outcome(), labelled: false, verdict: null, failure: reasonOf(error) };
  }
}

/**
 * まだ投稿していないコメントと、変わった承認の状況を、1 件にまとめて投稿する。どちらも無ければ何もしない。
 *
 * @param sources - 投稿に使うもの
 * @param ledger - この起動で投稿したもの
 * @param shown - コメントを書いた人に見せた比較
 * @param submission - 送るもの
 * @returns 新しく投稿したコメントの件数。何も投稿しなければ null
 * @throws 長すぎるとき。GitHub に書き込めないとき。届いたかを確かめられないとき
 */
async function postComments(
  { gh, repositories }: ReviewSources,
  { sent, unsure, statuses }: Ledger,
  shown: Comparison,
  { comments, accepted }: ReviewSubmission,
): Promise<number | null> {
  const { pullRequest } = shown;
  const endpoint = commentsOf(repositories, pullRequest);
  const keyOf = (mark: string) => `${pullRequest}:${mark}`;
  const status = {
    images: shown.images,
    accepted: new Set(accepted.map(({ path }) => path)),
    posting: randomUUID(),
  };
  const statusMark = statusMarkOf(status);
  const posted = await postedMarks(gh, endpoint);
  const remaining = comments.filter(
    (comment) => !posted.marks.has(markOf(comment)) && !sent.has(keyOf(markOf(comment))),
  );
  const own = statuses.get(pullRequest);
  const latest = own === undefined || includes(posted, own.posting) ? posted.statuses.at(-1) : own;
  const empty = comments.length + accepted.length === 0;
  if (empty && (latest === undefined || shown.images.length === 0)) throw new Error(NOTHING);
  if (remaining.length === 0 && latest?.mark === statusMark) return null;
  const keys = [...remaining.map(markOf), statusMark].map(keyOf);
  for (const [key, posting] of unsure) if (includes(posted, posting)) unsure.delete(key);
  if (keys.some((key) => unsure.has(key))) throw new Error(UNSURE);

  const settled = await Promise.all(
    remaining.map((comment) => withKnownVersions(gh, repositories.images, shown, comment)),
  );
  const body = composeReviewComment(repositories.images, settled, status);
  if (body.length > COMMENT_LIMIT) {
    throw new Error(
      `コメントが長すぎて、GitHub の上限（${COMMENT_LIMIT} 文字）を超えます。短くしてから送ってください。`,
    );
  }
  if (!(await deliver(gh, endpoint, body, status.posting))) {
    for (const key of keys) unsure.set(key, status.posting);
    throw new Error(UNSURE);
  }
  for (const comment of remaining) sent.add(keyOf(markOf(comment)));
  statuses.set(pullRequest, { mark: statusMark, posting: status.posting });

  return remaining.length;
}

/**
 * コメントを送る。応答が途切れたら、PR のコメントを読み直して、届いたかを確かめる。
 *
 * @param gh - `gh` の呼び出し
 * @param endpoint - PR のコメントの位置
 * @param body - コメントの本文
 * @param posting - この投稿を見分ける値
 * @returns 届いたと確かめられたら true
 * @throws GitHub に断られたとき
 */
async function deliver(gh: Gh, endpoint: string, body: string, posting: string): Promise<boolean> {
  try {
    await write(gh, "POST", endpoint, { body });

    return true;
  } catch (error) {
    if (isRefused(error)) throw error;
    const arrived = await postedMarks(gh, endpoint).catch(() => null);

    return arrived !== null && includes(arrived, posting);
  }
}

/**
 * コメントを書いたときの画像の版を確かめる。
 *
 * @remarks
 * いまの画像なら、開いている比較の版を使う。前の画像なら、送られた版にその中身があるかを置き場で確かめる。
 *
 * @param gh - `gh` の呼び出し
 * @param images - 置き場のリポジトリ
 * @param shown - 見せた比較
 * @param comment - コメント
 * @returns 確かめた版を持つコメント
 * @throws 確かめられないとき
 */
async function withKnownVersions(
  gh: Gh,
  images: string,
  shown: Comparison,
  comment: ReviewComment,
): Promise<ReviewComment> {
  const { path, before, after } = comment;
  const image = shown.images.find((candidate) => candidate.path === path);
  if (image?.before === (before?.sha ?? null) && image.after === (after?.sha ?? null)) {
    return {
      ...comment,
      before: versionAt(shown.before, image.before),
      after: versionAt(shown.after, image.after),
    };
  }

  for (const version of [before, after]) {
    if (version !== null && (await shaAt(gh, images, path, version.pointer)) !== version.sha) {
      throw new Error(
        `${path} へのコメントを書いたときの画像を確かめられません。コメントを書き直してから送ってください。`,
      );
    }
  }

  return comment;
}

/**
 * ログインした人がもう投稿したコメントの印を集める。
 *
 * @param gh - `gh` の呼び出し
 * @param endpoint - PR のコメントの位置
 * @returns 印
 */
async function postedMarks(gh: Gh, endpoint: string): Promise<Posted> {
  const login = (await gh(["api", "user", "-q", ".login"])).toString("utf8").trim();
  const bodies = await gh([
    "api",
    `${endpoint}?per_page=100`,
    "--paginate",
    "-q",
    `.[] | select(.user.login == ${JSON.stringify(login)}) | .body | tojson`,
  ]);
  const own = bodies.toString("utf8").split("\n").filter(Boolean).map(outsideFences);

  return {
    marks: new Set(own.flatMap((text) => marksIn(text, MARKER)).map(([mark]) => String(mark))),
    statuses: own
      .flatMap((text) => marksIn(text, STATUS_MARKER))
      .map(([mark, posting]) => ({ mark: String(mark), posting: String(posting) })),
  };
}

/**
 * この道具が投稿したコメントから、書いた文を除いたものを返す。
 *
 * @param line - JSON の文字列にした本文
 * @returns 残り。ほかのコメントなら空文字
 */
function outsideFences(line: string): string {
  const body = String(JSON.parse(line)).replaceAll("\r\n", "\n");

  return body.startsWith(`${HEADING}\n`) ? body.replaceAll(FENCED, "") : "";
}

/**
 * 印を並べる。
 *
 * @param text - 印を探す文字
 * @param marker - 印の形
 * @returns 印
 */
function marksIn(text: string, marker: RegExp): readonly (readonly string[])[] {
  return [...text.matchAll(marker)].map(([, ...values]) => values);
}

/**
 * 承認の状況と画像ごとのコメントを、PR に投稿する 1 つの本文にまとめる。
 *
 * @remarks
 * 上限を超えるときは、状況に出す画像の名前を減らし、残りは枚数だけを書く。コメントは縮めない。
 *
 * @param images - 置き場のリポジトリ
 * @param comments - 投稿するコメント
 * @param status - 承認の状況
 * @returns 本文
 */
export function composeReviewComment(
  images: string,
  comments: readonly ReviewComment[],
  status: ApprovalStatus,
): string {
  const sections = comments.map((comment) => {
    const { path, text, before, after } = comment;
    const versions = [
      before === null ? "変更前は無し" : `[変更前](${imageUrl(images, before.pointer, path)})`,
      after === null ? "変更後は無し" : `[変更後](${imageUrl(images, after.pointer, path)})`,
    ];

    return [
      "-----",
      `#### ${plainPath(path)}`,
      versions.join(" / "),
      fenced(text),
      `<!-- vrt-compare:${markOf(comment)} -->`,
    ].join("\n\n");
  });

  /**
   * 名前を出す枚数を決めて、本文を作る。
   *
   * @param count - 名前を出す枚数
   * @returns 本文
   */
  const compose = (count: number) =>
    [HEADING, ...statusSections(status, count), ...sections].join("\n\n");

  let named = status.images.length;
  while (named > 0 && compose(named).length > COMMENT_LIMIT) named = Math.floor(named * 0.9);

  return compose(named);
}

/**
 * 承認の状況を書く。未承認の画像を先に並べる。
 *
 * @param status - 承認の状況
 * @param named - 名前を出す枚数
 * @returns 段落
 */
function statusSections(status: ApprovalStatus, named: number): readonly string[] {
  const { images, accepted } = status;
  const paths = images.map(({ path }) => path);
  const approved = paths.filter((path) => accepted.has(path));
  const pending = paths.filter((path) => !accepted.has(path));

  return [
    `承認した画像: ${approved.length} / ${paths.length} 枚`,
    ...pathList("未承認", pending, named),
    ...pathList("承認", approved, Math.max(0, named - pending.length)),
    `<!-- vrt-compare-status:${statusMarkOf(status)}:${status.posting} -->`,
  ];
}

/**
 * 見出しを付けて、画像の名前を並べる。
 *
 * @param title - 見出し
 * @param paths - 画像の位置
 * @param named - 名前を出す枚数。残りは枚数だけを書く
 * @returns 段落。画像が無ければ空
 */
function pathList(title: string, paths: readonly string[], named: number): readonly string[] {
  if (paths.length === 0) return [];
  const rest = paths.length - named;

  return [
    `**${title}**`,
    [
      ...paths.slice(0, named).map((path) => `- \`${plainPath(path)}\``),
      ...(rest > 0 ? [`- ほか ${rest} 枚`] : []),
    ].join("\n"),
  ];
}

/**
 * 画像の位置から、Markdown として読まれる文字を除く。
 *
 * @param path - 画像の位置
 * @returns 除いたもの
 */
function plainPath(path: string): string {
  return path.replaceAll(/[^\w./-]/g, "?");
}

/**
 * 全部の画像の前後の中身と承認から、印を作る。
 *
 * @param status - 承認の状況
 * @returns 印
 */
function statusMarkOf({ images, accepted }: ApprovalStatus): string {
  return hashOf(images.map(({ path, before, after }) => [path, before, after, accepted.has(path)]));
}

/**
 * 値の中身を表す、決まった長さの文字を作る。
 *
 * @param value - 値
 * @returns 16 進の文字
 */
function hashOf(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

/**
 * 書いた文をコードの囲みに入れる。囲みは、文の中のどの ` の並びよりも長くして、文が外に出ないようにする。
 *
 * @param text - 書いた文
 * @returns 囲んだ文
 */
function fenced(text: string): string {
  const longest = Math.max(2, ...[...text.matchAll(/`+/g)].map(([ticks]) => ticks.length));
  const fence = "`".repeat(longest + 1);

  return [`${fence}text`, text, fence].join("\n");
}

/**
 * 画像の前後の中身とコメントの文から、印を作る。
 *
 * @param comment - コメント
 * @returns 印
 */
function markOf({ path, text, before, after }: ReviewComment): string {
  return hashOf([path, text, before?.sha ?? null, after?.sha ?? null]);
}

/**
 * GitHub で画像を開く URL を作る。
 *
 * @param images - 置き場のリポジトリ
 * @param pointer - 置き場のコミット
 * @param path - 画像の位置
 * @returns URL
 */
function imageUrl(images: string, pointer: string, path: string): string {
  const location = path.split("/").map(encodeURIComponent).join("/");

  return `https://github.com/${images}/blob/${pointer}/${location}`.replaceAll(")", "%29");
}

/**
 * ラベルを外す。もう外れていれば何もせず、一時的な失敗なら間を空けて試し直す。
 *
 * @param sources - 投稿に使うもの
 * @param pullRequest - PR の番号
 * @throws 外せないとき。外れたかを確かめられないとき
 */
async function detachApproval(sources: ReviewSources, pullRequest: number): Promise<void> {
  const { gh, pause } = sources;
  const labels = labelsOf(sources, pullRequest);
  for (let attempt = 1; ; attempt += 1) {
    const failed = await write(gh, "DELETE", `${labels}/${APPROVAL_LABEL}`).then(
      () => null,
      (error: unknown) => error,
    );
    if (failed === null || isNotFound(failed)) return;
    if (isRefused(failed) && !isThrottled(failed)) throw failed;
    if (attempt === REMOVE_ATTEMPTS) {
      if (await isLabelled(gh, labels).catch(() => true)) throw failed;
      return;
    }
    await pause();
  }
}

/**
 * もう付いている baseline-approve が、いまの画像への承認なら残し、前の画像への承認なら外す。
 *
 * @param sources - 投稿に使うもの
 * @param pullRequest - PR の番号
 * @param head - いまの PR の先端
 * @returns 残したなら、その判定。付いていないか、外したなら null
 * @throws どちらへの承認かを確かめられないとき。外せないとき
 */
async function keepOrDetach(
  sources: ReviewSources,
  pullRequest: number,
  head: string,
): Promise<PostResult["verdict"]> {
  if (!(await isLabelled(sources.gh, labelsOf(sources, pullRequest)))) return null;

  const { approved, message, replaceable } = await sources.judge(pullRequest, head);
  if (approved) return { approved, message };
  if (!replaceable) {
    throw new Error(
      `baseline-approve はもう付いていますが、いまの画像への承認かを確かめられませんでした（${message}）。ラベルは変えていません。少し待ってから送り直してください。`,
    );
  }
  await detachApproval(sources, pullRequest);

  return null;
}

/**
 * baseline-approve を付ける。
 *
 * @remarks
 * 前の画像に付いたラベルは、外して付け直す。判定は、ラベルを付けたときに PR が指していた画像で決まるためである。付けた後に比較をもう 1 度作り、画像が変わっていたら外す。
 *
 * @param sources - 投稿に使うもの
 * @param shown - 承認した人に見せた比較
 * @returns 判定と、新しく付けたか
 * @throws 見せた画像から変わっているとき。GitHub に書き込めないとき
 */
async function attachApproval(
  sources: ReviewSources,
  shown: Comparison,
): Promise<Pick<PostResult, "labelled" | "verdict">> {
  const { gh, comparison, judge } = sources;
  const { pullRequest } = shown;
  const labels = labelsOf(sources, pullRequest);
  const current = await comparison(pullRequest);
  if (!isApprovable(shown, current)) {
    throw new Error(
      "開いた後に、PR か基準画像が変わりました。baseline-approve は付けていません。読み込み直してください。",
    );
  }

  const existing = await keepOrDetach(sources, pullRequest, current.head);
  if (existing !== null) return { labelled: false, verdict: existing };

  const failed = await write(gh, "POST", labels, { labels: [APPROVAL_LABEL] }).then(
    () => null,
    (error: unknown) => error,
  );
  if (failed !== null && isRefused(failed)) throw failed;

  const settled = await comparison(pullRequest).catch(() => null);
  if (settled === null || !isApprovable(shown, settled)) {
    const reason =
      settled === null
        ? "付けた後に画像が変わっていないかを確かめられませんでした。"
        : "付けている間に、PR か基準画像が変わりました。";
    const outcome = await detachApproval(sources, pullRequest).then(
      () => "baseline-approve は外しました。",
      () => "baseline-approve を外せていません。GitHub の画面で外してください。",
    );
    throw new Error(`${reason}${outcome}読み込み直してください。`);
  }

  if (failed !== null && !(await isLabelled(gh, labels).catch(() => false))) {
    throw new Error(
      "baseline-approve が付いたかを確かめられませんでした。PR を開いて確かめてください。",
    );
  }

  const verdict = await judge(pullRequest, settled.head).then(
    ({ approved, message }) => ({ approved, message }),
    () => ({
      approved: false,
      message: "承認の判定は調べられませんでした。PR の baseline-approval の結果を見てください。",
    }),
  );

  return { labelled: true, verdict };
}

/**
 * 見せた比較のまま、承認できるか。
 *
 * @param shown - 承認した人に見せた比較
 * @param current - いまの比較
 * @returns 承認できるなら true
 */
function isApprovable(shown: Comparison, current: Comparison): boolean {
  return current.key === shown.key && approvalBarrier(current) === null;
}

/**
 * GitHub に書き込む。
 *
 * @param gh - `gh` の呼び出し
 * @param method - HTTP のメソッド
 * @param endpoint - API の位置
 * @param body - 送る中身。引数はほかのユーザーから見えるので、標準入力で渡す
 * @throws 書き込めないとき
 */
async function write(
  gh: Gh,
  method: "DELETE" | "POST",
  endpoint: string,
  body?: unknown,
): Promise<void> {
  try {
    await (body === undefined
      ? gh(["api", "--method", method, endpoint])
      : gh(["api", "--method", method, endpoint, "--input", "-"], JSON.stringify(body)));
  } catch (error) {
    if (!(error instanceof Error && "stderr" in error)) throw error;
    const stderr = String(error.stderr).trim();
    throw Object.assign(new Error(`GitHub に書き込めませんでした（${stderr}）。`), { stderr });
  }
}

/**
 * GitHub が断ったことが確かな失敗か。
 *
 * @param error - 投げられた値
 * @returns そうなら true
 */
function isRefused(error: unknown): boolean {
  return error instanceof Error && "stderr" in error && REFUSED.test(String(error.stderr));
}

/**
 * 呼び出しの数の制限で断られたか。
 *
 * @param error - 投げられた値
 * @returns そうなら true
 */
function isThrottled(error: unknown): boolean {
  return error instanceof Error && "stderr" in error && /\(HTTP 429\)/.test(String(error.stderr));
}

/**
 * その投稿の状況が、PR に付いているか。
 *
 * @param posted - PR に付いている印
 * @param posting - 投稿を見分ける値
 * @returns 付いていれば true
 */
function includes({ statuses }: Posted, posting: string): boolean {
  return statuses.some((status) => status.posting === posting);
}

/**
 * PR のコメントの位置を作る。
 *
 * @param repositories - 置き場
 * @param pullRequest - PR の番号
 * @returns API の位置
 */
function commentsOf({ source }: Repositories, pullRequest: number): string {
  return `repos/${source}/issues/${pullRequest}/comments`;
}

/**
 * PR のラベルの位置を作る。
 *
 * @param sources - 投稿に使うもの
 * @param pullRequest - PR の番号
 * @returns API の位置
 */
function labelsOf({ repositories }: ReviewSources, pullRequest: number): string {
  return `repos/${repositories.source}/issues/${pullRequest}/labels`;
}

/**
 * PR に baseline-approve が付いているか。
 *
 * @param gh - `gh` の呼び出し
 * @param labels - PR のラベルの位置
 * @returns 付いていれば true
 */
async function isLabelled(gh: Gh, labels: string): Promise<boolean> {
  const names = await gh(["api", `${labels}?per_page=100`, "--paginate", "-q", ".[].name"]);

  return names.toString("utf8").split("\n").includes(APPROVAL_LABEL);
}
