"use client";

import { type ComponentProps, useImperativeHandle, useRef } from "react";

import { EarlyChoiceInput } from "./early-choice-input";
import { useKeepOnReset } from "./use-keep-on-reset";

/**
 * 入っているかどうかを、form のリセットの後も残す radio / checkbox。
 *
 * @remarks
 * React が値を持つ欄（`checked` を渡す欄）にだけ使う（理由は {@link useKeepOnReset}）。
 *
 * @param props - `input` の属性。`ref` には `input` の要素が入る
 */
export function KeepCheckedInput({ ref, ...props }: ComponentProps<"input">) {
  const inputRef = useRef<HTMLInputElement>(null);

  useImperativeHandle<HTMLInputElement | null, HTMLInputElement | null>(
    ref,
    () => inputRef.current,
    [],
  );
  useKeepOnReset(inputRef);

  return <EarlyChoiceInput {...props} ref={inputRef} />;
}
