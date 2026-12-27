// @vitest-environment jsdom

import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEffect, useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";

import type { Comparison, ImageChange } from "../../../lib/comparison";
import type { CompareClient } from "../client/compare-client";
import { EMPTY_REVIEW, isAccepted, isSeen, type Review, writeComment } from "../review/review";
import type { ImagePairState } from "../use-image-pair/use-image-pair";
import { ImageCompare } from "./image-compare";

const { useImagePair } = vi.hoisted(() => ({ useImagePair: vi.fn() }));

vi.mock("../use-image-pair/use-image-pair", () => ({ useImagePair }));

const CHANGED: ImageChange = { path: "story/a.png", kind: "changed", before: "a1", after: "a2" };
const ADDED: ImageChange = { path: "story/b.png", kind: "added", before: null, after: "b2" };
const REMOVED: ImageChange = { path: "story/c.png", kind: "removed", before: "c1", after: null };

const comparison: Comparison = {
  key: "7:a:b",
  pullRequest: 7,
  title: "題",
  merged: false,
  open: true,
  head: "c",
  before: "a",
  after: "b",
  movement: "moved",
  pointerPullRequest: null,
  images: [CHANGED, ADDED, REMOVED],
};

const picture = { url: "blob:after", width: 10, height: 10 };

const BOTH: ImagePairState = {
  status: "ready",
  pair: {
    before: { ...picture, url: "blob:before" },
    after: picture,
    diff: { width: 1, height: 1, data: new Uint8ClampedArray(4), count: 1_234 },
  },
};

const image = vi.fn<CompareClient["image"]>();
const client = { image };

const scrollBy = vi.fn();

const untouched = { onHelp: vi.fn(), review: EMPTY_REVIEW, changeReview: vi.fn(), saved: true };

function visible(): string[] {
  return [...screen.queryAllByRole("img"), ...screen.queryAllByRole("figure")]
    .filter((element) => !element.classList.contains("invisible"))
    .map((element) => element.getAttribute("src") ?? element.getAttribute("aria-label") ?? "");
}

beforeEach(() => {
  scrollBy.mockReset();
  Element.prototype.scrollBy = scrollBy;
  image.mockReset().mockResolvedValue(new Blob());
  useImagePair.mockReset().mockReturnValue({ status: "loading" });
});

function show(selected: number, onSelect = vi.fn()) {
  const target = comparison.images[selected] ?? CHANGED;
  const result = render(
    <ImageCompare
      {...untouched}
      client={client}
      comparison={comparison}
      image={target}
      onSelect={onSelect}
      selected={selected}
    />,
  );

  return { ...result, onSelect };
}

type OwnerProps = {
  readonly onSelect: (index: number) => void;
  readonly initial?: Review;
  readonly onReview: (review: Review) => void;
};

function Owner({ initial = EMPTY_REVIEW, onSelect, onReview }: OwnerProps) {
  const [review, changeReview] = useState(initial);
  useEffect(() => onReview(review), [onReview, review]);

  return (
    <ImageCompare
      changeReview={changeReview}
      client={client}
      comparison={comparison}
      image={CHANGED}
      onHelp={vi.fn()}
      onSelect={onSelect}
      review={review}
      saved={true}
      selected={0}
    />
  );
}

function showReviewing(state: ImagePairState = BOTH) {
  useImagePair.mockReturnValue(state);
  const onSelect = vi.fn();
  const onReview = vi.fn<OwnerProps["onReview"]>();
  render(<Owner onReview={onReview} onSelect={onSelect} />);

  return { onSelect, review: () => onReview.mock.lastCall?.[0] ?? EMPTY_REVIEW };
}

function position(): HTMLElement {
  const [first] = screen.getAllByRole("status");
  if (first === undefined) throw new Error("枚数の表示がありません");

  return first;
}

function pressed(): string[] {
  return ["変更前（←）", "変更後（→）", "違う所を塗る（D）"].filter(
    (name) => screen.getByRole("button", { name }).getAttribute("aria-pressed") === "true",
  );
}

