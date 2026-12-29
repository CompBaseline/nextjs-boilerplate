// @vitest-environment jsdom

import { act, renderHook } from "@testing-library/react";
import { startTransition } from "react";
import { describe, expect, it } from "vitest";

import type { HeldFill } from "./held-desk";
import { useHeldText } from "./use-held-text";

const RESTORED: HeldFill = { content: [["body", "前に送った文"]] };
const EMPTIED: HeldFill = { content: null };

function renderText(fill: HeldFill | null) {
  return renderHook((props) => useHeldText(props.fill, "body"), { initialProps: { fill } });
}

describe("useHeldText", () => {
  // ----- 正常系 -----
  it("画面に入れる中身が無ければ、空で始まる", () => {
    expect(renderText(null).result.current.text).toBe("");
  });

  it("画面に入れる中身があれば、その欄の文を見せる", () => {
    expect(renderText(RESTORED).result.current.text).toBe("前に送った文");
  });

  it("打った文を見せる", () => {
    const { result } = renderText(null);

    act(() => result.current.keep("打った文"));

    expect(result.current.text).toBe("打った文");
  });

  it("空に消した文も、打った文として残す", () => {
    const { result } = renderText(RESTORED);

    act(() => result.current.keep(""));

    expect(result.current.text).toBe("");
  });

  it("新しい中身が入ったら、打った文より優先する", () => {
    const { result, rerender } = renderText(null);
    act(() => result.current.keep("打った文"));

    rerender({ fill: RESTORED });

    expect(result.current.text).toBe("前に送った文");
  });

  it("送る文は、送り終わる前から見せ、終わった後も残す", async () => {
    const { result } = renderText(null);
    let finish: () => void = () => undefined;
    const sending = new Promise<void>((resolve) => {
      finish = resolve;
    });

    act(() => {
      startTransition(async () => {
        result.current.keepSent("送る文");
        await sending;
      });
    });

    expect(result.current.text).toBe("送る文");

    await act(async () => {
      finish();
      await sending;
    });

    expect(result.current.text).toBe("送る文");
  });

  it("送っているあいだに欄が空にされたら、送った文を戻さない", async () => {
    const { result, rerender } = renderText(null);

    await act(async () => {
      startTransition(() => result.current.keepSent("送る文"));
    });
    rerender({ fill: EMPTIED });

    expect(result.current.text).toBe("");
  });
});
