// @vitest-environment jsdom

import { act, renderHook } from "@testing-library/react";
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

/** 一覧が表示された場所で、描き始める。 */
function renderListed(answers: Answers) {
  const rendered = renderUnread(answers);
  act(() => {
    rendered.result.current[1]();
  });

  return rendered;
}

describe("useUnreadAnswers", () => {
  it("まだ何も送っていないときの初めの結果は、出す結果に数えない", () => {
    expect(renderUnread([answer(0)]).result.current[0]).toEqual([]);
  });

  it("同じ場所にいるあいだは、届いた結果を新しい順にすべて出す", () => {
    const { rerender, result } = renderUnread([answer(0)]);

    rerender({ answers: FIRST, place: "1" });
    rerender({ answers: SECOND, place: "1" });

    expect(result.current[0]).toEqual(SECOND);
  });

  it("一覧が表示された場所から移ったら、そこで見えていた結果を下げる", () => {
    const { rerender, result } = renderListed([answer(0)]);

    rerender({ answers: FIRST, place: "1" });
    rerender({ answers: FIRST, place: "2" });

    expect(result.current[0]).toEqual([]);
  });

  it("移った後に届いた結果は、下げた結果を戻さずに、それだけを出す", () => {
    const { rerender, result } = renderListed([answer(0)]);

    rerender({ answers: FIRST, place: "1" });
    rerender({ answers: FIRST, place: "2" });
    rerender({ answers: SECOND, place: "2" });

    expect(result.current[0]).toEqual([SECOND[0]]);
  });

  it("移るのと同時に届いた結果は、まだ見られていないので出す", () => {
    const { rerender, result } = renderListed([answer(0)]);

    rerender({ answers: FIRST, place: "2" });

    expect(result.current[0]).toEqual(FIRST);
  });

  it("移った先で見えた結果も、もう一度移ると下げる", () => {
    const { rerender, result } = renderListed([answer(0)]);

    rerender({ answers: [answer(0)], place: "2" });
    rerender({ answers: FIRST, place: "2" });
    act(() => {
      result.current[1]();
    });
    expect(result.current[0]).toEqual(FIRST);

    rerender({ answers: FIRST, place: "1" });

    expect(result.current[0]).toEqual([]);
  });

  it("一覧が出ないまま通り過ぎた場所で届いた結果は、次の場所でも出す", () => {
    const { rerender, result } = renderListed([answer(0)]);

    rerender({ answers: FIRST, place: "1" });
    rerender({ answers: FIRST, place: "99" });
    rerender({ answers: SECOND, place: "99" });
    rerender({ answers: SECOND, place: "3" });

    expect(result.current[0]).toEqual([SECOND[0]]);
  });

  it("前の場所の一覧が表示されたという知らせは、移った後の場所には効かない", () => {
    const { rerender, result } = renderListed([answer(0)]);
    const [, reportFirstPlace] = result.current;

    rerender({ answers: [answer(0)], place: "99" });
    rerender({ answers: FIRST, place: "99" });
    act(() => {
      reportFirstPlace();
    });
    rerender({ answers: FIRST, place: "3" });

    expect(result.current[0]).toEqual(FIRST);
  });
  it("同じ場所のまま一覧が外れてから移ったら、そこで届いていた結果を下げない", () => {
    const { rerender, result } = renderUnread([answer(0)]);
    let unlist = () => {};
    act(() => {
      unlist = result.current[1]();
    });

    rerender({ answers: FIRST, place: "1" });
    act(() => unlist());
    rerender({ answers: FIRST, place: "2" });

    expect(result.current[0]).toEqual(FIRST);
  });
});