describe("ImageCompare", () => {
  it("はじめは変更後を見せる", () => {
    show(0);

    expect(pressed()).toEqual(["変更後（→）"]);
  });

  it("← で変更前、→ で変更後を見せ、同じキーをもう 1 度押しても戻らない", async () => {
    const user = userEvent.setup();
    show(0);

    await user.keyboard("{ArrowLeft}{ArrowLeft}");
    expect(pressed()).toEqual(["変更前（←）"]);
    await user.keyboard("{ArrowRight}{ArrowRight}");
    expect(pressed()).toEqual(["変更後（→）"]);
  });

  it("D で違う所を塗り、もう 1 度押すと変更後に戻る", async () => {
    const user = userEvent.setup();
    show(0);

    await user.keyboard("d");
    expect(pressed()).toEqual(["違う所を塗る（D）"]);
    await user.keyboard("d");
    expect(pressed()).toEqual(["変更後（→）"]);
  });

  it("D を押し続けても、点滅させない", () => {
    show(0);

    fireEvent.keyDown(document.body, { key: "d" });
    fireEvent.keyDown(document.body, { key: "d", repeat: true });

    expect(pressed()).toEqual(["違う所を塗る（D）"]);
  });

  it("ボタンでも同じ操作ができる", async () => {
    const user = userEvent.setup();
    show(0);

    await user.click(screen.getByRole("button", { name: "変更前（←）" }));
    expect(pressed()).toEqual(["変更前（←）"]);
    await user.click(screen.getByRole("button", { name: "変更後（→）" }));
    expect(pressed()).toEqual(["変更後（→）"]);
    await user.click(screen.getByRole("button", { name: "違う所を塗る（D）" }));
    expect(pressed()).toEqual(["違う所を塗る（D）"]);
  });

  it.each([
    { selected: 1, only: "変更後（→）", missing: "変更前（←）" },
    { selected: 2, only: "変更前（←）", missing: "変更後（→）" },
  ])("片方しか無い画像では「$only」のまま動かない", async ({ selected, only, missing }) => {
    const user = userEvent.setup();
    show(selected);

    await user.keyboard("{ArrowLeft}{ArrowRight}d{ArrowLeft}");

    expect(pressed()).toEqual([only]);
    expect(screen.getByRole("button", { name: missing })).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByRole("button", { name: "違う所を塗る（D）" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
  });

  it("別の画像へ移ったら、変更後から見せる", async () => {
    const other: ImageChange = { ...CHANGED, path: "story/other.png" };
    const { rerender } = show(0);
    await userEvent.setup().keyboard("{ArrowLeft}");

    rerender(
      <ImageCompare
        {...untouched}
        client={client}
        comparison={comparison}
        image={other}
        onSelect={vi.fn()}
        selected={0}
      />,
    );

    expect(pressed()).toEqual(["変更後（→）"]);
  });

  it("↑ と ↓、同じ名前のボタンで、隣の画像へ移る", async () => {
    const user = userEvent.setup();
    const { onSelect } = show(1);

    await user.keyboard("{ArrowUp}{ArrowDown}");
    await user.click(screen.getByRole("button", { name: "上の画像（↑）" }));
    await user.click(screen.getByRole("button", { name: "下の画像（↓）" }));

    expect(onSelect.mock.calls).toEqual([[0], [2], [0], [2]]);
  });

  it.each([
    { edge: "先頭", selected: 0, key: "{ArrowUp}", name: "上の画像（↑）" },
    { edge: "末尾", selected: 2, key: "{ArrowDown}", name: "下の画像（↓）" },
  ])("$edge の画像では、その先へ移らない", async ({ selected, key, name }) => {
    const user = userEvent.setup();
    const { onSelect } = show(selected);
    const button = screen.getByRole("button", { name });

    await user.keyboard(key);
    await user.click(button);

    expect(button).toHaveAttribute("aria-disabled", "true");
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("キーで、見えている画像そのものが入れ替わる", async () => {
    const user = userEvent.setup();
    useImagePair.mockReturnValue(BOTH);
    show(0);

    expect(visible()).toEqual(["blob:after"]);
    await user.keyboard("{ArrowLeft}");
    expect(visible()).toEqual(["blob:before"]);
    await user.keyboard("d");
    expect(visible()).toEqual(["違う所: a"]);
    await user.keyboard("{ArrowRight}");
    expect(visible()).toEqual(["blob:after"]);
  });

  it("削除された画像では、変更前の画像を見せる", () => {
    useImagePair.mockReturnValue({
      status: "ready",
      pair: { before: { ...picture, url: "blob:before" }, after: null, diff: null },
    });
    show(2);

    expect(visible()).toEqual(["blob:before"]);
  });

  it.each([
    { modifier: "ctrlKey", key: "ArrowLeft", by: { left: -80 } },
    { modifier: "ctrlKey", key: "ArrowRight", by: { left: 80 } },
    { modifier: "ctrlKey", key: "ArrowUp", by: { top: -80 } },
    { modifier: "ctrlKey", key: "ArrowDown", by: { top: 80 } },
    { modifier: "shiftKey", key: "ArrowLeft", by: { left: -80 } },
    { modifier: "shiftKey", key: "ArrowRight", by: { left: 80 } },
    { modifier: "shiftKey", key: "ArrowUp", by: { top: -80 } },
    { modifier: "shiftKey", key: "ArrowDown", by: { top: 80 } },
  ])("$modifier と $key では、画像の面をスクロールし、見せ方も画像も替えない", (press) => {
    const { modifier, key, by } = press;
    useImagePair.mockReturnValue(BOTH);
    const { onSelect } = show(0);
    fireEvent.keyDown(document.body, { key: "ArrowLeft" });

    expect(fireEvent.keyDown(document.body, { key, [modifier]: true })).toBe(false);

    expect(scrollBy.mock.calls).toEqual([[by]]);
    expect(scrollBy.mock.contexts).toEqual([screen.getByRole("region", { name: "画像" })]);
    expect(pressed()).toEqual(["変更前（←）"]);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("画像を読み込む間は、Shift と矢印を押しても何も動かない", () => {
    const { onSelect } = show(1);

    fireEvent.keyDown(document.body, { key: "ArrowDown", shiftKey: true });

    expect(scrollBy).not.toHaveBeenCalled();
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("使わないキーと Ctrl+F は、ブラウザーか上の画面に任せる", () => {
    show(0);

    expect(fireEvent.keyDown(document.body, { key: "f", ctrlKey: true })).toBe(true);
    expect(position()).not.toHaveTextContent("原寸");

    expect(fireEvent.keyDown(document.body, { key: "Enter", ctrlKey: true })).toBe(true);
    expect(fireEvent.keyDown(document.body, { key: "End" })).toBe(true);
  });

  it("次の画像を先に読み、失敗しても画面に出さない", async () => {
    const asked: string[] = [];
    const failing = {
      image: async (key: string, sha: string) => {
        asked.push(`${key} ${sha}`);
        throw new Error("切断");
      },
    };
    render(
      <ImageCompare
        {...untouched}
        client={failing}
        comparison={comparison}
        image={ADDED}
        onSelect={vi.fn()}
        selected={1}
      />,
    );
    await act(() => new Promise((resolve) => setTimeout(resolve)));

    expect(asked).toEqual(["7:a:b c1"]);
    expect(screen.queryByText("切断")).not.toBeInTheDocument();
  });

  it("末尾の画像では、先に読むものが無い", () => {
    show(2);

    expect(image).not.toHaveBeenCalled();
  });

  it.each([
    { name: "画像", state: BOTH },
    { name: "読み込めなかった理由", state: { status: "failed", message: "切断" } },
  ])("$name を見せる状態に、アクセシビリティの違反が無い", async ({ state }) => {
    useImagePair.mockReturnValue(state);
    const { container } = show(0);

    expect((await axe(container)).violations).toEqual([]);
  });

  it("F で原寸にし、もう 1 度押すと幅に合わせる。押し続けても 1 度だけ切り替える", async () => {
    const user = userEvent.setup();
    useImagePair.mockReturnValue(BOTH);
    show(0);
    const canvas = screen.getByRole("region", { name: "画像" }).firstElementChild;

    fireEvent.keyDown(document.body, { key: "f" });
    fireEvent.keyDown(document.body, { key: "f", repeat: true });
    expect(position()).toHaveTextContent("・原寸");
    expect(canvas).not.toHaveStyle({ maxWidth: "100%" });

    await user.keyboard("f");
    expect(position()).not.toHaveTextContent("原寸");
    expect(canvas).toHaveStyle({ maxWidth: "100%" });
  });

  it("ヘルプのボタンを押すと、ヘルプを出すよう頼む", async () => {
    const onHelp = vi.fn();
    render(
      <ImageCompare
        {...untouched}
        client={client}
        comparison={comparison}
        image={CHANGED}
        onHelp={onHelp}
        onSelect={vi.fn()}
        selected={0}
      />,
    );

    await userEvent.setup().click(screen.getByRole("button", { name: "ヘルプ（H）" }));

    expect(onHelp).toHaveBeenCalledOnce();
  });

  it("読み込んでいる間と、読み込めなかった理由を伝える", () => {
    const { rerender } = show(0);
    expect(screen.getByText("画像を読み込んでいます。")).toBeInTheDocument();
    expect(position()).toHaveTextContent("1 / 3 枚");

    useImagePair.mockReturnValue({ status: "failed", message: "切断" });
    rerender(
      <ImageCompare
        {...untouched}
        client={client}
        comparison={comparison}
        image={CHANGED}
        onSelect={vi.fn()}
        selected={0}
      />,
    );
    expect(screen.getByText("画像を読み込めませんでした")).toBeInTheDocument();
    expect(screen.getByText("切断")).toBeInTheDocument();
  });

  it.each([
    { selected: 0, state: BOTH, summary: "1 / 3 枚 ・違う画素 1,234" },
    {
      selected: 1,
      state: { status: "ready", pair: { before: null, after: picture, diff: null } },
      summary: "2 / 3 枚 ・新規の画像",
    },
    {
      selected: 2,
      state: { status: "ready", pair: { before: picture, after: null, diff: null } },
      summary: "3 / 3 枚 ・削除された画像",
    },
  ])("読み終えたら「$summary」と伝える", ({ selected, state, summary }) => {
    useImagePair.mockReturnValue(state);
    show(selected);

    expect(position()).toHaveTextContent(summary);
  });

  it("画像を見せ終えたら、見た画像として残す", () => {
    const { review } = showReviewing();

    expect(isSeen(review(), CHANGED)).toBe(true);
    expect(isSeen(review(), ADDED)).toBe(false);
  });

  it("画像を見せる前は、見たことにも、承認したことにもならない", async () => {
    const { review } = showReviewing({ status: "loading" });

    await userEvent.setup().keyboard("{Enter}");

    expect(isSeen(review(), CHANGED)).toBe(false);
    expect(isAccepted(review(), CHANGED)).toBe(false);
    expect(screen.getByRole("button", { name: "承認（Enter）" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
  });

  it("Enter で承認して次へ移り、承認済みの画像では外して留まる", async () => {
    const user = userEvent.setup();
    const { review, onSelect } = showReviewing();

    await user.keyboard("{Enter}");
    expect(isAccepted(review(), CHANGED)).toBe(true);
    expect(onSelect.mock.calls).toEqual([[1]]);

    await user.keyboard("{Enter}");
    expect(isAccepted(review(), CHANGED)).toBe(false);
    expect(onSelect).toHaveBeenCalledOnce();
  });

  it("Enter を押し続けても、1 度だけ効く", () => {
    const { review } = showReviewing();

    fireEvent.keyDown(document.body, { key: "Enter" });
    fireEvent.keyDown(document.body, { key: "Enter", repeat: true });

    expect(isAccepted(review(), CHANGED)).toBe(true);
  });

  it.each(["Delete", "Backspace"])(
    "%s を押し続けて届いたものでは、コメントを消さない",
    async (key) => {
      const { review } = showReviewing();
      await userEvent.setup().keyboard(" 余白{Enter}");

      fireEvent.keyDown(document.body, { key, repeat: true });
      expect(review().comments[CHANGED.path]?.text).toBe("余白");

      fireEvent.keyDown(document.body, { key });
      expect(review().comments).toEqual({});
    },
  );

  it("Space で欄に入って書き、見えている前後の版と一緒に残す", async () => {
    const user = userEvent.setup();
    const { review } = showReviewing();

    await user.keyboard(" ");
    await user.keyboard("d f{Enter}");

    expect(review().comments[CHANGED.path]).toEqual({
      text: "d f",
      before: { pointer: "a", sha: "a1" },
      after: { pointer: "b", sha: "a2" },
    });
    expect(pressed()).toEqual(["変更後（→）"]);
    expect(isAccepted(review(), CHANGED)).toBe(false);
  });

  it("書いた後に画像が変わっていれば、文を残して伝え、書き直すと伝えるのをやめる", async () => {
    const user = userEvent.setup();
    const notice = /前の画像に書いたコメントです/;
    useImagePair.mockReturnValue(BOTH);
    const past = writeComment(
      EMPTY_REVIEW,
      { before: "a", after: "p" },
      { ...CHANGED, after: "a0" },
      "余白",
    );
    render(<Owner initial={past} onReview={vi.fn()} onSelect={vi.fn()} />);

    expect(screen.getByRole("textbox")).toHaveValue("余白");
    expect(screen.getByText(notice)).toBeInTheDocument();

    await user.keyboard(" ");
    await user.keyboard("が違う{Enter}");

    expect(screen.getByRole("textbox")).toHaveValue("余白が違う");
    expect(screen.queryByText(notice)).not.toBeInTheDocument();
  });

  it.each(["{Delete}", "{Backspace}"])("%s でコメントを消し、元に戻せる", async (key) => {
    const user = userEvent.setup();
    const { review } = showReviewing();
    await user.keyboard(" ");
    await user.keyboard("余白{Enter}");

    await user.keyboard(key);
    expect(review().comments).toEqual({});

    await user.click(screen.getByRole("button", { name: "元に戻す" }));
    expect(review().comments[CHANGED.path]?.text).toBe("余白");
  });
});
