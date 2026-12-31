// @vitest-environment jsdom

import { act, render, screen } from "@testing-library/react";
import { createRef } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { describe, expect, it, onTestFinished, vi } from "vitest";

import { EarlyChoiceInput } from "./early-choice-input";

describe("EarlyChoiceInput", () => {
  it("受け取った属性で input を描く", () => {
    render(<EarlyChoiceInput aria-label="通知" name="notice" type="checkbox" value="on" />);

    const input = screen.getByRole("checkbox", { name: "通知" });

    expect(input).toHaveAttribute("name", "notice");
    expect(input).toHaveAttribute("value", "on");
  });

  it("画面がつながる前に入れた選択を残し、onChange を 1 回だけ届ける", async () => {
    const change = vi.fn();
    const field = <EarlyChoiceInput aria-label="通知" onChange={change} type="checkbox" />;
    const container = document.body.appendChild(document.createElement("div"));
    container.append(
      ...new DOMParser().parseFromString(renderToString(field), "text/html").body.childNodes,
    );
    onTestFinished(() => container.remove());

    screen.getByRole("checkbox", { name: "通知" }).click();
    const root = await act(async () => hydrateRoot(container, field));
    onTestFinished(() => act(() => root.unmount()));

    expect(screen.getByRole("checkbox", { name: "通知" })).toBeChecked();
    expect(change).toHaveBeenCalledOnce();
  });

  it("渡された ref に input の要素を入れ、外れるときに空へ戻す", () => {
    const ref = createRef<HTMLInputElement>();
    const { unmount } = render(<EarlyChoiceInput ref={ref} type="checkbox" />);

    expect(ref.current).toBe(screen.getByRole("checkbox"));

    unmount();

    expect(ref.current).toBeNull();
  });
});
