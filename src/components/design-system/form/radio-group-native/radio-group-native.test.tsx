// @vitest-environment jsdom

import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useCallback, useId, useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";

import { Label } from "../label/label";
import { RadioGroupNative, RadioGroupNativeItem } from "./radio-group-native";

function Fixture() {
  return (
    <RadioGroupNative>
      <legend>表示形式</legend>
      <RadioGroupNativeItem aria-label="簡潔" name="display-mode" value="compact" />
      <RadioGroupNativeItem aria-label="標準" defaultChecked name="display-mode" value="standard" />
    </RadioGroupNative>
  );
}

function LabelInteractionFixture() {
  const compactId = useId();
  const standardId = useId();

  return (
    <RadioGroupNative>
      <Label htmlFor={compactId}>
        <RadioGroupNativeItem id={compactId} name="display-mode" value="compact" />
        簡潔
      </Label>
      <Label htmlFor={standardId}>
        <RadioGroupNativeItem defaultChecked id={standardId} name="display-mode" value="standard" />
        標準
      </Label>
    </RadioGroupNative>
  );
}

function ControlledFixture({ action }: { action: (data: FormData) => Promise<void> }) {
  const [mode, setMode] = useState("a");
  const change = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => setMode(event.target.value),
    [],
  );

  return (
    <form action={action}>
      <RadioGroupNative aria-label="種類">
        <RadioGroupNativeItem
          checked={mode === "a"}
          onChange={change}
          aria-label="甲"
          name="mode"
          value="a"
        />
        <RadioGroupNativeItem
          checked={mode === "b"}
          onChange={change}
          aria-label="乙"
          name="mode"
          value="b"
        />
      </RadioGroupNative>
      <button type="submit">送信</button>
    </form>
  );
}

describe("RadioGroupNative", () => {
  it("同じ name を持つ native radio を表示する", () => {
    render(<Fixture />);
    expect(screen.getByRole("radio", { name: "標準" })).toBeChecked();
    expect(screen.getByRole("radio", { name: "簡潔" })).toHaveAttribute("name", "display-mode");
  });

  it("選択肢をクリックすると native radio の選択値を切り替える", async () => {
    render(<Fixture />);

    const compact = screen.getByRole("radio", { name: "簡潔" });
    const standard = screen.getByRole("radio", { name: "標準" });

    await userEvent.click(compact);

    expect(compact).toBeChecked();
    expect(standard).not.toBeChecked();
  });

  it("関連付けたラベルのクリックで選択値を切り替える", async () => {
    render(<LabelInteractionFixture />);

    await userEvent.click(screen.getByText("簡潔"));

    expect(screen.getByRole("radio", { name: "簡潔" })).toBeChecked();
  });

  it("a11y 自動検査に違反しない", async () => {
    const { container } = render(<Fixture />);
    expect(
      (await axe(container, { rules: { "color-contrast": { enabled: false } } })).violations,
    ).toEqual([]);
  });
});

describe("RadioGroupNativeItem", () => {
  it("選択肢 1 件を radio として slot つきで描画する", () => {
    render(<Fixture />);

    expect(screen.getByRole("radio", { name: "簡潔" })).toHaveAttribute(
      "data-slot",
      "radio-group-native-item",
    );
  });

  it("同じ name の中で排他的に切り替わる", async () => {
    render(<Fixture />);

    await userEvent.click(screen.getByRole("radio", { name: "簡潔" }));

    expect(screen.getByRole("radio", { name: "簡潔" })).toBeChecked();
    expect(screen.getByRole("radio", { name: "標準" })).not.toBeChecked();
  });

  it("値を渡されたときは、form の action が終わっても選択を残し、押し直すとその値を送る", async () => {
    const sent: (FormDataEntryValue | null)[] = [];
    const action = vi.fn((data: FormData) => {
      sent.push(data.get("mode"));

      return Promise.resolve();
    });

    render(<ControlledFixture action={action} />);
    const chosen = screen.getByRole("radio", { name: "乙" });
    const reset = vi.fn();
    chosen.closest("form")?.addEventListener("reset", reset);

    await userEvent.click(chosen);
    await userEvent.click(screen.getByRole("button", { name: "送信" }));
    await waitFor(() => expect(reset).toHaveBeenCalledTimes(1));
    expect(chosen).toBeChecked();

    await userEvent.click(screen.getByRole("button", { name: "送信" }));
    await waitFor(() => expect(reset).toHaveBeenCalledTimes(2));
    expect(sent).toEqual(["b", "b"]);

    await userEvent.click(screen.getByRole("radio", { name: "甲" }));
    await userEvent.click(screen.getByRole("button", { name: "送信" }));
    await waitFor(() => expect(reset).toHaveBeenCalledTimes(3));
    expect(screen.getByRole("radio", { name: "甲" })).toBeChecked();

    await userEvent.click(screen.getByRole("button", { name: "送信" }));
    await waitFor(() => expect(reset).toHaveBeenCalledTimes(4));
    expect(sent.slice(2)).toEqual(["a", "a"]);
  });

  it("初期値だけを渡されたときは、form のリセットで初期値へ戻る", async () => {
    render(
      <form aria-label="設定">
        <RadioGroupNativeItem defaultChecked aria-label="甲" name="mode" value="a" />
        <RadioGroupNativeItem aria-label="乙" name="mode" value="b" />
      </form>,
    );

    await userEvent.click(screen.getByRole("radio", { name: "乙" }));
    screen.getByRole<HTMLFormElement>("form", { name: "設定" }).reset();

    expect(screen.getByRole("radio", { name: "甲" })).toBeChecked();
  });
});
