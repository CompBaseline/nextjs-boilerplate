// @vitest-environment jsdom

import { renderHook } from "@testing-library/react";
import { useLayoutEffect } from "react";
import { describe, expect, it } from "vitest";

import type { RowActionAnswer } from "./use-row-action-state";
import { useUnreadAnswers } from "./use-unread-answers";

type Answers = readonly [RowActionAnswer<string>, ...RowActionAnswer<string>[]];
type Rendering = { answers: Answers; listed?: boolean; place: string };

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

const NONE: Answers = [answer(0)];
const FIRST: Answers = [answer(1)];
const SECOND: Answers = [answer(2), answer(1)];

/** 場所 1 で一覧を表示して始める。`listed` を false にすると、一覧が出ていない描画になる。 */
function renderUnread(answers: Answers) {
  const initialProps: Rendering = { answers, place: "1" };

  return renderHook(
    ({ listed = true, ...props }: Rendering) => {
      const [unread, reportListed] = useUnreadAnswers(props.answers, props.place);

      useLayoutEffect(() => (listed ? reportListed() : undefined), [listed, reportListed]);

      return unread;
    },
    { initialProps },
  );
}

describe("useUnreadAnswers", () => {
  it("まだ何も送っていないときの初めの結果は、出す結果に数えない", () => {
    expect(renderUnread(NONE).result.current).toEqual([]);
  });

  it("同じ場所にいるあいだは、届いた結果を新しい順にすべて出す", () => {
    const { rerender, result } = renderUnread(NONE);

    rerender({ answers: FIRST, place: "1" });
    rerender({ answers: SECOND, place: "1" });

    expect(result.current).toEqual(SECOND);
  });

  it("場所が変わったら、前の場所で一覧と一緒に見えていた結果を下げる", () => {
    const { rerender, result } = renderUnread(NONE);

    rerender({ answers: FIRST, place: "1" });
    rerender({ answers: FIRST, place: "2" });

    expect(result.current).toEqual([]);
  });

  it("移った後に届いた結果は、下げた結果を戻さずに、それだけを出す", () => {
    const { rerender, result } = renderUnread(NONE);

    rerender({ answers: FIRST, place: "1" });
    rerender({ answers: FIRST, place: "2" });
    rerender({ answers: SECOND, place: "2" });

    expect(result.current).toEqual([SECOND[0]]);
  });

  it("移るのと同時に届いた結果は、まだ見られていないので出し、もう一度移ると下げる", () => {
    const { rerender, result } = renderUnread(NONE);

    rerender({ answers: FIRST, place: "2" });
    expect(result.current).toEqual(FIRST);

    rerender({ answers: FIRST, place: "1" });
    expect(result.current).toEqual([]);
  });

  it("一覧が出ないまま通り過ぎた場所で届いた結果は、次の場所でも出し、そこから移ると下げる", () => {
    const { rerender, result } = renderUnread(NONE);

    rerender({ answers: NONE, listed: false, place: "99" });
    rerender({ answers: FIRST, listed: false, place: "99" });
    rerender({ answers: FIRST, place: "3" });
    expect(result.current).toEqual(FIRST);

    rerender({ answers: FIRST, place: "2" });
    expect(result.current).toEqual([]);
  });

  it("一覧が外れてから場所が変わったら何も下げず、次の一覧から離れたときに下げる", () => {
    const { rerender, result } = renderUnread(NONE);

    rerender({ answers: FIRST, place: "1" });
    rerender({ answers: SECOND, listed: false, place: "1" });
    rerender({ answers: SECOND, place: "2" });
    expect(result.current).toEqual(SECOND);

    rerender({ answers: SECOND, place: "1" });
    expect(result.current).toEqual([]);
  });

  it("移った先で一覧と一緒に見えた結果も、その一覧が外れて場所が変わったのなら下げない", () => {
    const { rerender, result } = renderUnread(NONE);

    rerender({ answers: FIRST, place: "3" });
    rerender({ answers: FIRST, listed: false, place: "3" });
    rerender({ answers: FIRST, place: "2" });

    expect(result.current).toEqual(FIRST);
  });
});
