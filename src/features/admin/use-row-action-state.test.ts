// @vitest-environment jsdom

import { act, renderHook } from "@testing-library/react";
import { startTransition } from "react";
import { describe, expect, it, vi } from "vitest";
import { createRefusalRegion, REFUSED_FOR_VIEWER } from "@/components/personal-content.fixture";

import { ErrorKind } from "@/errors/error-kind";
import {
  type ActionState,
  failedActionState,
  idleActionState,
  succeededActionState,
} from "@/model/action-state";

import { type RowActionReading, useRowActionState } from "./use-row-action-state";

type State = ActionState<{ readonly name: string }>;

const IDLE: State = idleActionState();

function failure(kind: ErrorKind | undefined): State {
  return failedActionState({ formError: "送れません", kind });
}

function formWith(entries: Record<string, string>): FormData {
  const formData = new FormData();

  for (const [name, value] of Object.entries(entries)) formData.set(name, value);

  return formData;
}

function renderRowAction(
  action: (state: State, formData: FormData) => Promise<State>,
  reading: Omit<RowActionReading, "row"> = {},
) {
  return renderHook(() => useRowActionState<State>(action, IDLE, { row: "rowId", ...reading }));
}

async function send(dispatch: (formData: FormData) => void, formData: FormData) {
  await act(async () => {
    startTransition(() => dispatch(formData));
  });
}

