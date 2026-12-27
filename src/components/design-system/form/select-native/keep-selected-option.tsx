"use client";

import { type ComponentProps, useEffect, useRef } from "react";

/**
 * 中の `select` で選ばれている候補を、form のリセットの後も残す外枠。
 *
 * @remarks
 * React は `<form action>` が終わると form をリセットする。文字の欄は React が今の値を戻り先
 * （`value` 属性）にも書くので残るが、`select` の戻り先（`defaultSelected`）は描き直しでは
 * 更新されず、React が持つ値と画面の表示が食い違う。リセットの直前に、戻り先を今の選択へ揃える。
 *
 * React が値を持つ `select` にだけ使う。初期値だけを渡した `select` に使うと、リセットしても
 * 初期値へ戻らなくなる。
 *
 * @param props - `div` の属性。`children` に `select` を 1 つ含める
 */
export function KeepSelectedOption(props: ComponentProps<"div">) {
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const keep = (event: Event) => {
      const select = rootRef.current?.querySelector("select");

      if (!select || event.target !== select.form) {
        return;
      }

      for (const option of select.options) {
        option.defaultSelected = option.selected;
      }
    };

    document.addEventListener("reset", keep, true);

    return () => document.removeEventListener("reset", keep, true);
  }, []);

  return <div {...props} ref={rootRef} />;
}
