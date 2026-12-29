"use client";

import { useHeldSubmission } from "@/components/use-held-submission";
import { idleActionState } from "@/model/action-state";
import type { HeldSeat } from "@/model/held-submission/held-form";

import { REGISTER_OPERATION } from "../../form-names";

/** {@link RegistrationHeldCleanup} の props。 */
export type RegistrationHeldCleanupProps = {
  /** 登録を預けた場所。 */
  readonly seat: HeldSeat;
};

/**
 * 送るものを持たない。この部品は送信を受けない。
 *
 * @returns 何も送っていない状態
 */
const deliverNothing = () => Promise.resolve(idleActionState<void>());

/** 登録が済んだ人のタブに残る、登録の控えを消す。何も描かない。 */
export function RegistrationHeldCleanup({ seat }: RegistrationHeldCleanupProps) {
  useHeldSubmission({
    operation: REGISTER_OPERATION,
    seat,
    conflict: "in-progress",
    deliver: deliverNothing,
  });

  return null;
}
