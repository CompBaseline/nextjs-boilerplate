// ベースの取り込みを実行してよいかの判定と、引数・git 出力の読み取り。git の呼び出しは
// 入口([index.ts](index.ts))が持ち、ここは渡された文字列だけから答えを出す。
import { readStorePointer } from "../delivery/baseline-store/plan.js";

/** 直接の取り込み先にしないブランチ。一覧の出どころは [README](README.md)。 */
const PROTECTED_BRANCHES: ReadonlySet<string> = new Set(["production", "staging", "develop"]);

/** 保護されたブランチ族の接頭辞。`release/v1.2.3` / `hotfix/1234-...` を族ごと弾く。 */
const PROTECTED_PREFIXES = ["release/", "hotfix/"] as const;

const BASE_FLAG = "--base=";
const DRY_RUN_FLAG = "--dry-run";

/**
 * 引数の使い方を示す 1 行。
 *
 * @remarks
 * `--base` は hotfix ラインが絡むときに人が渡す（[README](README.md#the-prs-baserefname-is-the-strongest-source-of-the-base)）。
 */
export const USAGE_MESSAGE = "使い方: base-merge [--base=<ref>] [--dry-run]";

/**
 * 取り込み先にできないブランチに立っているときに出す行。
 *
 * @remarks
 * マージしてから気付くと、作業ツリーが MERGING のまま行き場を失います。理由は
 * [README](README.md#two-states-it-refuses)。
 */
export const PROTECTED_BRANCH_MESSAGE =
  "保護ブランチの上ではベースを取り込みません。フィーチャーブランチへ切り替えてください";

/** 作業ツリーが汚れているときに出す行。 */
export const DIRTY_TREE_MESSAGE =
  "作業ツリーに未コミットの変更があります。マージの前に確定させてください";

/**
 * 解釈できない引数を受け取っていれば案内の 1 行を返す。すべて解釈できれば null。
 *
 * @remarks
 * 黙って捨てると、指定したつもりのベースが無視されたまま別のラインを取り込みます。
 *
 * @param argv - コマンドライン引数
 * @returns 案内の 1 行。すべて解釈できれば null
 */
export function invalidArguments(argv: readonly string[]): string | null {
  const unknown = argv.filter((arg) => !arg.startsWith(BASE_FLAG) && arg !== DRY_RUN_FLAG);

  return unknown.length === 0 ? null : `${USAGE_MESSAGE}: ${unknown.join(" ")}`;
}

/**
 * `--base=<ref>` で明示されたベース。指定が無ければ null。
 *
 * @remarks
 * 複数回渡されたときは最後の指定を採ります。シェルの慣習に合わせるためで、
 * ここで弾くと「上書きしたつもり」が使い方の誤りとして返ります。
 * 値が空(`--base=`)のものは指定と数えません —— 空のベースでマージすると
 * `origin/` を取り込もうとして、遠回りな失敗になります。
 *
 * @param argv - コマンドライン引数
 * @returns 明示されたベース。無ければ null
 */
export function baseOverride(argv: readonly string[]): string | null {
  const values = argv
    .filter((arg) => arg.startsWith(BASE_FLAG))
    .map((arg) => arg.slice(BASE_FLAG.length).trim())
    .filter((value) => value !== "");

  return values.at(-1) ?? null;
}

/**
 * `--dry-run` が渡されたか。
 *
 * @param argv - コマンドライン引数
 * @returns 渡されていれば true
 */
export function isDryRun(argv: readonly string[]): boolean {
  return argv.includes(DRY_RUN_FLAG);
}

/**
 * いま立っているブランチが取り込み先にできないなら、その理由の 1 行を返す。できるなら null。
 *
 * @param branch - `git rev-parse --abbrev-ref HEAD` の出力
 * @returns 拒む理由の 1 行。取り込み先にできれば null
 */
export function refuseProtectedBranch(branch: string): string | null {
  const name = branch.trim();
  const isProtected =
    PROTECTED_BRANCHES.has(name) || PROTECTED_PREFIXES.some((prefix) => name.startsWith(prefix));

  return isProtected ? `${PROTECTED_BRANCH_MESSAGE}（現在: ${name}）` : null;
}

/**
 * `git status --porcelain` の出力が「マージしてよい状態」かを見る。汚れていれば理由の 1 行。
 *
 * @remarks
 * 未コミットの変更とマージが混ざると、どちらが衝突由来かを後から見分けられません。理由は
 * [README](README.md#two-states-it-refuses)。
 *
 * @param statusOutput - `git status --porcelain` の出力
 * @returns 汚れていれば理由の 1 行。きれいなら null
 */
export function refuseDirtyTree(statusOutput: string): string | null {
  return statusOutput.trim() === "" ? null : DIRTY_TREE_MESSAGE;
}

/**
 * `git diff -z --name-only --diff-filter=U` の出力から、未解決のパスを並べる。
 *
 * @remarks
 * 分類はしません。どのクラスに属するかは呼び出す側(`resolve-merge`)の判断で、ここが持つと
 * 分類表が 2 か所に住みます。
 *
 * @param diffOutput - `-z` を付けた `git diff` の出力。付けないと、git は日本語などのパスを引用符と
 *   数字の綴りに替えます
 * @returns 未解決のパス
 */
