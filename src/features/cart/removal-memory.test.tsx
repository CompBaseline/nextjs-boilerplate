// @vitest-environment jsdom

import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ReactNode, useCallback, useEffect } from "react";
import { describe, expect, it, vi } from "vitest";
import { PersonalContent, PersonalWatch } from "@/components/personal-content";
import { ViewerBoundary } from "@/components/viewer-boundary";
import type { PersonalDrawing, PersonalView, ViewerQuestion } from "@/model/viewer";
import {
  CartDisplayedOrder,
  CartRemovalNoticeProvider,
  type RemovedCartLine,
  useCartRemovalNotice,
  useDisplayedOrder,
  usePendingRemovals,
} from "./removal-memory";

const EARPHONE: RemovedCartLine = {
  productId: "p-1",
  name: "ワイヤレスイヤホン",
  quantity: 2,
  viewer: "",
};
const KEYBOARD: RemovedCartLine = { productId: "p-2", name: "キーボード", quantity: 1, viewer: "" };

/** 取り除きを知らせる引き手。押した時点の並びを渡す。 */
function NotifyButton({
  line,
  displayedOrder,
}: {
  line: RemovedCartLine;
  displayedOrder: readonly string[];
}) {
  const notice = useCartRemovalNotice();
  const notify = useCallback(
    () => notice?.notify(line, displayedOrder),
    [notice, line, displayedOrder],
  );

  return (
    <button type="button" onClick={notify}>
      {`${line.name}を ${line.quantity} 個で取り除く`}
    </button>
  );
}

const EARPHONE_ORDER = [EARPHONE.productId];

/** 現れたときに、イヤホンを取り除いたと知らせる。 */
function NotifyOnMount({ line }: { line: RemovedCartLine }) {
  const notify = useCartRemovalNotice()?.notify;
  useEffect(() => notify?.(line, EARPHONE_ORDER), [notify, line]);

  return null;
}

/** 描くたびに受け取った、知らせる口を記録する。 */
function NotifyProbe({ seen }: { seen: Set<unknown> }) {
  seen.add(useCartRemovalNotice()?.notify);

  return null;
}

function DisplayedOrderProbe() {
  return <p data-testid="displayed">{useDisplayedOrder().join(",")}</p>;
}

/** 器が覚えている並びを出す。 */
function OrderProbe() {
  const notice = useCartRemovalNotice();

  return <p data-testid="order">{(notice?.order ?? []).join(",")}</p>;
}

function PendingProbe({ present }: { present: readonly string[] }) {
  const pending = usePendingRemovals(present);

  return (
    <p data-testid="pending">
      {[...pending.values()].map((line) => `${line.name}:${line.quantity}`).join(",")}
    </p>
  );
}

function withProvider(children: ReactNode) {
  return render(<CartRemovalNoticeProvider>{children}</CartRemovalNoticeProvider>);
}

