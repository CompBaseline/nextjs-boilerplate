import { createHash } from "node:crypto";

import { approvalBarrier, type Comparison } from "../../baseline/lib/comparison.js";
import type { ReviewComment } from "../../baseline/lib/review-comment.js";
import { type Gh, isNotFound, type Repositories } from "./collect.js";

const APPROVAL_LABEL = "baseline-approve";

/** GitHub が受け取る、コメント 1 件の長さの上限（文字）。 */
const COMMENT_LIMIT = 65_536;

/** 投稿したコメントに埋める印。画面には出ず、送り直したときに、もう投稿したものを見分ける。 */
const MARKER = /<!-- vrt-compare:([0-9a-f]{64}) -->/g;

/** baseline-approve の判定と、その理由。 */
export type Verdict = { readonly approved: boolean; readonly message: string };

/**
 * 判定のコマンドの失敗から、「承認されていない」という判定を読む。
 *
 * @param error - 投げられた値
 * @returns 判定
 * @throws 判定まで進めなかった失敗のとき
 */
export function refusalIn(error: unknown): Verdict {
  if (error instanceof Error && "code" in error && error.code === 1 && "stdout" in error) {
    return { approved: false, message: String(error.stdout).trim() };
  }
  throw error;
}

/** 投稿に使うもの。 */
export type ReviewSources = {
  readonly gh: Gh;
  readonly repositories: Repositories;
  /** いまの PR の状態で、比較を作り直す。 */
  readonly comparison: (pullRequest: number) => Promise<Comparison>;
  readonly judge: (pullRequest: number, head: string) => Promise<Verdict>;
};

/** PR への書き込み。同時には 1 つしか進めず、重なった呼び出しは断る。 */
export type ReviewWriter = {
  /** まだ投稿していないコメントだけを、1 件にまとめて投稿する。 */
  readonly comment: (shown: Comparison, comments: readonly ReviewComment[]) => Promise<void>;
  /** 見せた画像のままなら baseline-approve を付け、判定を返す。画像が変わっていたら付けない。 */
  readonly approve: (shown: Comparison) => Promise<Verdict>;
};

/**
 * PR への書き込みを作る。
 *
 * @param sources - 投稿に使うもの
 * @returns 書き込み
 */
export function createReviewWriter(sources: ReviewSources): ReviewWriter {
  let writing = false;
  /**
   * ほかの書き込みが終わっているときだけ、書き込む。
   *
   * @typeParam Result - 書き込みの結果
   * @param write - 書き込み
   * @returns 書き込みの結果
   * @throws ほかの書き込みが終わっていないとき
   */
  const alone = async <Result>(write: () => Promise<Result>): Promise<Result> => {
    if (writing) throw new Error("前の投稿がまだ終わっていません。少し待ってから送ってください。");
    writing = true;
    try {
      return await write();
    } finally {
      writing = false;
    }
  };

  return {
    comment: (shown, comments) => alone(() => postComments(sources, shown.pullRequest, comments)),
    approve: (shown) => alone(() => attachApproval(sources, shown)),
  };
}

/**
 * まだ投稿していないコメントを投稿する。
 *
 * @param sources - 投稿に使うもの
 * @param pullRequest - PR の番号
 * @param comments - 投稿するコメント
 * @throws 長すぎるとき。GitHub に書き込めないとき
 */
async function postComments(
  { gh, repositories }: ReviewSources,
  pullRequest: number,
  comments: readonly ReviewComment[],
): Promise<void> {
  const endpoint = `repos/${repositories.source}/issues/${pullRequest}/comments`;
  const posted = await postedMarks(gh, endpoint);
  const remaining = comments.filter((comment) => !posted.has(markOf(comment)));
  if (remaining.length === 0) return;

  const body = composeReviewComment(repositories.images, remaining);
  if (body.length > COMMENT_LIMIT) {
    throw new Error(
      `コメントが長すぎて、GitHub の上限（${COMMENT_LIMIT} 文字）を超えます。短くしてから送ってください。`,
    );
  }
  await write(gh, "POST", endpoint, { body });
}

/**
 * ログインした人がもう投稿したコメントの印を集める。
 *
 * @param gh - `gh` の呼び出し
 * @param endpoint - PR のコメントの位置
 * @returns 印
 */
