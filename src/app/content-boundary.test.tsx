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
  it("中身を読めなければ、外側を残し、生の本文を出さずに失敗と問い合わせ番号を出す", () => {
    failure = Object.assign(new Error("connect ECONNREFUSED"), { digest: "2741564515" });
    render(tree());

    expect(screen.getByText("前の操作の案内")).toBeVisible();
    expect(screen.getByText("前の結果")).toBeVisible();
    expect(screen.getByText(/問題が発生しました/)).toBeVisible();
    expect(screen.getByText(/2741564515/)).toBeVisible();
    expect(screen.queryByText(/ECONNREFUSED/)).not.toBeInTheDocument();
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

    await act(async () => screen.getByRole("button", { name: "再試行" }).click());

    expect(refresh).toHaveBeenCalledOnce();
    expect(screen.getByRole("button", { name: "再試行中…" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );

    await act(async () => answer.resolve());

    expect(await screen.findByText("一覧")).toBeVisible();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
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
