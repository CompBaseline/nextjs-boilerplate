// @vitest-environment jsdom

import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { useSubmissionRecord } = vi.hoisted(() => ({ useSubmissionRecord: vi.fn() }));

vi.mock("@/components/use-recorded-submission", () => ({ useSubmissionRecord }));

import { useReleasedConfirmation } from "./use-released-confirmation";

type Step = { readonly isOpen: boolean; readonly isPending: boolean; readonly released: string[] };

function renderReleased(first: Step) {
  const close = vi.fn();
  const dismissResult = vi.fn();

  useSubmissionRecord.mockImplementation(() => ({
    isPending: first.isPending,
    releasedRefs: first.released,
  }));

  const { rerender } = renderHook(
    ({ isOpen }) => useReleasedConfirmation({ close, dismissResult, isOpen }),
    { initialProps: { isOpen: first.isOpen } },
  );

  return {
    close,
    dismissResult,
    step: ({ isOpen, isPending, released }: Step) => {
      useSubmissionRecord.mockImplementation(() => ({ isPending, releasedRefs: released }));
      rerender({ isOpen });
    },
  };
}

const NONE: string[] = [];
const RELEASED = ["ref-1"];

beforeEach(() => {
  useSubmissionRecord.mockReset();
});

describe("useReleasedConfirmation", () => {
  it("確かめ始めたときに開いていた確認を、返事が届いたら閉じ、前の結果を下げる", () => {
    const { close, dismissResult, step } = renderReleased({
      isOpen: true,
      isPending: false,
      released: NONE,
    });

    step({ isOpen: true, isPending: true, released: NONE });
    expect(close).not.toHaveBeenCalled();

    step({ isOpen: true, isPending: true, released: RELEASED });

    expect(close).toHaveBeenCalledTimes(1);
    expect(dismissResult).toHaveBeenCalledTimes(1);
  });

  it("確かめている間に閉じて開き直した確認は、返事が届いても閉じない", () => {
    const { close, dismissResult, step } = renderReleased({
      isOpen: true,
      isPending: false,
      released: NONE,
    });

    step({ isOpen: true, isPending: true, released: NONE });
    step({ isOpen: false, isPending: true, released: NONE });
    step({ isOpen: true, isPending: true, released: NONE });
    step({ isOpen: true, isPending: true, released: RELEASED });

    expect(close).not.toHaveBeenCalled();
    expect(dismissResult).toHaveBeenCalledTimes(1);
  });

  it("確かめ始めた後に開いた確認は、返事が届いても閉じない", () => {
    const { close, step } = renderReleased({ isOpen: false, isPending: false, released: NONE });

    step({ isOpen: false, isPending: true, released: NONE });
    step({ isOpen: true, isPending: true, released: NONE });
    step({ isOpen: true, isPending: true, released: RELEASED });

    expect(close).not.toHaveBeenCalled();
  });

  it("確かめが返事なしに終わった後の、別の操作の返事では、次の確かめまで閉じない", () => {
    const { close, step } = renderReleased({ isOpen: true, isPending: false, released: NONE });

    step({ isOpen: true, isPending: true, released: NONE });
    step({ isOpen: true, isPending: false, released: NONE });
    step({ isOpen: true, isPending: false, released: RELEASED });

    expect(close).not.toHaveBeenCalled();
  });
});
