// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { axe } from "vitest-axe";

import type { Comparison, OpenedComparison } from "../../../lib/comparison";
import type { PostResult } from "../../../lib/review-comment";
import type { CompareClient } from "../client/compare-client";
import { CompareApp } from "./compare-app";

const open = vi.fn<CompareClient["open"]>();
const client = {
  open,
  image: vi.fn<CompareClient["image"]>(),
  post: vi.fn<CompareClient["post"]>(),
  release: vi.fn<CompareClient["release"]>(),
};

function comparisonOf(pullRequest: number, count = 1): OpenedComparison {
  const comparison: Comparison = {
    key: `${pullRequest}:a:b`,
    pullRequest,
    title: `題 ${pullRequest}`,
    merged: false,
    open: true,
    head: "c",
    before: "a",
    after: "b",
    movement: "moved",
    pointerPullRequest: null,
    images: Array.from({ length: count }, (_, index) => ({
      path: `story/${index}.png`,
      kind: "changed",
      before: "a",
      after: "b",
    })),
  };

  return {
    comparison,
    opening: pullRequest + 100,
    repository: "owner/name",
    readOnlyReason: null,
    statusPosted: false,
  };
}

beforeEach(() => {
  window.localStorage.clear();
  client.image.mockReset().mockReturnValue(new Promise(() => undefined));
  client.post.mockReset().mockResolvedValue({
    commented: true,
    posted: true,
    comments: 1,
    labelled: false,
    verdict: null,
    labelKept: false,
    failure: null,
  });
  client.release.mockReset();
  open.mockReset().mockImplementation(async (pullRequest) => comparisonOf(pullRequest));
  window.history.replaceState(null, "", "/");
  Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function showPictures(): void {
  const pixels: ImageData = {
    width: 1,
    height: 1,
    data: new Uint8ClampedArray(4),
    colorSpace: "srgb",
  };
  client.image.mockImplementation(async () => new Blob());
  vi.stubGlobal("createImageBitmap", async () => ({ ...pixels, close: () => undefined }));
  vi.stubGlobal(
    "URL",
    Object.assign(class extends URL {}, {
      createObjectURL: () => "blob:picture",
      revokeObjectURL: () => undefined,
    }),
  );
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
    // @ts-expect-error jsdom は画素を扱えないので、使う分だけを用意する
    {
      drawImage: vi.fn(),
      putImageData: vi.fn(),
      getImageData: () => pixels,
      createImageData: () => pixels,
    },
  );
}

function popped(): Promise<void> {
  return new Promise((resolve) => {
    const settle = () => resolve();
    window.addEventListener("popstate", settle, { once: true });
    onTestFinished(() => window.removeEventListener("popstate", settle));
  });
}

async function goBack(): Promise<void> {
  await act(async () => {
    const settled = popped();
    window.history.back();
    await settled;
  });
}

function numberField(): HTMLElement {
  return screen.getByRole("textbox", { name: "PR の番号" });
}

function openedTitle(pullRequest: number): Promise<HTMLElement> {
  return screen.findByRole("button", { name: `#${pullRequest} 題 ${pullRequest}` });
}

describe("CompareApp", () => {
  it("番号が無ければ、番号を入れるダイアログを出し、取りに行かない", async () => {
    render(<CompareApp folder="wt-a" client={client} initialPullRequest={null} />);

    expect(numberField()).toHaveFocus();
    expect(open).not.toHaveBeenCalled();
    await userEvent.setup().keyboard("{Escape}");
    expect(
      screen.getByText("PR を開いていません。Ctrl+F で番号を入れてください。"),
    ).toBeInTheDocument();

    await userEvent.setup().click(screen.getByRole("button", { name: "PR を開く（Ctrl+F）" }));
    expect(numberField()).toHaveFocus();
  });

  it("渡された番号の PR を開き、番号を URL に残す", async () => {
    const { container } = render(
      <CompareApp folder="wt-a" client={client} initialPullRequest={7} />,
    );

    expect(screen.getByRole("status")).toHaveTextContent("#7 で動いた画像を集めています。");
    expect(await openedTitle(7)).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(window.location.hash).toBe("#pr=7");
    expect((await axe(container)).violations).toEqual([]);
  });

  it("番号を入れて Enter を押すと、読み終えるまで待つ表示にし、読み終えたらダイアログを閉じる", async () => {
    const user = userEvent.setup();
    const loading = Promise.withResolvers<OpenedComparison>();
    open.mockReturnValueOnce(loading.promise);
    render(<CompareApp folder="wt-a" client={client} initialPullRequest={null} />);

    await user.keyboard("8{Enter}");
    expect(screen.getByRole("button", { name: /画像を集めています/ })).toBeInTheDocument();
    loading.resolve(comparisonOf(8));

    expect(await openedTitle(8)).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(window.location.hash).toBe("#pr=8");
  });

  it.each([
    { name: "Ctrl+F", search: () => userEvent.setup().keyboard("{Control>}f{/Control}") },
    {
      name: "番号と題のボタン",
      search: async () => userEvent.setup().click(await openedTitle(7)),
    },
  ])("$name で、別の PR を開くダイアログを出す", async ({ search }) => {
    render(<CompareApp folder="wt-a" client={client} initialPullRequest={7} />);
    await openedTitle(7);

    await search();
    await userEvent.setup().keyboard("8{Enter}");

    expect(await openedTitle(8)).toBeInTheDocument();
  });

  it("Ctrl を押さない F では、ダイアログを出さない", async () => {
    render(<CompareApp folder="wt-a" client={client} initialPullRequest={7} />);
    await openedTitle(7);

    await userEvent.setup().keyboard("f");

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it.each([
    { failure: new Error("見つかりません"), message: "見つかりません" },
    { failure: "見つかりません", message: "読み込めませんでした。" },
  ])("開けなければ「$message」と伝え、番号を URL に残さない", async ({ failure, message }) => {
    open.mockRejectedValueOnce(failure);
    render(<CompareApp folder="wt-a" client={client} initialPullRequest={7} />);

    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(window.location.hash).toBe("");
  });

  it("ダイアログから開けなければ、ダイアログの中で伝え、番号を直して読み込める", async () => {
    const user = userEvent.setup();
    open.mockRejectedValueOnce(new Error("見つかりません"));
    render(<CompareApp folder="wt-a" client={client} initialPullRequest={null} />);

    await user.keyboard("9{Enter}");
    expect(
      await within(screen.getByRole("dialog")).findByText("見つかりません"),
    ).toBeInTheDocument();
    await user.clear(numberField());
    await user.type(numberField(), "8{Enter}");

    expect(await openedTitle(8)).toBeInTheDocument();
  });

  it.each([
    {
      name: "結果",
      settle: (first: PromiseWithResolvers<OpenedComparison>) => first.resolve(comparisonOf(7)),
    },
    {
      name: "失敗",
      settle: (first: PromiseWithResolvers<OpenedComparison>) => first.reject(new Error("切断")),
    },
  ])("番号を渡し直した後に届いた、前の番号の$name を使わない", async ({ settle }) => {
    const first = Promise.withResolvers<OpenedComparison>();
    open.mockReturnValueOnce(first.promise);
    const { rerender } = render(
      <CompareApp folder="wt-a" client={client} initialPullRequest={7} />,
    );

    rerender(<CompareApp folder="wt-a" client={client} initialPullRequest={8} />);
    await openedTitle(8);
    await act(async () => {
      settle(first);
      await first.promise.catch(() => undefined);
    });

    expect(await openedTitle(8)).toBeInTheDocument();
    expect(window.location.hash).toBe("#pr=8");
  });

  it("投稿し終えたら画像を片付け、送ったものを伝えて、次の番号を待つ", async () => {
    const user = userEvent.setup();
    render(<CompareApp folder="wt-a" client={client} initialPullRequest={7} />);
    await openedTitle(7);
    await user.click(screen.getByRole("button", { name: "コメントを入力（Space）" }));
    await user.keyboard("余白{Control>}{Enter}{/Control}");

    await user.click(screen.getByRole("button", { name: "はい" }));

    expect(await screen.findByText("投稿しました")).toBeInTheDocument();
    expect(numberField()).toHaveFocus();
    expect(client.release.mock.calls).toEqual([[107]]);
    expect(window.location.hash).toBe("");
    expect(screen.queryByRole("navigation")).not.toBeInTheDocument();

    await user.keyboard("8{Enter}");
    await openedTitle(8);
    await user.keyboard("{Control>}f{/Control}");
    expect(screen.queryByText("投稿しました")).not.toBeInTheDocument();
  });

  it("前と同じものを送ったら、何も投稿していないと伝える", async () => {
    const user = userEvent.setup();
    client.post.mockResolvedValueOnce({
      commented: true,
      posted: false,
      comments: 0,
      labelled: false,
      verdict: null,
      labelKept: false,
      failure: null,
    });
    render(<CompareApp folder="wt-a" client={client} initialPullRequest={7} />);
    await openedTitle(7);
    await user.click(screen.getByRole("button", { name: "コメントを入力（Space）" }));
    await user.keyboard("余白{Control>}{Enter}{/Control}");

    await user.click(screen.getByRole("button", { name: "はい" }));

    expect(await screen.findByText("新しく投稿したものはありません")).toBeInTheDocument();
    expect(
      screen.getByText(/コメントも承認の状況も前に送ったものと同じなので、送っていません。/),
    ).toBeInTheDocument();
    expect(screen.queryByText("投稿しました")).not.toBeInTheDocument();
    expect(Object.values(window.localStorage).join("")).not.toContain("余白");
  });

  it("送っている間に別のタブで書き直した文は、投稿し終えても残す", async () => {
    const user = userEvent.setup();
    const sending = Promise.withResolvers<PostResult>();
    client.post.mockReturnValueOnce(sending.promise);
    render(<CompareApp folder="wt-a" client={client} initialPullRequest={7} />);
    await openedTitle(7);
    await user.click(screen.getByRole("button", { name: "コメントを入力（Space）" }));
    await user.keyboard("余白{Control>}{Enter}{/Control}{Enter}");
    const key = "vrt-compare-review:owner/name#7:story/0.png";
    const written = window.localStorage.getItem(key) ?? "";
    expect(written).toContain("余白");
    const rewritten = written.replace("余白", "書き直した文");
    window.localStorage.setItem(key, rewritten);

    await act(async () =>
      sending.resolve({
        commented: true,
        posted: true,
        comments: 1,
        labelled: false,
        verdict: null,
        labelKept: false,
        failure: null,
      }),
    );

    expect(await screen.findByText("投稿しました")).toBeInTheDocument();
    expect(JSON.parse(window.localStorage.getItem(key) ?? "")).toMatchObject({
      comments: { text: "書き直した文" },
    });
  });

  it("投稿し終えた後に「戻る」を押しても、投稿した PR の番号に戻らない", async () => {
    const user = userEvent.setup();
    window.history.pushState(null, "", "/#start");
    render(<CompareApp folder="wt-a" client={client} initialPullRequest={7} />);
    await openedTitle(7);
    await user.click(screen.getByRole("button", { name: "コメントを入力（Space）" }));
    await user.keyboard("余白{Control>}{Enter}{/Control}");
    await user.click(screen.getByRole("button", { name: "はい" }));
    await screen.findByText("投稿しました");

    await goBack();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(window.location.hash).toBe("");

    await goBack();
    expect(window.location.hash).toBe("");
    expect(window.location.pathname).toBe("/");
    expect(open.mock.calls).toEqual([[7]]);
  });

  it("送っている間に履歴が進んでいても、投稿し終えたら、番号を片付けて次を待つ", async () => {
    const user = userEvent.setup();
    const sending = Promise.withResolvers<PostResult>();
    client.post.mockReturnValueOnce(sending.promise);
    render(<CompareApp folder="wt-a" client={client} initialPullRequest={7} />);
    await openedTitle(7);
    await user.click(screen.getByRole("button", { name: "コメントを入力（Space）" }));
    await user.keyboard("余白{Control>}{Enter}{/Control}{Enter}");
    window.history.pushState(null, "", "#pr=7");

    sending.resolve({
      commented: true,
      posted: true,
      comments: 1,
      labelled: false,
      verdict: null,
      labelKept: false,
      failure: null,
    });

    expect(await screen.findByText("投稿しました")).toBeInTheDocument();
    expect(numberField()).toHaveFocus();
    expect(window.location.hash).toBe("");
  });

  it("マウスでボタンを押した後も、Enter は画像の承認に効く", async () => {
    const user = userEvent.setup();
    showPictures();
    open.mockResolvedValueOnce(comparisonOf(7, 2));
    const { unmount } = render(<CompareApp folder="wt-a" client={client} initialPullRequest={7} />);
    await openedTitle(7);
    await screen.findByText(/1 \/ 2 枚 ・違う画素/);
    const button = screen.getByRole("button", { name: /^変更前/ });

    await user.click(button);
    expect(button).not.toHaveFocus();
    await user.keyboard("{Enter}");
    expect(await screen.findByText(/2 \/ 2 枚/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^0.*承認済み/ })).toBeInTheDocument();

    unmount();
    render(<button type="button">外のボタン</button>);
    await user.click(screen.getByRole("button", { name: "外のボタン" }));
    expect(screen.getByRole("button", { name: "外のボタン" })).toHaveFocus();
  });

  it("番号を渡して起動した後でも、別の PR を読み終えるまで待つ表示にし、もう 1 度は送らない", async () => {
    const user = userEvent.setup();
    render(<CompareApp folder="wt-a" client={client} initialPullRequest={7} />);
    await openedTitle(7);
    const loading = Promise.withResolvers<OpenedComparison>();
    open.mockReturnValueOnce(loading.promise);

    await user.keyboard("{Control>}f{/Control}8{Enter}{Enter}");
    expect(within(screen.getByRole("dialog")).getByRole("status")).toHaveTextContent(
      "画像を集めています。",
    );
    expect(open.mock.calls).toEqual([[7], [8]]);

    loading.resolve(comparisonOf(8));
    expect(await openedTitle(8)).toBeInTheDocument();
  });

  it("見出しのボタンから別の PR を開いたら、そのボタンへフォーカスを戻す", async () => {
    const user = userEvent.setup();
    render(<CompareApp folder="wt-a" client={client} initialPullRequest={7} />);
    act(() => screen.getByRole("button", { name: "PR を開く（Ctrl+F）" }).focus());
    await openedTitle(7);

    await user.keyboard("{Enter}8{Enter}");

    expect(await openedTitle(8)).toHaveFocus();
  });

  it("同じ PR を読み直した後の「戻る」は、1 度で前の画面へ戻る", async () => {
    const user = userEvent.setup();
    window.history.pushState(null, "", "/#start");
    window.history.pushState(null, "", "/#pr=7");
    render(<CompareApp folder="wt-a" client={client} initialPullRequest={7} />);
    await openedTitle(7);

    const settled = popped();
    await user.keyboard("{Control>}f{/Control}{Enter}");
    await settled;
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(open.mock.calls).toEqual([[7], [7]]);
    expect(window.location.hash).toBe("#pr=7");

    await goBack();
    expect(window.location.hash).toBe("#start");
  });

  it("「戻る」で番号を入れるダイアログを閉じ、開いている PR に留まる", async () => {
    render(<CompareApp folder="wt-a" client={client} initialPullRequest={7} />);
    await openedTitle(7);
    await userEvent.setup().keyboard("{Control>}f{/Control}");
    expect(numberField()).toBeInTheDocument();

    await goBack();

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(window.location.hash).toBe("#pr=7");
    expect(await openedTitle(7)).toBeInTheDocument();
  });

  it.each([
    {
      name: "読み込んでいる間",
      load: () => open.mockReturnValueOnce(new Promise(() => undefined)),
      text: /で動いた画像を集めています/,
    },
    {
      name: "読み込みに失敗した後",
      load: () => open.mockRejectedValueOnce(new Error("見つかりません")),
      text: "見つかりません",
    },
  ])("$nameも、H でヘルプを出し、Esc で元の表示に戻る", async ({ load, text }) => {
    const user = userEvent.setup();
    load();
    render(<CompareApp folder="wt-a" client={client} initialPullRequest={7} />);
    expect(await screen.findByText(text)).toBeInTheDocument();

    await user.keyboard("h");
    expect(screen.getByRole("dialog", { name: "ヘルプ" })).toBeInTheDocument();

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByText(text)).toBeInTheDocument();
  });

  it.each([
    { name: "画像がある", count: 1 },
    { name: "画像が無い", count: 0 },
  ])("$name PR でも、H でヘルプを出し、Esc で閉じる", async ({ count }) => {
    const user = userEvent.setup();
    open.mockResolvedValueOnce(comparisonOf(7, count));
    render(<CompareApp folder="wt-a" client={client} initialPullRequest={7} />);
    await openedTitle(7);

    await user.keyboard("h");
    expect(screen.getByRole("dialog", { name: "ヘルプ" })).toBeInTheDocument();

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("ヘルプが出ている間は、画像を動かさない", async () => {
    const user = userEvent.setup();
    open.mockResolvedValueOnce(comparisonOf(7, 2));
    render(<CompareApp folder="wt-a" client={client} initialPullRequest={7} />);
    await openedTitle(7);

    await user.click(screen.getByRole("button", { name: "ヘルプ（H）" }));
    fireEvent.keyDown(document.body, { key: "ArrowDown" });
    await user.keyboard("{Escape}");

    expect(screen.getByText(/1 \/ 2 枚/)).toBeInTheDocument();
  });

  it.each([
    {
      name: "ボタン",
      ask: () =>
        userEvent.setup().click(screen.getByRole("button", { name: "全て投稿（Ctrl+Enter）" })),
    },
    { name: "Ctrl+Enter", ask: () => userEvent.setup().keyboard("{Control>}{Enter}{/Control}") },
  ])("$name で投稿の確認を出し、「いいえ」で閉じる", async ({ ask }) => {
    render(<CompareApp folder="wt-a" client={client} initialPullRequest={7} />);
    await openedTitle(7);

    await ask();
    await userEvent.setup().click(screen.getByRole("button", { name: "いいえ" }));

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it.each([
    { name: "Ctrl+Enter", init: { key: "Enter", ctrlKey: true } },
    { name: "H", init: { key: "h" } },
  ])("$name を押し続けて届いたものでは、ダイアログを出さない", async ({ init }) => {
    render(<CompareApp folder="wt-a" client={client} initialPullRequest={7} />);
    await openedTitle(7);

    expect(fireEvent.keyDown(document.body, { ...init, repeat: true })).toBe(false);

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("動いた画像が無ければ、投稿の確認を出さない", async () => {
    open.mockResolvedValueOnce(comparisonOf(7, 0));
    render(<CompareApp folder="wt-a" client={client} initialPullRequest={7} />);
    await openedTitle(7);

    expect(screen.getByRole("button", { name: "全て投稿（Ctrl+Enter）" })).toBeDisabled();
    expect(fireEvent.keyDown(document.body, { key: "Enter", ctrlKey: true })).toBe(true);
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });
});
