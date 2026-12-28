// @vitest-environment jsdom

import { act, renderHook } from "@testing-library/react";
import { startTransition, useActionState } from "react";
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

  const submit = (formData: FormData) => startTransition(() => view.result.current[0](formData));

  return { ...view, send, sent, submit };
}

describe("usePurchaseSubmission", () => {
  it("同じ注文を続けて送っても、1 回目だけを送る", () => {
    const { sent, submit } = renderSubmission();

    act(() => {
      submit(formDataOf("A"));
      submit(formDataOf("A"));
    });

    expect(sent).toEqual([["A"]]);
  });

  it("別の注文は、応答を待たずに送る", () => {
    const { rerender, sent, submit } = renderSubmission();

    act(() => submit(formDataOf("A")));
    rerender({ pending: true });
    act(() => submit(formDataOf("B")));

    expect(sent).toEqual([["A"], ["B"]]);
  });

  it("まとめて送る中から、送信中の注文だけを除く", () => {
    const { sent, submit } = renderSubmission();

    act(() => {
      submit(formDataOf("B"));
      submit(formDataOf("A", "B", "C"));
    });

    expect(sent).toEqual([["B"], ["A", "C"]]);
  });

  it("まとめて送った後の 1 件と、2 回目のまとめては送らない", () => {
    const { sent, submit } = renderSubmission();

    act(() => {
      submit(formDataOf("A", "B"));
      submit(formDataOf("B"));
      submit(formDataOf("A", "B"));
    });

    expect(sent).toEqual([["A", "B"]]);
  });

  it("まとめて送った注文は、送信中になった後も送らず、応答がそろえばどれも送れる", () => {
    const { rerender, sent, submit } = renderSubmission();

    act(() => submit(formDataOf("A", "B")));
    rerender({ pending: true });
    act(() => submit(formDataOf("B")));

    expect(sent).toEqual([["A", "B"]]);

    rerender({ pending: false });
    act(() => submit(formDataOf("A")));
    act(() => submit(formDataOf("B")));

    expect(sent).toEqual([["A", "B"], ["A"], ["B"]]);
  });

  it("最後の応答が返るまで、先に応答が返った注文も送信中のままにして送らない", async () => {
    const held = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
    const answer = vi.fn((call: number) => held[call]?.promise);
    let calls = 0;
    const { result } = renderHook(() => {
      const [, dispatch, pending] = useActionState(() => answer(calls++), undefined);

      return usePurchaseSubmission(dispatch, pending);
    });
    const press = (code: string) =>
      act(async () => startTransition(() => result.current[0](formDataOf(code))));

    await press("A");
    await press("B");
    await act(async () => held[0]?.resolve());
    const afterFirst = result.current[1];
    await press("A");
    await act(async () => held[1]?.resolve());

    expect(afterFirst).toEqual(["A", "B"]);
    expect(answer).toHaveBeenCalledTimes(2);
    expect(result.current[1]).toEqual([]);
  });

  it("送信中の注文を除くときも除かないときも、ほかの項目はそのまま渡す", () => {
    const { send, sent, submit } = renderSubmission();
    const single = formDataOf("A");
    const bulk = formDataOf("A", "B");
    single.append("note", "1 件");
    bulk.append("note", "まとめて");

    act(() => {
      submit(single);
      submit(bulk);
    });

    expect(sent).toEqual([["A"], ["B"]]);
    expect(send.mock.calls.map(([formData]) => formData.get("note"))).toEqual(["1 件", "まとめて"]);
  });
});
