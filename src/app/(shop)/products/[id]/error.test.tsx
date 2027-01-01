// @vitest-environment jsdom

import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";
import ProductDetailError from "./error";

describe("ProductDetailError", () => {
  it("生のエラー本文を出さず、何に失敗したかと正規化済みの文言を出す", () => {
    render(
      <ProductDetailError
        error={Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:8080"), {
          digest: "2741564515",
        })}
        retry={vi.fn()}
      />,
    );

    expect(screen.queryByText(/ECONNREFUSED/)).not.toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("商品を取得できませんでした");
    expect(screen.getByText(/問題が発生しました/)).toBeVisible();
  });

  it("再試行で、framework の retry を呼ぶ", async () => {
    const retry = vi.fn();
    render(<ProductDetailError error={new Error("失敗")} retry={retry} />);

    await userEvent.click(screen.getByRole("button"));

    expect(retry).toHaveBeenCalledOnce();
  });

  it("a11y 自動検査に違反しない", async () => {
    const { container } = render(
      <ProductDetailError
        error={Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:8080"), {
          digest: "2741564515",
        })}
        retry={vi.fn()}
      />,
    );

    expect(
      (await axe(container, { rules: { "color-contrast": { enabled: false } } })).violations,
    ).toEqual([]);
  });
});
