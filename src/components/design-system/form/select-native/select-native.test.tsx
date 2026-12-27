// @vitest-environment jsdom

import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useCallback, useId, useState } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";

import { SelectNative, SelectNativeOptGroup, SelectNativeOption } from "./select-native";

function SelectNativeFixture({ disabled = false }: { disabled?: boolean }) {
  const selectId = useId();

  return (
    <div>
      <label htmlFor={selectId}>表示形式</label>
      <SelectNative defaultValue="standard" disabled={disabled} id={selectId} name="display-mode">
        <SelectNativeOptGroup label="表示密度">
          <SelectNativeOption value="compact">簡潔</SelectNativeOption>
          <SelectNativeOption value="standard">標準</SelectNativeOption>
        </SelectNativeOptGroup>
      </SelectNative>
    </div>
  );
}

function ControlledFixture({
  action,
  initial = "compact",
}: {
  action?: () => Promise<void>;
  initial?: string;
}) {
  const [value, setValue] = useState(initial);
  const change = useCallback(
    (event: React.ChangeEvent<HTMLSelectElement>) => setValue(event.target.value),
    [],
  );

  return (
    <form action={action}>
      <SelectNative aria-label="表示形式" name="display-mode" onChange={change} value={value}>
        <SelectNativeOption value="compact">簡潔</SelectNativeOption>
        <SelectNativeOption value="standard">標準</SelectNativeOption>
        <SelectNativeOption value="wide">広い</SelectNativeOption>
      </SelectNative>
      <button type="submit">送信</button>
    </form>
  );
}

describe("SelectNative", () => {
  it("form の name と初期選択値を持つ native select を表示する", () => {
    render(<SelectNativeFixture />);

    const select = screen.getByRole("combobox", { name: "表示形式" });

    expect(select).toHaveAttribute("data-slot", "select-native");
    expect(select).toHaveAttribute("name", "display-mode");
    expect(select).toHaveValue("standard");
  });

  it("disabled 状態では native の操作不能属性を渡す", () => {
    render(<SelectNativeFixture disabled />);

    expect(screen.getByRole("combobox", { name: "表示形式" })).toBeDisabled();
  });

  it("値を渡されたときは、form の action が終わっても選んだ値を残す", async () => {
    const user = userEvent.setup();
    const action = vi.fn(() => Promise.resolve());

    render(<ControlledFixture action={action} />);
    const select = screen.getByRole("combobox", { name: "表示形式" });
    const reset = vi.fn();
    select.closest("form")?.addEventListener("reset", reset);

    await user.selectOptions(select, "wide");
    await user.click(screen.getByRole("button", { name: "送信" }));
    await waitFor(() => expect(reset).toHaveBeenCalledOnce());

    expect(select).toHaveValue("wide");
  });

  it("初期値だけを渡されたときは、form のリセットで初期値へ戻る", async () => {
    const user = userEvent.setup();

    render(
      <form aria-label="設定">
        <SelectNativeFixture />
      </form>,
    );
    const select = screen.getByRole("combobox", { name: "表示形式" });

    await user.selectOptions(select, "compact");
    expect(select).toHaveValue("compact");

    act(() => screen.getByRole<HTMLFormElement>("form", { name: "設定" }).reset());

    expect(select).toHaveValue("standard");
  });

  it("値の有無で、サーバーが描く HTML の外側の要素を変えない", () => {
    const tag = (markup: string) => markup.slice(0, markup.indexOf(">") + 1);

    expect(tag(renderToString(<SelectNative onChange={vi.fn()} value="" />))).toBe(
      tag(renderToString(<SelectNative />)),
    );
  });

  it("ラベルと関連付けた選択 UI は a11y 自動検査に違反しない", async () => {
    const { container } = render(<SelectNativeFixture />);

    const result = await axe(container, { rules: { "color-contrast": { enabled: false } } });

    expect(result.violations).toEqual([]);
  });
});

describe("SelectNativeOptGroup", () => {
  it("候補の束として optgroup を描画する", () => {
    render(
      <SelectNative aria-label="表示形式">
        <SelectNativeOptGroup label="表示形式">
          <SelectNativeOption value="standard">標準</SelectNativeOption>
        </SelectNativeOptGroup>
      </SelectNative>,
    );

    expect(screen.getByRole("group", { name: "表示形式" })).toHaveAttribute(
      "data-slot",
      "select-native-optgroup",
    );
  });
});

describe("SelectNativeOption", () => {
  it("候補 1 件として option を描画する", () => {
    render(
      <SelectNative aria-label="表示形式">
        <SelectNativeOption value="standard">標準</SelectNativeOption>
      </SelectNative>,
    );

    const option = screen.getByRole("option", { name: "標準" });

    expect(option).toHaveAttribute("value", "standard");
    expect(option).toHaveAttribute("data-slot", "select-native-option");
  });
});
