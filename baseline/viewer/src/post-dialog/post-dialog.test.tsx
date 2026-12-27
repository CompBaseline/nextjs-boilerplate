// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEffect, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";

import type { Comparison, ImageChange } from "../../../lib/comparison";
import type { CompareClient } from "../client/compare-client";
import { EMPTY_REVIEW, markSeen, type Review, setAccepted, writeComment } from "../review/review";
import { PostDialog, type PostDialogProps } from "./post-dialog";

const FIRST: ImageChange = { path: "a.png", kind: "changed", before: "a1", after: "a2" };
const SECOND: ImageChange = { path: "b.png", kind: "added", before: null, after: "b2" };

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
  images: [FIRST, SECOND],
};

const APPROVED = { approved: true, message: "承認されています" };

const client = {
  comment: vi.fn<CompareClient["comment"]>(),
  approve: vi.fn<CompareClient["approve"]>(),
};

const commented = writeComment(EMPTY_REVIEW, comparison, FIRST, " 余白 ");
const acceptAll = (review: Review) =>
  comparison.images.reduce((current, image) => setAccepted(current, image, true), review);

beforeEach(() => {
  vi.spyOn(window.history, "back").mockImplementation(() => undefined);
  client.comment.mockReset().mockResolvedValue();
  client.approve.mockReset().mockResolvedValue(APPROVED);
});

type OwnerProps = Omit<PostDialogProps, "changeReview"> & {
  readonly onReview: (review: Review) => void;
};

function Owner({ review: initial, onReview, ...rest }: OwnerProps) {
  const [review, changeReview] = useState(initial);
  useEffect(() => onReview(review), [onReview, review]);

  return <PostDialog {...rest} changeReview={changeReview} review={review} />;
}

function show(review: Review, overrides: Partial<OwnerProps> = {}) {
  const calls = { onOpenChange: vi.fn(), onPosted: vi.fn() };
  const onReview = vi.fn<OwnerProps["onReview"]>();
  const props = { client, comparison, onReview, open: true, readOnlyReason: null, ...calls };
  render(<Owner {...props} {...overrides} review={review} />);

  return { ...calls, review: () => onReview.mock.lastCall?.[0] };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.history.replaceState(null, "");
});

function facts(): Record<string, string | null> {
  return Object.fromEntries(
    screen
      .getAllByRole("term")
      .map((term) => [term.textContent, term.nextElementSibling?.textContent ?? null]),
  );
}

function yes(): HTMLElement {
  return screen.getByRole("button", { name: "はい" });
}

