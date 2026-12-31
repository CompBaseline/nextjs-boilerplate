// @vitest-environment jsdom

import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ChangeEvent, createRef, useCallback, useState } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { describe, expect, it, onTestFinished, vi } from "vitest";

import { KeepCheckedInput } from "./keep-checked-input";

function Notice({ onChange }: { onChange: () => void }) {
  const [checked, setChecked] = useState(false);
  const change = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      onChange();
      setChecked(event.currentTarget.checked);
    },
    [onChange],
  );

  return <KeepCheckedInput aria-label="通知" checked={checked} onChange={change} type="checkbox" />;
}

describe("KeepCheckedInput", () => {
  it("受け取った属性で input を描き、form のリセットの後も入れた状態を残す", async () => {
    render(
      <form aria-label="設定">
        <KeepCheckedInput aria-label="通知" name="notice" type="checkbox" value="on" />
      </form>,
    );
    const input = screen.getByRole("checkbox", { name: "通知" });

    await userEvent.click(input);
    screen.getByRole<HTMLFormElement>("form", { name: "設定" }).reset();

    expect(input).toBeChecked();
    expect(input).toHaveAttribute("name", "notice");
    expect(input).toHaveAttribute("value", "on");
  });

  it("渡された ref に input の要素を入れ、外れるときに空へ戻す", () => {
    const object = createRef<HTMLInputElement>();
    const callback = vi.fn();
    const { rerender, unmount } = render(<KeepCheckedInput ref={object} type="radio" />);
    const input = screen.getByRole("radio");

    expect(object.current).toBe(input);

    rerender(<KeepCheckedInput ref={callback} type="radio" />);

    expect(object.current).toBeNull();
    expect(callback).toHaveBeenLastCalledWith(input);

    unmount();

    expect(callback).toHaveBeenLastCalledWith(null);
  });

  it("画面がつながる前に入れた選択を残し、onChange を 1 回だけ届ける", async () => {
    const change = vi.fn();
    const field = <Notice onChange={change} />;
    const container = document.body.appendChild(document.createElement("div"));
    container.append(
      ...new DOMParser().parseFromString(renderToString(field), "text/html").body.childNodes,
    );
    onTestFinished(() => container.remove());

    screen.getByRole("checkbox", { name: "通知" }).click();
    const root = await act(async () => hydrateRoot(container, field));
    onTestFinished(() => act(() => root.unmount()));

    expect(change).toHaveBeenCalledOnce();
    expect(screen.getByRole("checkbox", { name: "通知" })).toBeChecked();
  });
});
