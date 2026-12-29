"use client";

import Link from "next/link";
import { type ChangeEvent, useCallback, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";

/** 画面を離れるときに、欄の中身をどう捨てるか。 */
type Way = "keep" | "state" | "both";

/**
 * ブラウザーの復元を、いつ止めるか。
 *
 * - `on`: 止めない
 * - `off`: いつも止める
 * - `switch`: 戻した中身がある間だけ止め、離れるときに中身と一緒に外す
 * - `hold`: 戻した中身を入れたら止め、離れても外さない。打ち直したら外す
 */
type Restore = "on" | "off" | "switch" | "hold";

const PROBES: readonly (readonly [Way, Restore])[] = [
  ["keep", "on"],
  ["keep", "off"],
  ["state", "on"],
  ["state", "off"],
  ["both", "on"],
  ["both", "off"],
  ["both", "switch"],
  ["both", "hold"],
];

/** 戻した中身の目印。 */
const FILLED = "probe-filled";

/** 打ち直した中身の目印。 */
const TYPED = "probe-typed";

/**
 * 離れるときに中身を捨てる欄。
 *
 * @param props - 部品の props
 * @param props.way - 捨て方。`keep` は捨てない（測り方が効いていることを見るための対照）
 * @param props.restore - ブラウザーの復元を、いつ止めるか
 * @returns 欄 4 つと、中身を入れるボタン、打ち直すボタン
 */
function Probe({ way, restore }: { readonly way: Way; readonly restore: Restore }) {
  const [{ text, stopped }, setContent] = useState({ text: "", stopped: false });
  const holdsRestored = useRef(false);
  const area = useRef<HTMLTextAreaElement>(null);
  const plain = useRef<HTMLInputElement>(null);
  const choice = useRef<HTMLSelectElement>(null);
  const shown = useRef<HTMLParagraphElement>(null);

  useLayoutEffect(() => {
    const [controlled, uncontrolled, select, paragraph] = [
      area.current,
      plain.current,
      choice.current,
      shown.current,
    ];
    /** 画面を描く前に効くよう、状態に加えて DOM からも捨てる。 */
    const clearDom = () => {
      if (controlled) controlled.value = "";
      if (uncontrolled) uncontrolled.value = "";
      if (select) select.value = "";
      if (paragraph) paragraph.hidden = true;
    };
    /** 状態を捨てる。`hold` は、復元を止めたままにする。 */
    const clearState = () => {
      setContent((content) => ({ text: "", stopped: restore === "hold" && content.stopped }));
    };
    /** ページを離れるときに捨てる。打ち直した中身は、いまの書きかけと同じく捨てない。 */
    const leavePage = () => {
      if (way === "keep" || !holdsRestored.current) return;
      flushSync(clearState);
      if (way === "both") clearDom();
    };

    if (paragraph) paragraph.hidden = false;
    window.addEventListener("pagehide", leavePage);

    return () => {
      window.removeEventListener("pagehide", leavePage);
      if (way === "keep" || !holdsRestored.current) return;
      clearState();
      if (way === "both") clearDom();
    };
  }, [way, restore]);

  const put = useCallback((value: string, isRestored: boolean) => {
    holdsRestored.current = isRestored;
    setContent({ text: value, stopped: isRestored });
    if (plain.current) plain.current.value = value;
    if (choice.current) choice.current.value = value;
  }, []);
  const fill = useCallback(() => put(FILLED, true), [put]);
  const retype = useCallback(() => put(TYPED, false), [put]);
  const type = useCallback((event: ChangeEvent<HTMLTextAreaElement>) => {
    setContent((content) => ({ ...content, text: event.target.value }));
  }, []);
  const name = `${way}-${restore}`;
  const isStopped = restore === "off" || (restore !== "on" && stopped);
  const autoComplete = isStopped ? "off" : "on";

  return (
    <form autoComplete={autoComplete} data-probe={name}>
      <button type="button" onClick={fill}>
        入れる {name}
      </button>
      <button type="button" onClick={retype}>
        打ち直す {name}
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
      <select
        ref={choice}
        aria-label={`選ぶ欄 ${name}`}
        autoComplete={autoComplete}
        defaultValue=""
        name={`choice-${name}`}
      >
        <option value="">空</option>
        <option value={FILLED}>戻した物</option>
        <option value={TYPED}>打ち直した物</option>
      </select>
      <p ref={shown}>{text}</p>
    </form>
  );
}

/**
 * 画面を離れるときに欄の中身を捨て終わるかを、実際のブラウザーで見るための部品。
 *
 * @returns 捨て方と、復元の止め方ごとの欄
 */
export function LeaveProbe() {
  return (
    <section aria-label="離れるときの確かめ">
      <Link href="/terms">確かめのために移る</Link>
      {PROBES.map(([way, restore]) => (
        <Probe key={`${way}-${restore}`} way={way} restore={restore} />
      ))}
    </section>
  );
}
