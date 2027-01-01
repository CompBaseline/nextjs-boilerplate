// @vitest-environment jsdom

import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Activity, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";
import { PersonalWatch } from "@/components/personal-content";
import { createRefusalRegion } from "@/components/personal-content.fixture";
import { ScreenPersonBoundary, viewersToSend } from "@/components/viewer-boundary.fixture";
import { withOpenSubmission } from "@/model/open-submission.fixture";
import type { PersonalDrawing, PersonalView } from "@/model/viewer";
import { SCREEN_PERSON } from "@/model/viewer.fixture";

const { addToCartAction } = vi.hoisted(() => ({
  addToCartAction:
    vi.fn<(previous: AddToCartState, formData: FormData) => Promise<AddToCartState>>(),
}));

vi.mock("./add-to-cart", () => ({ addToCartAction }));
vi.mock("@/capabilities/use-media-query", () => ({ useMediaQuery: () => true }));

import { useCartStore } from "@/stores/cart-store";

import { failedAddition } from "./add-to-cart.fixture";
import { AddToCartButton } from "./add-to-cart-button";
import { AddToCartMemoryProvider, useOpenCartFailures } from "./add-to-cart-memory";
import type { AddToCartState } from "./form-state";

const PRODUCT_ID = "0195f0c2-0000-7000-8000-000000000001";
const PRODUCT_NAME = "ワイヤレスイヤホン";

const SUCCEEDED: AddToCartState = { status: "success", value: undefined };

/** カートの側へ渡された失敗の商品名を出す。 */
function OpenFailures() {
  return (
    <output>
      {useOpenCartFailures()
        .map(({ productName }) => productName)
        .join("、")}
    </output>
  );
}

/** 囲んだ物の届き先を見る画面。`discard` は、囲んだ物を違う人の物として捨てる。 */
function renderWatched(content: ReactNode) {
  const arrive = vi.fn<(id: string, drawing: PersonalDrawing, element: Element) => void>();
  const watcher = {
    arrive,
    leave: vi.fn(),
    isShown: () => true,
    reveal: () => true,
    isConfirmed: () => true,
    hear: vi.fn(),
  };
  const draw = (next: ReactNode, view: PersonalView) => (
    <PersonalWatch
      views={{ views: new Map(arrive.mock.calls.map(([id]) => [id, view])), reasons: new Set() }}
      watcher={watcher}
    >
      {next}
    </PersonalWatch>
  );
  const { rerender } = render(draw(content, { kind: "shown" }));

  return {
    arrive,
    discard: (next: ReactNode) => rerender(draw(next, { kind: "discarded", reason: "changed" })),
  };
}

beforeEach(() => {
  addToCartAction.mockReset();
  addToCartAction.mockResolvedValue(SUCCEEDED);
  useCartStore.setState({ isOpen: false });
});

