"use client";

import { useEffect, useState } from "react";

import { FormFeedback } from "@/components/app-starter/form-feedback/form-feedback";
import { Button } from "@/components/design-system/action/button/button";
import type { DiscardReason } from "@/model/viewer";

const RELOAD_MESSAGE = "画面を読み込み直してください。";
const MESSAGES: Readonly<
  Record<DiscardReason, { readonly title: string; readonly description: string }>
> = {
  changed: { title: "ログインしている人が変わりました。", description: RELOAD_MESSAGE },
  "signed-out": {
    title: "ログインしていません。",
    description: "ログインし直してください。",
  },
  lapsed: { title: "ログインの状態が変わりました。", description: RELOAD_MESSAGE },
  unconfirmed: {
    title: "ログインしている人を確かめられませんでした。",
    description: RELOAD_MESSAGE,
  },
};

/** {@link ViewerNotice} の props。 */
export type ViewerNoticeProps = {
  /** 中身を捨てた理由。 */
  readonly reason: DiscardReason;
  /** ログインの画面の URL。ログインしていないときだけ使う。 */
  readonly signInHref: string;
  /** 読み込み直す操作。 */
  readonly onReload: () => void;
  /** 出たときに、見出しを渡して知らせる。描き直しのたびに知らせないように、同じ関数を渡し続ける。 */
  readonly onAppear?: (heading: HTMLElement) => void;
};

/**
 * 見ている人が替わったか、確かめられなかったことを伝え、次の操作を 1 つ置く。
 *
 * @remarks
 * 出たときと、操作が替わったときに、どこにもフォーカスが無ければ、見出しへ移します。
 *
 * @see Storybook `Feedback/ViewerNotice`
 */
export function ViewerNotice({ reason, signInHref, onReload, onAppear }: ViewerNoticeProps) {
  const [heading, setHeading] = useState<HTMLElement | null>(null);
  const [operation, setOperation] = useState<HTMLElement | null>(null);
  const { title, description } = MESSAGES[reason];

  useEffect(() => {
    if (heading === null || operation === null) return;
    if (document.activeElement === document.body) heading.focus();
  }, [heading, operation]);

  useEffect(() => {
    if (heading !== null) onAppear?.(heading);
  }, [heading, onAppear]);

  return (
    <FormFeedback
      description={<p>{description}</p>}
      title={
        <h2 className="outline-hidden" ref={setHeading} tabIndex={-1}>
          {title}
        </h2>
      }
      variant="warning"
    >
      {reason === "signed-out" ? (
        <Button asChild size="sm" variant="outline">
          <a href={signInHref} ref={setOperation}>
            ログインする
          </a>
        </Button>
      ) : (
        <Button onClick={onReload} ref={setOperation} size="sm" type="button" variant="outline">
          読み込み直す
        </Button>
      )}
    </FormFeedback>
  );
}
