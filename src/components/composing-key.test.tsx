// @vitest-environment jsdom

import { fireEvent, render, screen } from "@testing-library/react";
import { type KeyboardEvent, useCallback } from "react";
import { describe, expect, it, vi } from "vitest";

import { isComposingKey } from "./composing-key";

function Probe({ onJudge }: { onJudge: (composing: boolean) => void }) {
  const handleKeyDown = useCallback(
    (event: KeyboardEvent) => onJudge(isComposingKey(event)),
    [onJudge],
  );

  return <input onKeyDown={handleKeyDown} type="text" />;
}

/** キーを 1 度押し、変換中と判定したかを返す。 */
function judge(init: KeyboardEventInit): unknown {
  const onJudge = vi.fn();
  render(<Probe onJudge={onJudge} />);

  fireEvent.keyDown(screen.getByRole("textbox"), init);

  return onJudge.mock.calls[0]?.[0];
}

describe("isComposingKey", () => {
  // ----- 正常系 -----
  it("変換中と名乗るキーを、変換中とする", () => {
    expect(judge({ key: "Enter", keyCode: 13, isComposing: true })).toBe(true);
  });

  it("変換中と名乗らなくても、IME が処理したキーなら変換中とする", () => {
    expect(judge({ key: "Enter", keyCode: 229, isComposing: false })).toBe(true);
  });

  it("どちらでもないキーを、変換中としない", () => {
    expect(judge({ key: "Enter", keyCode: 13, isComposing: false })).toBe(false);
  });
});