describe("AddToCartButton", () => {
  it.each([
    { title: "ログインの理由で断られたら", viewerRefused: true, times: 1 },
    { title: "ほかの理由で断られたら", viewerRefused: false, times: 0 },
  ])(
    "$title、画面の人ごとの中身に $times 度だけ確かめさせ、操作と失敗の理由は残す",
    async ({ viewerRefused, times }) => {
      const { screen: wrapper, countRefusals } = createRefusalRegion();
      addToCartAction.mockResolvedValue({
        ...failedAddition("送っていません。"),
        ...(viewerRefused && { viewerRefused }),
      });
      render(
        <AddToCartButton productId={PRODUCT_ID} productName={PRODUCT_NAME} stockQuantity={3} />,
        { wrapper },
      );

      await userEvent.click(screen.getByRole("button", { name: "カートに追加" }));

      expect(await screen.findByText("送っていません。")).toBeVisible();
      expect(screen.getByRole("button", { name: "カートに追加" })).toBeEnabled();
      expect(countRefusals()).toBe(times);
    },
  );

  it("押すと対象の商品を送る", async () => {
    const user = userEvent.setup();

    render(<AddToCartButton productId={PRODUCT_ID} productName={PRODUCT_NAME} stockQuantity={3} />);
    await user.click(screen.getByRole("button", { name: "カートに追加" }));

    const formData = addToCartAction.mock.calls.at(-1)?.[1];

    expect(formData?.get("productId")).toBe(PRODUCT_ID);
  });

  it("結果を待たずにカートを開く", async () => {
    const user = userEvent.setup();
    let settle: (() => void) | undefined;

    addToCartAction.mockReturnValue(
      new Promise((resolve) => {
        settle = () => resolve(SUCCEEDED);
      }),
    );

    render(<AddToCartButton productId={PRODUCT_ID} productName={PRODUCT_NAME} stockQuantity={3} />);
    await user.click(screen.getByRole("button", { name: "カートに追加" }));

    expect(useCartStore.getState().isOpen).toBe(true);

    settle?.();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "カートに追加" })).not.toHaveAttribute(
        "aria-disabled",
      ),
    );
  });

  it("続けて送っても 1 回だけ追加し、応答の後はもう一度追加できる", async () => {
    const { container } = render(
      <AddToCartButton productId={PRODUCT_ID} productName={PRODUCT_NAME} stockQuantity={3} />,
    );
    const form = container.querySelector("form");

    await act(async () => {
      form?.requestSubmit();
      form?.requestSubmit();
    });

    expect(addToCartAction).toHaveBeenCalledTimes(1);

    await act(async () => form?.requestSubmit());

    expect(addToCartAction).toHaveBeenCalledTimes(2);
  });

  it("送信中に来た送信では、閉じたカートを開き直さない", async () => {
    const { promise, resolve } = Promise.withResolvers<AddToCartState>();
    addToCartAction.mockReturnValue(promise);
    const { container } = render(
      <AddToCartButton productId={PRODUCT_ID} productName={PRODUCT_NAME} stockQuantity={3} />,
    );
    const form = container.querySelector("form");

    await act(async () => form?.requestSubmit());
    act(() => useCartStore.setState({ isOpen: false }));
    await act(async () => form?.requestSubmit());

    expect(useCartStore.getState().isOpen).toBe(false);

    await act(async () => resolve(SUCCEEDED));

    expect(addToCartAction).toHaveBeenCalledTimes(1);
    expect(useCartStore.getState().isOpen).toBe(false);
  });

  it("並んだ商品のうち、送信中でない商品の送信は捨てない", async () => {
    const other = "0195f0c2-0000-7000-8000-000000000002";
    const { promise, resolve } = Promise.withResolvers<AddToCartState>();
    addToCartAction.mockReturnValueOnce(promise);
    const { container } = render(
      <>
        <AddToCartButton
          placement="list"
          productId={PRODUCT_ID}
          productName={PRODUCT_NAME}
          stockQuantity={3}
        />
        <AddToCartButton
          placement="list"
          productId={other}
          productName={PRODUCT_NAME}
          stockQuantity={3}
        />
      </>,
    );
    const [first, second] = container.querySelectorAll("form");

    await act(async () => {
      first?.requestSubmit();
      first?.requestSubmit();
    });
    await act(async () => second?.requestSubmit());
    const sentWhileWaiting = addToCartAction.mock.calls.map(([, sent]) => sent.get("productId"));

    await act(async () => resolve(SUCCEEDED));

    expect(sentWhileWaiting).toEqual([PRODUCT_ID, other]);
    expect(addToCartAction).toHaveBeenCalledTimes(2);
  });

  it("失敗した後は、同じ商品をもう一度送れて、成功すると理由が消える", async () => {
    addToCartAction.mockResolvedValueOnce(failedAddition("現在サービスを利用できません。"));
    render(<AddToCartButton productId={PRODUCT_ID} productName={PRODUCT_NAME} stockQuantity={3} />);

    await userEvent.click(screen.getByRole("button", { name: "カートに追加" }));
    await screen.findByText("カートに追加できませんでした");
    expect(screen.getByText("現在サービスを利用できません。")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "カートに追加" }));

    await waitFor(() =>
      expect(screen.queryByText("カートに追加できませんでした")).not.toBeInTheDocument(),
    );
    expect(screen.queryByText("現在サービスを利用できません。")).not.toBeInTheDocument();
    expect(addToCartAction.mock.calls.map(([, sent]) => sent.get("productId"))).toEqual([
      PRODUCT_ID,
      PRODUCT_ID,
    ]);
  });

  it("在庫が無い商品では押せない", () => {
    render(<AddToCartButton productId={PRODUCT_ID} productName={PRODUCT_NAME} stockQuantity={0} />);

    expect(screen.getByRole("button", { name: "カートに追加" })).toBeDisabled();
  });

  it("送信中は押せなくなり、進行中であることを文言で示す", async () => {
    const user = userEvent.setup();
    let settle: (() => void) | undefined;

    addToCartAction.mockReturnValue(
      new Promise((resolve) => {
        settle = () => resolve(SUCCEEDED);
      }),
    );

    render(<AddToCartButton productId={PRODUCT_ID} productName={PRODUCT_NAME} stockQuantity={3} />);
    await user.click(screen.getByRole("button", { name: "カートに追加" }));

    const pending = await screen.findByRole("button", { name: "カートに追加しています" });

    expect(pending).toHaveAttribute("aria-disabled", "true");

    settle?.();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "カートに追加" })).not.toHaveAttribute(
        "aria-disabled",
      ),
    );
  });

  it("失敗したとき、この操作の下に理由を出す", async () => {
    const user = userEvent.setup();

    addToCartAction.mockResolvedValue(failedAddition("現在サービスを利用できません。"));

    render(<AddToCartButton productId={PRODUCT_ID} productName={PRODUCT_NAME} stockQuantity={3} />);
    await user.click(screen.getByRole("button", { name: "カートに追加" }));

    expect(await screen.findByText("カートに追加できませんでした")).toBeVisible();
    expect(screen.getByText("現在サービスを利用できません。")).toBeVisible();
  });

  it("失敗の理由だけを操作した人の物として囲み、違う人になったら操作を残して捨てる。次の失敗は出す", async () => {
    addToCartAction.mockResolvedValueOnce(failedAddition("前の理由"));
    addToCartAction.mockResolvedValueOnce(failedAddition("次の理由", { renderId: "render-2" }));
    const button = (
      <AddToCartButton productId={PRODUCT_ID} productName={PRODUCT_NAME} stockQuantity={3} />
    );
    const { arrive, discard } = renderWatched(button);
    await userEvent.click(screen.getByRole("button", { name: "カートに追加" }));

    expect(await screen.findByText("前の理由")).toBeVisible();
    expect(arrive).toHaveBeenCalledOnce();
    expect(arrive.mock.calls[0]?.[2]).not.toContainElement(
      screen.getByRole("button", { name: "カートに追加" }),
    );

    discard(button);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(document.querySelector('[data-slot="personal-content"]')).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "カートに追加" }));

    expect(await screen.findByText("次の理由")).toBeVisible();
    expect(screen.queryByText("前の理由")).not.toBeInTheDocument();
  });

  it("理由を、結果に付いた操作した人の物として囲む", async () => {
    const guest = { viewer: "guest.guest-reference-000001", viewedAs: "guest" } as const;
    addToCartAction.mockResolvedValueOnce(
      failedAddition("前の理由", { ...guest, startsHidden: true }),
    );
    const { arrive } = renderWatched(
      <AddToCartButton productId={PRODUCT_ID} productName={PRODUCT_NAME} stockQuantity={3} />,
    );
    await userEvent.click(screen.getByRole("button", { name: "カートに追加" }));

    expect(arrive).toHaveBeenCalledExactlyOnceWith(
      expect.any(String),
      {
        question: { ...guest, attempt: null },
        pair: "x",
        renderId: "render-1",
        origin: null,
        startsHidden: true,
      },
      expect.any(HTMLElement),
    );
  });

  it("続けて失敗したら、区画を作り直して知らせる", async () => {
    addToCartAction.mockResolvedValueOnce(failedAddition("前の理由"));
    addToCartAction.mockResolvedValueOnce(failedAddition("次の理由", { renderId: "render-2" }));
    const { arrive } = renderWatched(
      <AddToCartButton productId={PRODUCT_ID} productName={PRODUCT_NAME} stockQuantity={3} />,
    );
    await userEvent.click(screen.getByRole("button", { name: "カートに追加" }));
    expect(await screen.findByText("前の理由")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "カートに追加" }));
    expect(await screen.findByText("次の理由")).toBeVisible();

    expect(new Set(arrive.mock.calls.map(([id]) => id)).size).toBe(2);
    expect(screen.getAllByRole("alert")).toHaveLength(1);
  });

  it("カートの側へ失敗を渡しても、この操作の下に理由を残す", async () => {
    addToCartAction.mockResolvedValueOnce(failedAddition("現在サービスを利用できません。"));
    render(
      <AddToCartMemoryProvider>
        <AddToCartButton productId={PRODUCT_ID} productName={PRODUCT_NAME} stockQuantity={3} />
        <OpenFailures />
      </AddToCartMemoryProvider>,
    );

    await userEvent.click(screen.getByRole("button", { name: "カートに追加" }));

    expect(await screen.findByText("カートに追加できませんでした")).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent(PRODUCT_NAME);
  });

  it("同じ商品が並んでいて、後から押した方が入ると、先に押した方の理由を下げ、フォーカスは動かさない", async () => {
    addToCartAction.mockResolvedValueOnce(failedAddition("先の失敗"));
    render(
      <AddToCartMemoryProvider>
        <div data-testid="first">
          <AddToCartButton productId={PRODUCT_ID} productName={PRODUCT_NAME} stockQuantity={3} />
        </div>
        <div data-testid="second">
          <AddToCartButton productId={PRODUCT_ID} productName={PRODUCT_NAME} stockQuantity={3} />
        </div>
      </AddToCartMemoryProvider>,
    );
    const first = within(screen.getByTestId("first")).getByRole("button");
    const second = within(screen.getByTestId("second")).getByRole("button");
    await userEvent.click(first);
    expect(await screen.findByText("先の失敗")).toBeVisible();

    await userEvent.click(second);

    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
    expect(second).toHaveFocus();
  });

  it("同じ商品が並んでいて、後から押した方も失敗すると、押した方に新しい理由を出し、前の理由も残す", async () => {
    addToCartAction.mockResolvedValueOnce(failedAddition("先の失敗"));
    addToCartAction.mockResolvedValueOnce(failedAddition("後の失敗"));
    render(
      <AddToCartMemoryProvider>
        <div data-testid="first">
          <AddToCartButton productId={PRODUCT_ID} productName={PRODUCT_NAME} stockQuantity={3} />
        </div>
        <div data-testid="second">
          <AddToCartButton productId={PRODUCT_ID} productName={PRODUCT_NAME} stockQuantity={3} />
        </div>
      </AddToCartMemoryProvider>,
    );
    const first = within(screen.getByTestId("first")).getByRole("button");
    const second = within(screen.getByTestId("second")).getByRole("button");
    await userEvent.click(first);
    await screen.findByText("先の失敗");

    await userEvent.click(second);

    expect(await screen.findByText("後の失敗")).toBeVisible();
    expect(second.closest("form")).toContainElement(screen.getByText("後の失敗"));
    expect(first.closest("form")).toContainElement(screen.getByText("先の失敗"));
  });

  it("裏に残った画面の失敗は、表の画面から同じ商品が入ると、戻った時に出ない", async () => {
    addToCartAction.mockResolvedValueOnce(failedAddition("一覧での失敗"));
    const draw = (isListShown: boolean) => (
      <AddToCartMemoryProvider>
        <Activity mode={isListShown ? "visible" : "hidden"}>
          <AddToCartButton
            placement="list"
            productId={PRODUCT_ID}
            productName={PRODUCT_NAME}
            stockQuantity={3}
          />
        </Activity>
        {isListShown ? null : (
          <AddToCartButton productId={PRODUCT_ID} productName={PRODUCT_NAME} stockQuantity={3} />
        )}
      </AddToCartMemoryProvider>
    );
    const { rerender } = render(draw(true));
    await userEvent.click(screen.getByRole("button", { name: "カートに追加" }));
    expect(await screen.findByText("一覧での失敗")).toBeVisible();

    const { promise, resolve: settle } = Promise.withResolvers<AddToCartState>();
    addToCartAction.mockReturnValueOnce(promise);
    rerender(draw(false));
    await userEvent.click(screen.getByRole("button", { name: "カートに追加" }));
    await act(async () => settle(SUCCEEDED));
    rerender(draw(true));

    expect(screen.getByRole("button", { name: "カートに追加" })).toBeVisible();
    expect(screen.queryByText("一覧での失敗")).not.toBeInTheDocument();
  });

  it("作り直された後の送信にも、結果の分からない追加の履歴を渡す", async () => {
    const unknown = withOpenSubmission(failedAddition("応答がありません。"), PRODUCT_ID);
    addToCartAction.mockResolvedValueOnce(unknown);
    const screenOf = (generation: number) => (
      <AddToCartMemoryProvider>
        <AddToCartButton
          key={generation}
          productId={PRODUCT_ID}
          productName={PRODUCT_NAME}
          stockQuantity={3}
        />
      </AddToCartMemoryProvider>
    );
    const { rerender } = render(screenOf(1));
    await userEvent.click(screen.getByRole("button", { name: "カートに追加" }));
    expect(await screen.findByText("結果を確認できませんでした")).toBeVisible();

    rerender(screenOf(2));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "カートに追加" }));

    expect(addToCartAction.mock.calls.map(([previous]) => previous)).toEqual([
      { status: "idle", openSubmissions: [] },
      { status: "idle", openSubmissions: unknown.openSubmissions },
    ]);
  });

  it("送信していない間は失敗の文言を出さない", () => {
    render(<AddToCartButton productId={PRODUCT_ID} productName={PRODUCT_NAME} stockQuantity={3} />);

    expect(screen.queryByText("カートに追加できませんでした")).not.toBeInTheDocument();
  });

  it("失敗の理由が無ければ、見出しごと出さない", async () => {
    const user = userEvent.setup();

    addToCartAction.mockResolvedValue(failedAddition(null));

    render(<AddToCartButton productId={PRODUCT_ID} productName={PRODUCT_NAME} stockQuantity={3} />);
    await user.click(screen.getByRole("button", { name: "カートに追加" }));

    await waitFor(() => expect(addToCartAction).toHaveBeenCalled());

    expect(screen.queryByText("カートに追加できませんでした")).not.toBeInTheDocument();
  });

  it("置き場所を渡さないとき、画面の主操作として幅を占める", () => {
    render(<AddToCartButton productId={PRODUCT_ID} productName={PRODUCT_NAME} stockQuantity={3} />);

    expect(screen.getByRole("button", { name: "カートに追加" })).toHaveClass("w-full", "h-11");
  });

  it("一覧に置くときは、1 件ぶんの枠に収める", () => {
    render(
      <AddToCartButton
        placement="list"
        productId={PRODUCT_ID}
        productName={PRODUCT_NAME}
        stockQuantity={3}
      />,
    );

    expect(screen.getByRole("button", { name: "カートに追加" })).not.toHaveClass("w-full");
  });

  it("a11y 自動検査に違反しない", async () => {
    const { container } = render(
      <AddToCartButton productId={PRODUCT_ID} productName={PRODUCT_NAME} stockQuantity={3} />,
    );

    expect((await axe(container)).violations).toEqual([]);
  });

  it("送信に、画面を開いた人の値を載せる", () => {
    render(
      <AddToCartButton productId={PRODUCT_ID} productName={PRODUCT_NAME} stockQuantity={3} />,
      {
        wrapper: ScreenPersonBoundary,
      },
    );

    expect(viewersToSend()).toEqual([SCREEN_PERSON.reference]);
  });

  it.each([
    { name: "この商品への", productId: PRODUCT_ID, title: "結果を確認できませんでした" },
    { name: "別の商品への", productId: "p-other", title: "カートに追加できませんでした" },
  ])(
    "$name結果の分からない送信が残っていれば、見出しは「$title」",
    async ({ productId, title }) => {
      addToCartAction.mockResolvedValue(
        withOpenSubmission(failedAddition("応答がありません。"), productId),
      );

      render(
        <AddToCartButton productId={PRODUCT_ID} productName={PRODUCT_NAME} stockQuantity={3} />,
        {
          wrapper: ScreenPersonBoundary,
        },
      );
      await userEvent.click(screen.getByRole("button", { name: "カートに追加" }));

      expect(await screen.findByText(title)).toBeVisible();
      expect(screen.getAllByRole("alert")).toHaveLength(1);
    },
  );

  it("同じ場所で商品を替えて戻しても、結果の分からない商品だけ見出しを替える", async () => {
    addToCartAction.mockResolvedValue(
      withOpenSubmission(failedAddition("応答がありません。"), PRODUCT_ID),
    );
    const { rerender } = render(
      <AddToCartButton productId={PRODUCT_ID} productName={PRODUCT_NAME} stockQuantity={3} />,
      {
        wrapper: ScreenPersonBoundary,
      },
    );
    await userEvent.click(screen.getByRole("button", { name: "カートに追加" }));
    expect(await screen.findByText("結果を確認できませんでした")).toBeVisible();

    rerender(<AddToCartButton productId="p-other" productName={PRODUCT_NAME} stockQuantity={3} />);
    expect(screen.queryByText("結果を確認できませんでした")).not.toBeInTheDocument();

    rerender(
      <AddToCartButton productId={PRODUCT_ID} productName={PRODUCT_NAME} stockQuantity={3} />,
    );
    expect(screen.getByText("結果を確認できませんでした")).toBeVisible();
  });
});
