// 直前の commit から結果を引き継いでよい検査と、その印の名前。
import type { Machines } from "../../lib/finished-jobs.ts";

/** 引き継ぐかを答える `ci.yaml` の job。 */
export const ANSWERING_JOB = "inherit";

/** 引き継いでよい検査。 */
type InheritedCheck = Machines & {
  /** `ci.yaml` の job の id。答えの名前も同じ。 */
  readonly id: string;
  readonly steps: readonly [string, ...string[]];
  /** 差分が届かなければ、`static` が起動させない検査か。 */
  readonly canBeOutOfScope: boolean;
};

/**
 * 引き継いでよい検査の全部。
 *
 * @remarks
 * 基準画像を読む検査と、head の commit に結論を残す走査は載せない。
 */
export const INHERITED: readonly InheritedCheck[] = [
  {
    id: "app-build",
    verdict: "app-build",
    machines: ["app-build"],
    steps: ["Verify that every check has a verdict", "Compared the bundle with the base build"],
    canBeOutOfScope: false,
  },
  {
    id: "test",
    verdict: "test / test",
    machines: [1, 2, 3, 4].map((shard) => `test / test-shard (${shard})`),
    steps: ["Run this machine's share of the suite"],
    canBeOutOfScope: true,
  },
  {
    id: "dast",
    verdict: "dast / dast",
    machines: ["dast / dast"],
    steps: ["Run the DAST gate"],
    canBeOutOfScope: true,
  },
  // sample:begin
  {
    id: "purge-verify",
    verdict: "purge-verify / purge-verify",
    machines: ["purge-verify / purge-verify"],
    steps: ["Verify the purge left nothing behind"],
    canBeOutOfScope: false,
  },
  // sample:end
];

/**
 * 直前の commit で落ちていてもよい `ci.yaml` の job。呼ぶ job の id。
 *
 * @remarks
 * 画像を比べる検査は、撮り直しの前に落ちるのが普通で、撮り直した後に必ず走る。`ci-gate` は、
 * それにつられて落ちる。
 */
export const REPEATED_JOBS: ReadonlySet<string> = new Set(["vrt", "e2e", "ci-gate"]);

/**
 * 差分が検査に届かないことを残す step の名前。
 *
 * @param id - 検査の id
 * @returns step の名前
 */
export function outOfScopeMark(id: string): string {
  return `Leave out ${id}`;
}

/**
 * 引き継いだことを残す step の名前。
 *
 * @param id - 検査の id
 * @returns step の名前
 */
export function inheritedMark(id: string): string {
  return `Inherit ${id}`;
}
