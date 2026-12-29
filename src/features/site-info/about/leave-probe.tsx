"use client";

import Link from "next/link";
import { type ChangeEvent, useCallback, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";

/** 画面を離れるときに、欄の中身をどう捨てるか。 */
type Way = "keep" | "state" | "both";

const WAYS: readonly Way[] = ["keep", "state", "both"];

/** 欄に入れる、目印の文字。 */
const FILLED = "probe-filled";

/**
 * 離れるときに中身を捨てる欄。
 *
 * @param props - 部品の props
 * @param props.way - 捨て方。`keep` は捨てない（測り方が効いていることを見るための対照）
 * @param props.autoComplete - ブラウザーの復元を許すか
 * @returns 欄 3 つと、中身を入れるボタン
 */
function Probe({ way, autoComplete }: { readonly way: Way; readonly autoComplete: "on" | "off" }) {
  const [text, setText] = useState("");
  const area = useRef<HTMLTextAreaElement>(null);
  const plain = useRef<HTMLInputElement>(null);
  const shown = useRef<HTMLParagraphElement>(null);

  useLayoutEffect(() => {
    const [controlled, uncontrolled, paragraph] = [area.current, plain.current, shown.current];
    /** 画面を描く前に効くよう、状態に加えて DOM からも捨てる。 */
    const clearDom = () => {
      if (controlled) controlled.value = "";
      if (uncontrolled) uncontrolled.value = "";
      if (paragraph) paragraph.hidden = true;
    };
    /** ページを離れるときに捨てる。 */
    const leavePage = () => {
      if (way === "keep") return;
      flushSync(() => setText(""));
      if (way === "both") clearDom();
    };

    if (paragraph) paragraph.hidden = false;
    window.addEventListener("pagehide", leavePage);

    return () => {
      window.removeEventListener("pagehide", leavePage);
      if (way === "keep") return;
      setText("");
      if (way === "both") clearDom();
    };
  }, [way]);

  const fill = useCallback(() => {
    setText(FILLED);
    if (plain.current) plain.current.value = FILLED;
  }, []);
  const type = useCallback((event: ChangeEvent<HTMLTextAreaElement>) => {
    setText(event.target.value);
  }, []);
  const name = `${way}-${autoComplete}`;

  return (
    <form autoComplete={autoComplete} data-probe={name}>
      <button type="button" onClick={fill}>
        入れる {name}
      </button>
      <textarea
        ref={area}
        aria-label={`状態の欄 ${name}`}
        autoComplete={autoComplete}
        name={`area-${name}`}
        value={text}
        onChange={type}
      />
      <input
        ref={plain}
        aria-label={`状態を持たない欄 ${name}`}
        autoComplete={autoComplete}
        name={`plain-${name}`}
      />
      <p ref={shown}>{text}</p>
    </form>
  );
}

/**
 * 画面を離れるときに欄の中身を捨て終わるかを、実際のブラウザーで見るための部品。
 *
 * @returns 捨て方と復元の許可ごとの欄
 */
export function LeaveProbe() {
  return (
    <section aria-label="離れるときの確かめ">
      <Link href="/terms">確かめのために移る</Link>
      {WAYS.flatMap((way) =>
        (["on", "off"] as const).map((autoComplete) => (
          <Probe key={`${way}-${autoComplete}`} way={way} autoComplete={autoComplete} />
        )),
      )}
    </section>
  );
}
