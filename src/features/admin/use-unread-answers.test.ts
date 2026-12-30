// @vitest-environment jsdom

import { renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import type { RowActionAnswer } from "./use-row-action-state";
import { useUnreadAnswers } from "./use-unread-answers";

type Answers = readonly [RowActionAnswer<string>, ...RowActionAnswer<string>[]];

function answer(order: number): RowActionAnswer<string> {
  return {
    label: null,
    order,
    outcomeOpen: false,
    result: `結果 ${order}`,
    row: `row-${order}`,
    settledOrder: 0,
  };
}

function renderUnread(answers: Answers) {
  return renderHook(
    (props: { answers: Answers; place: string }) => useUnreadAnswers(props.answers, props.place),
    { initialProps: { answers, place: "1" } },
  );
}

const FIRST: Answers = [answer(1)];
const SECOND: Answers = [answer(2), answer(1)];

describe("useUnreadAnswers", () => {
  it("まだ何も送っていないときの初めの結果は、出す結果に数えない", () => {
    expect(renderUnread([answer(0)]).result.current).toEqual([]);
  });

  it("同じ場所にいるあいだは、届いた結果を新しい順にすべて出す", () => {
    const { rerender, result } = renderUnread([answer(0)]);

    rerender({ answers: FIRST, place: "1" });
    rerender({ answers: SECOND, place: "1" });

    expect(result.current).toEqual(SECOND);
  });

  it("場所が変わったら、前の場所で見えていた結果を下げる", () => {
    const { rerender, result } = renderUnread([answer(0)]);

    rerender({ answers: FIRST, place: "1" });
    rerender({ answers: FIRST, place: "2" });

    expect(result.current).toEqual([]);
  });

  it("移った後に届いた結果は、下げた結果を戻さずに、それだけを出す", () => {
    const { rerender, result } = renderUnread([answer(0)]);

    rerender({ answers: FIRST, place: "1" });
    rerender({ answers: FIRST, place: "2" });
    rerender({ answers: SECOND, place: "2" });

    expect(result.current).toEqual([SECOND[0]]);
  });

  it("移るのと同時に届いた結果は、まだ見られていないので出す", () => {
    const { rerender, result } = renderUnread([answer(0)]);

    rerender({ answers: FIRST, place: "2" });

    expect(result.current).toEqual(FIRST);
  });

  it("移った先で見えた結果も、もう一度移ると下げる", () => {
    const { rerender, result } = renderUnread([answer(0)]);

    rerender({ answers: [answer(0)], place: "2" });
    rerender({ answers: FIRST, place: "2" });
    expect(result.current).toEqual(FIRST);

    rerender({ answers: FIRST, place: "1" });

    expect(result.current).toEqual([]);
  });
});
