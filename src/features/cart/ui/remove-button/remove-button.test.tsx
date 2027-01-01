// @vitest-environment jsdom

import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";
import { ViewerBoundary } from "@/components/viewer-boundary";
import { ScreenPersonBoundary, viewersToSend } from "@/components/viewer-boundary.fixture";
import { type ActionState, failedActionState, succeededActionState } from "@/model/action-state";
import { withOpenSubmission } from "@/model/open-submission.fixture";
import { SCREEN_PERSON } from "@/model/viewer.fixture";

const { removeCartItemAction } = vi.hoisted(() => ({
  removeCartItemAction:
    vi.fn<(previous: ActionState<void>, formData: FormData) => Promise<ActionState<void>>>(),
}));

vi.mock("../../actions", () => ({ removeCartItemAction, setCartItemQuantityAction: vi.fn() }));

import {
  CartDisplayedOrder,
  CartRemovalNoticeProvider,
  useCartRemovalNotice,
} from "../../removal-memory";
import { CartRemoveButton } from "./remove-button";

const PRODUCT_ID = "0195f0c2-0000-7000-8000-000000000001";

/** 器へ届いた取り消しの記録と、覚えた並びを出す。 */
function NoticeProbe() {
  const notice = useCartRemovalNotice();

  return (
    <>
      <p data-testid="removed">
        {[...(notice?.removed.values() ?? [])]
          .map((line) => `${line.name}:${line.quantity}:${line.viewer}`)
          .join(",")}
      </p>
      <p data-testid="order">{(notice?.order ?? []).join(",")}</p>
    </>
  );
}

beforeEach(() => {
  removeCartItemAction.mockReset();
  removeCartItemAction.mockResolvedValue(succeededActionState(undefined));
});

