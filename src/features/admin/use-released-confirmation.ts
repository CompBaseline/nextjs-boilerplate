"use client";

import { useState } from "react";

import { useSubmissionRecord } from "@/components/use-recorded-submission";
import type { SubmissionConfirmation } from "@/components/use-submission-confirmation";

/**
 * 前の操作を確かめ始めたときに開いていた確認を、その答えが届いたら閉じる。
 *
 * @remarks
 * 確かめている間に閉じて開き直した確認は、閉じません。届いた答えより前の結果は、確認が開いて
 * いたかによらず下げます。
 *
 * @param confirmation - 画面が持つ確認
 */
export function useReleasedConfirmation({
  close,
  dismissResult,
  isOpen,
}: Pick<SubmissionConfirmation, "close" | "dismissResult" | "isOpen">): void {
  const { isPending, releasedRefs } = useSubmissionRecord();
  const [seenRelease, setSeenRelease] = useState(releasedRefs);
  const [wasPending, setWasPending] = useState(isPending);
  const [isWatching, setIsWatching] = useState(false);

  if (seenRelease !== releasedRefs) {
    setSeenRelease(releasedRefs);
    setIsWatching(false);
    if (isWatching && isOpen) close();
    dismissResult();
  } else if (wasPending !== isPending) {
    setWasPending(isPending);
    setIsWatching(isPending && isOpen);
  } else if (isWatching && !isOpen) {
    setIsWatching(false);
  }
}
