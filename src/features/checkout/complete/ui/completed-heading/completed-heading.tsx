"use client";

import { type ReactNode, useMemo } from "react";

import { reportShown } from "@/adapters/client/api/submissions";
import { knownCompletions } from "@/components/known-completions";
import { CompletionHeading } from "@/components/patterns/submission-notice/completion-heading";

import { COMPLETION_PROOF_PARAM } from "../../../paths";
import type { CompletionNotice } from "../../completion-notice";

/** {@link CompletedHeading} の props。 */
export type CompletedHeadingProps = {
  /** 見せる成立。証拠が無ければ null。 */
  notice: CompletionNotice | null;
  /** 見出しの文言。 */
  children: ReactNode;
};

/**
 * 購入が成立したことの見出し。見えたら成立を見せたと記録し、証拠を URL から外す。
 *
 * @see Storybook `Page/Checkout/Complete`
 */
export function CompletedHeading({ notice, children }: CompletedHeadingProps) {
  const completion = useMemo(
    () =>
      notice === null
        ? null
        : {
            path: null,
            onShown: () => {
              const url = new URL(window.location.href);
              url.searchParams.delete(COMPLETION_PROOF_PARAM);
              knownCompletions.add(notice.ref);
              void reportShown(notice);
              window.history.replaceState(null, "", url);
            },
          },
    [notice],
  );

  return <CompletionHeading completion={completion}>{children}</CompletionHeading>;
}
