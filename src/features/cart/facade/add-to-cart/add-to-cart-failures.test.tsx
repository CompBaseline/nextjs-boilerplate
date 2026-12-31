// @vitest-environment jsdom

import { act, render, renderHook, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Activity } from "react";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { axe } from "vitest-axe";

import { ScreenPersonBoundary } from "@/components/viewer-boundary.fixture";
import { failedActionState, succeededActionState } from "@/model/action-state";
import { withOpenSubmission } from "@/model/open-submission.fixture";

const { addToCartAction } = vi.hoisted(() => ({ addToCartAction: vi.fn() }));

vi.mock("./add-to-cart", () => ({ addToCartAction }));

import { AddToCartButton } from "./add-to-cart-button";
import { AddToCartFailures, useAddToCartFailures } from "./add-to-cart-failures";
import type { AddToCartState } from "./form-state";

const EARPHONE = { id: "p-1", name: "ワイヤレスイヤホン" };
const CABLE = { id: "p-2", name: "編組ケーブル" };
const REASON = "いまは追加できません。";
const FAILED: AddToCartState = failedActionState({ formError: REASON });
const EARPHONE_FAILED = "ワイヤレスイヤホン をカートに追加できませんでした";
const CABLE_FAILED = "編組ケーブル をカートに追加できませんでした";
const IN_ROW_FAILED = "カートに追加できませんでした";

type ListProps = {
  /** 見ている条件。 */
  readonly place: string;
  /** 一覧を作り直すたびに変える値。 */
  readonly generation?: number;
  /** 一覧を隠しているか。 */
  readonly isHidden?: boolean;
};

/** 条件が変わるか作り直すと、行がすべて別の行になる一覧。 */
function List({ place, generation = 0, isHidden = false }: ListProps) {
  return (
    <ScreenPersonBoundary>
      <AddToCartFailures place={place}>
        <Activity mode={isHidden ? "hidden" : "visible"}>
          <ul key={`${place}-${generation}`}>
            {[EARPHONE, CABLE].map(({ id, name }) => (
              <li aria-label={name} key={id}>
                <AddToCartButton
                  placement="list"
                  productId={id}
                  productName={name}
                  stockQuantity={3}
                />
              </li>
            ))}
          </ul>
        </Activity>
      </AddToCartFailures>
    </ScreenPersonBoundary>
  );
}

/** 商品の行。 */
function rowOf({ name }: typeof EARPHONE) {
  return within(screen.getByRole("listitem", { name }));
}

/** 商品を入れる。 */
async function add(product: typeof EARPHONE) {
  await userEvent.click(rowOf(product).getByRole("button", { name: "カートに追加" }));
}

/** 商品を入れ、答えを保留する。 */
async function addAndHold(product: typeof EARPHONE) {
  const { promise, resolve } = Promise.withResolvers<AddToCartState>();
  onTestFinished(() => resolve(succeededActionState(undefined)));
  addToCartAction.mockReturnValueOnce(promise);
  await add(product);

  return (state: AddToCartState) => act(async () => resolve(state));
}

beforeEach(() => {
  addToCartAction.mockReset();
});

