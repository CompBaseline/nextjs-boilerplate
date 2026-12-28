import { type RefObject, useEffect } from "react";

/**
 * React が値を持つ選択欄の表示を、form のリセットの後も今の選択に保つ。
 *
 * @remarks
 * React は `<form action>` が終わると、成否によらず form をリセットする。文字の欄は React が今の
 * 値を戻り先（`value` 属性）にも書くので残る。`select` の `defaultSelected` と、radio / checkbox の
 * `defaultChecked` は描き直しでは更新されず、React が持つ値と画面の表示が食い違う。リセットの
 * 直前に、戻り先を今の選択へ揃える。
 *
 * React が値を持つ欄にだけ使う。初期値だけを渡した欄に使うと、リセットしても初期値へ戻らなくなる。
 *
 * @param rootRef - radio / checkbox そのもの、または `select` を 1 つ含む要素
 */
export function useKeepOnReset(rootRef: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const root = rootRef.current;

    /**
     * リセットされる form がこの欄のものなら、戻り先を今の選択に揃える。
     *
     * @param event - document で受けた `reset`。ほかの form のものも届く
     */
    const keep = (event: Event) => {
      const control = root instanceof HTMLInputElement ? root : root?.querySelector("select");

      if (!control || event.target !== control.form) {
        return;
      }

      if (control instanceof HTMLInputElement) {
        control.defaultChecked = control.checked;
        return;
      }

      for (const option of control.options) {
        option.defaultSelected = option.selected;
      }
    };

    document.addEventListener("reset", keep, true);

    return () => document.removeEventListener("reset", keep, true);
  }, [rootRef]);
}
