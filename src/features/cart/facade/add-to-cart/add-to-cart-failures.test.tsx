// @vitest-environment jsdom

import { act, render, renderHook, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Activity, type ReactNode, startTransition, use, useCallback, useState } from "react";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { axe } from "vitest-axe";

import { PersonalWatch } from "@/components/personal-content";
import { ScreenPersonBoundary } from "@/components/viewer-boundary.fixture";
import { withOpenSubmission } from "@/model/open-submission.fixture";
import type { PersonalDrawing, PersonalView } from "@/model/viewer";

const { addToCartAction } = vi.hoisted(() => ({ addToCartAction: vi.fn() }));

vi.mock("./add-to-cart", () => ({ addToCartAction }));

import { failedAddition } from "./add-to-cart.fixture";
import { AddToCartButton } from "./add-to-cart-button";
import { AddToCartFailures, useAddToCartFailures } from "./add-to-cart-failures";
import { AddToCartMemoryProvider } from "./add-to-cart-memory";
import type { AddToCartState } from "./form-state";

const EARPHONE = { id: "p-1", name: "ワイヤレスイヤホン" };
const CABLE = { id: "p-2", name: "編組ケーブル" };
const REASON = "いまは追加できません。";
const SUCCEEDED: AddToCartState = { status: "success", value: undefined };
const FAILED = failedAddition(REASON);
const GUEST = { viewer: "guest.guest-reference-000001", viewedAs: "guest" } as const;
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
  /** 一覧の隣に置く物。 */
  readonly beside?: ReactNode;
};

/** 条件が変わるか作り直すと、行がすべて別の行になる一覧。 */
function List({ place, generation = 0, isHidden = false, beside }: ListProps) {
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
        {beside}
      </AddToCartFailures>
    </ScreenPersonBoundary>
  );
}

/** 押すと、別の商品を追加できた知らせを、`until` が済むまで描かれない更新として残す。 */
function Postponed({ until }: { readonly until: Promise<void> }) {
  const failures = useAddToCartFailures();
  const [waited, setWaited] = useState<Promise<void> | null>(null);
  if (waited !== null) use(waited);

  const postpone = useCallback(
    () =>
      startTransition(() => {
        failures?.report({
          result: SUCCEEDED,
          productId: CABLE.id,
          productName: CABLE.name,
          isOutcomeOpen: false,
          row: Symbol(CABLE.id),
        });
        setWaited(until);
      }),
    [failures, until],
  );

  return (
    <button onClick={postpone} type="button">
      後回しにする
    </button>
  );
}

/** 押すと、行の無くなった商品の失敗を知らせる。 */
function Failing() {
  const failures = useAddToCartFailures();
  const fail = useCallback(
    () =>
      failures?.report({
        result: FAILED,
        productId: EARPHONE.id,
        productName: EARPHONE.name,
        isOutcomeOpen: false,
        row: Symbol(EARPHONE.id),
      }),
    [failures],
  );

  return (
    <button onClick={fail} type="button">
      失敗を知らせる
    </button>
  );
}

