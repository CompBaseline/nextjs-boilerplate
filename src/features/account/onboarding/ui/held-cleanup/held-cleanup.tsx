"use client";

import { useHeldRemoval } from "@/components/use-held-submission";
import type { HeldSeat } from "@/model/held-submission/held-form";

/** {@link RegistrationHeldCleanup} の props。 */
export type RegistrationHeldCleanupProps = {
  /** 登録を預けた場所。登録が済んだとサーバーが答えた人の物を渡す。 */
  readonly seat: HeldSeat;
};

/**
 * 登録が済んだ人のタブに残る、登録の控えを消す。何も描かない。
 *
 * @remarks
 * 登録は 1 人に 1 回なので、済んでいれば、どの控えも送り直すことがありません。
 */
export function RegistrationHeldCleanup({ seat }: RegistrationHeldCleanupProps) {
  useHeldRemoval(seat.heldKey);

  return null;
}
