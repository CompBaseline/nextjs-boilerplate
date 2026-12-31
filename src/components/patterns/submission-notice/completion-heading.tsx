"use client";

import { type ReactNode, useEffect, useRef } from "react";

import { usePersonalVisibility } from "@/components/personal-content";
import type { SubmissionCompletion } from "@/components/use-recorded-submission";
import { whenShown } from "@/components/when-shown";

/** {@link CompletionHeading} の props。 */
export type CompletionHeadingProps = {
  /** 見出しの文言。 */
  children: ReactNode;
  /** 見出しが伝える成立。記録を取っていなければ null。 */
  completion: SubmissionCompletion | null;
};

/**
 * 操作の成立を伝える見出し。見えたときに、成立を見せたことを記録する。
 *
 * @see Storybook `Feedback/SubmissionNotice`
 */
export function CompletionHeading({ children, completion }: CompletionHeadingProps) {
  const heading = useRef<HTMLSpanElement>(null);
  const reported = useRef<SubmissionCompletion | null>(null);
  const { isShown, readIsShown } = usePersonalVisibility();

  useEffect(() => {
    if (!isShown || completion === null || heading.current === null) return;
    if (reported.current === completion) return;

    let isWatching = true;
    const stop = whenShown(heading.current, completion.path ?? window.location.pathname, () => {
      if (!isWatching || !readIsShown()) return;

      reported.current = completion;
      completion.onShown();
    });

    return () => {
      isWatching = false;
      stop();
    };
  }, [completion, isShown, readIsShown]);

  return <span ref={heading}>{children}</span>;
}
