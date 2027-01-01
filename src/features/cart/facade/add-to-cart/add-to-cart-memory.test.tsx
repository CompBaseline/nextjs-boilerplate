// @vitest-environment jsdom

import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { useMediaQuery } = vi.hoisted(() => ({ useMediaQuery: vi.fn<() => boolean>() }));

vi.mock("@/capabilities/use-media-query", () => ({ useMediaQuery }));

import {
  carryOpenSubmissions,
  hasOpenSubmission,
  MAX_OPEN_SUBMISSIONS,
  type SubmissionConclusion,
} from "@/model/open-submission";
import { AUTH_TURN_COOKIE_NAME } from "@/model/viewer";
import { SCREEN_PERSON } from "@/model/viewer.fixture";
import { useCartStore } from "@/stores/cart-store";

import { failedAddition } from "./add-to-cart.fixture";
import {
  type Addition,
  type AdditionMark,
  type AddToCartAnswer,
  AddToCartMemoryProvider,
  useAddToCartMemory,
  useIsAddedSince,
  useOpenCartFailures,
} from "./add-to-cart-memory";
import { type AddToCartState, isAdditionOpen } from "./form-state";

const EARPHONE = { productId: "p-1", productName: "ワイヤレスイヤホン" };
const CABLE = { productId: "p-2", productName: "編組ケーブル" };
const OTHER_PERSON = "person.other-reference-000001";
const IDLE: AddToCartState = { status: "idle" };
const SUCCEEDED: AddToCartState = { status: "success", value: undefined };

/** 送信先が、その追加に返す結果を作る。 */
function resultOf(
  { previous }: Addition,
  conclusion: SubmissionConclusion,
  { productId } = EARPHONE,
  viewer: string = SCREEN_PERSON.reference,
): AddToCartState {
  return carryOpenSubmissions(
    previous,
    conclusion === "completed" ? SUCCEEDED : failedAddition(conclusion, { viewer }),
    [viewer],
    [{ target: productId, conclusion }],
  );
}

/** 届いた結果に、どの商品のものかを添える。 */
function answerOf(result: AddToCartState, product = EARPHONE): AddToCartAnswer {
  return { ...product, result, isOutcomeOpen: isAdditionOpen(result, product.productId) };
}

/** 器に包み、追加を始める関数と、結果を届ける関数を返す。 */
function renderMemory() {
  const { result, rerender } = renderHook(
    () => ({ memory: useAddToCartMemory(), failures: useOpenCartFailures() }),
    { wrapper: AddToCartMemoryProvider },
  );
  const start = () => {
    const addition = result.current.memory?.start(IDLE);
    if (addition === undefined) throw new Error("器に包まれていない");

    return addition;
  };

  return {
    result,
    rerender,
    start,
    answer: (addition: Addition, state: AddToCartState, product = EARPHONE) =>
      act(async () => addition.report(answerOf(state, product)).isLatest),
    shown: () =>
      result.current.failures.map(({ productId, result: { status } }) => [productId, status]),
    isRemembered: ({ productId } = EARPHONE, viewer: string = SCREEN_PERSON.reference) =>
      hasOpenSubmission(start().previous, viewer, productId),
  };
}

beforeEach(() => {
  useMediaQuery.mockReturnValue(true);
  useCartStore.setState({ isOpen: true });
});