describe("CartRemovalNoticeProvider", () => {
  it("取り除きを知らせた時点の表示順を保存する", async () => {
    const user = userEvent.setup();

    withProvider(
      <>
        <NotifyButton line={KEYBOARD} displayedOrder={["p-1", "p-3"]} />
        <OrderProbe />
      </>,
    );
    await user.click(screen.getByRole("button"));

    expect(screen.getByTestId("order")).toHaveTextContent("p-1,p-3");
  });

  it("続けて取り除いた明細を、どちらも覚えておく", async () => {
    const user = userEvent.setup();

    withProvider(
      <>
        <NotifyButton line={EARPHONE} displayedOrder={["p-1", "p-2"]} />
        <NotifyButton line={KEYBOARD} displayedOrder={["p-2"]} />
        <PendingProbe present={[]} />
      </>,
    );
    await user.click(screen.getByRole("button", { name: "ワイヤレスイヤホンを 2 個で取り除く" }));
    await user.click(screen.getByRole("button", { name: "キーボードを 1 個で取り除く" }));

    expect(screen.getByTestId("pending")).toHaveTextContent("ワイヤレスイヤホン:2,キーボード:1");
  });

  it("後から入った明細を並びの末尾へ回す", async () => {
    const user = userEvent.setup();

    withProvider(
      <>
        <NotifyButton line={EARPHONE} displayedOrder={["p-1", "p-2"]} />
        <NotifyButton line={KEYBOARD} displayedOrder={["p-2", "p-9"]} />
        <OrderProbe />
      </>,
    );
    await user.click(screen.getByRole("button", { name: "ワイヤレスイヤホンを 2 個で取り除く" }));
    await user.click(screen.getByRole("button", { name: "キーボードを 1 個で取り除く" }));

    expect(screen.getByTestId("order")).toHaveTextContent("p-1,p-2,p-9");
  });

  it("同じ商品を取り除き直したとき、新しい数量で覚え直す", async () => {
    const user = userEvent.setup();

    withProvider(
      <>
        <NotifyButton line={EARPHONE} displayedOrder={["p-1"]} />
        <NotifyButton line={{ ...EARPHONE, quantity: 5 }} displayedOrder={["p-1"]} />
        <PendingProbe present={[]} />
      </>,
    );
    await user.click(screen.getByRole("button", { name: "ワイヤレスイヤホンを 2 個で取り除く" }));
    await user.click(screen.getByRole("button", { name: "ワイヤレスイヤホンを 5 個で取り除く" }));

    expect(screen.getByTestId("pending")).toHaveTextContent("ワイヤレスイヤホン:5");
  });

  it.each([
    { viewer: "person-1", pending: "", order: "" },
    { viewer: "person-2", pending: "キーボード:1", order: "p-2" },
  ])(
    "別の人が取り除いたら、前の人の分を忘れる（$viewer の画面）",
    async ({ viewer, pending, order }) => {
      const user = userEvent.setup();

      withProvider(
        <>
          <NotifyButton line={{ ...EARPHONE, viewer: "person-1" }} displayedOrder={["p-1"]} />
          <NotifyButton line={{ ...KEYBOARD, viewer: "person-2" }} displayedOrder={["p-2"]} />
          <ViewerBoundary viewer={viewer}>
            <PendingProbe present={[]} />
            <OrderProbe />
          </ViewerBoundary>
        </>,
      );
      await user.click(screen.getByRole("button", { name: "ワイヤレスイヤホンを 2 個で取り除く" }));
      await user.click(screen.getByRole("button", { name: "キーボードを 1 個で取り除く" }));

      expect(screen.getByTestId("pending").textContent).toBe(pending);
      expect(screen.getByTestId("order").textContent).toBe(order);
    },
  );
});