/** 押すたびに条件を次へ進める一覧。押した更新は、待っている後回しの更新に割り込んで描かれる。 */
function Switching({ beside }: Pick<ListProps, "beside">) {
  const [index, setIndex] = useState(0);
  const switchPlace = useCallback(() => setIndex((current) => current + 1), []);

  return (
    <>
      <button onClick={switchPlace} type="button">
        条件を変える
      </button>
      <List beside={beside} place={`${index}`} />
    </>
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
  onTestFinished(() => resolve(SUCCEEDED));
  addToCartAction.mockReturnValueOnce(promise);
  await add(product);

  return (state: AddToCartState) => act(async () => resolve(state));
}

/** 囲んだ物の届き先を見る画面。`discard` は、囲んだ物を違う人の物として捨てる。区画を渡せば、それだけを捨てる。 */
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
  const draw = (next: ReactNode, view: PersonalView, only?: string) => (
    <PersonalWatch
      views={{
        views: new Map(
          arrive.mock.calls.map(([id]) => [
            id,
            only === undefined || only === id ? view : { kind: "shown" },
          ]),
        ),
        reasons: new Set(),
      }}
      watcher={watcher}
    >
      {next}
    </PersonalWatch>
  );
  const { rerender } = render(draw(content, { kind: "shown" }));

  return {
    arrive,
    show: (next: ReactNode) => rerender(draw(next, { kind: "shown" })),
    discard: (next: ReactNode, id?: string) =>
      rerender(draw(next, { kind: "discarded", reason: "changed" }, id)),
  };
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

  it("条件を変えて下げた失敗は、後回しの更新が残っていても、それが済んだ後に戻さない", async () => {
    const { promise, resolve } = Promise.withResolvers<void>();
    render(<Switching beside={<Postponed until={promise} />} />);
    const switchPlace = () => userEvent.click(screen.getByRole("button", { name: "条件を変える" }));

    const answer = await addAndHold(EARPHONE);
    await switchPlace();
    await answer(FAILED);
    await userEvent.click(screen.getByRole("button", { name: "後回しにする" }));
    expect(screen.getByText(EARPHONE_FAILED)).toBeVisible();

    await switchPlace();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    await act(async () => resolve());
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    await switchPlace();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("後回しの更新を待つ間に届いた失敗も、条件を変えると下げ、それが済んだ後に戻さない", async () => {
    const { promise, resolve } = Promise.withResolvers<void>();
    render(
      <Switching
        beside={
          <>
            <Postponed until={promise} />
            <Failing />
          </>
        }
      />,
    );

    await userEvent.click(screen.getByRole("button", { name: "後回しにする" }));
    await userEvent.click(screen.getByRole("button", { name: "失敗を知らせる" }));
    expect(screen.getByText(EARPHONE_FAILED)).toBeVisible();

    await userEvent.click(screen.getByRole("button", { name: "条件を変える" }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    await act(async () => resolve());
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("下げた後に同じ商品の失敗がまた届いたら、一覧の上に出す", async () => {
    const { rerender } = render(<List place="a" />);

    const answerFirst = await addAndHold(EARPHONE);
    rerender(<List place="b" />);
    const answerSecond = await addAndHold(EARPHONE);
    await answerFirst(FAILED);
    rerender(<List place="c" />);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    await answerSecond(FAILED);

    expect(screen.getByText(EARPHONE_FAILED)).toBeVisible();
    rerender(<List place="d" />);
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
    await answer(failedAddition(null));

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("条件を変えた後に追加できたら、何も出さない", async () => {
    const { rerender } = render(<List place="a" />);

    const answer = await addAndHold(EARPHONE);
    rerender(<List place="b" />);
    await answer(SUCCEEDED);

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  // ----- 見ている人が替わったとき -----
  it("一覧の上の失敗だけを操作した人の物として囲み、違う人になったら一覧を残して捨てる", async () => {
    const { arrive, show, discard } = renderWatched(<List place="a" />);

    const answer = await addAndHold(EARPHONE);
    show(<List place="b" />);
    expect(arrive).not.toHaveBeenCalled();
    await answer(FAILED);

    expect(arrive).toHaveBeenCalledOnce();
    expect(arrive.mock.calls[0]?.[2]).toHaveTextContent(EARPHONE_FAILED);
    expect(arrive.mock.calls[0]?.[2]).not.toContainElement(screen.getByRole("list"));

    discard(<List place="b" />);
    show(<List place="b" />);

    expect(screen.queryByText(EARPHONE_FAILED)).not.toBeInTheDocument();
    expect(document.querySelector('[data-slot="personal-content"]')).toBeNull();
    expect(rowOf(EARPHONE).getByRole("button", { name: "カートに追加" })).toBeEnabled();
  });

  it("失敗を、結果に付いた操作した人の物として囲む", async () => {
    const { arrive, show } = renderWatched(<List place="a" />);

    const answer = await addAndHold(EARPHONE);
    show(<List place="b" />);
    await answer(failedAddition(REASON, { ...GUEST, startsHidden: true }));

    expect(arrive).toHaveBeenCalledExactlyOnceWith(
      expect.any(String),
      {
        question: { ...GUEST, attempt: null },
        pair: "x",
        renderId: "render-1",
        origin: null,
        startsHidden: true,
      },
      expect.any(HTMLElement),
    );
  });

  it("並んだ失敗のうち、違う人の物だけを捨てる", async () => {
    const { arrive, show, discard } = renderWatched(<List place="a" />);

    const answerEarphone = await addAndHold(EARPHONE);
    const answerCable = await addAndHold(CABLE);
    show(<List place="b" />);
    await answerEarphone(FAILED);
    await answerCable(failedAddition(REASON, { ...GUEST, renderId: "render-2" }));

    discard(<List place="b" />, arrive.mock.calls[0]?.[0]);

    expect(screen.queryByText(EARPHONE_FAILED)).not.toBeInTheDocument();
    expect(screen.getByText(CABLE_FAILED)).toBeVisible();
  });

  it("同じ商品の失敗が一覧の上で続けて届いたら、区画を作り直して知らせる", async () => {
    const { arrive, show } = renderWatched(<List place="a" />);

    const answerFirst = await addAndHold(EARPHONE);
    show(<List place="b" />);
    const answerSecond = await addAndHold(EARPHONE);
    show(<List place="c" />);
    await answerFirst(FAILED);
    await answerSecond(failedAddition("次の理由", { renderId: "render-2" }));

    expect(new Set(arrive.mock.calls.map(([id]) => id)).size).toBe(2);
    expect(screen.getByRole("alert")).toHaveTextContent("次の理由");
  });

  // ----- 押した順 -----
  it.each([
    { name: "成功", state: SUCCEEDED },
    { name: "失敗", state: failedAddition("先の理由", { renderId: "render-2" }) },
  ])("後に押した方の失敗を、先に押した方の$nameで置き換えない", async ({ state }) => {
    const { rerender } = render(<List place="a" />, { wrapper: AddToCartMemoryProvider });

    const answerFirst = await addAndHold(EARPHONE);
    rerender(<List place="b" />);
    const answerSecond = await addAndHold(EARPHONE);
    rerender(<List place="c" />);
    await answerSecond(FAILED);
    await answerFirst(state);

    expect(screen.getByRole("alert")).toHaveTextContent(EARPHONE_FAILED);
    expect(screen.getByRole("alert")).toHaveTextContent(REASON);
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
    await answerCable(failedAddition(REASON, { renderId: "render-2" }));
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
    addToCartAction.mockResolvedValueOnce(SUCCEEDED);
    await add(EARPHONE);

    expect(screen.queryByText(EARPHONE_FAILED)).not.toBeInTheDocument();
    expect(screen.getByText(CABLE_FAILED)).toBeVisible();
  });

  it("同じ商品を入れ直してまた失敗したら、行の中にだけ出す", async () => {
    const { rerender } = render(<List place="a" />);

    const answer = await addAndHold(EARPHONE);
    rerender(<List place="b" />);
    await answer(FAILED);
    addToCartAction.mockResolvedValueOnce(
      failedAddition("売り切れました。", { renderId: "render-2" }),
    );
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