describe("AddToCartMemoryProvider", () => {
  // ----- 押した順 -----
  it.each(["completed", "refused"] as const)(
    "後に押した方の失敗を、先に押した方の結果（%s）で置き換えない",
    async (conclusion) => {
      const { result, start, answer } = renderMemory();
      const first = start();
      const second = start();
      const failure = resultOf(second, "refused");

      expect(await answer(second, failure)).toBe(true);
      expect(await answer(first, resultOf(first, conclusion))).toBe(false);

      expect(result.current.failures.map((shown) => shown.result)).toEqual([failure]);
    },
  );

  it("後に押した方が追加できていれば、先に押した方の失敗を出さない", async () => {
    const { start, answer, shown } = renderMemory();
    const first = start();
    const second = start();

    await answer(second, resultOf(second, "completed"));

    expect(await answer(first, resultOf(first, "refused"))).toBe(false);
    expect(shown()).toEqual([]);
  });

  it("押した順に届いた結果は、どれも知らせに使う", async () => {
    const { start, answer } = renderMemory();
    const first = start();
    const second = start();

    expect(await answer(first, resultOf(first, "refused"))).toBe(true);
    expect(await answer(second, resultOf(second, "refused"))).toBe(true);
  });

  it("別の商品の結果は、押した順を比べない", async () => {
    const { start, answer, shown } = renderMemory();
    const first = start();
    const second = start();

    await answer(second, resultOf(second, "refused", CABLE), CABLE);

    expect(await answer(first, resultOf(first, "refused"))).toBe(true);
    expect(shown()).toEqual([
      [EARPHONE.productId, "error"],
      [CABLE.productId, "error"],
    ]);
  });

  // ----- 結果の分からない追加の履歴 -----
  it("送る前の結果のうち、履歴だけを覚えている分に替える", () => {
    const { result } = renderMemory();
    const previous = failedAddition("前の理由");

    expect(result.current.memory?.start(previous).previous).toEqual({
      ...previous,
      openSubmissions: [],
    });
  });

  it("結果の分からない追加を、その商品と人の分だけ、次の送信に引き継ぐ", async () => {
    const { start, answer, isRemembered } = renderMemory();
    const addition = start();

    await answer(addition, resultOf(addition, "open"));

    expect(isRemembered()).toBe(true);
    expect(isRemembered(CABLE)).toBe(false);
    expect(isRemembered(EARPHONE, OTHER_PERSON)).toBe(false);
  });

  it("後の追加が断られても、履歴を残す", async () => {
    const { start, answer, isRemembered } = renderMemory();
    const first = start();
    await answer(first, resultOf(first, "open"));
    const second = start();

    await answer(second, resultOf(second, "refused"));

    expect(isRemembered()).toBe(true);
  });

  it("追加できたら、その商品の履歴だけを消す", async () => {
    const { start, answer, isRemembered } = renderMemory();
    const first = start();
    await answer(first, resultOf(first, "open"));
    const second = start();
    await answer(second, resultOf(second, "open", CABLE), CABLE);
    const third = start();

    await answer(third, resultOf(third, "completed"));

    expect(isRemembered()).toBe(false);
    expect(isRemembered(CABLE)).toBe(true);
  });

  it("並んで送った別の商品の結果は、互いの履歴を消さない", async () => {
    const { start, answer, isRemembered } = renderMemory();
    const first = start();
    const second = start();

    await answer(first, resultOf(first, "open"));
    await answer(second, resultOf(second, "open", CABLE), CABLE);

    expect(isRemembered()).toBe(true);
    expect(isRemembered(CABLE)).toBe(true);
  });

  it.each([
    { name: "先", isOtherFirst: true },
    { name: "後", isOtherFirst: false },
  ])(
    "並んで送った別の商品の結果が$nameに届いても、追加できた商品の履歴は消えたままにする",
    async ({ isOtherFirst }) => {
      const { start, answer, isRemembered } = renderMemory();
      const earlier = start();
      await answer(earlier, resultOf(earlier, "open"));
      const succeeded = start();
      const other = start();
      const answerOther = () => answer(other, resultOf(other, "refused", CABLE), CABLE);

      if (isOtherFirst) await answerOther();
      await answer(succeeded, resultOf(succeeded, "completed"));
      if (!isOtherFirst) await answerOther();

      expect(isRemembered()).toBe(false);
    },
  );

  it("先に押した方の結果が分からなければ、履歴に残し、出ている知らせは替えない", async () => {
    const { result, start, answer, isRemembered } = renderMemory();
    const first = start();
    const second = start();
    const failure = resultOf(second, "refused");
    await answer(second, failure);

    expect(await answer(first, resultOf(first, "open"))).toBe(false);

    expect(result.current.failures.map((shown) => shown.result)).toEqual([failure]);
    expect(isRemembered()).toBe(true);
  });

  it("先に押した方が追加できても、後に押した方の履歴は消さない", async () => {
    const { start, answer, isRemembered } = renderMemory();
    const earlier = start();
    await answer(earlier, resultOf(earlier, "open"));
    const first = start();
    const second = start();
    await answer(second, resultOf(second, "open"));

    await answer(first, resultOf(first, "completed"));

    expect(isRemembered()).toBe(true);
  });

  it("返ってきた履歴は覚える", async () => {
    const { start, answer, isRemembered } = renderMemory();
    const earlier = start();
    await answer(earlier, resultOf(earlier, "open"));
    const first = start();
    const second = start();
    await answer(second, resultOf(second, "completed"));
    expect(isRemembered()).toBe(false);

    await answer(first, resultOf(first, "open"));

    expect(isRemembered()).toBe(true);
  });

  it("履歴は送信先が読める件数まで新しいものを残し、落とした履歴は、空きができても戻さない", async () => {
    const { start, answer, isRemembered } = renderMemory();
    const products = Array.from({ length: MAX_OPEN_SUBMISSIONS + 1 }, (_, index) => ({
      productId: `p-${index}`,
      productName: `商品 ${index}`,
    }));
    const additions = products.map((product) => ({ product, addition: start() }));

    act(() => {
      for (const { product, addition } of additions) {
        addition.report(answerOf(resultOf(addition, "open", product), product));
      }
    });

    expect(start().previous.openSubmissions).toHaveLength(MAX_OPEN_SUBMISSIONS);
    expect(isRemembered(products.at(0))).toBe(false);
    expect(isRemembered(products.at(-1))).toBe(true);

    const last = start();
    await answer(last, resultOf(last, "completed", products.at(-1)), products.at(-1));

    expect(start().previous.openSubmissions).toHaveLength(MAX_OPEN_SUBMISSIONS - 1);
    expect(isRemembered(products.at(0))).toBe(false);
  });

  // ----- カートの側へ渡す失敗 -----
  it("引き出しが開いている間に届いた失敗を、商品名と一緒に覚える", async () => {
    const { result, start, answer } = renderMemory();
    const addition = start();
    const failure = resultOf(addition, "open");

    await answer(addition, failure);

    expect(result.current.failures).toEqual([
      { ...EARPHONE, result: failure, isOutcomeOpen: true },
    ]);
  });

  it("カートを閉じている間に届いた失敗は覚えない", async () => {
    const { start, answer, shown } = renderMemory();
    const addition = start();
    act(() => useCartStore.setState({ isOpen: false }));

    await answer(addition, resultOf(addition, "refused"));

    expect(shown()).toEqual([]);
  });

  it("脇の領域で開いている幅で届いた失敗は、後から幅を狭めても渡さない", async () => {
    useMediaQuery.mockReturnValue(false);
    const { rerender, start, answer, shown } = renderMemory();
    const addition = start();
    await answer(addition, resultOf(addition, "refused"));

    useMediaQuery.mockReturnValue(true);
    rerender();
    expect(shown()).toEqual([]);

    const next = start();
    await answer(next, resultOf(next, "refused"));
    expect(shown()).toEqual([[EARPHONE.productId, "error"]]);
  });

  it("閉じる間は失敗を残し、次に開いたら忘れる", async () => {
    const { start, answer, shown } = renderMemory();
    const addition = start();
    await answer(addition, resultOf(addition, "refused"));

    act(() => useCartStore.setState({ isOpen: false }));
    expect(shown()).toEqual([[EARPHONE.productId, "error"]]);

    act(() => useCartStore.setState({ isOpen: true }));
    expect(shown()).toEqual([]);
  });

  it("開いたまま開く要求が重なっても、失敗を忘れない", async () => {
    const { start, answer, shown } = renderMemory();
    const addition = start();
    await answer(addition, resultOf(addition, "refused"));

    act(() => useCartStore.getState().setOpen(true));

    expect(shown()).toEqual([[EARPHONE.productId, "error"]]);
  });

  it("同じ商品を追加できたら、その商品の失敗だけを忘れる", async () => {
    const { start, answer, shown } = renderMemory();
    const first = start();
    await answer(first, resultOf(first, "refused"));
    const second = start();
    await answer(second, resultOf(second, "refused", CABLE), CABLE);
    const third = start();

    await answer(third, resultOf(third, "completed"));

    expect(shown()).toEqual([[CABLE.productId, "error"]]);
  });

  it("同じ商品が続けて失敗したら、新しい 1 件だけにする", async () => {
    const { result, start, answer } = renderMemory();
    const first = start();
    await answer(first, resultOf(first, "refused"));
    const second = start();
    const failure = resultOf(second, "refused");

    await answer(second, failure);

    expect(result.current.failures).toHaveLength(1);
    expect(result.current.failures[0]?.result).toBe(failure);
  });

  it("捨てるよう知らされた失敗だけを捨てる", async () => {
    const { result, start, answer, shown } = renderMemory();
    const first = start();
    const failure = resultOf(first, "refused");
    await answer(first, failure);
    const second = start();
    await answer(second, resultOf(second, "refused", CABLE), CABLE);

    act(() => result.current.memory?.drop(failure));

    expect(shown()).toEqual([[CABLE.productId, "error"]]);
  });
});