async function postedMarks(gh: Gh, endpoint: string): Promise<ReadonlySet<string>> {
  const login = (await gh(["api", "user", "-q", ".login"])).toString("utf8").trim();
  const bodies = await gh([
    "api",
    `${endpoint}?per_page=100`,
    "--paginate",
    "-q",
    `.[] | select(.user.login == ${JSON.stringify(login)}) | .body`,
  ]);

  return new Set([...bodies.toString("utf8").matchAll(MARKER)].map(([, mark]) => String(mark)));
}

/**
 * 画像ごとのコメントを、PR に投稿する 1 つの本文にまとめる。
 *
 * @param images - 置き場のリポジトリ
 * @param comments - 投稿するコメント
 * @returns 本文
 */
export function composeReviewComment(images: string, comments: readonly ReviewComment[]): string {
  const sections = comments.map((comment) => {
    const { path, text, before, after } = comment;
    const versions = [
      before === null ? "変更前は無し" : `[変更前](${imageUrl(images, before.pointer, path)})`,
      after === null ? "変更後は無し" : `[変更後](${imageUrl(images, after.pointer, path)})`,
    ];

    return [
      `#### ${path.replaceAll(/[^\w./-]/g, "?")}`,
      versions.join(" / "),
      text,
      `<!-- vrt-compare:${markOf(comment)} -->`,
    ].join("\n\n");
  });

  return ["### 基準画像へのコメント", ...sections].join("\n\n");
}

/**
 * 画像の前後の中身とコメントの文から、印を作る。
 *
 * @param comment - コメント
 * @returns 印
 */
function markOf({ path, text, before, after }: ReviewComment): string {
  return createHash("sha256")
    .update(JSON.stringify([path, text, before?.sha ?? null, after?.sha ?? null]))
    .digest("hex");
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
 * baseline-approve を付ける。
 *
 * @remarks
 * 前の画像に付いたラベルは、外して付け直す。判定は、ラベルを付けたときに PR が指していた画像で決まるためである。付けた後に比較をもう 1 度作り、画像が変わっていたら外す。
 *
 * @param sources - 投稿に使うもの
 * @param shown - 承認した人に見せた比較
 * @returns 判定
 * @throws 見せた画像から変わっているとき。GitHub に書き込めないとき
 */
async function attachApproval(sources: ReviewSources, shown: Comparison): Promise<Verdict> {
  const { gh, repositories, comparison, judge } = sources;
  const { pullRequest } = shown;
  const labels = `repos/${repositories.source}/issues/${pullRequest}/labels`;
  /** ラベルを外す。もう外れていれば、何もしない。 */
  const remove = () =>
    write(gh, "DELETE", `${labels}/${APPROVAL_LABEL}`).catch((error: unknown) => {
      if (!isNotFound(error)) throw error;
    });

  const current = await comparison(pullRequest);
  if (!isApprovable(shown, current)) {
    throw new Error(
      "開いた後に、PR か基準画像が変わりました。baseline-approve は付けていません。読み込み直してください。",
    );
  }

  if (await isLabelled(gh, labels)) {
    const verdict = await judge(pullRequest, current.head);
    if (verdict.approved) return verdict;
    await remove();
  }

  await write(gh, "POST", labels, { labels: [APPROVAL_LABEL] });

  const settled = await comparison(pullRequest).catch(() => null);
  if (settled === null || !isApprovable(shown, settled)) {
    const reason =
      settled === null
        ? "付けた後に画像が変わっていないかを確かめられませんでした。"
        : "付けている間に、PR か基準画像が変わりました。";
    const outcome = await remove().then(
      () => "baseline-approve は外しました。",
      () => "baseline-approve を外せていません。GitHub の画面で外してください。",
    );
    throw new Error(`${reason}${outcome}読み込み直してください。`);
  }

  return judge(pullRequest, settled.head).catch(() => ({
    approved: false,
    message: "承認の判定は調べられませんでした。PR の baseline-approval の結果を見てください。",
  }));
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
 * PR に baseline-approve が付いているか。
 *
 * @param gh - `gh` の呼び出し
 * @param labels - PR のラベルの位置
 * @returns 付いていれば true
 */
async function isLabelled(gh: Gh, labels: string): Promise<boolean> {
  const names = await gh(["api", `${labels}?per_page=100`, "-q", ".[].name"]);

  return names.toString("utf8").split("\n").includes(APPROVAL_LABEL);
}
