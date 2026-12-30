import { isHeldKey } from "./held-key";
import { MAX_SWEEP_TIMES, readHeld } from "./held-value";

/** 期限を尋ねる控え。 */
type SweepTarget = {
  /** 保存キー。 */
  readonly key: string;
  /** 並べた時の値。 */
  readonly text: string;
  /** 封をした時刻（ミリ秒）。 */
  readonly at: number;
};

/** 掃除の段取り。 */
export type SweepPlan = {
  /** 読めないので、尋ねずに消す物。 */
  readonly broken: readonly Omit<SweepTarget, "at">[];
  /** 期限を尋ねる物。1 回に尋ねてよい数ずつに分けてある。 */
  readonly batches: readonly (readonly SweepTarget[])[];
};

/**
 * タブに残る控えの、期限の掃除の段取りを決める。
 *
 * @remarks
 * 控えでない物は、どちらにも入れません。
 *
 * @param items - 保存キーと値の並び
 * @returns 尋ねずに消す物と、期限を尋ねる物
 */
export function planSweep(items: readonly (readonly [key: string, text: string])[]): SweepPlan {
  const broken: SweepPlan["broken"][number][] = [];
  const targets: SweepTarget[] = [];

  for (const [key, text] of items.filter(([stored]) => isHeldKey(stored))) {
    const held = readHeld(key, text);
    if (held.kind === "broken") broken.push({ key, text });
    else targets.push({ key, text, at: held.kind === "newer" ? held.at : held.value.at });
  }

  return {
    broken,
    batches: Array.from({ length: Math.ceil(targets.length / MAX_SWEEP_TIMES) }, (_, index) =>
      targets.slice(index * MAX_SWEEP_TIMES, (index + 1) * MAX_SWEEP_TIMES),
    ),
  };
}