describe("CartRemoveButton", () => {
  it("対象の名前を含む操作として読める", () => {
    render(<CartRemoveButton label="イヤホン" productId={PRODUCT_ID} quantity={2} />);

    expect(screen.getByRole("button", { name: "イヤホン を削除する" })).toBeVisible();
  });

  it("押すと対象の商品を送る", async () => {
    const user = userEvent.setup();

    render(<CartRemoveButton label="イヤホン" productId={PRODUCT_ID} quantity={2} />);
    await user.click(screen.getByRole("button"));

    const formData = removeCartItemAction.mock.calls.at(-1)?.[1];

    expect(formData?.get("productId")).toBe(PRODUCT_ID);
  });

  it("押した時点で、戻すために要る値を器へ知らせる", async () => {
    const user = userEvent.setup();

    render(
      <ViewerBoundary viewer="person-1">
        <CartRemovalNoticeProvider>
          <CartRemoveButton label="イヤホン" productId={PRODUCT_ID} quantity={2} />
          <NoticeProbe />
        </CartRemovalNoticeProvider>
      </ViewerBoundary>,
    );
    await user.click(screen.getByRole("button", { name: "イヤホン を削除する" }));

    expect(screen.getByTestId("removed")).toHaveTextContent("イヤホン:2:person-1");
  });

  it("押した時点で、画面が並べていた順も一緒に知らせる", async () => {
    const user = userEvent.setup();

    render(
      <CartRemovalNoticeProvider>
        <CartDisplayedOrder order={[PRODUCT_ID, "p-9"]}>
          <CartRemoveButton label="イヤホン" productId={PRODUCT_ID} quantity={2} />
        </CartDisplayedOrder>
        <NoticeProbe />
      </CartRemovalNoticeProvider>,
    );
    await user.click(screen.getByRole("button", { name: "イヤホン を削除する" }));

    expect(screen.getByTestId("order")).toHaveTextContent(`${PRODUCT_ID},p-9`);
  });

  it("器を持たない場所でも削除そのものは通る", async () => {
    const user = userEvent.setup();

    render(<CartRemoveButton label="イヤホン" productId={PRODUCT_ID} quantity={2} />);
    await user.click(screen.getByRole("button"));

    expect(removeCartItemAction).toHaveBeenCalledOnce();
  });

  it("送信中は押せなくする", async () => {
    const user = userEvent.setup();
    let settle: (() => void) | undefined;

    removeCartItemAction.mockReturnValue(
      new Promise((resolve) => {
        settle = () => resolve(succeededActionState(undefined));
      }),
    );

    render(<CartRemoveButton label="イヤホン" productId={PRODUCT_ID} quantity={2} />);
    await user.click(screen.getByRole("button"));

    expect(await screen.findByRole("button", { name: "イヤホン を削除する" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );

    settle?.();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "イヤホン を削除する" })).not.toHaveAttribute(
        "aria-disabled",
      ),
    );
  });

  it("失敗したとき、その操作の隣に理由を出す", async () => {
    const user = userEvent.setup();

    removeCartItemAction.mockResolvedValue(
      failedActionState({ formError: "現在サービスを利用できません。" }),
    );

    render(<CartRemoveButton label="イヤホン" productId={PRODUCT_ID} quantity={2} />);
    await user.click(screen.getByRole("button"));

    expect(await screen.findByText("削除できませんでした")).toBeVisible();
    expect(screen.getByText("現在サービスを利用できません。")).toBeVisible();
  });

  it("送信していない間は失敗の文言を出さない", () => {
    render(<CartRemoveButton label="イヤホン" productId={PRODUCT_ID} quantity={2} />);

    expect(screen.queryByText("削除できませんでした")).not.toBeInTheDocument();
  });

  it.each([
    {
      name: "断られた",
      state: failedActionState<void>({ formError: "削除できません。" }),
      removed: "",
    },
    {
      name: "結果の分からない",
      state: withOpenSubmission(
        failedActionState<void>({ formError: "応答がありません。" }),
        PRODUCT_ID,
      ),
      removed: `イヤホン:2:${SCREEN_PERSON.reference}`,
    },
  ])("$name削除の後、器が覚えているのは「$removed」", async ({ state, removed }) => {
    removeCartItemAction.mockResolvedValue(state);

    render(
      <ScreenPersonBoundary>
        <CartRemovalNoticeProvider>
          <CartRemoveButton label="イヤホン" productId={PRODUCT_ID} quantity={2} />
          <NoticeProbe />
        </CartRemovalNoticeProvider>
      </ScreenPersonBoundary>,
    );
    await userEvent.click(screen.getByRole("button", { name: "イヤホン を削除する" }));

    expect(await screen.findByRole("alert")).toBeVisible();
    expect(screen.getByTestId("removed").textContent).toBe(removed);
  });

  it("別の所で同じ商品を取り除き直した後に断られても、取り除き直した方は覚えておく", async () => {
    const answer: { refuse: (() => void) | null } = { refuse: null };
    removeCartItemAction.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          answer.refuse = () => resolve(failedActionState({ formError: "削除できません。" }));
        }),
    );

    render(
      <ScreenPersonBoundary>
        <CartRemovalNoticeProvider>
          <CartRemoveButton label="イヤホン" productId={PRODUCT_ID} quantity={2} />
          <CartRemoveButton label="脇のイヤホン" productId={PRODUCT_ID} quantity={3} />
          <NoticeProbe />
        </CartRemovalNoticeProvider>
      </ScreenPersonBoundary>,
    );
    await userEvent.click(screen.getByRole("button", { name: "イヤホン を削除する" }));
    await userEvent.click(screen.getByRole("button", { name: "脇のイヤホン を削除する" }));
    await act(async () => answer.refuse?.());

    expect(await screen.findByRole("alert")).toBeVisible();
    expect(screen.getByTestId("removed").textContent).toBe(
      `脇のイヤホン:3:${SCREEN_PERSON.reference}`,
    );
  });

  it("断られた後にもう一度押して削除できたら、戻せるように覚え直す", async () => {
    removeCartItemAction.mockResolvedValueOnce(
      failedActionState({ formError: "削除できません。" }),
    );

    render(
      <ScreenPersonBoundary>
        <CartRemovalNoticeProvider>
          <CartRemoveButton label="イヤホン" productId={PRODUCT_ID} quantity={2} />
          <NoticeProbe />
        </CartRemovalNoticeProvider>
      </ScreenPersonBoundary>,
    );
    const button = screen.getByRole("button", { name: "イヤホン を削除する" });
    await userEvent.click(button);
    expect(await screen.findByRole("alert")).toBeVisible();

    await userEvent.click(button);

    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
    expect(screen.getByTestId("removed").textContent).toBe(`イヤホン:2:${SCREEN_PERSON.reference}`);
  });

  it("a11y 自動検査に違反しない", async () => {
    const { container } = render(
      <CartRemoveButton label="イヤホン" productId={PRODUCT_ID} quantity={2} />,
    );

    expect((await axe(container)).violations).toEqual([]);
  });

  it("送信に、画面を開いた人の値を載せる", () => {
    render(<CartRemoveButton label="イヤホン" productId={PRODUCT_ID} quantity={2} />, {
      wrapper: ScreenPersonBoundary,
    });

    expect(viewersToSend()).toEqual([SCREEN_PERSON.reference]);
  });

  it.each([
    { name: "この商品への", productId: PRODUCT_ID, title: "結果を確認できませんでした" },
    { name: "別の商品への", productId: "p-other", title: "削除できませんでした" },
  ])(
    "$name結果の分からない送信が残っていれば、見出しは「$title」",
    async ({ productId, title }) => {
      removeCartItemAction.mockResolvedValue(
        withOpenSubmission(failedActionState({ formError: "応答がありません。" }), productId),
      );

      render(<CartRemoveButton label="イヤホン" productId={PRODUCT_ID} quantity={2} />, {
        wrapper: ScreenPersonBoundary,
      });
      await userEvent.click(screen.getByRole("button", { name: "イヤホン を削除する" }));

      expect(await screen.findByText(title)).toBeVisible();
      expect(screen.getAllByRole("alert")).toHaveLength(1);
    },
  );
});
