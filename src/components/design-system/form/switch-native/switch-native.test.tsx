// @vitest-environment jsdom

import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useCallback, useId, useState } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { axe } from "vitest-axe";

import { SwitchNative } from "./switch-native";
import { SWITCH_SIZE } from "./switch-native.definition";

function SwitchFixture({ disabled = false }: { disabled?: boolean }) {
  const switchId = useId();

  return (
    <div>
      <label htmlFor={switchId}>通知を受け取る</label>
      <SwitchNative
        defaultChecked
        disabled={disabled}
        id={switchId}
        name="notification"
        value="on"
      />
    </div>
  );
}

function ControlledFixture({ action }: { action: (data: FormData) => Promise<void> }) {
  const [checked, setChecked] = useState(false);
  const change = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => setChecked(event.target.checked),
    [],
  );

  return (
    <form action={action}>
      <SwitchNative
        aria-label="通知"
        checked={checked}
        name="notice"
        onChange={change}
        value="on"
      />
      <button type="submit">送信</button>
    </form>
  );
}

describe("SwitchNative", () => {
  it("checkbox の意味論で form の値を持つ", () => {
    render(<SwitchFixture />);

    const control = screen.getByRole("checkbox", { name: "通知を受け取る" });

    expect(control).toHaveAttribute("data-slot", "native-switch");
    expect(control).toHaveAttribute("type", "checkbox");
    expect(control).toHaveAttribute("name", "notification");
    expect(control).toHaveAttribute("value", "on");
    expect(control).toBeChecked();
  });

  it("switch role は与えず、実状態と食い違う aria-checked を出さない", () => {
    render(<SwitchFixture />);

    const control = screen.getByRole("checkbox", { name: "通知を受け取る" });

    expect(control).not.toHaveAttribute("role");
    expect(control).not.toHaveAttribute("aria-checked");
  });

  it("クリックで入りと切りを切り替える", async () => {
    render(<SwitchFixture />);

    const control = screen.getByRole("checkbox", { name: "通知を受け取る" });
    await userEvent.click(control);

    expect(control).not.toBeChecked();
  });

  it("disabled 状態では操作不能属性を渡す", () => {
    render(<SwitchFixture disabled />);

    expect(screen.getByRole("checkbox", { name: "通知を受け取る" })).toBeDisabled();
  });

  it("size を data 属性として持つ", () => {
    render(<SwitchNative aria-label="通知" size={SWITCH_SIZE.SMALL} />);

    expect(screen.getByRole("checkbox", { name: "通知" })).toHaveAttribute("data-size", "sm");
  });

  it("size を省略すると既定のサイズになる", () => {
    render(<SwitchNative aria-label="通知" />);

    expect(screen.getByRole("checkbox", { name: "通知" })).toHaveAttribute(
      "data-size",
      SWITCH_SIZE.DEFAULT,
    );
  });

  it("ラベルと関連付けた switch は a11y 自動検査に違反しない", async () => {
    const { container } = render(<SwitchFixture />);

    const result = await axe(container, { rules: { "color-contrast": { enabled: false } } });

    expect(result.violations).toEqual([]);
  });

  it("値を渡されたときは、form の action が終わっても入れた状態を残し、押し直すとその値を送る", async () => {
    const sent: FormDataEntryValue[][] = [];
    const action = vi.fn((data: FormData) => {
      sent.push(data.getAll("notice"));

      return Promise.resolve();
    });

    render(<ControlledFixture action={action} />);
    const control = screen.getByRole("checkbox", { name: "通知" });
    const reset = vi.fn();
    control.closest("form")?.addEventListener("reset", reset);

    await userEvent.click(control);
    await userEvent.click(screen.getByRole("button", { name: "送信" }));
    await waitFor(() => expect(reset).toHaveBeenCalledTimes(1));
    expect(control).toBeChecked();

    await userEvent.click(screen.getByRole("button", { name: "送信" }));
    await waitFor(() => expect(reset).toHaveBeenCalledTimes(2));
    expect(sent).toEqual([["on"], ["on"]]);

    await userEvent.click(control);
    await userEvent.click(screen.getByRole("button", { name: "送信" }));
    await waitFor(() => expect(reset).toHaveBeenCalledTimes(3));
    expect(control).not.toBeChecked();
  });

  it("初期値だけを渡されたときは、form のリセットで初期値へ戻る", async () => {
    render(
      <form aria-label="設定">
        <SwitchNative aria-label="通知" defaultChecked />
      </form>,
    );
    const control = screen.getByRole("checkbox", { name: "通知" });

    await userEvent.click(control);
    expect(control).not.toBeChecked();

    screen.getByRole<HTMLFormElement>("form", { name: "設定" }).reset();

    expect(control).toBeChecked();
  });

  it("初期値だけを渡されたときも、画面がつながる前に入れた選択を残す", async () => {
    const change = vi.fn();
    const field = <SwitchNative aria-label="通知" onChange={change} />;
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
