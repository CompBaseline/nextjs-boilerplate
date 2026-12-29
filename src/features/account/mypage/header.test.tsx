// @vitest-environment jsdom

import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { axe } from "vitest-axe";

import { MypageHeader, MypageLogoutForm } from "./header";

function getLogoutSubmission() {
  const button = screen.getByRole("button", { name: "ログアウトする" });
  if (!(button instanceof HTMLButtonElement) || button.form === null) {
    throw new Error("ログアウトボタンに送信先のフォームがありません");
  }
  expect(button).toHaveAttribute("type", "submit");
  return { form: button.form, data: new FormData(button.form, button) };
}

describe("MypageHeader", () => {
  it("見出しとログアウト操作を同じヘッダーに表示する", () => {
    render(
      <main>
        <MypageHeader actions={<MypageLogoutForm />} />
      </main>,
    );

    const main = screen.getByRole("main");
    const heading = within(main).getByRole("heading", { level: 1, name: "マイページ" });
    const header = heading.closest("header");
    if (header === null) throw new Error("マイページの見出しが header にありません");

    expect(header).not.toHaveAttribute("role", "banner");
    expect(within(header).getByRole("button", { name: "ログアウトする" })).toBeVisible();
  });

  it("ページ見出しのアクセシビリティ違反がない", async () => {
    const { container } = render(
      <main>
        <MypageHeader actions={<MypageLogoutForm />} />
      </main>,
    );

    expect((await axe(container)).violations).toEqual([]);
  });
});

describe("MypageLogoutForm", () => {
  it("フォームキーがないときは空の本文を既存のログアウト先へ POST する", () => {
    render(<MypageLogoutForm />);

    const { form, data } = getLogoutSubmission();
    expect(form).toHaveAttribute("action", "/api/auth/logout");
    expect(form).toHaveAttribute("method", "post");
    expect([...data]).toEqual([]);
  });

  it("フォームキーがあるときはその値だけを送る", () => {
    render(<MypageLogoutForm formKey="test-form-key" />);

    expect([...getLogoutSubmission().data]).toEqual([["formKey", "test-form-key"]]);
  });

  it("フォームキー付きのログアウト操作にアクセシビリティ違反がない", async () => {
    const { container } = render(<MypageLogoutForm formKey="test-form-key" />);

    expect((await axe(container)).violations).toEqual([]);
  });
});
