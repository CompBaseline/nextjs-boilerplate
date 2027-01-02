// @vitest-environment jsdom

import { act, render, screen } from "@testing-library/react";
import {
  AppRouterContext,
  type AppRouterInstance,
} from "next/dist/shared/lib/app-router-context.shared-runtime";
import { redirect } from "next/navigation";
import { Suspense, use } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";

import { ContentBoundary } from "./content-boundary";

let failure: unknown;
let refetching: Promise<void> | undefined;

const refresh = vi.fn();

const ROUTER: AppRouterInstance = {
  back: vi.fn(),
  bfcacheId: "0",
  experimental_gesturePush: vi.fn(),
  forward: vi.fn(),
  prefetch: vi.fn(),
  push: vi.fn(),
  refresh,
  replace: vi.fn(),
};

function Content() {
  if (refetching !== undefined) use(refetching);
  if (failure !== undefined) throw failure;

  return <p>一覧</p>;
}

function tree() {
  return (
    <AppRouterContext value={ROUTER}>
      <p>前の操作の案内</p>
      <Suspense fallback={null}>
        <ContentBoundary lead={<p>前の結果</p>}>
          <Content />
        </ContentBoundary>
      </Suspense>
    </AppRouterContext>
  );
}

/**
 * ボタンに focus を置いて押し、描画が待ちに入る所まで進める。
 *
 * @remarks
 * `userEvent` は押す操作を待たない `act` で包むため、途中で待ちに入った描画が続きから進まない。
 */
async function press(button: HTMLElement) {
  await act(async () => {
    button.focus();
    button.click();
  });
}

beforeEach(() => {
  failure = undefined;
  refetching = undefined;
  refresh.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("ContentBoundary", () => {
  // ----- 正常系 -----
  it("中身を読めていれば、中身だけを出す", () => {
    render(tree());

    expect(screen.getByText("一覧")).toBeVisible();
    expect(screen.queryByText("前の結果")).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  // ----- 異常系 -----
  it("中身を読めなければ、外側を残し、生の本文を出さずに失敗と識別子を出す", () => {
    failure = Object.assign(new Error("connect ECONNREFUSED"), { digest: "2741564515" });
    render(tree());

    expect(screen.getByText("前の操作の案内")).toBeVisible();
    expect(screen.getByText("前の結果")).toBeVisible();
    expect(screen.getByText(/問題が発生しました/)).toBeVisible();
    expect(screen.getByText(/2741564515/)).toBeVisible();
    expect(screen.queryByText(/ECONNREFUSED/)).not.toBeInTheDocument();
  });

  it("見出しを渡すと、失敗の見出しにする", () => {
    failure = new Error("読めません");
    render(
      <AppRouterContext value={ROUTER}>
        <ContentBoundary title="一覧を表示できませんでした">
          <Content />
        </ContentBoundary>
      </AppRouterContext>,
    );

    expect(screen.getByRole("alert")).toHaveTextContent("一覧を表示できませんでした");
    expect(screen.queryByText("処理に失敗しました")).not.toBeInTheDocument();
  });

  it("失敗した後に key が変わったら、失敗を下げて新しい中身を出す", () => {
    const place = (page: string) => (
      <AppRouterContext value={ROUTER}>
        <ContentBoundary key={page}>
          <Content />
        </ContentBoundary>
      </AppRouterContext>
    );
    failure = new Error("読めません");
    const { rerender } = render(place("1"));

    expect(screen.getByRole("alert")).toBeVisible();

    failure = undefined;
    rerender(place("2"));

    expect(screen.getByText("一覧")).toBeVisible();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("Error ではない値が投げられても、同じ失敗を出す", () => {
    failure = "connect ECONNREFUSED";
    render(tree());

    expect(screen.getByText(/問題が発生しました/)).toBeVisible();
    expect(screen.queryByText(/ECONNREFUSED/)).not.toBeInTheDocument();
  });

  it("再試行は、取り直しを待つあいだ押せなくし、届いたら中身に戻す", async () => {
    const answer = Promise.withResolvers<void>();
    failure = new Error("読めません");
    refresh.mockImplementation(() => {
      failure = undefined;
      refetching = answer.promise;
    });
    render(tree());

    await press(screen.getByRole("button", { name: "再試行" }));

    expect(refresh).toHaveBeenCalledOnce();
    expect(screen.getByRole("button", { name: "再試行中…" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );

    await act(async () => answer.resolve());

    expect(await screen.findByText("一覧")).toBeVisible();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("再試行がまた失敗したら、作り直された再試行のボタンに focus を戻す", async () => {
    const answer = Promise.withResolvers<void>();
    failure = new Error("読めません");
    refresh.mockImplementation(() => {
      refetching = answer.promise;
    });
    render(tree());
    const pressed = screen.getByRole("button", { name: "再試行" });

    await press(pressed);
    await act(async () => answer.resolve());

    const rebuilt = await screen.findByRole("button", { name: "再試行" });

    expect(rebuilt).not.toBe(pressed);
    expect(rebuilt).toHaveFocus();
  });

  it("取り直しを待つ間に骨組みへ替わってからまた失敗しても、再試行のボタンに focus を戻す", async () => {
    const answer = Promise.withResolvers<void>();
    failure = new Error("読めません");
    refresh.mockImplementation(() => {
      refetching = answer.promise;
    });
    render(
      <AppRouterContext value={ROUTER}>
        <ContentBoundary>
          <Suspense fallback={<p>読み込み中</p>}>
            <Content />
          </Suspense>
        </ContentBoundary>
      </AppRouterContext>,
    );

    await press(screen.getByRole("button", { name: "再試行" }));

    expect(await screen.findByText("読み込み中")).toBeVisible();

    await act(async () => answer.resolve());

    expect(await screen.findByRole("button", { name: "再試行" })).toHaveFocus();
  });

  it("別の画面へ送る指示は、失敗として受けずに外へ渡す", () => {
    try {
      redirect("/login");
    } catch (error) {
      failure = error;
    }

    expect(() => render(tree())).toThrow("NEXT_REDIRECT");
  });

  it("a11y 自動検査に違反しない", async () => {
    failure = new Error("読めません");
    const { container } = render(tree());

    expect(
      (await axe(container, { rules: { "color-contrast": { enabled: false } } })).violations,
    ).toEqual([]);
  });
});
