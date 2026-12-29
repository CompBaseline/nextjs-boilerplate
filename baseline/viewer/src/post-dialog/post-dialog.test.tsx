// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEffect, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";

import { overlayHistoryStore } from "@/components/design-system/overlay/overlay-history-store";

import type { Comparison, ImageChange } from "../../../lib/comparison";
import type { PostResult } from "../../../lib/review-comment";
import type { CompareClient } from "../client/compare-client";
import { EMPTY_REVIEW, markSeen, type Review, setAccepted, writeComment } from "../review/review";
import type { ChangeReview } from "../use-review/use-review";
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

const SENT: PostResult = {
  commented: true,
  posted: true,
  comments: 1,
  labelled: false,
  verdict: null,
  labelKept: false,
  failure: null,
};
const APPROVED: PostResult = {
  ...SENT,
  labelled: true,
  verdict: { approved: true, message: "承認されています" },
};

const OUTGOING = {
  path: "a.png",
  text: "余白",
  before: { pointer: "a", sha: "a1" },
  after: { pointer: "b", sha: "a2" },
};
const EVERYTHING = [
  { path: "a.png", before: "a1", after: "a2" },
  { path: "b.png", before: null, after: "b2" },
];

const client = {
  post: vi.fn<CompareClient["post"]>(),
};

const commented = writeComment(EMPTY_REVIEW, comparison, FIRST, " 余白 ");
const acceptAll = (review: Review) =>
  comparison.images.reduce((current, image) => setAccepted(current, image, true), review);

beforeEach(() => {
  window.history.replaceState(null, "");
  window.dispatchEvent(new Event("pageshow"));
  client.post.mockReset().mockResolvedValue(SENT);
});

type OwnerProps = Omit<PostDialogProps, "changeReview"> & {
  readonly onReview: (review: Review, change: ChangeReview) => void;
};

function Owner({ review: initial, onReview, ...rest }: OwnerProps) {
  const [review, changeReview] = useState(initial);
  useEffect(() => onReview(review, changeReview), [onReview, review]);

  return <PostDialog {...rest} changeReview={changeReview} review={review} />;
}