describe("useAddToCartMemory", () => {
  it("包まれていなければ null を返す", () => {
    expect(renderHook(useAddToCartMemory).result.current).toBeNull();
  });

  it("失敗を覚えた後も、同じ口を返す", async () => {
    const { result, start, answer } = renderMemory();
    const { memory } = result.current;
    const addition = start();

    await answer(addition, resultOf(addition, "refused"));

    expect(memory).not.toBeNull();
    expect(result.current.memory).toBe(memory);
  });
});

describe("useOpenCartFailures", () => {
  it("包まれていなければ空を返す", () => {
    expect(renderHook(useOpenCartFailures).result.current).toEqual([]);
  });
});

describe("useIsAddedSince", () => {
  /** 一覧のボタンで失敗した追加の後に、追加できたかを読む。 */
  function renderSince() {
    const initialProps: { readonly failed: AdditionMark | null } = { failed: null };
    const { result, rerender } = renderHook(
      ({ failed }: typeof initialProps) => ({
        memory: useAddToCartMemory(),
        isAdded: useIsAddedSince(failed),
      }),
      { initialProps, wrapper: AddToCartMemoryProvider },
    );
    const start = () => result.current.memory?.start(IDLE);
    const answer = (addition: Addition | undefined, state: AddToCartState, product = EARPHONE) =>
      act(async () => addition?.report(answerOf(state, product)).mark ?? null);

    return {
      isAdded: () => result.current.isAdded,
      start,
      answer,
      fail: async (addition = start()) => {
        rerender({ failed: await answer(addition, failedAddition("先の失敗")) });
      },
    };
  }

  it("失敗していなければ、追加できていても false を返す", async () => {
    const { isAdded, start, answer } = renderSince();

    await answer(start(), SUCCEEDED);

    expect(isAdded()).toBe(false);
  });

  it("包まれていなければ false を返す", () => {
    const failed = { productId: EARPHONE.productId, order: 1, arrival: 1, pair: "." };

    expect(renderHook(() => useIsAddedSince(failed)).result.current).toBe(false);
  });

  it.each([
    { title: "同じ商品を追加できれば true", state: SUCCEEDED, product: EARPHONE, expected: true },
    {
      title: "同じ商品がまた失敗したら false",
      state: failedAddition("後の失敗"),
      product: EARPHONE,
      expected: false,
    },
    { title: "別の商品を追加できても false", state: SUCCEEDED, product: CABLE, expected: false },
  ])("後から押して、$title を返す", async ({ state, product, expected }) => {
    const { isAdded, start, answer, fail } = renderSince();
    await fail();

    await answer(start(), state, product);

    expect(isAdded()).toBe(expected);
  });

  it("先に押した追加が、失敗の後に入っても数えない", async () => {
    const { isAdded, start, answer, fail } = renderSince();
    const earlier = start();
    await fail();

    await answer(earlier, SUCCEEDED);

    expect(isAdded()).toBe(false);
  });

  it("後に押した追加が、失敗より先に入っていても数えない", async () => {
    const { isAdded, start, answer, fail } = renderSince();
    const failing = start();
    await answer(start(), SUCCEEDED);

    await fail(failing);

    expect(isAdded()).toBe(false);
  });

  it("さらに後に押した追加がもう失敗していれば、間に押した追加が入っても数えない", async () => {
    const { isAdded, start, answer, fail } = renderSince();
    await fail();
    const middle = start();
    await answer(start(), failedAddition("最後の失敗"));

    await answer(middle, SUCCEEDED);

    expect(isAdded()).toBe(false);
  });

  it("数えた後に、先に押した追加が入っても、数えたままにする", async () => {
    const { isAdded, start, answer, fail } = renderSince();
    const earlier = start();
    await fail();
    await answer(start(), SUCCEEDED);

    await answer(earlier, SUCCEEDED);

    expect(isAdded()).toBe(true);
  });

  it("ログインの印が替わった後の追加は数えない", async () => {
    const { isAdded, start, answer, fail } = renderSince();
    await fail();

    const cookie = vi.spyOn(document, "cookie", "get");
    cookie.mockReturnValue(`${AUTH_TURN_COOKIE_NAME}=other`);
    const addition = start();
    cookie.mockRestore();
    await answer(addition, SUCCEEDED);

    expect(isAdded()).toBe(false);
  });
});