export function conflictedPaths(diffOutput: string): readonly string[] {
  return diffOutput.split("\0").filter((path) => path !== "");
}

/** 走らせたコマンドの終わり方。 */
export type CommandOutcome = {
  /** 正常に終わったか。 */
  readonly succeeded: boolean;
  /** 終了コード。起動できなかったか、途中で止められたときは null。 */
  readonly exitCode: number | null;
  /** 標準出力。 */
  readonly stdout: string;
  /** 標準エラー。起動できなかったか上限時間を超えたときは、その理由。 */
  readonly stderr: string;
};

/** PR のベースを引いた結果。 */
export type PullRequestBase =
  | { readonly kind: "found"; readonly base: string }
  | { readonly kind: "none" }
  | { readonly kind: "unknown"; readonly reason: string };

/** PR が無いときに `gh pr view` が出す文の始まり。 */
const NO_PULL_REQUEST = "no pull requests found";

/**
 * `gh pr view --json baseRefName` の終わり方から、PR のベースを読む。
 *
 * @remarks
 * `gh` は PR が無いときも、認証や通信の失敗でも、同じ終了コードで終わります。見分けられるのは文だけです。
 * 知らない文は「PR が無い」と読みません。PR のベースと違うラインを取り込むよりも、止まるほうを採ります。
 *
 * @param outcome - `gh` の終わり方
 * @returns PR のベース、PR が無いこと、または確かめられなかった理由
 */
export function readPullRequestBase(outcome: CommandOutcome): PullRequestBase {
  const base = outcome.stdout.trim();
  const reason = outcome.stderr.trim();

  if (outcome.succeeded) {
    return base === ""
      ? { kind: "unknown", reason: "gh が空の答えを返しました" }
      : { kind: "found", base };
  }

  return reason.startsWith(NO_PULL_REQUEST) ? { kind: "none" } : { kind: "unknown", reason };
}

/**
 * `git rev-parse --verify --quiet` の終わり方から、その ref が在るかを読む。
 *
 * @remarks
 * 無いときだけ 1 で終わります。ほかの終わり方は、有無を答えていません。
 *
 * @param outcome - `git rev-parse` の終わり方
 * @returns 在れば true、無ければ false、確かめられなければ null
 */
export function readRefPresence(outcome: CommandOutcome): boolean | null {
  if (outcome.succeeded) {
    return true;
  }

  return outcome.exitCode === 1 ? false : null;
}

/** マージの終わり方。 */
export type MergeEnd = {
  /** 終了コード。 */
  readonly exitCode: 0 | 1 | 2;
  /** 終わり方を言う 1 行。 */
  readonly reason: string;
};

/** マージの後の状態。 */
export type MergeState = {
  /** `git merge` が正常に終わったか。 */
  readonly succeeded: boolean;
  /** 未解決のパス。調べられなければ null。 */
  readonly conflicted: readonly string[] | null;
  /** マージの途中のままか。調べられなければ null。 */
  readonly inProgress: boolean | null;
  /** 取り込む参照が、いまのブランチの履歴に入っているか。 */
  readonly contained: boolean;
};

/**
 * マージの後の状態から、終わり方を決める。
 *
 * @remarks
 * `git merge` の成功だけでは取り込んだと言いません。設定（`--no-commit` や `--squash`）によっては、
 * 履歴に入れないまま成功で終わります。
 *
 * @param state - マージの後の状態
 * @returns 終了コードと、終わり方を言う 1 行
 */
export function judgeMergeEnd(state: MergeState): MergeEnd {
  const { succeeded, conflicted, inProgress, contained } = state;

  if (conflicted === null || inProgress === null) {
    return { exitCode: 2, reason: "マージの後の状態を調べられませんでした" };
  }

  if (conflicted.length > 0 && inProgress) {
    return {
      exitCode: 1,
      reason: `衝突（未解決のパスが ${conflicted.length} 件。作業ツリーは MERGING のまま）`,
    };
  }

  if (succeeded && contained && !inProgress) {
    return { exitCode: 0, reason: "取り込みました" };
  }

  return {
    exitCode: 2,
    reason: `衝突ではない理由で、マージが終わりませんでした（${
      inProgress ? "作業ツリーは MERGING のまま" : "マージの途中ではない"
    }）`,
  };
}

/** 取り込んだ後に、手元の基準画像を合わせるよう案内する文。 */
export const STALE_BASELINE_MESSAGE =
  "手元の基準画像が、いまの指し先と違います。make baseline-sync で合わせてください。";

/**
 * 取り込んだ後の手元の基準画像が、指し先とずれているかを答える。
 *
 * @param stagedEntries - `git ls-files --stage -- baseline/images` の出力
 * @param head - 手元の基準画像の版。取り込んでいないか、調べられなければ null
 * @returns ずれていれば true。指し先が衝突していて決まらなければ false
 */
export function isBaselineStale(stagedEntries: string, head: string | null): boolean {
  const pointer = readStorePointer(stagedEntries);

  return head !== null && pointer.kind === "single" && pointer.sha !== head;
}
