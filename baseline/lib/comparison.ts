import { EXTENSION } from "./store";

type ImageChangeKind = "added" | "changed" | "removed";

/** PR の前後で中身が変わった画像 1 枚。 */
export type ImageChange = {
  /** 置き場の根から見た位置。 */
  readonly path: string;
  readonly kind: ImageChangeKind;
  /** 変更前の中身の SHA。新規の画像では null。 */
  readonly before: string | null;
  /** 変更後の中身の SHA。削除された画像では null。 */
  readonly after: string | null;
};

/**
 * PR が置き場のポインターを動かしたか。`diverged` は、取り込み先も別に動かしていて、差に取り込み先の変更が混ざることを表す。
 */
export type PointerMovement = "diverged" | "moved" | "unmoved";

/** PR 1 件の、基準画像の前後の比較。 */
export type Comparison = {
  /** PR と前後のポインターから作る鍵。どれかが変われば別の比較になる。 */
  readonly key: string;
  readonly pullRequest: number;
  readonly title: string;
  readonly merged: boolean;
  readonly open: boolean;
  /** PR の先頭のコミット。 */
  readonly head: string;
  /** 変更前のポインター。置き場が無ければ null。 */
  readonly before: string | null;
  /** 変更後のポインター。置き場が無ければ null。 */
  readonly after: string | null;
  readonly movement: PointerMovement;
  /** 撮り直した画像だけを載せた、開いている PR の番号。無ければ null。 */
  readonly pointerPullRequest: number | null;
  readonly images: readonly ImageChange[];
};

/** PR を開いたときに、サーバーが画面へ返すもの。 */
export type OpenedComparison = {
  readonly comparison: Comparison;
  /** 開いた回の番号。片付けるときに、どの回のものかを伝える。 */
  readonly opening: number;
  /** PR のあるリポジトリ（`owner/repo`）。 */
  readonly repository: string;
  /** 投稿できない理由。投稿できるなら null。 */
  readonly readOnlyReason: string | null;
  /** 前に承認の状況を投稿したか。調べられなければ true にし、投稿するときにサーバーが確かめる。見るだけの起動では false。 */
  readonly statusPosted: boolean;
};

/** ポインターが動いたかを決める 3 つの時点。値は、置き場が無ければ null。 */
export type Pointers = {
  /** 取り込み先の先頭。 */
  readonly base: string | null;
  /** PR が取り込み先から分かれた所。 */
  readonly mergeBase: string | null;
  /** PR の先頭。 */
  readonly head: string | null;
};

/**
 * PR がポインターを動かしたかを決める。
 *
 * @remarks
 * PR のポインターが取り込み先の先頭と同じなら、分岐の後に動いていても、見比べる差は無い。
 *
 * @returns ポインターの動き
 */
export function pointerMovement({ base, mergeBase, head }: Pointers): PointerMovement {
  if (head === mergeBase || head === base) return "unmoved";

  return base === mergeBase ? "moved" : "diverged";
}

/**
 * PR の状態のために baseline-approve を付けられない理由を返す。
 *
 * @param comparison - 見比べた PR
 * @returns 理由。付けられるなら null
 */
export function approvalBarrier(
  comparison: Pick<Comparison, "merged" | "movement" | "open">,
): string | null {
  if (comparison.merged) return "merge 済みの PR のため";
  if (!comparison.open) return "閉じた PR のため";
  if (comparison.movement === "diverged") return "取り込み先の基準画像も動いているため";

  return comparison.movement === "unmoved" ? "基準画像が動いていないため" : null;
}

/**
 * 2 つの置き場の一覧から、中身の変わった画像を位置の順に並べる。
 *
 * @param before - 変更前の、位置から中身の SHA への対応
 * @param after - 変更後の、同じ対応
 * @returns 変わった画像。画像でないファイルは含まない
 */
export function imageChanges(
  before: ReadonlyMap<string, string>,
  after: ReadonlyMap<string, string>,
): ImageChange[] {
  const paths = [...new Set([...before.keys(), ...after.keys()])]
    .filter((path) => path.endsWith(EXTENSION))
    .sort();

  return paths.flatMap((path) => {
    const from = before.get(path) ?? null;
    const to = after.get(path) ?? null;
    if (from === to) return [];

    return [{ path, kind: changeKind(from, to), before: from, after: to }];
  });
}

/**
 * 前後の SHA から、変わり方の種類を決める。
 *
 * @param before - 変更前の SHA
 * @param after - 変更後の SHA
 * @returns 変わり方の種類
 */
function changeKind(before: string | null, after: string | null): ImageChangeKind {
  if (before === null) return "added";

  return after === null ? "removed" : "changed";
}