function show(review: Review, overrides: Partial<OwnerProps> = {}) {
  const calls = { onOpenChange: vi.fn(), onPosted: vi.fn() };
  const onReview = vi.fn<OwnerProps["onReview"]>();
  const props = {
    client,
    comparison,
    onReview,
    open: true,
    readOnlyReason: null,
    statusPosted: false,
    ...calls,
  };
  render(<Owner {...props} {...overrides} review={review} />);

  return {
    ...calls,
    review: () => onReview.mock.lastCall?.[0],
    change: (next: () => Review) => act(() => onReview.mock.lastCall?.[1](next)),
  };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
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

  it.each([
    { name: "1 枚も承認していない", review: commented, accepted: [] },
    {
      name: "一部だけ承認した",
      review: setAccepted(commented, FIRST, true),
      accepted: EVERYTHING.slice(0, 1),
    },
  ])("$name なら、コメントと、承認した画像を送る", async ({ review: written, accepted }) => {
    const { onPosted, review } = show(written);

    await userEvent.setup().click(yes());

    expect(client.post.mock.calls).toEqual([["7:a:b", { comments: [OUTGOING], accepted }]]);
    expect(onPosted.mock.calls).toEqual([
      [
        {
          title: "投稿しました",
          message: "#7: コメントを 1 件送りました。手元の画像と一覧は片付けました。",
        },
      ],
    ]);
    await waitFor(() => expect(review()?.comments).toEqual({}));
  });

  it("コメントが無くても、一部の承認だけを送れる", async () => {
    client.post.mockResolvedValueOnce({ ...SENT, comments: 0 });
    const { onPosted } = show(setAccepted(EMPTY_REVIEW, FIRST, true));

    await userEvent.setup().click(yes());

    expect(client.post.mock.calls).toEqual([
      ["7:a:b", { comments: [], accepted: EVERYTHING.slice(0, 1) }],
    ]);
    expect(onPosted.mock.calls).toEqual([
      [
        {
          title: "投稿しました",
          message: "#7: 承認の状況を送りました。手元の画像と一覧は片付けました。",
        },
      ],
    ]);
  });

  it("全部の画像を承認していれば、コメントが無くても、承認した画像の中身を添えて頼む", async () => {
    client.post.mockResolvedValueOnce({ ...APPROVED, comments: 0 });
    const { onPosted, review } = show(acceptAll(EMPTY_REVIEW));
    expect(facts()["baseline-approve"]).toBe("付けます（全部の画像を承認したため）");

    await userEvent.setup().click(yes());

    expect(client.post.mock.calls).toEqual([["7:a:b", { comments: [], accepted: EVERYTHING }]]);
    expect(onPosted.mock.calls).toEqual([
      [
        {
          title: "投稿しました",
          message:
            "#7: 承認の状況を送りました。baseline-approve を付けました。承認の判定: 承認されています 手元の画像と一覧は片付けました。",
        },
      ],
    ]);
    await waitFor(() => expect(review()).toEqual(acceptAll(EMPTY_REVIEW)));
  });

  it("コメントと承認は、1 度にまとめて送る", async () => {
    show(acceptAll(commented));

    await userEvent.setup().click(yes());

    expect(client.post.mock.calls).toEqual([
      ["7:a:b", { comments: [OUTGOING], accepted: EVERYTHING }],
    ]);
  });

  it("送っている間は、閉じることも、もう 1 度送ることもできない", async () => {
    const user = userEvent.setup();
    const sending = Promise.withResolvers<PostResult>();
    client.post.mockReturnValueOnce(sending.promise);
    const { onOpenChange, onPosted } = show(commented);

    await user.click(yes());
    const dialog = screen.getByRole("alertdialog");
    await user.click(screen.getByRole("button", { name: /送っています/ }));
    await user.keyboard("{Escape}");

    expect(client.post).toHaveBeenCalledOnce();
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.getByRole("alertdialog")).toBe(dialog);
    sending.resolve(SENT);
    await waitFor(() => expect(onPosted).toHaveBeenCalledOnce());
  });

  it("送っている間に「戻る」を押しても閉じず、次の「戻る」のための 1 件へ進み直す", async () => {
    const sending = Promise.withResolvers<PostResult>();
    client.post.mockReturnValueOnce(sending.promise);
    const { onOpenChange, onPosted } = show(commented);
    await userEvent.setup().click(yes());
    const go = vi.spyOn(window.history, "go");

    window.history.back();
    await waitFor(() => expect(go).toHaveBeenCalledExactlyOnceWith(1));
    await waitFor(() =>
      expect(window.history.state).toMatchObject({ overlayHistory: { step: 1 } }),
    );

    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
    expect(onOpenChange).not.toHaveBeenCalled();
    sending.resolve(SENT);
    await waitFor(() => expect(onPosted).toHaveBeenCalledOnce());
  });

  it("送っている間でも、画面を離れたら閉じたことを伝える", async () => {
    client.post.mockReturnValueOnce(new Promise(() => undefined));
    const { onOpenChange } = show(commented);
    await userEvent.setup().click(yes());

    act(() => overlayHistoryStore.dismissAll());

    expect(onOpenChange.mock.calls).toEqual([[false]]);
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("「いいえ」で、何も送らずに閉じる", async () => {
    const { onOpenChange } = show(commented);

    await userEvent.setup().click(screen.getByRole("button", { name: "いいえ" }));

    expect(onOpenChange.mock.calls).toEqual([[false]]);
    expect(client.post).not.toHaveBeenCalled();
  });

  it("開いてすぐの Enter だけで送る", async () => {
    show(commented);
    expect(yes()).toHaveFocus();

    await userEvent.setup().keyboard("{Enter}");

    expect(client.post).toHaveBeenCalledOnce();
  });

  it("承認していない画像があれば、枚数とラベルが付かないことを、ダイアログの説明として伝える", () => {
    show(setAccepted(commented, FIRST, true));

    expect(screen.getByRole("alertdialog")).toHaveAccessibleDescription(
      "#7 に投稿します。投稿すると、手元の画像と一覧を片付けます。 承認していない画像が 1 枚あります。このまま送ると、baseline-approve は付きません。",
    );
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it.each([
    { name: "全部を承認している", review: acceptAll(commented), overrides: {} },
    { name: "送るものが無い", review: EMPTY_REVIEW, overrides: {} },
    {
      name: "見るだけの起動",
      review: commented,
      overrides: { readOnlyReason: "投稿できません。" },
    },
    {
      name: "ラベルを付けられない PR",
      review: commented,
      overrides: { comparison: { ...comparison, merged: true } },
    },
  ])("$name なら、承認のし忘れを伝えない", ({ review, overrides }) => {
    show(review, overrides);

    expect(screen.queryByText(/承認していない画像が \d+ 枚あります/)).toBeNull();
  });

  it("ラベルが前から付いていて残ったなら、送った後の文で伝える", async () => {
    client.post.mockResolvedValueOnce({ ...SENT, labelKept: true });
    const { onPosted } = show(commented);

    await userEvent.setup().keyboard("{Enter}");

    expect(onPosted.mock.calls).toEqual([
      [
        {
          title: "投稿しました",
          message:
            "#7: コメントを 1 件送りました。baseline-approve は付いたままです。外すときは、GitHub の画面で外してください。手元の画像と一覧は片付けました。",
        },
      ],
    ]);
  });

  it("送れなかったら「はい」に戻り、Enter だけで送り直せる", async () => {
    const user = userEvent.setup();
    const first = Promise.withResolvers<PostResult>();
    client.post.mockReturnValueOnce(first.promise);
    const { onPosted } = show(commented);

    await user.keyboard("{Enter}");
    act(() => screen.getByRole("alertdialog").focus());
    expect(screen.getByRole("alertdialog")).toHaveFocus();
    first.reject(new Error("切断。"));
    await screen.findByRole("alert");
    expect(yes()).toHaveFocus();
    await user.keyboard("{Enter}");

    await waitFor(() => expect(onPosted).toHaveBeenCalledOnce());
  });

  it("Esc で、送らずに閉じる", async () => {
    const { onOpenChange } = show(commented);

    await userEvent.setup().keyboard("{Escape}");

    expect(onOpenChange.mock.calls).toEqual([[false]]);
    expect(client.post).not.toHaveBeenCalled();
  });

  it.each([
    { name: "送るものが無い", review: EMPTY_REVIEW, readOnlyReason: null },
    { name: "見るだけの起動", review: commented, readOnlyReason: "投稿できません。" },
  ])("$name なら「いいえ」に居て、Enter では送らずに閉じる", async ({ review, readOnlyReason }) => {
    const { onOpenChange } = show(review, { readOnlyReason });
    expect(screen.getByRole("button", { name: "いいえ" })).toHaveFocus();

    await userEvent.setup().keyboard("{Enter}");

    expect(client.post).not.toHaveBeenCalled();
    expect(onOpenChange.mock.calls).toEqual([[false]]);
  });

  it.each([
    { name: "開いた Ctrl+Enter を押し続けて届いた", init: { ctrlKey: true, repeat: true } },
    { name: "Ctrl を離しても押し続けて届いた", init: { repeat: true } },
    { name: "変換を確定する", init: { isComposing: true } },
    { name: "Safari が変換の確定に送る", init: { keyCode: 229 } },
  ])("$name Enter では答えたことにしない", ({ init }) => {
    const { onOpenChange } = show(commented);

    expect(fireEvent.keyDown(yes(), { key: "Enter", ...init })).toBe(false);
    expect(fireEvent.keyDown(yes(), { key: "Enter" })).toBe(true);
    expect(fireEvent.keyDown(yes(), { key: "a", repeat: true })).toBe(true);
    expect(client.post).not.toHaveBeenCalled();
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
  });

  it("前に状況を送っていれば、承認を全部外した 0 枚の状況も送れる", async () => {
    client.post.mockResolvedValueOnce({ ...SENT, comments: 0 });
    const { onPosted } = show(EMPTY_REVIEW, { statusPosted: true });
    expect(yes()).toHaveFocus();

    await userEvent.setup().keyboard("{Enter}");

    expect(client.post.mock.calls).toEqual([["7:a:b", { comments: [], accepted: [] }]]);
    expect(onPosted.mock.calls).toEqual([
      [
        {
          title: "投稿しました",
          message: "#7: 承認の状況を送りました。手元の画像と一覧は片付けました。",
        },
      ],
    ]);
  });

  it("前に送った状況と同じなら、送っていないと伝える", async () => {
    client.post.mockResolvedValueOnce({ ...SENT, posted: false, comments: 0 });
    const { onPosted } = show(EMPTY_REVIEW, { statusPosted: true });

    await userEvent.setup().keyboard("{Enter}");

    expect(onPosted.mock.calls).toEqual([
      [
        {
          title: "新しく投稿したものはありません",
          message:
            "#7: 承認の状況は前に送ったものと同じなので、送っていません。手元の画像と一覧は片付けました。",
        },
      ],
    ]);
  });

  it.each([
    {
      name: "コメントの一部だけが新しい",
      result: { ...SENT, comments: 1 },
      title: "投稿しました",
      message: "コメントを 1 件送りました。",
    },
    {
      name: "状況だけが新しい",
      result: { ...SENT, comments: 0 },
      title: "投稿しました",
      message: "承認の状況を送りました。",
    },
    {
      name: "ラベルが付いたままかを確かめられない",
      result: { ...SENT, labelKept: null },
      title: "投稿しました",
      message:
        "コメントを 1 件送りました。baseline-approve が付いたままかは、確かめられませんでした。",
    },
  ])(
    "$nameなら、手元の件数ではなく、実際にしたことを伝える",
    async ({ result, title, message }) => {
      client.post.mockResolvedValueOnce(result);
      const { onPosted } = show(writeComment(commented, comparison, SECOND, "色"));

      await userEvent.setup().keyboard("{Enter}");

      expect(onPosted.mock.calls).toEqual([
        [{ title, message: `#7: ${message}手元の画像と一覧は片付けました。` }],
      ]);
    },
  );

  it.each([
    {
      name: "ラベルだけを新しく付けた",
      labelled: true,
      title: "投稿しました",
      message: "baseline-approve を付けました。",
    },
    {
      name: "ラベルももう付いていた",
      labelled: false,
      title: "新しく投稿したものはありません",
      message: "baseline-approve は、もう付いています。",
    },
  ])("全部を承認して送り、$nameなら、そう伝える", async ({ labelled, title, message }) => {
    client.post.mockResolvedValueOnce({ ...APPROVED, posted: false, comments: 0, labelled });
    const { onPosted } = show(acceptAll(EMPTY_REVIEW));

    await userEvent.setup().keyboard("{Enter}");

    expect(onPosted.mock.calls).toEqual([
      [
        {
          title,
          message: `#7: 承認の状況は前に送ったものと同じなので、送っていません。${message}承認の判定: 承認されています 手元の画像と一覧は片付けました。`,
        },
      ],
    ]);
  });

  it("コメントは送れてラベルを付けられなかった後に、承認を全部外しても、0 枚の状況を送れる", async () => {
    const user = userEvent.setup();
    client.post.mockResolvedValueOnce({ ...SENT, failure: "権限がありません。" });
    const { change } = show(acceptAll(commented));
    await user.click(yes());
    await screen.findByRole("alert");

    change(() => EMPTY_REVIEW);
    await user.click(yes());

    expect(client.post.mock.lastCall?.[1]).toEqual({ comments: [], accepted: [] });
  });

  it("コメントは無く、状況だけ送れてラベルを付けられなかった後に、承認を全部外しても、0 枚の状況を送れる", async () => {
    const user = userEvent.setup();
    client.post.mockResolvedValueOnce({ ...SENT, comments: 0, failure: "権限がありません。" });
    const { change } = show(acceptAll(EMPTY_REVIEW));
    await user.click(yes());
    await screen.findByRole("alert");

    change(() => EMPTY_REVIEW);
    expect(yes()).toBeEnabled();
    await user.click(yes());

    expect(client.post.mock.lastCall?.[1]).toEqual({ comments: [], accepted: [] });
  });

  it("前に状況を送っていても、画像が 1 枚も無ければ送らせない", () => {
    show(EMPTY_REVIEW, { statusPosted: true, comparison: { ...comparison, images: [] } });

    expect(yes()).toBeDisabled();
  });

  it("送るものが無ければ、することを伝えて送らせない", () => {
    show(EMPTY_REVIEW);

    expect(
      screen.getByText("送るものがありません。コメントを書くか、画像を承認してください。"),
    ).toBeInTheDocument();
    expect(yes()).toBeDisabled();
  });

  it("merge 済みの PR では、全部を承認していても、ラベルを付けずに理由を伝える", async () => {
    show(acceptAll(commented), { comparison: { ...comparison, merged: true } });
    expect(facts()["baseline-approve"]).toBe("付けません（merge 済みの PR のため）");

    await userEvent.setup().click(yes());

    expect(client.post.mock.calls).toEqual([
      ["7:a:b", { comments: [OUTGOING], accepted: EVERYTHING }],
    ]);
  });

  it("見るだけの起動では、理由を伝えて送らせない", () => {
    show(acceptAll(commented), { readOnlyReason: "投稿できません。" });

    expect(screen.getByText("投稿できません。")).toBeInTheDocument();
    expect(yes()).toBeDisabled();
  });

  it.each([
    {
      name: "サーバーに届かない",
      fail: () => client.post.mockRejectedValueOnce(new Error("切断。")),
    },
    {
      name: "GitHub に断られた",
      fail: () =>
        client.post.mockResolvedValueOnce({
          commented: false,
          posted: false,
          comments: 0,
          labelled: false,
          verdict: null,
          labelKept: false,
          failure: "切断。",
        }),
    },
  ])("$nameためにコメントを送れなければ、書いたものを残す", async ({ fail }) => {
    fail();
    const { onPosted, review } = show(acceptAll(commented));

    await userEvent.setup().click(yes());

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "コメントを送れませんでした切断。書いたものも画像も、手元に残してあります。baseline-approve も付けていません。",
    );
    expect(onPosted).not.toHaveBeenCalled();
    await waitFor(() => expect(review()).toEqual(acceptAll(commented)));
  });

  it("ラベルだけ失敗したら、送り直しではコメントを送らない", async () => {
    const user = userEvent.setup();
    client.post
      .mockResolvedValueOnce({ ...SENT, failure: "権限がありません。" })
      .mockResolvedValueOnce(APPROVED);
    const { onPosted } = show(acceptAll(commented));

    await user.click(yes());
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "baseline-approve を付けられませんでした権限がありません。コメント 1 件は送れています。",
    );

    await user.click(yes());
    await waitFor(() => expect(onPosted).toHaveBeenCalledOnce());
    expect(client.post.mock.calls.map(([, submission]) => submission)).toEqual([
      { comments: [OUTGOING], accepted: EVERYTHING },
      { comments: [], accepted: EVERYTHING },
    ]);
  });

  it("コメントが無いときの失敗では、承認の状況を送れなかったと伝える", async () => {
    client.post.mockRejectedValueOnce("切断");
    show(acceptAll(EMPTY_REVIEW));

    await userEvent.setup().click(yes());

    expect(await screen.findByRole("alert")).toHaveTextContent(
      /^承認の状況を送れませんでした理由が分かりません。書いたものも画像も、手元に残してあります。baseline-approve も付けていません。$/,
    );
  });

  it("コメントだけの送信が失敗したときは、ラベルに触れない。閉じると失敗の表示も消える", async () => {
    const user = userEvent.setup();
    client.post.mockRejectedValueOnce(new Error("切断。"));
    const { onOpenChange } = show(commented);
    await user.click(yes());
    expect(await screen.findByRole("alert")).not.toHaveTextContent("baseline-approve");
    expect(client.post.mock.lastCall?.[1].accepted).toEqual([]);

    await user.click(screen.getByRole("button", { name: "いいえ" }));

    expect(onOpenChange.mock.calls).toEqual([[false]]);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
