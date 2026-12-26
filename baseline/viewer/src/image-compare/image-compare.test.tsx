// @vitest-environment jsdom

import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Comparison, ImageChange } from "../../../lib/comparison";
import type { CompareClient } from "../client/compare-client";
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
  before: "a",
  after: "b",
  movement: "moved",
  pointerPullRequest: null,
  images: [CHANGED, ADDED, REMOVED],
};

const picture = { url: "blob:x", width: 10, height: 10 };

const BOTH: ImagePairState = {
  status: "ready",
  pair: {
    before: picture,
    after: picture,
    diff: { width: 1, height: 1, data: new Uint8ClampedArray(4), count: 1_234 },
  },
};

const image = vi.fn<CompareClient["image"]>();
const client: CompareClient = { open: vi.fn(), image };

beforeEach(() => {
  image.mockReset().mockResolvedValue(new Blob());
  useImagePair.mockReset().mockReturnValue({ status: "loading" });
});

function show(selected: number, onSelect = vi.fn()) {
  const target = comparison.images[selected] ?? CHANGED;
  const result = render(
    <ImageCompare
      client={client}
      comparison={comparison}
      image={target}
      onSelect={onSelect}
      selected={selected}
    />,
  );

  return { ...result, onSelect };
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

  it("使わないキーは、ブラウザーに任せる", () => {
    show(0);

    expect(fireEvent.keyDown(document.body, { key: " " })).toBe(true);
    expect(fireEvent.keyDown(document.body, { key: "Enter" })).toBe(true);
  });

  it("次の画像を先に読み、失敗しても画面に出さない", async () => {
    const asked: string[] = [];
    const failing: CompareClient = {
      open: vi.fn(),
      image: async (key, sha) => {
        asked.push(`${key} ${sha}`);
        throw new Error("切断");
      },
    };
    render(
      <ImageCompare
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

  it("幅に合わせるかを切り替える", async () => {
    show(0);
    const fit = screen.getByRole("button", { name: "幅に合わせる" });

    expect(fit).toHaveAttribute("aria-pressed", "true");
    await userEvent.setup().click(fit);
    expect(fit).toHaveAttribute("aria-pressed", "false");
  });

  it("読み込んでいる間と、読み込めなかった理由を伝える", () => {
    const { rerender } = show(0);
    expect(screen.getByText("画像を読み込んでいます。")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("1 / 3 枚");

    useImagePair.mockReturnValue({ status: "failed", message: "切断" });
    rerender(
      <ImageCompare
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

    expect(screen.getByRole("status")).toHaveTextContent(summary);
  });
});
