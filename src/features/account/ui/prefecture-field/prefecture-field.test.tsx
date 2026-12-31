// @vitest-environment jsdom

import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";

import { PREFECTURES } from "../../account.fixture";
import type { FieldRegistration } from "../../use-profile-fields";
import { PrefectureField } from "./prefecture-field";

const CONTROL_ID = "profile-prefecture";
const ERROR_ID = "profile-prefecture-error";

/** `useProfileFields` が組む配線の最小形。 */
function registrationOf(overrides: Partial<FieldRegistration> = {}): FieldRegistration {
  return {
    name: "prefecture",
    onBlur: vi.fn(async () => {}),
    onChange: vi.fn(async () => {}),
    onFocus: vi.fn(),
    value: "",
    ref: vi.fn(),
    ...overrides,
  };
}

function renderField(overrides: Partial<Parameters<typeof PrefectureField>[0]> = {}) {
  return render(
    <PrefectureField
      controlId={CONTROL_ID}
      message={undefined}
      prefectures={PREFECTURES}
      registration={registrationOf()}
      required
      {...overrides}
    />,
  );
}

describe("PrefectureField", () => {
  it("項目の名前で入力欄を引けるようにする", () => {
    renderField();

    expect(screen.getByLabelText("都道府県")).toBeVisible();
  });

  it("未選択を表す項目の後に、受け取ったマスタをそのまま並べる", () => {
    renderField();

    expect(
      within(screen.getByLabelText("都道府県"))
        .getAllByRole("option")
        .map((option) => option.textContent),
    ).toEqual(["選択してください", ...PREFECTURES.map(({ name }) => name)]);
  });

  it("各都道府県の項目は、値も都道府県名にする", () => {
    renderField();

    const [, first] = within(screen.getByLabelText("都道府県")).getAllByRole("option");

    expect(first).toHaveValue(PREFECTURES[0]?.name);
  });

  it("まだ選んでいなければ、値の空の項目を選んだ状態で見せる", () => {
    renderField();

    expect(screen.getByLabelText("都道府県")).toHaveDisplayValue("選択してください");
    expect(screen.getByLabelText("都道府県")).toHaveValue("");
  });

  it("検索つきの client island にせず、native の選択にする", () => {
    renderField();

    expect(screen.getByLabelText("都道府県").tagName).toBe("SELECT");
  });

  it("必須であることを入力欄の属性で支援技術へ伝える", () => {
    renderField();

    expect(screen.getByLabelText("都道府県")).toHaveAttribute("aria-required", "true");
  });

  it("誤りが無いとき入力欄を不正にしない", () => {
    renderField();

    expect(screen.getByLabelText("都道府県")).toHaveAttribute("aria-invalid", "false");
    expect(screen.getByLabelText("都道府県")).not.toHaveAttribute("aria-describedby");
  });

  it("誤りがあるとき入力欄を不正にし、文言を指させる", () => {
    renderField({ message: "都道府県を選択してください。" });

    expect(screen.getByLabelText("都道府県")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByLabelText("都道府県")).toHaveAttribute("aria-describedby", ERROR_ID);
    expect(screen.getByRole("alert")).toHaveAttribute("id", ERROR_ID);
  });

  it("住所の自動入力に対応する種類を入力欄へ与える", () => {
    renderField();

    expect(screen.getByLabelText("都道府県")).toHaveAttribute("autocomplete", "address-level1");
  });

  it("選ぶと配線した onChange へ通す", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn(async () => {});

    renderField({ registration: registrationOf({ onChange }) });
    await user.selectOptions(screen.getByLabelText("都道府県"), String(PREFECTURES[1]?.name));

    expect(onChange).toHaveBeenCalled();
  });

  it("マスタが空でも、未選択を表す項目だけを持つ入力欄を出す", () => {
    renderField({ prefectures: [] });

    expect(screen.getByLabelText("都道府県")).toBeVisible();

    const options = within(screen.getByLabelText("都道府県")).getAllByRole("option");

    expect(options).toHaveLength(1);
    expect(options[0]).toHaveTextContent("選択してください");
    expect(options[0]).toHaveValue("");
  });

  it("a11y 自動検査に違反しない", async () => {
    const { container } = renderField({ message: "都道府県を選択してください。" });

    expect((await axe(container)).violations).toEqual([]);
  });
});
