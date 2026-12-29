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

const deliverNothing = () => Promise.resolve(idleActionState<void>());

export function RegistrationHeldCleanup({ seat }: RegistrationHeldCleanupProps) {
  useHeldSubmission({
    operation: REGISTER_OPERATION,
    seat,
    conflict: "in-progress",
    deliver: deliverNothing,
  });

  return null;
}
