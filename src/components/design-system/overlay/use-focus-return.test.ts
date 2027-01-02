// @vitest-environment jsdom

import { renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { hideableArea } from "@/components/personal-layer.fixture";

import { useFocusReturn } from "./use-focus-return";

afterEach(() => {
  document.body.replaceChildren();
});

function autoFocusEvent() {
  return new Event("autofocus", { cancelable: true });
}

function mountInvoker() {
  const region = document.createElement("section");
  const invoker = document.createElement("button");

  region.tabIndex = 0;
  region.append(invoker);
  document.body.append(region);
  invoker.focus();

  return { invoker, region };
}

/** `inner` を、focus を受けられる枠で包む。 */
function mountOuter(inner: HTMLElement) {
  const outer = document.createElement("section");
  const focused = document.activeElement;

  outer.tabIndex = -1;
  inner.replaceWith(outer);
  outer.append(inner);
  if (focused instanceof HTMLElement) focused.focus();

  return outer;
}

describe("useFocusReturn", () => {
  // ----- 正常系 -----
  it("閉じるとき、開いたときに focus があった要素へ戻し、既定の戻し先を止める", () => {
    const { invoker } = mountInvoker();
    const { result } = renderHook(() => useFocusReturn({}));
    const closing = autoFocusEvent();

    result.current.onOpenAutoFocus(autoFocusEvent());
    invoker.blur();
    result.current.onCloseAutoFocus(closing);

    expect(invoker).toHaveFocus();
    expect(closing.defaultPrevented).toBe(true);
  });

  it("開いたときの要素が消えていたら、開いた時点で focus できた最も近い祖先へ戻す", () => {
    const { invoker, region } = mountInvoker();
    const { result } = renderHook(() => useFocusReturn({}));
    const closing = autoFocusEvent();

    result.current.onOpenAutoFocus(autoFocusEvent());
    invoker.remove();
    result.current.onCloseAutoFocus(closing);

    expect(region).toHaveFocus();
    expect(closing.defaultPrevented).toBe(true);
  });

  it("開いたときの要素が disabled になっていたら、開いた時点で focus できた最も近い祖先へ戻す", () => {
    const { invoker, region } = mountInvoker();
    const { result } = renderHook(() => useFocusReturn({}));
    const closing = autoFocusEvent();

    result.current.onOpenAutoFocus(autoFocusEvent());
    invoker.blur();
    invoker.disabled = true;
    result.current.onCloseAutoFocus(closing);

    expect(region).toHaveFocus();
    expect(closing.defaultPrevented).toBe(true);
  });

  it("開いたときの要素も祖先も focus を受けられなければ、既定の戻し先に任せる", () => {
    const { invoker, region } = mountInvoker();
    const { result } = renderHook(() => useFocusReturn({}));
    const closing = autoFocusEvent();

    result.current.onOpenAutoFocus(autoFocusEvent());
    invoker.blur();
    invoker.disabled = true;
    region.removeAttribute("tabindex");
    result.current.onCloseAutoFocus(closing);

    expect(closing.defaultPrevented).toBe(false);
    expect(document.body).toHaveFocus();
  });

  it("開いたときの要素が focus を別の要素へ渡したら、渡した先に残す", () => {
    const { invoker } = mountInvoker();
    const handedTo = document.createElement("button");
    document.body.append(handedTo);
    const { result } = renderHook(() => useFocusReturn({}));
    const closing = autoFocusEvent();

    result.current.onOpenAutoFocus(autoFocusEvent());
    invoker.blur();
    invoker.addEventListener("focus", () => handedTo.focus());
    result.current.onCloseAutoFocus(closing);

    expect(handedTo).toHaveFocus();
    expect(closing.defaultPrevented).toBe(true);
  });

  it("開いたときの要素が focus を手放したら、開いた時点で focus できた最も近い祖先へ戻す", () => {
    const { invoker, region } = mountInvoker();
    const inside = document.createElement("button");
    document.body.append(inside);
    const { result } = renderHook(() => useFocusReturn({}));

    result.current.onOpenAutoFocus(autoFocusEvent());
    inside.focus();
    invoker.addEventListener("focus", () => invoker.blur());
    result.current.onCloseAutoFocus(autoFocusEvent());

    expect(region).toHaveFocus();
  });

  it("閉じる前から focus が開いたときの要素にあっても、既定の戻し先を止める", () => {
    const { invoker } = mountInvoker();
    const { result } = renderHook(() => useFocusReturn({}));
    const closing = autoFocusEvent();

    result.current.onOpenAutoFocus(autoFocusEvent());
    result.current.onCloseAutoFocus(closing);

    expect(invoker).toHaveFocus();
    expect(closing.defaultPrevented).toBe(true);
  });

  it("開いたときの要素も祖先も消えていたら、既定の戻し先に任せる", () => {
    const { region } = mountInvoker();
    const { result } = renderHook(() => useFocusReturn({}));
    const closing = autoFocusEvent();

    result.current.onOpenAutoFocus(autoFocusEvent());
    region.remove();
    result.current.onCloseAutoFocus(closing);

    expect(closing.defaultPrevented).toBe(false);
  });

  it("開いたときの要素と最も近い祖先が一緒に消えたら、残っている外側の祖先へ戻す", () => {
    const { region } = mountInvoker();
    const outer = mountOuter(region);
    const { result } = renderHook(() => useFocusReturn({}));
    const closing = autoFocusEvent();

    result.current.onOpenAutoFocus(autoFocusEvent());
    region.remove();
    result.current.onCloseAutoFocus(closing);

    expect(outer).toHaveFocus();
    expect(closing.defaultPrevented).toBe(true);
  });

  it("最も近い祖先だけが受けられなければ、残っている祖先のうち近いほうへ戻す", () => {
    const { invoker, region } = mountInvoker();
    const middle = mountOuter(region);
    mountOuter(middle);
    const { result } = renderHook(() => useFocusReturn({}));

    result.current.onOpenAutoFocus(autoFocusEvent());
    invoker.remove();
    region.removeAttribute("tabindex");
    result.current.onCloseAutoFocus(autoFocusEvent());

    expect(middle).toHaveFocus();
  });

  it("内側の 2 つの祖先が消えたら、その外側の祖先へ戻す", () => {
    const { region } = mountInvoker();
    const middle = mountOuter(region);
    const outer = mountOuter(middle);
    const { result } = renderHook(() => useFocusReturn({}));

    result.current.onOpenAutoFocus(autoFocusEvent());
    middle.remove();
    result.current.onCloseAutoFocus(autoFocusEvent());

    expect(outer).toHaveFocus();
  });

  it("開いたときの要素だけが消えたら、focus がほかの要素にあっても、最も近い祖先へ戻す", () => {
    const { invoker, region } = mountInvoker();
    const elsewhere = document.createElement("button");
    document.body.append(elsewhere);
    const { result } = renderHook(() => useFocusReturn({}));
    const closing = autoFocusEvent();

    result.current.onOpenAutoFocus(autoFocusEvent());
    invoker.remove();
    elsewhere.focus();
    result.current.onCloseAutoFocus(closing);

    expect(region).toHaveFocus();
    expect(closing.defaultPrevented).toBe(true);
  });

  it("最も近い祖先が残っていれば、外側にも祖先があっても、最も近い祖先へ戻す", () => {
    const { invoker, region } = mountInvoker();
    mountOuter(region);
    const { result } = renderHook(() => useFocusReturn({}));

    result.current.onOpenAutoFocus(autoFocusEvent());
    invoker.remove();
    result.current.onCloseAutoFocus(autoFocusEvent());

    expect(region).toHaveFocus();
  });

  it("最も近い祖先まで消え、focus がほかの要素へ移っていたら、外側の祖先へ動かさない", () => {
    const { region } = mountInvoker();
    mountOuter(region);
    const elsewhere = document.createElement("button");
    document.body.append(elsewhere);
    const { result } = renderHook(() => useFocusReturn({}));

    result.current.onOpenAutoFocus(autoFocusEvent());
    region.remove();
    elsewhere.focus();
    result.current.onCloseAutoFocus(autoFocusEvent());

    expect(elsewhere).toHaveFocus();
  });

  it("開いたときの要素が消え、focus を受けられる祖先も無かったら、既定の戻し先に任せる", () => {
    const parent = document.createElement("div");
    const invoker = document.createElement("button");

    parent.append(invoker);
    document.body.append(parent);
    invoker.focus();
    const { result } = renderHook(() => useFocusReturn({}));
    const closing = autoFocusEvent();

    result.current.onOpenAutoFocus(autoFocusEvent());
    invoker.remove();
    result.current.onCloseAutoFocus(closing);

    expect(closing.defaultPrevented).toBe(false);
    expect(document.body).toHaveFocus();
  });

  it("開いたときに focus が body にあったら、既定の戻し先に任せる", () => {
    const { result } = renderHook(() => useFocusReturn({}));
    const closing = autoFocusEvent();

    result.current.onOpenAutoFocus(autoFocusEvent());
    result.current.onCloseAutoFocus(closing);

    expect(closing.defaultPrevented).toBe(false);
  });

  it("呼び出し側の handler へ、同じ event を渡して呼ぶ", () => {
    mountInvoker();
    const onOpenAutoFocus = vi.fn();
    const onCloseAutoFocus = vi.fn();
    const { result } = renderHook(() => useFocusReturn({ onCloseAutoFocus, onOpenAutoFocus }));
    const opening = autoFocusEvent();
    const closing = autoFocusEvent();

    result.current.onOpenAutoFocus(opening);
    result.current.onCloseAutoFocus(closing);

    expect(onOpenAutoFocus).toHaveBeenCalledWith(opening);
    expect(onCloseAutoFocus).toHaveBeenCalledWith(closing);
  });

  it("呼び出し側の onCloseAutoFocus が既定を止めたら、focus を動かさない", () => {
    const { invoker } = mountInvoker();
    const elsewhere = document.createElement("button");
    document.body.append(elsewhere);
    const { result } = renderHook(() =>
      useFocusReturn({
        onCloseAutoFocus: (event) => {
          event.preventDefault();
          elsewhere.focus();
        },
      }),
    );

    result.current.onOpenAutoFocus(autoFocusEvent());
    result.current.onCloseAutoFocus(autoFocusEvent());

    expect(elsewhere).toHaveFocus();
    expect(invoker).not.toHaveFocus();
  });

  it("一度戻したら記録を捨て、次に開くまで focus を動かさない", () => {
    const { invoker } = mountInvoker();
    const { result } = renderHook(() => useFocusReturn({}));
    const second = autoFocusEvent();

    result.current.onOpenAutoFocus(autoFocusEvent());
    result.current.onCloseAutoFocus(autoFocusEvent());
    invoker.blur();
    result.current.onCloseAutoFocus(second);

    expect(second.defaultPrevented).toBe(false);
    expect(invoker).not.toHaveFocus();
  });

  // ----- 人ごとの中身を隠している間 -----
  it("隠れている間に閉じたら、見えた後に、開いたときの要素へ戻す", () => {
    const { invoker } = mountInvoker();
    const { hide, show, wrapper } = hideableArea();
    const { result } = renderHook(() => useFocusReturn({}), { wrapper });
    result.current.onOpenAutoFocus(autoFocusEvent());
    invoker.blur();
    hide();
    result.current.onCloseAutoFocus(autoFocusEvent());
    expect(document.body).toHaveFocus();

    show();

    expect(invoker).toHaveFocus();
  });

  it("隠れている間に閉じ、見えたときに focus がほかの要素にあれば、奪わない", () => {
    const { invoker } = mountInvoker();
    const elsewhere = document.createElement("button");
    document.body.append(elsewhere);
    const { hide, show, wrapper } = hideableArea();
    const { result } = renderHook(() => useFocusReturn({}), { wrapper });
    result.current.onOpenAutoFocus(autoFocusEvent());
    invoker.blur();
    hide();
    result.current.onCloseAutoFocus(autoFocusEvent());
    elsewhere.focus();

    show();

    expect(elsewhere).toHaveFocus();
  });

  it("隠れている間に開いたら、隠れる前に focus があった要素を、戻し先にする", () => {
    const { invoker } = mountInvoker();
    const { hide, show, wrapper } = hideableArea();
    const { result } = renderHook(() => useFocusReturn({}), { wrapper });
    hide();
    result.current.onOpenAutoFocus(autoFocusEvent());
    show();
    invoker.blur();

    result.current.onCloseAutoFocus(autoFocusEvent());

    expect(invoker).toHaveFocus();
  });

  /** 隠れている間に面を開く。面の中には、focus を受けられる操作が 1 つある。 */
  function openWhileHidden(onOpenAutoFocus?: (event: Event) => void) {
    mountInvoker();
    const { hide, show, wrapper } = hideableArea();
    const { result } = renderHook(() => useFocusReturn({ onOpenAutoFocus }), { wrapper });
    const surface = document.createElement("div");
    surface.tabIndex = -1;
    const action = surface.appendChild(document.createElement("button"));
    document.body.append(surface);
    hide();
    surface.addEventListener("autofocus", result.current.onOpenAutoFocus);
    surface.dispatchEvent(autoFocusEvent());
    expect(document.body).toHaveFocus();

    return { action, show, surface };
  }

  it("隠れている間に開いたら、見えた後に、面へ focus を移す", () => {
    const { show, surface } = openWhileHidden();

    show();

    expect(surface).toHaveFocus();
  });

  it("隠れている間に開き、見えたときに focus が面の中にあれば、動かさない", () => {
    const { action, show } = openWhileHidden();
    action.focus();

    show();

    expect(action).toHaveFocus();
  });

  it("隠れている間に開いても、呼び出し側が既定を止めたら、面へ移さない", () => {
    const { show, surface } = openWhileHidden((event) => event.preventDefault());

    show();

    expect(surface).not.toHaveFocus();
  });
});
