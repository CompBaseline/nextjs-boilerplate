// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import Link from "next/link";
import { createRef } from "react";
import { describe, expect, it } from "vitest";
import { axe } from "vitest-axe";
import { ApiErrorAlert, ApiErrorDialog } from "./api-error-feedback";

const noop = () => undefined;

describe("ApiErrorAlert", () => {
  it("client の失敗では入力を見直す見出しを出す", () => {
    render(<ApiErrorAlert error={{ kind: "client", message: "本文" }} />);

    expect(
      within(screen.getByRole("alert")).getByText("入力を確認してください"),
    ).toBeInTheDocument();
  });

  it("network の失敗では通信を見直す見出しを出す", () => {
    render(<ApiErrorAlert error={{ kind: "network", message: "本文", retryable: true }} />);

    expect(
      within(screen.getByRole("alert")).getByText("通信を確認してください"),
    ).toBeInTheDocument();
  });

  it("版が揃っていない失敗では、送り直しではなく読み込み直しへ誘導する", () => {
    render(
      <ApiErrorAlert error={{ kind: "stale", message: "本文", retryable: true }} onRetry={noop} />,
    );

    const alert = within(screen.getByRole("alert"));

    expect(alert.getByText("表示が新しくなりました")).toBeInTheDocument();
    expect(alert.getByRole("button", { name: "読み込み直す" })).toBeInTheDocument();
    expect(alert.queryByRole("button", { name: "再試行" })).not.toBeInTheDocument();
  });

  it("名指しする見出しを渡すと、発生場所に対応する見出しの代わりに出す", () => {
    render(
      <ApiErrorAlert
        error={{ kind: "server", message: "本文" }}
        title="商品を取得できませんでした"
      />,
    );

    const alert = within(screen.getByRole("alert"));

    expect(alert.getByText("商品を取得できませんでした")).toBeInTheDocument();
    expect(alert.queryByText("処理に失敗しました")).not.toBeInTheDocument();
  });

  it("版が揃っていない失敗では、名指しする見出しを渡しても、失敗したとは言わない", () => {
    render(
      <ApiErrorAlert
        error={{ kind: "stale", message: "本文" }}
        title="商品を取得できませんでした"
      />,
    );

    const alert = within(screen.getByRole("alert"));

    expect(alert.getByText("表示が新しくなりました")).toBeInTheDocument();
    expect(alert.queryByText("商品を取得できませんでした")).not.toBeInTheDocument();
  });

  it("読み込み直しの実行中は、その旨を出して押せなくする", () => {
    render(
      <ApiErrorAlert
        error={{ kind: "stale", message: "本文", retryable: true }}
        onRetry={noop}
        retryPending
      />,
    );

    expect(screen.getByRole("button", { name: "読み込み直し中…" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
  });

  it("server の失敗では処理が失敗した見出しを出す", () => {
    render(<ApiErrorAlert error={{ kind: "server", message: "本文", retryable: true }} />);

    expect(within(screen.getByRole("alert")).getByText("処理に失敗しました")).toBeInTheDocument();
  });

  it("受け取った ref を再試行のボタンに付ける", () => {
    const retryRef = createRef<HTMLButtonElement>();
    render(
      <ApiErrorAlert
        error={{ kind: "server", message: "失敗", retryable: true }}
        onRetry={noop}
        retryRef={retryRef}
      />,
    );

    expect(screen.getByRole("button", { name: "再試行" })).toBe(retryRef.current);
  });

  it("API error と retry を表示する", () => {
    render(
      <ApiErrorAlert error={{ kind: "server", message: "失敗", retryable: true }} onRetry={noop} />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent("失敗");
    expect(screen.getByRole("button", { name: "再試行" })).toBeVisible();
    expect(screen.getByRole("alert")).toHaveClass("bg-destructive/10");
  });

  it("再試行できない失敗では、再試行の手続きを渡されてもボタンを出さない", () => {
    render(<ApiErrorAlert error={{ kind: "server", message: "失敗" }} onRetry={noop} />);

    expect(screen.getByRole("alert")).toHaveTextContent("失敗");
    expect(screen.queryByRole("button", { name: "再試行" })).not.toBeInTheDocument();
  });

  it("client error は warning として表示する", () => {
    render(<ApiErrorAlert error={{ kind: "client", message: "入力を確認してください。" }} />);

    expect(screen.getByRole("alert")).toHaveClass("bg-warning/10");
  });

  it("retryAfter と retryPending、補助操作を表示する", () => {
    render(
      <ApiErrorAlert
        error={{ kind: "server", message: "混雑しています。", retryAfter: 30, retryable: true }}
        onRetry={noop}
        retryPending
      >
        <Link href="/signin">ログイン</Link>
      </ApiErrorAlert>,
    );

    expect(screen.getByText("再試行可能まで約 30 秒")).toBeVisible();
    expect(screen.getByRole("button", { name: "再試行中…" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    expect(screen.getByRole("link", { name: "ログイン" })).toBeVisible();
  });

  it("requestId をリクエスト ID として表示する", () => {
    render(<ApiErrorAlert error={{ kind: "server", message: "失敗", requestId: "req_01HZY" }} />);

    expect(screen.getByText("リクエスト ID: req_01HZY")).toBeVisible();
  });
});

describe("ApiErrorDialog", () => {
  it("操作停止の失敗と再試行を表示する", () => {
    render(
      <ApiErrorDialog
        error={{ kind: "network", message: "通信を確認してください。", retryable: true }}
        onOpenChange={noop}
        onRetry={noop}
        open
      />,
    );
    expect(screen.getByRole("alertdialog")).toHaveTextContent("通信を確認してください。");
    expect(screen.getByRole("button", { name: "再試行" })).toBeVisible();
  });

  it("requestId と retryAfter、retryPending、補助操作を表示する", () => {
    render(
      <ApiErrorDialog
        error={{
          kind: "server",
          message: "混雑しています。",
          requestId: "req_01J0A",
          retryAfter: 30,
          retryable: true,
        }}
        onOpenChange={noop}
        onRetry={noop}
        open
        retryPending
      >
        <Link href="/signin">ログイン</Link>
      </ApiErrorDialog>,
    );

    expect(screen.getByText("リクエスト ID: req_01J0A")).toBeVisible();
    expect(screen.getByText("再試行可能まで約 30 秒")).toBeVisible();
    expect(screen.getByRole("button", { name: "再試行中…" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    expect(screen.getByRole("link", { name: "ログイン" })).toBeVisible();
  });

  it("再試行できない失敗では、再試行の手続きを渡されてもボタンを出さない", () => {
    render(
      <ApiErrorDialog
        error={{ kind: "client", message: "入力を確認してください。" }}
        onOpenChange={noop}
        onRetry={noop}
        open
      />,
    );

    expect(screen.getByRole("alertdialog")).toHaveTextContent("入力を確認してください。");
    expect(screen.queryByRole("button", { name: "再試行" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "閉じる" })).toBeVisible();
  });

  it("a11y 自動検査に違反しない", async () => {
    // Dialog は Portal で body 直下へ描くため baseElement を渡す。
    const { baseElement } = render(
      <ApiErrorDialog
        error={{ kind: "server", message: "失敗", retryable: true }}
        onOpenChange={noop}
        open
      />,
    );

    expect(
      (
        await axe(baseElement, {
          rules: { "color-contrast": { enabled: false }, region: { enabled: false } },
        })
      ).violations,
    ).toEqual([]);
  });
});
