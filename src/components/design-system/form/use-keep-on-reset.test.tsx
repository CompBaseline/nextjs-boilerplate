// @vitest-environment jsdom

import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ReactNode, useId, useRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useKeepOnReset } from "./use-keep-on-reset";

function Root({ children }: { children?: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);

  useKeepOnReset(ref);

  return <div ref={ref}>{children}</div>;
}

function Check({ form }: { form?: string }) {
  const ref = useRef<HTMLInputElement>(null);

  useKeepOnReset(ref);

  return <input aria-label="確認" form={form} ref={ref} type="checkbox" />;
}

function Select({ form, multiple = false }: { form?: string; multiple?: boolean }) {
  return (
    <select aria-label="形式" defaultValue={multiple ? ["a"] : "a"} form={form} multiple={multiple}>
      <option value="a">a</option>
      <option value="b">b</option>
      <option value="c">c</option>
    </select>
  );
}

function Forms({ children }: { children: ReactNode }) {
  return (
    <>
      <form aria-label="対象">{children}</form>
      <form aria-label="別" />
    </>
  );
}

function SeparatedForm() {
  const formId = useId();

  return (
    <>
      <form aria-label="対象" id={formId} />
      <Root>
        <Select form={formId} />
      </Root>
      <Check form={formId} />
    </>
  );
}

const formOf = (name: string) => screen.getByRole<HTMLFormElement>("form", { name });

afterEach(() => {
  vi.restoreAllMocks();
});

describe("useKeepOnReset", () => {
  it("form がリセットされても、select のその時点の選択を残す", async () => {
    render(
      <Forms>
        <Root>
          <Select />
        </Root>
      </Forms>,
    );
    const select = screen.getByLabelText("形式");

    await userEvent.selectOptions(select, "b");
    formOf("対象").reset();
    expect(select).toHaveValue("b");

    await userEvent.selectOptions(select, "c");
    formOf("対象").reset();
    expect(select).toHaveValue("c");
  });

  it("複数選べる select でも、選んだものをすべて残し、外したものを戻さない", async () => {
    render(
      <Forms>
        <Root>
          <Select multiple />
        </Root>
      </Forms>,
    );
    const select = screen.getByLabelText("形式");

    await userEvent.deselectOptions(select, "a");
    await userEvent.selectOptions(select, ["b", "c"]);
    formOf("対象").reset();

    expect(select).toHaveValue(["b", "c"]);
  });

  it("checkbox は、入れたことも外したことも残す", async () => {
    render(
      <Forms>
        <Check />
      </Forms>,
    );
    const check = screen.getByLabelText("確認");

    await userEvent.click(check);
    formOf("対象").reset();
    expect(check).toBeChecked();

    await userEvent.click(check);
    formOf("対象").reset();
    expect(check).not.toBeChecked();
  });

  it("別の form のリセットでは、戻り先を変えない", async () => {
    render(
      <Forms>
        <Root>
          <Select />
        </Root>
        <Check />
      </Forms>,
    );

    await userEvent.selectOptions(screen.getByLabelText("形式"), "b");
    await userEvent.click(screen.getByLabelText("確認"));
    formOf("別").reset();

    expect(screen.getByRole<HTMLOptionElement>("option", { name: "a" }).defaultSelected).toBe(true);
    expect(screen.getByRole<HTMLOptionElement>("option", { name: "b" }).defaultSelected).toBe(
      false,
    );
    expect(screen.getByLabelText<HTMLInputElement>("確認").defaultChecked).toBe(false);
  });

  it("form の外に置いて form 属性で結び付けた欄でも、選択を残す", async () => {
    render(<SeparatedForm />);

    await userEvent.selectOptions(screen.getByLabelText("形式"), "b");
    await userEvent.click(screen.getByLabelText("確認"));
    formOf("対象").reset();

    expect(screen.getByLabelText("形式")).toHaveValue("b");
    expect(screen.getByLabelText("確認")).toBeChecked();
  });

  it("中の select が後から差し替わっても、今ある select の選択を残す", async () => {
    const tree = (key: string) => (
      <Forms>
        <Root>
          <Select key={key} />
        </Root>
      </Forms>
    );
    const { rerender } = render(tree("前"));

    await userEvent.selectOptions(screen.getByLabelText("形式"), "b");
    formOf("対象").reset();
    rerender(tree("後"));
    await userEvent.selectOptions(screen.getByLabelText("形式"), "c");
    formOf("対象").reset();

    expect(screen.getByLabelText("形式")).toHaveValue("c");
  });

  it("選択を残しても、同じ form のほかの欄は初期値へ戻る", async () => {
    render(
      <Forms>
        <Root>
          <Select />
        </Root>
        <input aria-label="名前" defaultValue="初期" />
      </Forms>,
    );

    await userEvent.selectOptions(screen.getByLabelText("形式"), "b");
    await userEvent.type(screen.getByLabelText("名前"), "追記");
    formOf("対象").reset();

    expect(screen.getByLabelText("形式")).toHaveValue("b");
    expect(screen.getByLabelText("名前")).toHaveValue("初期");
  });

  it("中に select が無くても、リセットを妨げない", async () => {
    render(
      <Forms>
        <Root>
          <input aria-label="名前" defaultValue="初期" />
        </Root>
      </Forms>,
    );

    await userEvent.type(screen.getByLabelText("名前"), "追記");
    formOf("対象").reset();

    expect(screen.getByLabelText("名前")).toHaveValue("初期");
  });

  it("外れるときに、リセットの監視をやめる", () => {
    const add = vi.spyOn(document, "addEventListener");
    const remove = vi.spyOn(document, "removeEventListener");
    const { unmount } = render(<Check />);
    const added = add.mock.calls.filter(([type]) => type === "reset");

    unmount();

    expect(added).toHaveLength(1);
    expect(remove.mock.calls.filter(([type]) => type === "reset")).toEqual(added);
  });
});
