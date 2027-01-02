import {
  type Comparison,
  imageChanges,
  type Pointers,
  pointerMovement,
} from "../../../baseline/lib/comparison.js";
import { STORE_PATH } from "../../../baseline/lib/store.js";
import { errorMessage } from "../../lib/error-message.js";

/** `gh` を引数で呼び、標準出力をそのまま返す。失敗は、`stderr` を持つ Error で投げる。 */
export type Gh = (args: readonly string[], input?: string) => Promise<Buffer>;

/** 読みに行くリポジトリ。どちらも `owner/repo` の綴り。 */
export type Repositories = {
  /** PR のあるリポジトリ。 */
  readonly source: string;
  /** 基準画像の置き場。 */
  readonly images: string;
};

/** 比較に使う、PR の項目。 */
type PullRequest = {
  readonly title: string;
  readonly merged: boolean;
  readonly open: boolean;
  /** PR の先頭のコミット。 */
  readonly head: string;
  /** 比べる相手にする、取り込み先のコミット。 */
  readonly base: string;
};

/** GitHub の応答から読む項目。中身の形は、読む所で確かめる。 */
type Fields = {
  readonly [K in
    | "base"
    | "head"
    | "merge_base_commit"
    | "merge_commit_sha"
    | "merged"
    | "number"
    | "parents"
    | "path"
    | "ref"
    | "sha"
    | "state"
    | "title"
    | "tree"
    | "truncated"]?: unknown;
};

const SHA = /^[0-9a-f]{40}$/;

/**
 * PR の前後の置き場を GitHub から読み、変わった画像を並べる。
 *
 * @param gh - `gh` の呼び出し
 * @param repositories - 読みに行くリポジトリ
 * @param number - PR の番号
 * @returns 比較の結果
 * @throws 応答を読めないとき。置き場の一覧が途中で切れているとき
 */
export async function collectComparison(
  gh: Gh,
  repositories: Repositories,
  number: number,
): Promise<Comparison> {
  const { source, images } = repositories;
  const pull = await readPullRequest(gh, source, number);
  const mergeBase = shaOf(
    (await json(gh, `repos/${source}/compare/${pull.base}...${pull.head}?per_page=1`))
      .merge_base_commit,
  );
  const [base, fork, head] = await Promise.all([
    shaAt(gh, source, STORE_PATH, pull.base),
    shaAt(gh, source, STORE_PATH, mergeBase),
    shaAt(gh, source, STORE_PATH, pull.head),
  ]);
  const pointers: Pointers = { base, mergeBase: fork, head };
  const movement = pointerMovement(pointers);
  const moved = movement !== "unmoved";
  const [before, after] = moved
    ? await Promise.all([imagesAt(gh, images, pointers.base), imagesAt(gh, images, pointers.head)])
    : [new Map<string, string>(), new Map<string, string>()];

  return {
    key: `${number}:${pointers.base}:${pointers.head}`,
    pullRequest: number,
    title: pull.title,
    merged: pull.merged,
    open: pull.open,
    head: pull.head,
    before: pointers.base,
    after: pointers.head,
    movement,
    pointerPullRequest: moved || pull.merged ? null : await pointerPullRequest(gh, source, number),
    images: imageChanges(before, after),
  };
}

/**
 * 置き場から、画像 1 枚の中身を取る。
 *
 * @param gh - `gh` の呼び出し
 * @param images - 置き場のリポジトリ
 * @param sha - 画像の中身の SHA
 * @returns 画像のバイト列
 */
export async function collectImage(gh: Gh, images: string, sha: string): Promise<Buffer> {
  return gh([
    "api",
    "-H",
    "Accept: application/vnd.github.raw",
    `repos/${images}/git/blobs/${sha}`,
  ]);
}

/**
 * PR を読み、比べる相手にする取り込み先のコミットを決める。
 *
 * @remarks
 * merge 済みの PR では、取り込み先の先頭に PR 自身の画像がもう入っているので、merge commit の 1 つ目の親を使う。
 * merge せずに閉じた PR では、取り込み先のブランチが消えていることがあるので、PR の記録を使う。
 *
 * @param gh - `gh` の呼び出し
 * @param source - PR のあるリポジトリ
 * @param number - PR の番号
 * @returns 比較に使う項目
 */
async function readPullRequest(gh: Gh, source: string, number: number): Promise<PullRequest> {
  const pull = await json(gh, `repos/${source}/pulls/${number}`);
  const merged = pull.merged === true;
  const open = pull.state === "open";
  const title = text(pull.title);
  const head = shaOf(pull.head);

  if (merged) {
    const commit = await json(gh, `repos/${source}/commits/${shaText(pull.merge_commit_sha)}`);
    const parents: unknown = commit.parents;

    return {
      title,
      merged,
      open,
      head,
      base: shaOf(Array.isArray(parents) ? parents[0] : undefined),
    };
  }

  if (!open) return { title, merged, open, head, base: shaOf(pull.base) };

  const branch = text(record(pull.base).ref);
  const ref = encodeURIComponent(`heads/${branch}`);
  const tip = await json(gh, `repos/${source}/commits/${ref}`);

  return { title, merged, open, head, base: shaOf(tip) };
}

