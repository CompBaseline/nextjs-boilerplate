// @vitest-environment jsdom

import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useId } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { KeepSelectedOption } from "./keep-selected-option";

function Fixture({ multiple = false }: { multiple?: boolean }) {
  return (
    <>
      <form aria-label="対象">
        <KeepSelectedOption data-testid="root">
          <select aria-label="形式" defaultValue={multiple ? ["a"] : "a"} multiple={multiple}>
            <option value="a">a</option>
            <option value="b">b</option>
            <option value="c">c</option>
          </select>
        </KeepSelectedOption>
      </form>
      <form aria-label="別" />
    </>
  );
}

function SeparatedFixture() {
  const formId = useId();

  return (
    <>
      <form aria-label="対象" id={formId} />
      <KeepSelectedOption>
        <select aria-label="形式" defaultValue="a" form={formId}>
          <option value="a">a</option>
          <option value="b">b</option>
        </select>
      </KeepSelectedOption>
    </>
  );
}

const form = (name: string) => screen.getByRole<HTMLFormElement>("form", { name });

afterEach(() => {
  vi.restoreAllMocks();
});

describe("KeepSelectedOption", () => {
  it("受け取った属性と中身を div に描く", () => {
    render(<Fixture />);

    const root = screen.getByTestId("root");

    expect(root.tagName).toBe("DIV");
    expect(root).toContainElement(screen.getByLabelText("形式"));
  });

  it("form がリセットされても、その時点の選択を残す", async () => {
    render(<Fixture />);
    const select = screen.getByLabelText("形式");

    await userEvent.selectOptions(select, "b");
    form("対象").reset();
    expect(select).toHaveValue("b");

    await userEvent.selectOptions(select, "c");
    form("対象").reset();
    expect(select).toHaveValue("c");
  });

  it("複数選べるときも、選んだものをすべて残し、外したものを戻さない", async () => {
    render(<Fixture multiple />);
    const select = screen.getByLabelText("形式");

    await userEvent.deselectOptions(select, "a");
    await userEvent.selectOptions(select, ["b", "c"]);
    form("対象").reset();

    expect(select).toHaveValue(["b", "c"]);
  });

  it("別の form のリセットでは、戻り先を変えない", async () => {
    render(<Fixture />);

    await userEvent.selectOptions(screen.getByLabelText("形式"), "b");
    form("別").reset();

    expect(screen.getByRole<HTMLOptionElement>("option", { name: "a" }).defaultSelected).toBe(true);
    expect(screen.getByRole<HTMLOptionElement>("option", { name: "b" }).defaultSelected).toBe(
      false,
    );
  });

  it("form の外に置いて form 属性で結び付けた select でも、選択を残す", async () => {
    render(<SeparatedFixture />);

    await userEvent.selectOptions(screen.getByLabelText("形式"), "b");
    form("対象").reset();

    expect(screen.getByLabelText("形式")).toHaveValue("b");
  });

  it("中に select が無くても、リセットを妨げない", async () => {
    render(
      <form aria-label="対象">
        <KeepSelectedOption>
          <input aria-label="名前" defaultValue="初期" />
        </KeepSelectedOption>
      </form>,
    );

    await userEvent.type(screen.getByLabelText("名前"), "追記");
    form("対象").reset();

    expect(screen.getByLabelText("名前")).toHaveValue("初期");
  });

  it("外れるときに、リセットの監視をやめる", () => {
    const add = vi.spyOn(document, "addEventListener");
    const remove = vi.spyOn(document, "removeEventListener");
    const { unmount } = render(<Fixture />);
    const added = add.mock.calls.filter(([type]) => type === "reset");

    unmount();

    expect(added).toHaveLength(1);
    expect(remove.mock.calls.filter(([type]) => type === "reset")).toEqual(added);
  });
});
