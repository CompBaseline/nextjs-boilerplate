// `production` HEAD へリリースタグを打ち、GitHub Release を作るときの判断。git と gh の
// 呼び出しは入口が持ち、ここは受け取った版だけで手順と文言を決める。

import { logStep, PRODUCTION_BRANCH, type ReleaseStep, runStep } from "./steps.js";

/** リリースノートの置き場。 */
const RELEASE_NOTES_DIRECTORY = ".github/release";

/**
 * リリースタグが 1 本も無いときに出す行。
 *
 * @remarks
 * 次の版は最新のリリースタグから数えるので、1 本も無ければ数えようがありません。初期タグは
 * `make setup-repo` が `v0.0.0` として打ちます。
 */
export const NO_RELEASE_TAG_STEPS: readonly ReleaseStep[] = [
  logStep("❌ リリースタグが存在しません。先に初期タグ(v0.0.0)を作成してください。"),
];

/** タグを打って GitHub Release を作るまでの手順。 */
export type ReleaseTagPlan = {
  /** タグを打って送る手順。 */
  readonly tag: readonly ReleaseStep[];
  /** 送ったタグから Release を作る手順。 */
  readonly publish: readonly ReleaseStep[];
  /** タグは送れたが Release を作れなかったときに出す行。 */
  readonly publishFailure: readonly ReleaseStep[];
};

/**
 * 版に対応するリリースノートのパスを返す。
 *
 * @param version - 版（`vX.Y.Z`）
 * @returns リリースノートのパス
 */
export function releaseNotesPath(version: string): string {
  return `${RELEASE_NOTES_DIRECTORY}/${version}.md`;
}

/**
 * `git ls-remote --tags --refs` の出力からタグの名前を並べる。
 *
 * @remarks
 * 版は送り終えたタグだけから数えます。手元のタグも数えると、送れずに残ったタグのぶん、版が飛びます。
 *
 * @param output - `git ls-remote --tags --refs` の出力
 * @returns タグの名前
 */
export function remoteTagNames(output: string): string[] {
  return output.split("\n").flatMap((line) => {
    const name = line.split("\trefs/tags/")[1];

    return name === undefined ? [] : [name.trim()];
  });
}

/**
 * `git ls-remote` が返した 1 つの ref の SHA を読む。
 *
 * @param output - ref を 1 つに絞った `git ls-remote` の出力
 * @returns SHA。その ref が無ければ null
 */
export function remoteCommit(output: string): string | null {
  return /^([0-9a-f]{40,64})\t/.exec(output)?.[1] ?? null;
}

/**
 * これから打つ版のタグが、送られないまま手元に残っているときに出す行。
 *
 * @param version - これから打つ版
 * @returns 消し方を含む案内
 */
export function leftoverTagSteps(version: string): readonly ReleaseStep[] {
  return [
    logStep(`❌ タグ ${version} が手元にだけあります。前の実行で送れなかった物かもしれません。`),
    logStep(
      `   中身を確かめ、要らなければ git tag -d ${version} で消してから、やり直してください。`,
    ),
  ];
}

/**
 * リリースノートが無いときに出す行。
 *
 * @param version - これから打つ版
 * @returns 案内
 */
export function missingNotesSteps(version: string): readonly ReleaseStep[] {
  return [
    logStep(`❌ ${releaseNotesPath(version)} が存在しません。タグとリリースをスキップしました。`),
  ];
}

/**
 * `production` の先端へタグを打ち、GitHub Release を作る手順を組む。
 *
 * @remarks
 * タグの注釈と Release の本文は同じ 1 つの値から取ります。別々に渡せる形にすると、GitHub の
 * 表示だけが直った状態(タグの注釈は古いまま)が生まれ、どちらが正か決められなくなります。
 *
 * `--cleanup=verbatim` が無いと、git は `#` で始まる行を注釈から落とします。Markdown の見出しが
 * すべて消えます。
 *
 * @param input - 打つ版、打つ先のコミット、そのコミットが持つリリースノートの中身
 * @returns タグを打って送る手順、Release を作る手順、Release だけを作れなかったときに出す行
 */
export function planReleaseTag(input: {
  readonly next: string;
  readonly commit: string;
  readonly notes: string;
}): ReleaseTagPlan {
  const { next, commit, notes } = input;
  const create = ["release", "create", next, "--verify-tag", "--title", next, "--notes-file", "-"];

  return {
    tag: [
      runStep("git", ["tag", "-a", next, "--cleanup=verbatim", "-F", "-", commit], notes),
      runStep("git", ["push", "origin", next]),
    ],
    publish: [
      runStep("gh", create, notes),
      logStep(`✅ タグを打ちました ${next} on ${PRODUCTION_BRANCH} HEAD`),
    ],
    publishFailure: [
      logStep(
        `❌ タグ ${next} は送りましたが、GitHub Release を作れませんでした。残りは次の 1 手です。`,
      ),
      logStep(`   git show ${commit}:${releaseNotesPath(next)} | gh ${create.join(" ")}`),
    ],
  };
}