/**
 * あるコミットにあるファイルか置き場の SHA を読む。
 *
 * @param gh - `gh` の呼び出し
 * @param repository - リポジトリ
 * @param path - 位置
 * @param ref - コミットの SHA
 * @returns SHA。そのコミットに無ければ null
 */
export async function shaAt(
  gh: Gh,
  repository: string,
  path: string,
  ref: string,
): Promise<string | null> {
  const location = path.split("/").map(encodeURIComponent).join("/");
  try {
    return shaOf(await json(gh, `repos/${repository}/contents/${location}?ref=${ref}`));
  } catch (error) {
    if (isNotFound(error)) return null;
    throw error;
  }
}

/**
 * ポインターの指す置き場にある、ファイルの一覧を読む。
 *
 * @param gh - `gh` の呼び出し
 * @param images - 置き場のリポジトリ
 * @param pointer - 置き場のコミット。null なら空の一覧を返す
 * @returns 位置から中身の SHA への対応
 * @throws 一覧が全部そろっていると応答が言い切らないとき
 */
async function imagesAt(
  gh: Gh,
  images: string,
  pointer: string | null,
): Promise<ReadonlyMap<string, string>> {
  if (pointer === null) return new Map();

  const tree = await json(gh, `repos/${images}/git/trees/${pointer}?recursive=1`);
  const entries: unknown = tree.tree;
  if (tree.truncated !== false || !Array.isArray(entries)) {
    throw new Error("置き場の一覧が途中で切れているため、動いた画像を数えられません。");
  }

  return new Map(entries.map(record).map((entry) => [text(entry.path), shaOf(entry)]));
}

/**
 * 撮り直しが別に開いた、ポインターだけの PR を探す。
 *
 * @param gh - `gh` の呼び出し
 * @param source - PR のあるリポジトリ
 * @param number - 元の PR の番号
 * @returns 開いている PR の番号。無ければ null
 */
async function pointerPullRequest(gh: Gh, source: string, number: number): Promise<number | null> {
  const owner = source.split("/")[0];
  const found = await read(
    gh,
    `repos/${source}/pulls?state=open&head=${owner}:baseline-retake/${number}`,
  );
  const candidate = Array.isArray(found) && found.length > 0 ? record(found[0]).number : null;

  return typeof candidate === "number" ? candidate : null;
}

/**
 * GitHub の API を読み、JSON として開く。
 *
 * @param gh - `gh` の呼び出し
 * @param endpoint - API の位置
 * @returns 応答の中身
 */
async function read(gh: Gh, endpoint: string): Promise<unknown> {
  return JSON.parse((await gh(["api", endpoint])).toString("utf8"));
}

/**
 * GitHub の API を読み、項目を持つ応答として返す。
 *
 * @param gh - `gh` の呼び出し
 * @param endpoint - API の位置
 * @returns 応答の項目
 * @throws 応答が項目を持たないとき
 */
async function json(gh: Gh, endpoint: string): Promise<Fields> {
  return record(await read(gh, endpoint));
}

/**
 * 項目を持つ値として読む。
 *
 * @param value - 確かめる値
 * @returns 値の項目
 * @throws オブジェクトでないとき
 */
function record(value: unknown): Fields {
  if (value === null || typeof value !== "object") throw unreadable();

  return Object.fromEntries(Object.entries(value));
}

/**
 * 文字列として読む。
 *
 * @param value - 確かめる値
 * @returns 文字列
 * @throws 文字列でないとき
 */
function text(value: unknown): string {
  if (typeof value !== "string") throw unreadable();

  return value;
}

/**
 * コミットや中身の SHA として読む。
 *
 * @param value - 確かめる値
 * @returns SHA
 * @throws SHA の綴りでないとき
 */
function shaText(value: unknown): string {
  if (typeof value !== "string" || !SHA.test(value)) throw unreadable();

  return value;
}

/**
 * `sha` の項目を読む。
 *
 * @param value - `sha` を持つはずの値
 * @returns SHA
 * @throws 項目が無いとき。SHA の綴りでないとき
 */
function shaOf(value: unknown): string {
  return shaText(record(value).sha);
}

/**
 * 読めない応答を伝えるエラーを作る。
 *
 * @returns 投げるためのエラー
 */
function unreadable(): Error {
  return new Error("GitHub の応答を読めません。");
}

/**
 * `gh` が 404 を受け取った失敗か。
 *
 * @remarks
 * `gh` は HTTP の status を終了コードに出さないので、標準エラーの文面で見分ける。
 *
 * @param error - 投げられた値
 * @returns 404 なら true
 */
export function isNotFound(error: unknown): boolean {
  return error instanceof Error && "stderr" in error && String(error.stderr).includes("(HTTP 404)");
}

/**
 * 失敗の理由を、画面に出す文にする。
 *
 * @param error - 投げられた値
 * @returns 文
 */
export function reasonOf(error: unknown): string {
  return isNotFound(error)
    ? "PR か画像が見つかりません。番号と、gh でログインした人の権限を確かめてください。古い PR では、比べる画像が整理されて残っていないこともあります。"
    : errorMessage(error);
}