describe("useCartRemovalNotice", () => {
  it("取り除いても、知らせる口は同じ参照のまま", async () => {
    const seen = new Set<unknown>();
    withProvider(
      <>
        <NotifyProbe seen={seen} />
        <NotifyButton line={EARPHONE} displayedOrder={["p-1"]} />
      </>,
    );
    await userEvent.click(screen.getByRole("button"));

    expect(seen.size).toBe(1);
  });

  it("取り除いたときの区画が隠れている間は覚えていて、捨てられたら忘れる", async () => {
    const arrive = vi.fn<(id: string) => void>();
    const watcher = {
      arrive,
      leave: vi.fn(),
      isShown: () => true,
      reveal: () => true,
      isConfirmed: () => true,
      hear: vi.fn(),
    };
    const draw = (memoryView: PersonalView) => {
      const [cart, ...memory] = arrive.mock.calls.map(([id]) => id);
      const views = new Map<string, PersonalView>(memory.map((id) => [id, memoryView]));
      if (cart !== undefined) views.set(cart, { kind: "shown" });

      return (
        <PersonalWatch views={{ views, reasons: new Set() }} watcher={watcher}>
          <CartRemovalNoticeProvider>
            <PersonalContent attempt={null} pair="x" viewedAs="person" viewer="">
              <NotifyButton line={EARPHONE} displayedOrder={["p-1"]} />
              <PendingProbe present={[]} />
              <OrderProbe />
            </PersonalContent>
          </CartRemovalNoticeProvider>
        </PersonalWatch>
      );
    };
    const { rerender } = render(draw({ kind: "shown" }));
    await userEvent.click(screen.getByRole("button"));
    expect(arrive).toHaveBeenCalledTimes(2);

    rerender(draw({ kind: "hidden" }));
    expect(screen.getByTestId("pending")).toHaveTextContent("ワイヤレスイヤホン:2");

    rerender(draw({ kind: "discarded", reason: "changed" }));

    expect(screen.getByTestId("pending")).toBeEmptyDOMElement();
    expect(screen.getByTestId("order")).toBeEmptyDOMElement();
  });

  it.each<{ title: string; next: Partial<ViewerQuestion>; isSame: boolean }>([
    { title: "同じ人なら、見張る区画を作り直さない", next: {}, isSame: true },
    { title: "別の人なら、見張る区画を作り直す", next: { viewer: "b" }, isSame: false },
    { title: "立場が違えば、見張る区画を作り直す", next: { viewedAs: "admin" }, isSame: false },
    { title: "試行が違えば、見張る区画を作り直す", next: { attempt: "1" }, isSame: false },
  ])("別の場所で続けて取り除いたとき、$title", async ({ next, isSame }) => {
    const question: ViewerQuestion = { viewer: "", viewedAs: "person", attempt: null, ...next };
    const line = { ...KEYBOARD, viewer: question.viewer };
    const arrive = vi.fn<(id: string, drawing: PersonalDrawing) => void>();
    const watcher = {
      arrive,
      leave: vi.fn(),
      isShown: () => true,
      reveal: () => true,
      isConfirmed: () => true,
      hear: vi.fn(),
    };
    render(
      <PersonalWatch views={{ views: new Map(), reasons: new Set() }} watcher={watcher}>
        <CartRemovalNoticeProvider>
          <PersonalContent attempt={null} pair="x" viewedAs="person" viewer="">
            <NotifyButton line={EARPHONE} displayedOrder={["p-1", "p-2"]} />
          </PersonalContent>
          <PersonalContent {...question} pair="x">
            <NotifyButton line={line} displayedOrder={["p-2"]} />
          </PersonalContent>
        </CartRemovalNoticeProvider>
      </PersonalWatch>,
    );
    await userEvent.click(
      screen.getByRole("button", { name: "ワイヤレスイヤホンを 2 個で取り除く" }),
    );
    await userEvent.click(screen.getByRole("button", { name: "キーボードを 1 個で取り除く" }));

    const [first, second, before, after] = arrive.mock.calls;
    expect([before?.[1].origin, after?.[1].origin]).toEqual([first?.[0], second?.[0]]);
    expect(after?.[0] === before?.[0]).toBe(isSame);
  });

  it("器の中では知らせる口を返す", async () => {
    const user = userEvent.setup();

    withProvider(
      <>
        <NotifyButton line={EARPHONE} displayedOrder={["p-1"]} />
        <PendingProbe present={[]} />
      </>,
    );
    await user.click(screen.getByRole("button"));

    expect(screen.getByTestId("pending")).toHaveTextContent("ワイヤレスイヤホン:2");
  });

  it("画面を見ている人が変わったら、前の人の並びを返さない", async () => {
    const user = userEvent.setup();
    const screenOf = (viewer: string) => (
      <CartRemovalNoticeProvider>
        <ViewerBoundary viewer={viewer}>
          <NotifyButton
            line={{ ...EARPHONE, viewer: "person-1" }}
            displayedOrder={["p-1", "p-2"]}
          />
          <OrderProbe />
        </ViewerBoundary>
      </CartRemovalNoticeProvider>
    );

    const { rerender } = render(screenOf("person-1"));
    await user.click(screen.getByRole("button"));
    expect(screen.getByTestId("order")).toHaveTextContent("p-1,p-2");

    rerender(screenOf("person-2"));

    expect(screen.getByTestId("order")).toBeEmptyDOMElement();
  });

  it("器の外では null を返し、押しても何も起きない", async () => {
    const user = userEvent.setup();

    render(
      <>
        <NotifyButton line={EARPHONE} displayedOrder={["p-1"]} />
        <PendingProbe present={[]} />
      </>,
    );
    await user.click(screen.getByRole("button"));

    expect(screen.getByTestId("pending")).toBeEmptyDOMElement();
  });
});