describe("AddToCartFailures", () => {
  // ----- 行が残っているとき -----
  it("行が残っていれば、失敗を行の中にだけ出す", async () => {
    render(<List place="a" />);

    const answer = await addAndHold(EARPHONE);
    await answer(FAILED);

    expect(rowOf(EARPHONE).getByText(IN_ROW_FAILED)).toBeVisible();
    expect(screen.queryByText(EARPHONE_FAILED)).not.toBeInTheDocument();
    expect(screen.getAllByRole("alert")).toHaveLength(1);
  });

  it("行の中に出した失敗は、条件を変えても一覧の上に出さない", async () => {
    const { rerender } = render(<List place="a" />);

    const answer = await addAndHold(EARPHONE);
    await answer(FAILED);
    rerender(<List place="b" />);

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("隠れている間に届いた失敗は、また見えたときに行の中にだけ出す", async () => {
    const { rerender } = render(<List place="a" />);

    const answer = await addAndHold(EARPHONE);
    rerender(<List isHidden place="a" />);
    await answer(FAILED);
    rerender(<List place="a" />);

    expect(rowOf(EARPHONE).getByText(IN_ROW_FAILED)).toBeVisible();
    expect(screen.queryByText(EARPHONE_FAILED)).not.toBeInTheDocument();
  });

  it("行の中に出した失敗は、隠れて戻っても、行の中にだけ出し続ける", async () => {
    const { rerender } = render(<List place="a" />);

    const answer = await addAndHold(EARPHONE);
    await answer(FAILED);
    rerender(<List isHidden place="a" />);
    rerender(<List place="a" />);

    expect(rowOf(EARPHONE).getByText(IN_ROW_FAILED)).toBeVisible();
    expect(screen.getAllByRole("alert")).toHaveLength(1);
  });

  // ----- 行が無くなった後に届いたとき -----
  it("条件を変えた後に届いた失敗は商品名を添えて一覧の上に出し、もう一度変えると下げる", async () => {
    const { rerender } = render(<List place="a" />);

    const answer = await addAndHold(EARPHONE);
    rerender(<List place="b" />);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    await answer(FAILED);

    expect(screen.getByRole("alert")).toHaveTextContent(EARPHONE_FAILED);
    expect(screen.getByRole("alert")).toHaveTextContent(REASON);
    expect(screen.getByRole("alert").compareDocumentPosition(screen.getByRole("list"))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );

    rerender(<List place="c" />);

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("条件が同じまま一覧が作り直されても、届いた失敗を出し続ける", async () => {
    const { rerender } = render(<List place="a" />);

    const answer = await addAndHold(EARPHONE);
    rerender(<List generation={1} place="a" />);
    await answer(FAILED);
    rerender(<List generation={2} place="a" />);

    expect(screen.getByText(EARPHONE_FAILED)).toBeVisible();
  });

  it("結果の分からない失敗では、追加できなかったと言い切らない", async () => {
    const { rerender } = render(<List place="a" />);

    const answer = await addAndHold(EARPHONE);
    rerender(<List place="b" />);
    await answer(withOpenSubmission(FAILED, EARPHONE.id));

    expect(
      screen.getByText("ワイヤレスイヤホン をカートに追加した結果を確認できませんでした"),
    ).toBeVisible();
    expect(screen.queryByText(EARPHONE_FAILED)).not.toBeInTheDocument();
  });

  it("理由の無い失敗では、見出しごと出さない", async () => {
    const { rerender } = render(<List place="a" />);

    const answer = await addAndHold(EARPHONE);
    rerender(<List place="b" />);
    await answer(failedActionState({}));

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("条件を変えた後に追加できたら、何も出さない", async () => {
    const { rerender } = render(<List place="a" />);

    const answer = await addAndHold(EARPHONE);
    rerender(<List place="b" />);
    await answer(succeededActionState(undefined));

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  // ----- 商品ごとの扱い -----
  it("別の商品の失敗は互いに待たず、新しいものから並べる", async () => {
    const { rerender } = render(<List place="a" />);

    const answerEarphone = await addAndHold(EARPHONE);
    const answerCable = await addAndHold(CABLE);
    rerender(<List place="b" />);
    await answerCable(FAILED);
    expect(screen.getByText(CABLE_FAILED)).toBeVisible();
    await answerEarphone(FAILED);

    const [first, second, ...rest] = screen.getAllByRole("alert");

    expect(first).toHaveTextContent(EARPHONE_FAILED);
    expect(second).toHaveTextContent(CABLE_FAILED);
    expect(rest).toEqual([]);
  });

  it("隠れていた行が失敗を抱えて戻っても、行の無い別の商品の失敗は一覧の上に残す", async () => {
    const { rerender } = render(<List place="a" />);

    const answerEarphone = await addAndHold(EARPHONE);
    rerender(<List place="b" />);
    await answerEarphone(FAILED);
    const answerCable = await addAndHold(CABLE);
    rerender(<List isHidden place="b" />);
    await answerCable({ ...FAILED });
    rerender(<List place="b" />);

    expect(screen.getByText(EARPHONE_FAILED)).toBeVisible();
    expect(rowOf(CABLE).getByText(IN_ROW_FAILED)).toBeVisible();
    expect(screen.queryByText(CABLE_FAILED)).not.toBeInTheDocument();
  });

  it("同じ商品を入れ直して追加できたら、その商品の失敗だけを下げる", async () => {
    const { rerender } = render(<List place="a" />);

    const answerEarphone = await addAndHold(EARPHONE);
    const answerCable = await addAndHold(CABLE);
    rerender(<List place="b" />);
    await answerEarphone(FAILED);
    await answerCable(FAILED);
    addToCartAction.mockResolvedValueOnce(succeededActionState(undefined));
    await add(EARPHONE);

    expect(screen.queryByText(EARPHONE_FAILED)).not.toBeInTheDocument();
    expect(screen.getByText(CABLE_FAILED)).toBeVisible();
  });

  it("同じ商品を入れ直してまた失敗したら、行の中にだけ出す", async () => {
    const { rerender } = render(<List place="a" />);

    const answer = await addAndHold(EARPHONE);
    rerender(<List place="b" />);
    await answer(FAILED);
    addToCartAction.mockResolvedValueOnce(failedActionState({ formError: "売り切れました。" }));
    await add(EARPHONE);

    expect(rowOf(EARPHONE).getByText("売り切れました。")).toBeVisible();
    expect(screen.getAllByRole("alert")).toHaveLength(1);
  });

  it("失敗を出した状態で a11y 自動検査に違反しない", async () => {
    const { container, rerender } = render(<List place="a" />);

    const answer = await addAndHold(EARPHONE);
    rerender(<List place="b" />);
    await answer(FAILED);

    expect((await axe(container)).violations).toEqual([]);
  });
});

describe("useAddToCartFailures", () => {
  it("包まれていなければ null を返す", () => {
    expect(renderHook(useAddToCartFailures).result.current).toBeNull();
  });

  it("包まれていれば、描き直しても同じ操作を返す", () => {
    const { result, rerender } = renderHook(useAddToCartFailures, {
      wrapper: ({ children }) => <AddToCartFailures place="a">{children}</AddToCartFailures>,
    });
    const first = result.current;

    rerender();

    expect(first).not.toBeNull();
    expect(result.current).toBe(first);
  });
});
