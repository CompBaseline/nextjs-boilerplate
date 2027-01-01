export const COMMIT_SHA = /^[a-f0-9]{40}$/;

/**
 * マージグループの先頭の親を順にたどり、各 PR の先端を古い順に得る。
 * @param lines - base の直後から並ぶ、各コミットと親の SHA。
 * @param base - イベントが指定したキューの基点。
 * @param head - イベントが指定した検査対象のコミット。
 * @returns グループを構成する PR の先端の SHA。
 * @throws base から head までの各コミットが親を 2 つ持つ連続したマージ履歴でない場合。
 */
export function mergeGroupHeads(lines: string, base: string, head: string): string[] {
  if (!COMMIT_SHA.test(base) || !COMMIT_SHA.test(head)) {
    throw new Error("base と head に完全な SHA が必要です");
  }

  let preceding = base;
  const heads: string[] = [];
  for (const line of lines.trim().split("\n")) {
    const [commit, first, second, ...extra] = line.split(" ");
    if (
      !commit ||
      !COMMIT_SHA.test(commit) ||
      first !== preceding ||
      !second ||
      !COMMIT_SHA.test(second) ||
      extra.length !== 0
    ) {
      throw new Error("マージグループを Merge commit 方式の PR の列として確認できません");
    }
    heads.push(second);
    preceding = commit;
  }
  if (preceding !== head) throw new Error("マージグループが検証する head と一致しません");
  return heads;
}