describe("PostDialog", () => {
  // ----- 正常系 -----
  it("送るものと、まだ見ていない画像の枚数を見せる", async () => {
    show(markSeen(setAccepted(commented, FIRST, true), FIRST));

    expect(facts()).toEqual({
      コメント: "1 件",
      承認した画像: "1 / 2 枚",
      まだ見ていない画像: "1 枚",
      "baseline-approve": "付けません（承認していない画像が 1 枚あるため）",
    });
    expect((await axe(document.body)).violations).toEqual([]);
  });

  it("コメントだけを送り、ラベルは付けない", async () => {
    const { onPosted, review } = show(commented);

    await userEvent.setup().click(yes());

    expect(client.comment.mock.calls).toEqual([
      [
        "7:a:b",
        [
          {
            path: "a.png",
            text: "余白",
            before: { pointer: "a", sha: "a1" },
            after: { pointer: "b", sha: "a2" },
          },
        ],
      ],
    ]);
    expect(client.approve).not.toHaveBeenCalled();
    expect(onPosted.mock.calls).toEqual([
      ["#7: コメントを 1 件送りました。手元の画像と一覧は片付けました。"],
    ]);
    expect(review()?.comments).toEqual({});
  });

  it("全部の画像を承認していれば、コメントが無くてもラベルだけを付ける", async () => {
    const { onPosted, review } = show(acceptAll(EMPTY_REVIEW));
    expect(facts()["baseline-approve"]).toBe("付けます（全部の画像を承認したため）");

    await userEvent.setup().click(yes());

    expect(client.comment).not.toHaveBeenCalled();
    expect(client.approve.mock.calls).toEqual([["7:a:b"]]);
    expect(onPosted.mock.calls).toEqual([
      [
        "#7: baseline-approve を付けました。承認の判定: 承認されています 手元の画像と一覧は片付けました。",
      ],
    ]);
    expect(review()).toEqual(acceptAll(EMPTY_REVIEW));
  });

  it("コメントを送り終えてから、ラベルを付ける", async () => {
    const sending = Promise.withResolvers<void>();
    client.comment.mockReturnValueOnce(sending.promise);
    const { onPosted } = show(acceptAll(commented));

    await userEvent.setup().click(yes());
    expect(client.approve).not.toHaveBeenCalled();
    sending.resolve();

    await waitFor(() => expect(onPosted).toHaveBeenCalledOnce());
    expect(client.approve).toHaveBeenCalledOnce();
  });

  it("送っている間は、閉じることも、もう 1 度送ることもできない", async () => {
    const user = userEvent.setup();
    const sending = Promise.withResolvers<void>();
    client.comment.mockReturnValueOnce(sending.promise);
    const { onOpenChange, onPosted } = show(commented);

    await user.click(yes());
    await user.click(screen.getByRole("button", { name: /送っています/ }));
    await user.keyboard("{Escape}");

    expect(client.comment).toHaveBeenCalledOnce();
    expect(onOpenChange).not.toHaveBeenCalled();
    sending.resolve();
    await waitFor(() => expect(onPosted).toHaveBeenCalledOnce());
  });

  it("「いいえ」で、何も送らずに閉じる", async () => {
    const { onOpenChange } = show(commented);

    await userEvent.setup().click(screen.getByRole("button", { name: "いいえ" }));

    expect(onOpenChange.mock.calls).toEqual([[false]]);
    expect(client.comment).not.toHaveBeenCalled();
  });

  it("開いたときの Enter を押し続けても、答えたことにしない", () => {
    show(commented);

    expect(fireEvent.keyDown(yes(), { key: "Enter", repeat: true })).toBe(false);
    expect(fireEvent.keyDown(yes(), { key: "Enter" })).toBe(true);
  });

  // ----- 異常系 -----
  it.each([
    {
      name: "まだ何もしていない",
      change: {},
      next: "コメントを書くか、全部の画像を承認してください。",
    },
    { name: "承認できない", change: { merged: true }, next: "コメントを書いてください。" },
  ])("$name PR で送るものが無ければ、することを伝えて送らせない", ({ change, next }) => {
    show(EMPTY_REVIEW, { comparison: { ...comparison, ...change } });

    expect(screen.getByText(`送るものがありません。${next}`)).toBeInTheDocument();
    expect(yes()).toBeDisabled();
  });

  it("merge 済みの PR では、全部を承認していても、ラベルを付けずに理由を伝える", async () => {
    show(acceptAll(commented), { comparison: { ...comparison, merged: true } });
    expect(facts()["baseline-approve"]).toBe("付けません（merge 済みの PR のため）");

    await userEvent.setup().click(yes());

    expect(client.comment).toHaveBeenCalledOnce();
    expect(client.approve).not.toHaveBeenCalled();
  });

  it("見るだけの起動では、理由を伝えて送らせない", () => {
    show(acceptAll(commented), { readOnlyReason: "投稿できません。" });

    expect(screen.getByText("投稿できません。")).toBeInTheDocument();
    expect(yes()).toBeDisabled();
  });

  it("コメントを送れなければ、ラベルも付けず、書いたものを残す", async () => {
    client.comment.mockRejectedValueOnce(new Error("切断。"));
    const { onPosted, review } = show(acceptAll(commented));

    await userEvent.setup().click(yes());

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "コメントを送れませんでした切断。コメントも画像も、手元に残してあります。baseline-approve も付けていません。",
    );
    expect(client.approve).not.toHaveBeenCalled();
    expect(onPosted).not.toHaveBeenCalled();
    expect(review()).toEqual(acceptAll(commented));
  });

  it("ラベルだけ失敗したら、送り直しではコメントを送らない", async () => {
    const user = userEvent.setup();
    client.approve.mockRejectedValueOnce(new Error("権限がありません。"));
    const { onPosted } = show(acceptAll(commented));

    await user.click(yes());
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "baseline-approve を付けられませんでした権限がありません。コメント 1 件は送れています。",
    );

    await user.click(yes());
    await waitFor(() => expect(onPosted).toHaveBeenCalledOnce());
    expect(client.comment).toHaveBeenCalledOnce();
    expect(client.approve).toHaveBeenCalledTimes(2);
  });

  it("コメントが無いときのラベルの失敗では、コメントに触れない", async () => {
    client.approve.mockRejectedValueOnce("切断");
    show(acceptAll(EMPTY_REVIEW));

    await userEvent.setup().click(yes());

    expect(await screen.findByRole("alert")).toHaveTextContent(
      /^baseline-approve を付けられませんでした理由が分かりません。$/,
    );
  });

  it("コメントだけの送信が失敗したときは、ラベルに触れない。閉じると失敗の表示も消える", async () => {
    const user = userEvent.setup();
    client.comment.mockRejectedValueOnce(new Error("切断。"));
    const { onOpenChange } = show(commented);
    await user.click(yes());
    expect(await screen.findByRole("alert")).not.toHaveTextContent("baseline-approve");

    await user.click(screen.getByRole("button", { name: "いいえ" }));

    expect(onOpenChange.mock.calls).toEqual([[false]]);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
