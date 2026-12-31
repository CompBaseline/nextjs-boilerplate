// @vitest-environment jsdom

import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";
import { overlayHistoryStore } from "@/components/design-system/overlay/overlay-history-store";
import GlobalError from "./global-error";

const { isUnrecognizedActionError } = vi.hoisted(() => ({ isUnrecognizedActionError: vi.fn() }));

vi.mock("next/navigation", () => ({
  unstable_isUnrecognizedActionError: isUnrecognizedActionError,
}));

afterEach(() => {
  vi.unstubAllGlobals();
  isUnrecognizedActionError.mockReset();
});

describe("GlobalError", () => {
  it("正規化済みの文言と識別子を出す", () => {
    render(<GlobalError error={Object.assign(new Error("layout が壊れた"), { digest: "9f2c" })} />);

    expect(
      screen.getByRole("heading", { name: "問題が発生しました。時間をおいて再試行してください。" }),
    ).toBeVisible();
    expect(screen.getByText(/9f2c/)).toBeVisible();
  });

  it("ルートレイアウトの代わりに、戻る操作の受け取りを始める", () => {
    const listen = vi.spyOn(overlayHistoryStore, "listen");

    render(<GlobalError error={new Error("失敗")} />);

    expect(listen).toHaveBeenCalled();
    listen.mockRestore();
  });

  it.each([
    ["識別子のある失敗", Object.assign(new Error("失敗"), { digest: "9f2c" })],
    ["識別子の無い失敗", new Error("失敗")],
  ])("%sでは、再試行の操作でページを読み込み直す", async (_, error) => {
    const reload = vi.fn();

    vi.stubGlobal("location", { reload });
    render(<GlobalError error={error} />);

    await userEvent.click(screen.getByRole("button", { name: "再試行する" }));

    expect(reload).toHaveBeenCalledOnce();
  });

  it("版が揃っていない失敗では、読み込み直しへ誘導する", async () => {
    isUnrecognizedActionError.mockReturnValue(true);
    const reload = vi.fn();

    vi.stubGlobal("location", { reload });
    render(<GlobalError error={new Error("古い識別子")} />);

    await userEvent.click(screen.getByRole("button", { name: "読み込み直す" }));

    expect(reload).toHaveBeenCalledOnce();
    expect(screen.queryByRole("button", { name: "再試行する" })).not.toBeInTheDocument();
  });

  it("digest が無いときは識別子の行を出さない", () => {
    render(<GlobalError error={new Error("失敗")} />);

    expect(screen.queryByText(/識別子/)).not.toBeInTheDocument();
  });

  it("a11y 違反を持たない", async () => {
    const { container } = render(
      <GlobalError error={Object.assign(new Error("layout が壊れた"), { digest: "9f2c" })} />,
    );

    expect(
      (await axe(container, { rules: { "color-contrast": { enabled: false } } })).violations,
    ).toEqual([]);
  });
});
