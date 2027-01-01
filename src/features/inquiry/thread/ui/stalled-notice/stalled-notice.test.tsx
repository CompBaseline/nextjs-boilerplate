// @vitest-environment jsdom

import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";

import { InquiryStalledNotice } from "./stalled-notice";

const PROPS: Parameters<typeof InquiryStalledNotice>[0] = {
  isStalled: true,
  hasDraft: false,
  isRetaking: false,
  onRetake: () => undefined,
};

const DRAFT_MESSAGE = "読み込めなかったときは、入力中の内容が消えることがあります。";

describe("InquiryStalledNotice", () => {
  it("受け取れていないことを読み上げの対象として伝え、押すと取り直す", async () => {
    const onRetake = vi.fn();
    render(<InquiryStalledNotice {...PROPS} onRetake={onRetake} />);
    expect(screen.getByRole("status")).toHaveTextContent(/^新しいやり取りを受け取れていません。$/);

    await userEvent.click(screen.getByRole("button", { name: "最新のやり取りを読み込む" }));

    expect(onRetake).toHaveBeenCalledOnce();
  });

  it("書きかけがあれば、失われることがあると先に伝える", () => {
    render(<InquiryStalledNotice {...PROPS} hasDraft />);

    expect(screen.getByRole("status")).toHaveTextContent(DRAFT_MESSAGE);
  });

  it("取り直している間は、そのことを名前で伝え、押しても取り直さず、focus を残す", async () => {
    const onRetake = vi.fn();
    render(<InquiryStalledNotice {...PROPS} isRetaking onRetake={onRetake} />);

    const button = screen.getByRole("button", { name: "最新のやり取りを読み込んでいます" });

    await userEvent.click(button);

    expect(onRetake).not.toHaveBeenCalled();
    expect(button).toHaveFocus();
  });

  it("受け取れていれば、書きかけがあっても、空の読み上げ領域だけを置く", () => {
    render(<InquiryStalledNotice {...PROPS} hasDraft isStalled={false} />);

    expect(screen.getByRole("status")).toBeEmptyDOMElement();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("a11y 自動検査に違反しない", async () => {
    const { container } = render(<InquiryStalledNotice {...PROPS} hasDraft />);

    expect((await axe(container)).violations).toEqual([]);
  });
});
