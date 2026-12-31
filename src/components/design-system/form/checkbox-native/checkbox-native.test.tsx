// @vitest-environment jsdom

import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useCallback, useId, useState } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { axe } from "vitest-axe";

import { CheckboxNative } from "./checkbox-native";

function CheckboxNativeFixture({ disabled = false }: { disabled?: boolean }) {
  const checkboxId = useId();

  return (
    <div>
      <label htmlFor={checkboxId}>設定を有効にする</label>
      <CheckboxNative
        defaultChecked
        disabled={disabled}
        id={checkboxId}
        name="enabled"
        value="true"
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
      <CheckboxNative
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

describe("CheckboxNative", () => {
  it("form の name と初期選択状態を持つ native checkbox を表示する", () => {
    render(<CheckboxNativeFixture />);

    const checkbox = screen.getByRole("checkbox", { name: "設定を有効にする" });

    expect(checkbox).toHaveAttribute("data-slot", "native-checkbox");
    expect(checkbox).toHaveAttribute("name", "enabled");
    expect(checkbox).toHaveAttribute("value", "true");
    expect(checkbox).toBeChecked();
  });

  it("disabled 状態では native の操作不能属性を渡す", () => {
    render(<CheckboxNativeFixture disabled />);

    expect(screen.getByRole("checkbox", { name: "設定を有効にする" })).toBeDisabled();
  });

  it("クリックで native checkbox の選択状態を切り替える", async () => {
    render(<CheckboxNativeFixture />);

    const checkbox = screen.getByRole("checkbox", { name: "設定を有効にする" });
    await userEvent.click(checkbox);

    expect(checkbox).not.toBeChecked();
  });

  it("ラベルと関連付けた checkbox は a11y 自動検査に違反しない", async () => {
    const { container } = render(<CheckboxNativeFixture />);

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
        <CheckboxNative aria-label="通知" defaultChecked />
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
    const field = <CheckboxNative aria-label="通知" onChange={change} />;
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
