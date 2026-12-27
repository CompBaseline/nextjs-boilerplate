"use client";

import { type ComponentProps, useRef } from "react";

import { useKeepOnReset } from "../use-keep-on-reset";

/**
 * 中の `select` で選ばれている候補を、form のリセットの後も残す外枠。
 *
 * @remarks
 * React が値を持つ `select` にだけ使う（理由は {@link useKeepOnReset}）。
 *
 * @param props - `div` の属性。`children` に `select` を 1 つ含める
 */
export function KeepSelectedOption(props: ComponentProps<"div">) {
  const rootRef = useRef<HTMLDivElement>(null);

  useKeepOnReset(rootRef);

  return <div {...props} ref={rootRef} />;
}
