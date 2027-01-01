import type { ReactNode } from "react";

import { isUnfocused, type PersonalFocus, PersonalFocusContext } from "./personal-layer";

/**
 * 中身を隠し、見せ直せる区画の代わりを作る。隠すと、フォーカスは中の要素から外れる。
 *
 * @returns 中身を囲む物と、囲まれた中に配る口、隠す関数、見せ直す関数
 */
export function hideableArea() {
  const waiting: ((isDelayed: boolean) => void)[] = [];
  let hidden: { readonly focused: Element | null } | null = null;
  const focus: PersonalFocus = {
    runWhenShown: (task) => {
      if (hidden === null) task(false);
      else waiting.push(task);
    },
    readFocused: () =>
      hidden !== null && isUnfocused(document.activeElement)
        ? hidden.focused
        : document.activeElement,
  };

  return {
    focus,
    wrapper: ({ children }: { readonly children: ReactNode }) => (
      <PersonalFocusContext value={focus}>{children}</PersonalFocusContext>
    ),
    hide: () => {
      const { activeElement } = document;
      hidden = { focused: activeElement };
      const elements = Array.from(document.querySelectorAll<HTMLElement>("*"));
      elements.find((element) => element === activeElement)?.blur();
    },
    show: () => {
      const focused = hidden?.focused;
      hidden = null;
      if (focused instanceof HTMLElement && isUnfocused(document.activeElement)) focused.focus();
      for (const task of waiting.splice(0)) task(true);
    },
  };
}