describe("CartDisplayedOrder", () => {
  it("配った並びを中の部品へ渡す", () => {
    render(
      <CartDisplayedOrder order={["p-1", "p-2"]}>
        <DisplayedOrderProbe />
      </CartDisplayedOrder>,
    );

    expect(screen.getByTestId("displayed")).toHaveTextContent("p-1,p-2");
  });
});

describe("useDisplayedOrder", () => {
  it("器の外では空を返す", () => {
    render(<DisplayedOrderProbe />);

    expect(screen.getByTestId("displayed")).toBeEmptyDOMElement();
  });
});

describe("usePendingRemovals", () => {
  it("画面を見ている人が変わったら、前の人が取り除いた明細を戻せなくする", async () => {
    const user = userEvent.setup();
    const screenOf = (viewer: string) => (
      <CartRemovalNoticeProvider>
        <ViewerBoundary viewer={viewer}>
          <NotifyButton line={{ ...EARPHONE, viewer: "person-1" }} displayedOrder={["p-1"]} />
          <PendingProbe present={[]} />
        </ViewerBoundary>
      </CartRemovalNoticeProvider>
    );

    const { rerender } = render(screenOf("person-1"));
    await user.click(screen.getByRole("button"));
    expect(screen.getByTestId("pending")).toHaveTextContent("ワイヤレスイヤホン:2");

    rerender(screenOf("person-2"));

    expect(screen.getByTestId("pending")).toBeEmptyDOMElement();
  });

  it("カートに戻っている商品を、戻せる明細から外す", async () => {
    const user = userEvent.setup();

    withProvider(
      <>
        <NotifyButton line={EARPHONE} displayedOrder={["p-1"]} />
        <PendingProbe present={["p-1"]} />
      </>,
    );
    await user.click(screen.getByRole("button"));

    expect(screen.getByTestId("pending")).toBeEmptyDOMElement();
  });

  it("一度戻った商品は、別の理由でカートを離れても、戻せる明細にしない", async () => {
    const screenOf = (present: readonly string[]) => (
      <CartRemovalNoticeProvider>
        <NotifyButton line={EARPHONE} displayedOrder={["p-1", "p-2"]} />
        <NotifyButton line={KEYBOARD} displayedOrder={["p-1", "p-2"]} />
        <PendingProbe present={present} />
      </CartRemovalNoticeProvider>
    );
    const { rerender } = render(screenOf(["p-1", "p-2"]));
    await userEvent.click(
      screen.getByRole("button", { name: "ワイヤレスイヤホンを 2 個で取り除く" }),
    );
    await userEvent.click(screen.getByRole("button", { name: "キーボードを 1 個で取り除く" }));
    rerender(screenOf([]));
    expect(screen.getByTestId("pending")).toHaveTextContent("ワイヤレスイヤホン:2,キーボード:1");

    rerender(screenOf(["p-1"]));
    rerender(screenOf([]));

    expect(screen.getByTestId("pending").textContent).toBe("キーボード:1");
  });

  it("戻るところを見る画面が無くても、現れた画面に居れば、その後は戻せる明細にしない", async () => {
    const screenOf = (present: readonly string[] | null) => (
      <CartRemovalNoticeProvider>
        <NotifyButton line={EARPHONE} displayedOrder={["p-1"]} />
        {present === null ? null : <PendingProbe present={present} />}
      </CartRemovalNoticeProvider>
    );
    const { rerender } = render(screenOf(["p-1"]));
    await userEvent.click(screen.getByRole("button"));
    rerender(screenOf([]));
    expect(screen.getByTestId("pending")).toHaveTextContent("ワイヤレスイヤホン:2");

    rerender(screenOf(null));
    rerender(screenOf(["p-1"]));
    rerender(screenOf([]));

    expect(screen.getByTestId("pending").textContent).toBe("");
  });

  it("取り除いた答えを待つ間に現れた画面に居ても、カートを離れたら戻せる", async () => {
    const screenOf = (present: readonly string[] | null) => (
      <CartRemovalNoticeProvider>
        <NotifyButton line={EARPHONE} displayedOrder={["p-1"]} />
        {present === null ? null : <PendingProbe present={present} />}
      </CartRemovalNoticeProvider>
    );
    const { rerender } = render(screenOf(null));
    await userEvent.click(screen.getByRole("button"));

    rerender(screenOf(["p-1"]));
    rerender(screenOf([]));

    expect(screen.getByTestId("pending").textContent).toBe("ワイヤレスイヤホン:2");
  });

  it("別の人のカートに同じ商品が入っても、取り除いた人は戻せる", async () => {
    const screenOf = (viewer: string, present: readonly string[]) => (
      <CartRemovalNoticeProvider>
        <ViewerBoundary viewer={viewer}>
          <NotifyButton line={{ ...EARPHONE, viewer: "person-1" }} displayedOrder={["p-1"]} />
          <PendingProbe present={present} />
        </ViewerBoundary>
      </CartRemovalNoticeProvider>
    );
    const { rerender } = render(screenOf("person-1", ["p-1"]));
    await userEvent.click(screen.getByRole("button"));
    rerender(screenOf("person-1", []));

    rerender(screenOf("person-2", []));
    rerender(screenOf("person-2", ["p-1"]));
    rerender(screenOf("person-1", []));

    expect(screen.getByTestId("pending").textContent).toBe("ワイヤレスイヤホン:2");
  });

  it("前の人の商品がカートを離れるのと同時に、別の人が同じ商品を取り除いても、その人は戻せる", async () => {
    const others: RemovedCartLine = { ...EARPHONE, quantity: 5, viewer: "person-2" };
    const screenOf = (present: readonly string[] | null, other: ReactNode) => (
      <CartRemovalNoticeProvider>
        <ViewerBoundary viewer="person-2">{other}</ViewerBoundary>
        {present === null ? null : (
          <ViewerBoundary viewer="person-1">
            <NotifyButton line={{ ...EARPHONE, viewer: "person-1" }} displayedOrder={["p-1"]} />
            <PendingProbe present={present} />
          </ViewerBoundary>
        )}
      </CartRemovalNoticeProvider>
    );
    const { rerender } = render(screenOf(["p-1"], null));
    await userEvent.click(screen.getByRole("button"));

    rerender(screenOf([], <NotifyOnMount line={others} />));
    rerender(screenOf(null, <PendingProbe present={["p-1"]} />));
    rerender(screenOf(null, <PendingProbe present={[]} />));

    expect(screen.getByTestId("pending").textContent).toBe("ワイヤレスイヤホン:5");
  });

  it("戻った商品をもう一度取り除いたら、新しい数量で戻せる", async () => {
    const screenOf = (present: readonly string[]) => (
      <CartRemovalNoticeProvider>
        <NotifyButton line={EARPHONE} displayedOrder={["p-1"]} />
        <NotifyButton line={{ ...EARPHONE, quantity: 5 }} displayedOrder={["p-1"]} />
        <PendingProbe present={present} />
      </CartRemovalNoticeProvider>
    );
    const { rerender } = render(screenOf(["p-1"]));
    await userEvent.click(
      screen.getByRole("button", { name: "ワイヤレスイヤホンを 2 個で取り除く" }),
    );
    rerender(screenOf([]));
    rerender(screenOf(["p-1"]));

    await userEvent.click(
      screen.getByRole("button", { name: "ワイヤレスイヤホンを 5 個で取り除く" }),
    );
    rerender(screenOf([]));

    expect(screen.getByTestId("pending").textContent).toBe("ワイヤレスイヤホン:5");
  });

  it("器の外では常に空を返す", () => {
    render(<PendingProbe present={[]} />);

    expect(screen.getByTestId("pending")).toBeEmptyDOMElement();
  });
});