describe("useRowActionState", () => {
  it.each<{ title: string; results: readonly State[]; times: number }>([
    { title: "断られた 1 件", results: [REFUSED_FOR_VIEWER], times: 1 },
    {
      title: "断られた後の、ほかの理由の失敗",
      results: [REFUSED_FOR_VIEWER, failure(ErrorKind.UNAVAILABLE)],
      times: 1,
    },
    {
      title: "ほかの理由の失敗の後に断られた物",
      results: [failure(ErrorKind.UNAVAILABLE), REFUSED_FOR_VIEWER],
      times: 1,
    },
    { title: "断られた 2 件", results: [REFUSED_FOR_VIEWER, REFUSED_FOR_VIEWER], times: 2 },
    { title: "ほかの理由の失敗", results: [failure(ErrorKind.UNAVAILABLE)], times: 0 },
  ])(
    "続けて送った結果がまとめて届いても、ログインの理由で断られた数だけ確かめさせる: $title",
    async ({ results, times }) => {
      const { wrapper, countRefusals } = createRefusalRegion();
      const answers = [...results];
      const { result } = renderHook(
        () =>
          useRowActionState<State>(() => Promise.resolve(answers.shift() ?? IDLE), IDLE, {
            row: "rowId",
          }),
        { wrapper },
      );

      await act(async () => {
        startTransition(() => {
          for (const index of results.keys())
            result.current[1](formWith({ rowId: `row-${index}` }));
        });
      });

      expect(result.current[0][0].result).toBe(results.at(-1));
      expect(countRefusals()).toBe(times);
    },
  );

  // ----- 正常系 -----
  it("まだ何も送っていなければ、どの行にも答えていない初めの結果を持つ", () => {
    const { result } = renderRowAction(() => Promise.resolve(IDLE));

    expect(result.current[0][0]).toMatchObject({ row: null, result: IDLE, outcomeOpen: false });
  });

  it("送った form が載せていた行とともに、操作の結果を持つ", async () => {
    const succeeded = succeededActionState({ name: "山田" });
    const { result } = renderRowAction(() => Promise.resolve(succeeded));

    await send(result.current[1], formWith({ rowId: "row-1" }));

    expect(result.current[0][0]).toMatchObject({
      row: "row-1",
      result: succeeded,
      outcomeOpen: false,
    });
  });

  it("操作には、送った form と直前の結果をそのまま渡す", async () => {
    const action = vi.fn((_state: State, _formData: FormData) => Promise.resolve(IDLE));
    const formData = formWith({ rowId: "row-1", note: "理由" });
    const { result } = renderRowAction(action);

    await send(result.current[1], formData);

    expect(action).toHaveBeenCalledWith(IDLE, formData);
  });

  it("続けて送ると、それぞれの結果が送った行に答える", async () => {
    const results = [failedActionState<{ readonly name: string }>({}), IDLE];
    const action = vi.fn(() => Promise.resolve(results.shift() ?? IDLE));
    const { result } = renderRowAction(action);

    await send(result.current[1], formWith({ rowId: "row-1" }));

    expect(result.current[0][0].row).toBe("row-1");

    await send(result.current[1], formWith({ rowId: "row-2" }));

    expect(result.current[0][0].row).toBe("row-2");
  });

  // ----- 異常系 -----
  it.each([
    { name: "成立", next: succeededActionState({ name: "山田" }), open: false },
    { name: "結果の定まった拒否", next: failure(ErrorKind.CONFLICT), open: false },
    { name: "権限の不足による拒否", next: failure(ErrorKind.PERMISSION_DENIED), open: true },
    { name: "分類の無い失敗", next: failure(undefined), open: true },
  ])(
    "結果の分からない送信の後の送り直しが$nameなら、結果が残っているかは $open",
    async ({ next, open }) => {
      const results = [failure(ErrorKind.UNAVAILABLE), next];
      const { result } = renderRowAction(() => Promise.resolve(results.shift() ?? IDLE));

      await send(result.current[1], formWith({ rowId: "row-1" }));
      expect(result.current[0][0].outcomeOpen).toBe(true);

      await send(result.current[1], formWith({ rowId: "row-1" }));
      expect(result.current[0][0].outcomeOpen).toBe(open);
    },
  );

  it("初回が権限の不足で断られたら、結果の分からない送信は残らない", async () => {
    const { result } = renderRowAction(() => Promise.resolve(failure(ErrorKind.PERMISSION_DENIED)));

    await send(result.current[1], formWith({ rowId: "row-1" }));

    expect(result.current[0][0].outcomeOpen).toBe(false);
  });

  it("続けて送った 2 回の結果がまとめて届いても、結果の分からない送信を見落とさない", async () => {
    const results = [failure(ErrorKind.UNAVAILABLE), failure(ErrorKind.PERMISSION_DENIED)];
    const { result } = renderRowAction(() => Promise.resolve(results.shift() ?? IDLE));

    await act(async () => {
      startTransition(() => {
        result.current[1](formWith({ rowId: "row-1" }));
        result.current[1](formWith({ rowId: "row-1" }));
      });
    });

    expect(result.current[0][0]).toMatchObject({
      result: failure(ErrorKind.PERMISSION_DENIED),
      outcomeOpen: true,
    });
  });

  it("別の行の結果が分からなくても、答えた行の結果には数えない", async () => {
    const results = [failure(ErrorKind.UNAVAILABLE), failure(ErrorKind.PERMISSION_DENIED)];
    const { result } = renderRowAction(() => Promise.resolve(results.shift() ?? IDLE));

    await send(result.current[1], formWith({ rowId: "row-1" }));
    await send(result.current[1], formWith({ rowId: "row-2" }));

    expect(result.current[0][0].outcomeOpen).toBe(false);
  });

  it("行の識別子が form に無ければ、どの行にも答えていない結果として持つ", async () => {
    const { result } = renderRowAction(() => Promise.resolve(IDLE));

    await send(result.current[1], formWith({}));

    expect(result.current[0][0].row).toBeNull();
  });

  // ----- 結果の並び -----
  it("失敗は、別の行の結果が届いても、新しい順の下に残す", async () => {
    const results = [failure(ErrorKind.UNAVAILABLE), failure(ErrorKind.PERMISSION_DENIED)];
    const { result } = renderRowAction(() => Promise.resolve(results.shift() ?? IDLE));

    await send(result.current[1], formWith({ rowId: "row-1" }));
    await send(result.current[1], formWith({ rowId: "row-2" }));

    expect(result.current[0].map(({ order, row }) => ({ order, row }))).toEqual([
      { order: 2, row: "row-2" },
      { order: 1, row: "row-1" },
    ]);
  });

  it("同じ行の次の結果が届いたら、前の失敗を外し、ほかの行の失敗は残す", async () => {
    const results = [
      failure(ErrorKind.UNAVAILABLE),
      failure(ErrorKind.PERMISSION_DENIED),
      succeededActionState({ name: "山田" }),
    ];
    const { result } = renderRowAction(() => Promise.resolve(results.shift() ?? IDLE));

    await send(result.current[1], formWith({ rowId: "row-1" }));
    await send(result.current[1], formWith({ rowId: "row-2" }));
    await send(result.current[1], formWith({ rowId: "row-1" }));

    expect(result.current[0].map(({ result: { status }, row }) => ({ row, status }))).toEqual([
      { row: "row-1", status: "success" },
      { row: "row-2", status: "error" },
    ]);
  });

  it("成立も、別の行の結果が届いても残し、同じ行の次の結果が届いたら入れ替える", async () => {
    const succeeded = succeededActionState({ name: "山田" });
    const results = [succeeded, succeeded, failure(ErrorKind.UNAVAILABLE)];
    const { result } = renderRowAction(() => Promise.resolve(results.shift() ?? IDLE));
    const kept = () => result.current[0].map(({ result: { status }, row }) => ({ row, status }));

    await send(result.current[1], formWith({ rowId: "row-1" }));
    await send(result.current[1], formWith({ rowId: "row-2" }));
    expect(kept()).toEqual([
      { row: "row-2", status: "success" },
      { row: "row-1", status: "success" },
    ]);

    await send(result.current[1], formWith({ rowId: "row-1" }));
    expect(kept()).toEqual([
      { row: "row-1", status: "error" },
      { row: "row-2", status: "success" },
    ]);
  });

  it("続けて送った 2 行の結果がまとめて届いても、どちらも残す", async () => {
    const results = [failure(ErrorKind.CONFLICT), succeededActionState({ name: "佐藤" })];
    const { result } = renderRowAction(() => Promise.resolve(results.shift() ?? IDLE));

    await act(async () => {
      startTransition(() => {
        result.current[1](formWith({ rowId: "row-1" }));
        result.current[1](formWith({ rowId: "row-2" }));
      });
    });

    expect(result.current[0].map(({ result: { status }, row }) => ({ row, status }))).toEqual([
      { row: "row-2", status: "success" },
      { row: "row-1", status: "error" },
    ]);
  });

  it("同じ行の成立と失敗がまとめて届いても、成立した番号を残す", async () => {
    const results = [succeededActionState({ name: "山田" }), failure(ErrorKind.UNAVAILABLE)];
    const { result } = renderRowAction(() => Promise.resolve(results.shift() ?? IDLE));

    await act(async () => {
      startTransition(() => {
        result.current[1](formWith({ rowId: "row-1" }));
        result.current[1](formWith({ rowId: "row-1" }));
      });
    });

    expect(result.current[0]).toEqual([
      expect.objectContaining({ order: 2, row: "row-1", settledOrder: 1 }),
    ]);
  });

  it("前の送信の成否を教えない拒否と、別の行の成立では、成否が定まった番号を進めない", async () => {
    const results = [succeededActionState({ name: "山田" }), failure(ErrorKind.PERMISSION_DENIED)];
    const { result } = renderRowAction(() => Promise.resolve(results.shift() ?? IDLE));

    await send(result.current[1], formWith({ rowId: "row-1" }));
    await send(result.current[1], formWith({ rowId: "row-2" }));

    expect(result.current[0].map(({ row, settledOrder }) => ({ row, settledOrder }))).toEqual([
      { row: "row-2", settledOrder: 0 },
      { row: "row-1", settledOrder: 1 },
    ]);
  });

  it("行の分からない失敗は、次の結果が届いたら残さない", async () => {
    const results = [failure(undefined), failure(ErrorKind.UNAVAILABLE)];
    const { result } = renderRowAction(() => Promise.resolve(results.shift() ?? IDLE));

    await send(result.current[1], formWith({}));
    await send(result.current[1], formWith({ rowId: "row-2" }));

    expect(result.current[0].map(({ row }) => row)).toEqual(["row-2"]);
  });

  // ----- 読み方 -----
  it("呼び名の field を渡すと、送った form の呼び名を持つ。渡さなければ持たない", async () => {
    const formData = formWith({ rowId: "row-1", rowName: "SPRING2026" });
    const named = renderRowAction(() => Promise.resolve(IDLE), { label: "rowName" }).result;
    const unnamed = renderRowAction(() => Promise.resolve(IDLE)).result;

    await send(named.current[1], formData);
    await send(unnamed.current[1], formData);

    expect(named.current[0][0].label).toBe("SPRING2026");
    expect(unnamed.current[0][0].label).toBeNull();
  });

  it("送り直しへの競合を処理中と読む宣言なら、その競合の後も結果は分からないまま", async () => {
    const results = [
      failure(ErrorKind.UNAVAILABLE),
      failure(ErrorKind.CONFLICT),
      failure(ErrorKind.CONFLICT),
    ];
    const { result } = renderRowAction(() => Promise.resolve(results.shift() ?? IDLE), {
      conflict: "in-progress-on-resend",
    });

    await send(result.current[1], formWith({ rowId: "row-1" }));
    await send(result.current[1], formWith({ rowId: "row-2" }));
    expect(result.current[0][0]).toMatchObject({ outcomeOpen: false, row: "row-2" });

    await send(result.current[1], formWith({ rowId: "row-1" }));
    expect(result.current[0][0]).toMatchObject({ outcomeOpen: true, row: "row-1" });
  });
});
