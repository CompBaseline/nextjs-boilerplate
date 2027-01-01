// @vitest-environment jsdom

import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ReactNode, useCallback } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";
import { createRefusalRegion, REFUSED_FOR_VIEWER } from "@/components/personal-content.fixture";

import { type ActionState, failedActionState, succeededActionState } from "@/model/action-state";
import { withOpenSubmission } from "@/model/open-submission.fixture";
import { VIEWER_FIELD } from "@/model/viewer";

const { setCartItemQuantityAction } = vi.hoisted(() => ({
  setCartItemQuantityAction:
    vi.fn<(previous: ActionState<void>, formData: FormData) => Promise<ActionState<void>>>(),
}));

vi.mock("../../actions", () => ({ setCartItemQuantityAction }));

import {
  CartRemovalNoticeProvider,
  type RemovedCartLine,
  useCartRemovalNotice,
} from "../../removal-memory";
import { CartRemovalNotice, CartRemovalNoticeList } from "./removal-notice";

const EARPHONE: RemovedCartLine = {
  productId: "p-1",
  name: "ワイヤレスイヤホン",
  quantity: 2,
  viewer: "",
};
const KEYBOARD: RemovedCartLine = { productId: "p-2", name: "キーボード", quantity: 1, viewer: "" };

/** 取り除きを器へ知らせる引き手。 */
function NotifyButton({ line }: { line: RemovedCartLine }) {
  const notice = useCartRemovalNotice();
  const notify = useCallback(() => notice?.notify(line, []), [notice, line]);

  return (
    <button type="button" onClick={notify}>
      {line.name}を取り除く
    </button>
  );
}

function withProvider(children: ReactNode) {
  return render(<CartRemovalNoticeProvider>{children}</CartRemovalNoticeProvider>);
}

/** 待たせた送信に応答する。途中で落ちたケースの送信も、次のケースへ持ち越さない。 */
let settle = () => {};

beforeEach(() => {
  setCartItemQuantityAction.mockReset();
  setCartItemQuantityAction.mockResolvedValue(succeededActionState(undefined));
});

afterEach(async () => {
  await act(async () => settle());
  settle = () => {};
});

