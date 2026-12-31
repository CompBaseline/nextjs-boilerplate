// @vitest-environment jsdom

import { act, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";

const { readDrawnPair, readViewer } = vi.hoisted(() => ({
  readDrawnPair: vi.fn(),
  readViewer: vi.fn(),
}));

vi.mock("@/adapters/server/auth/session", () => ({ identifyRegistrant: vi.fn(), readDrawnPair }));
vi.mock("@/adapters/server/auth/viewer", () => ({ readViewer }));

import { SCREEN_PERSON } from "@/model/viewer.fixture";

import { type PersonalPageParts, personalPage, personalSlot } from "./personal-page";

const PARTS: PersonalPageParts<{ readonly name: string }> = {
  viewedAs: "person",
  heading: <h1>見出し</h1>,
  fallback: <p>待機の枠</p>,
  content: async ({ name }) => <p>{`中身: ${name}`}</p>,
};

async function show(parts: Partial<typeof PARTS> = {}) {
  const Page = personalPage({ ...PARTS, ...parts });
  let container = document.body;
  await act(async () => {
    ({ container } = render(<Page name="a" />));
  });

  return container;
}

const region = () => document.querySelector<HTMLElement>('[data-slot="personal-content"]');

beforeEach(() => {
  readDrawnPair.mockReset().mockResolvedValue("a.b");
  readViewer.mockReset().mockResolvedValue(SCREEN_PERSON);
});

describe("personalSlot", () => {
  it("中身だけを区画に入れて描き、余白の枠は足さない", async () => {
    const Slot = personalSlot(PARTS);
    await act(async () => {
      render(<Slot name="b" />);
    });

    expect(within(region() ?? document.createElement("div")).getByText("中身: b")).toBeVisible();
    expect(document.querySelector('[data-slot="content-container"]')).toBeNull();
  });

  it("画面を開いた人を読む間は、待機の枠を出す", async () => {
    readViewer.mockReturnValue(new Promise(() => undefined));
    const Slot = personalSlot(PARTS);
    await act(async () => {
      render(<Slot name="b" />);
    });

    expect(screen.getByText("待機の枠")).toBeVisible();
    expect(region()).toBeNull();
  });
});

describe("personalPage", () => {
  it("中身だけを区画に入れ、見出しは外に残す", async () => {
    const container = await show();
    const inside = within(region() ?? document.createElement("div"));

    expect(inside.getByText("中身: a")).toBeVisible();
    expect(inside.queryByRole("heading")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "見出し" })).toBeVisible();
    expect((await axe(container)).violations).toEqual([]);
  });

  it("画面を開いた人を読む間は、見出しと待機の枠だけを出す", async () => {
    readViewer.mockReturnValue(new Promise(() => undefined));
    await show();

    expect(screen.getByRole("heading", { name: "見出し" })).toBeVisible();
    expect(screen.getByText("待機の枠")).toBeVisible();
    expect(region()).toBeNull();
  });

  it.each([
    { className: undefined, expected: "py-8" },
    { className: "py-4", expected: "py-4" },
  ])("上下の余白の指定が $className なら $expected にする", async ({ className, expected }) => {
    const container = await show({ className });

    expect(container.querySelector('[data-slot="content-container"]')).toHaveClass(expected);
  });
});
