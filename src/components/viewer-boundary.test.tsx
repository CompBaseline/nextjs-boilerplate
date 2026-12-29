// @vitest-environment jsdom

import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { axe } from "vitest-axe";

import { VIEWER_FIELD } from "@/model/viewer";

import { useViewerValue, ViewerBoundary, ViewerField } from "./viewer-boundary";

function Value() {
  return <p>{`値: ${useViewerValue()}`}</p>;
}

/** 入力欄を持つ画面。 */
function Screen({ viewer }: { viewer: string }) {
  return (
    <ViewerBoundary viewer={viewer}>
      <input aria-label="本文" />
    </ViewerBoundary>
  );
}

describe("ViewerBoundary", () => {
  it("a11y 自動検査に違反しない", async () => {
    const { container } = render(<Screen viewer="person-1" />);

    expect((await axe(container)).violations).toEqual([]);
  });

  it("人の値が変わったら、入力した内容を捨てる", async () => {
    const { rerender } = render(<Screen viewer="person-1" />);
    await userEvent.type(screen.getByRole("textbox"), "書きかけ");

    rerender(<Screen viewer="person-2" />);

    expect(screen.getByRole("textbox")).toHaveValue("");
  });

  it("同じ人のまま描き直しても、入力した内容を残す", async () => {
    const { rerender } = render(<Screen viewer="person-1" />);
    await userEvent.type(screen.getByRole("textbox"), "書きかけ");

    rerender(<Screen viewer="person-1" />);

    expect(screen.getByRole("textbox")).toHaveValue("書きかけ");
  });

  it("元の人に戻っても、前に入力した内容は戻さない", async () => {
    const { rerender } = render(<Screen viewer="person-1" />);
    await userEvent.type(screen.getByRole("textbox"), "書きかけ");

    rerender(<Screen viewer="person-2" />);
    rerender(<Screen viewer="person-1" />);

    expect(screen.getByRole("textbox")).toHaveValue("");
  });
});

describe("useViewerValue", () => {
  it("いちばん近い境界の値を返す", () => {
    render(
      <ViewerBoundary viewer="outer">
        <ViewerBoundary viewer="inner">
          <Value />
        </ViewerBoundary>
      </ViewerBoundary>,
    );

    expect(screen.getByText("値: inner")).toBeVisible();
  });

  it("境界の外では空を返す", () => {
    render(<Value />);

    expect(screen.getByText("値:")).toBeVisible();
  });
});

describe("ViewerField", () => {
  it("フォームの送信に、画面を開いた人の値を載せる", () => {
    const { container } = render(
      <ViewerBoundary viewer="person-1">
        <form>
          <ViewerField />
        </form>
      </ViewerBoundary>,
    );
    const form = container.querySelector("form");

    expect(new FormData(form ?? undefined).get(VIEWER_FIELD)).toBe("person-1");
  });
});
