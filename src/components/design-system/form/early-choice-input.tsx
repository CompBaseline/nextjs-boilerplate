"use client";

import { type ComponentProps, useImperativeHandle, useRef } from "react";

import { useKeepEarlyChoice } from "./use-keep-early-choice";

/**
 * 画面がつながる前に変えられた選択を残す radio / checkbox。
 *
 * @remarks
 * 初期値だけを渡す checkbox は、これを直接使う。`checked` を渡す欄は `KeepCheckedInput` を使う。
 *
 * @param props - `input` の属性。`ref` には `input` の要素が入る
 */
export function EarlyChoiceInput({ ref, ...props }: ComponentProps<"input">) {
  const inputRef = useRef<HTMLInputElement>(null);

  useImperativeHandle<HTMLInputElement | null, HTMLInputElement | null>(
    ref,
    () => inputRef.current,
    [],
  );
  useKeepEarlyChoice(inputRef);

  return <input {...props} ref={inputRef} />;
}
