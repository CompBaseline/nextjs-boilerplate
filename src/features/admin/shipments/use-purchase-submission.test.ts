// @vitest-environment jsdom

import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { SHIPMENT_FORM_NAMES } from "./form-names";
import { usePurchaseSubmission } from "./use-purchase-submission";

function formDataOf(...codes: string[]): FormData {
  const formData = new FormData();

  for (const code of codes) {
    formData.append(SHIPMENT_FORM_NAMES.purchaseCode, code);
  }

  return formData;
}

function renderSubmission() {
  const sent: FormDataEntryValue[][] = [];
  const send = vi.fn((formData: FormData) => {
    sent.push(formData.getAll(SHIPMENT_FORM_NAMES.purchaseCode));
  });
  const view = renderHook(({ pending }) => usePurchaseSubmission(send, pending), {
    initialProps: { pending: false },
  });

  return { ...view, send, sent };
}

describe("usePurchaseSubmission", () => {
  it("同じ注文を続けて送っても、1 回目だけを送る", () => {
    const { result, sent } = renderSubmission();

    act(() => {
      result.current(formDataOf("A"));
      result.current(formDataOf("A"));
    });

    expect(sent).toEqual([["A"]]);
  });

  it("別の注文は、応答を待たずに送る", () => {
    const { rerender, result, sent } = renderSubmission();

    act(() => result.current(formDataOf("A")));
    rerender({ pending: true });
    act(() => result.current(formDataOf("B")));

    expect(sent).toEqual([["A"], ["B"]]);
  });

  it("まとめて送る中から、送信中の注文だけを除く", () => {
    const { result, sent } = renderSubmission();

    act(() => {
      result.current(formDataOf("B"));
      result.current(formDataOf("A", "B", "C"));
    });

    expect(sent).toEqual([["B"], ["A", "C"]]);
  });

  it("まとめて送った後の 1 件と、2 回目のまとめては送らない", () => {
    const { result, sent } = renderSubmission();

    act(() => {
      result.current(formDataOf("A", "B"));
      result.current(formDataOf("B"));
      result.current(formDataOf("A", "B"));
    });

    expect(sent).toEqual([["A", "B"]]);
  });

  it("応答がそろった後は、同じ注文をもう一度送れる", () => {
    const { rerender, result, sent } = renderSubmission();

    act(() => result.current(formDataOf("A")));
    rerender({ pending: true });
    act(() => result.current(formDataOf("A")));
    rerender({ pending: false });
    act(() => result.current(formDataOf("A")));

    expect(sent).toEqual([["A"], ["A"]]);
  });

  it("注文のほかの項目は、そのまま渡す", () => {
    const { result, send } = renderSubmission();
    const formData = formDataOf("A");
    formData.append("note", "メモ");

    act(() => result.current(formData));

    expect(send.mock.calls[0]?.[0].get("note")).toBe("メモ");
  });
});