describe("CartRemovalNotice", () => {
  it("ログインの理由で断られたら、いまの人を 1 度だけ確かめさせる", async () => {
    const { wrapper, countRefusals } = createRefusalRegion();
    setCartItemQuantityAction.mockResolvedValue(REFUSED_FOR_VIEWER);
    render(<CartRemovalNotice removed={EARPHONE} />, { wrapper });

    await userEvent.click(screen.getByRole("button"));

    await waitFor(() => expect(countRefusals()).toBe(1));
  });

  it("どの商品を取り除いたかを伝える", () => {
    render(<CartRemovalNotice removed={EARPHONE} />);

    expect(screen.getByText("ワイヤレスイヤホン を削除しました")).toBeVisible();
  });

  it("同時に並んでも区別できるよう、操作の名前に商品名を含める", () => {
    render(<CartRemovalNotice removed={EARPHONE} />);

    expect(screen.getByRole("button", { name: "ワイヤレスイヤホン をカートに戻す" })).toBeVisible();
  });

  it("押すと取り除いた時点の数量で入れ直す", async () => {
    const user = userEvent.setup();

    render(<CartRemovalNotice removed={EARPHONE} />);
    await user.click(screen.getByRole("button"));

    const formData = setCartItemQuantityAction.mock.calls.at(-1)?.[1];

    expect(formData?.get("productId")).toBe("p-1");
    expect(formData?.get("quantity")).toBe("2");
  });

  it("押しても自分からは消えない", async () => {
    const user = userEvent.setup();

    render(<CartRemovalNotice removed={EARPHONE} />);
    await user.click(screen.getByRole("button"));

    expect(screen.getByRole("button", { name: "ワイヤレスイヤホン をカートに戻す" })).toBeVisible();
  });

  it("取り除いたことを status として公開する", () => {
    render(<CartRemovalNotice removed={EARPHONE} />);

    expect(screen.getByRole("status")).toBeVisible();
  });

  it("a11y 自動検査に違反しない", async () => {
    const { container } = render(<CartRemovalNotice removed={EARPHONE} />);

    expect((await axe(container)).violations).toEqual([]);
  });

  it("取り除いたときに画面を見ていた人の値で送る", async () => {
    render(<CartRemovalNotice removed={{ ...EARPHONE, viewer: "person-1" }} />);
    await userEvent.click(screen.getByRole("button"));

    expect(setCartItemQuantityAction.mock.calls.at(-1)?.[1].get(VIEWER_FIELD)).toBe("person-1");
  });

  it("戻せなかったとき、その操作の下に理由を出す", async () => {
    setCartItemQuantityAction.mockResolvedValue(
      failedActionState({ formError: "現在サービスを利用できません。" }),
    );

    render(<CartRemovalNotice removed={EARPHONE} />);
    await userEvent.click(screen.getByRole("button"));

    expect(await screen.findByText("カートに戻せませんでした")).toBeVisible();
    expect(screen.getByText("現在サービスを利用できません。")).toBeVisible();
  });

  it("取り除いた人の結果の分からない送信が残っていれば、戻せなかったとは言い切らない", async () => {
    setCartItemQuantityAction.mockResolvedValue(
      withOpenSubmission(failedActionState({ formError: "応答がありません。" }), "p-1", "person-1"),
    );

    render(<CartRemovalNotice removed={{ ...EARPHONE, viewer: "person-1" }} />);
    await userEvent.click(screen.getByRole("button"));

    expect(await screen.findByText("結果を確認できませんでした")).toBeVisible();
    expect(screen.queryByText("カートに戻せませんでした")).not.toBeInTheDocument();
  });

  it("戻す送信の応答を待つ間は、名前と focus を保ったまま、もう一度押しても送らない", async () => {
    const response = Promise.withResolvers<ActionState<void>>();
    setCartItemQuantityAction.mockReturnValueOnce(response.promise);
    settle = () => response.resolve(succeededActionState(undefined));

    render(<CartRemovalNotice removed={EARPHONE} />);
    const restore = screen.getByRole("button", { name: "ワイヤレスイヤホン をカートに戻す" });
    await userEvent.click(restore);

    expect(restore).toHaveAttribute("aria-disabled", "true");
    expect(restore).toHaveAccessibleName("ワイヤレスイヤホン をカートに戻す");
    expect(restore).toHaveFocus();

    await userEvent.click(restore);
    await act(async () => settle());

    expect(setCartItemQuantityAction).toHaveBeenCalledOnce();
    expect(restore).not.toHaveAttribute("aria-disabled");
  });

  it("結果が分からなかった後にもう一度戻すと、1 回目の履歴を次の送信へ渡す", async () => {
    const opened = withOpenSubmission(
      failedActionState<void>({ formError: "応答がありません。" }),
      "p-1",
      "person-1",
    );
    setCartItemQuantityAction.mockResolvedValueOnce(opened);
    setCartItemQuantityAction.mockImplementationOnce((previous) =>
      Promise.resolve({ ...previous, ...failedActionState({ formError: "在庫がありません。" }) }),
    );

    render(<CartRemovalNotice removed={{ ...EARPHONE, viewer: "person-1" }} />);
    await userEvent.click(screen.getByRole("button"));
    await screen.findByText("応答がありません。");
    await userEvent.click(screen.getByRole("button"));

    expect(await screen.findByText("在庫がありません。")).toBeVisible();
    expect(setCartItemQuantityAction.mock.calls[1]?.[0]).toBe(opened);
    expect(screen.getByText("結果を確認できませんでした")).toBeVisible();
  });
});

describe("CartRemovalNoticeList", () => {
  it("戻せる明細が無いとき、何も出さない", () => {
    const { container } = withProvider(<CartRemovalNoticeList presentProductIds={[]} />);

    expect(container).toBeEmptyDOMElement();
  });

  it("戻せる明細を取り除いた順に積む", async () => {
    const user = userEvent.setup();

    withProvider(
      <>
        <NotifyButton line={EARPHONE} />
        <NotifyButton line={KEYBOARD} />
        <CartRemovalNoticeList presentProductIds={[]} />
      </>,
    );
    await user.click(screen.getByRole("button", { name: "ワイヤレスイヤホンを取り除く" }));
    await user.click(screen.getByRole("button", { name: "キーボードを取り除く" }));

    expect(screen.getAllByRole("status").map((notice) => notice.textContent)).toEqual([
      expect.stringContaining("ワイヤレスイヤホン"),
      expect.stringContaining("キーボード"),
    ]);
  });

  it("カートへ戻った明細を出さない", async () => {
    const user = userEvent.setup();

    withProvider(
      <>
        <NotifyButton line={EARPHONE} />
        <CartRemovalNoticeList presentProductIds={["p-1"]} />
      </>,
    );
    await user.click(screen.getByRole("button", { name: "ワイヤレスイヤホンを取り除く" }));

    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("器の外では何も出さない", () => {
    const { container } = render(<CartRemovalNoticeList presentProductIds={[]} />);

    expect(container).toBeEmptyDOMElement();
  });
});
