// @vitest-environment jsdom

import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";

import { failedActionState, idleActionState } from "@/model/action-state";

import { HeldNotice, type HeldNoticeProps } from "./held-notice";

const FAILED = failedActionState({ formError: "いま使えません" });
const UNVERIFIABLE_TITLE = "前の送信を確かめられませんでした";

function renderNotice(held: Partial<HeldNoticeProps["held"]> = {}) {
  const recheck = vi.fn();
  const view = render(
    <HeldNotice
      failureTitle="送れませんでした"
      held={{
        state: idleActionState(),
        outcomeOpen: false,
        isChecking: false,
        isUnverifiable: false,
        earlierCompletions: 0,
        recheck,
        ...held,
      }}
    />,
  );

  return { ...view, recheck };
}

describe("HeldNotice", () => {
  // ----- 知らせることが無いとき -----
  it("何も起きていなければ、何も出さない", () => {
    expect(renderNotice().container).toBeEmptyDOMElement();
  });

  it("全体の文言の無い失敗では、何も出さない", () => {
    const { container } = renderNotice({ state: failedActionState({ formError: null }) });

    expect(container).toBeEmptyDOMElement();
  });

  // ----- 前の送信が成立していたとき -----
  it.each([1, 2])("前の送信が届いていたことを、状態として伝える（%i 件）", (earlierCompletions) => {
    renderNotice({ earlierCompletions });

    expect(screen.getByRole("status")).toHaveTextContent("前の送信は届いていました");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  // ----- 確かめているとき -----
  it("前の送信を確かめていることを、状態として伝える", () => {
    renderNotice({ isChecking: true });

    expect(screen.getByRole("status")).toHaveTextContent("前の送信を確かめています…");
  });

  // ----- 確かめられないとき -----
  it("前の送信を確かめられなければ、送れない理由と、もう一度確かめる操作を出す", async () => {
    const { recheck } = renderNotice({ isUnverifiable: true });

    expect(screen.getByText(UNVERIFIABLE_TITLE)).toBeVisible();
    expect(
      screen.getByText("前の送信が届いたかどうかが分かるまで、新しい送信はできません。"),
    ).toBeVisible();

    await userEvent.click(screen.getByRole("button", { name: "もう一度確かめる" }));

    expect(recheck).toHaveBeenCalledOnce();
  });

  it("送れなかった理由があれば、前の送信のことより、その理由を出し、もう一度確かめる操作も残す", () => {
    renderNotice({ isUnverifiable: true, state: FAILED });

    expect(screen.getByText("送れませんでした")).toBeVisible();
    expect(screen.getByText("いま使えません")).toBeVisible();
    expect(screen.queryByText(UNVERIFIABLE_TITLE)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "もう一度確かめる" })).toBeVisible();
  });

  // ----- 送信に失敗したとき -----
  it.each([
    { scene: "結果が定まっていれば、送れなかった", outcomeOpen: false, title: "送れませんでした" },
    {
      scene: "結果が定まらなければ、分からない",
      outcomeOpen: true,
      title: "結果を確認できませんでした",
    },
  ])("$sceneという見出しで、理由を出す", ({ outcomeOpen, title }) => {
    renderNotice({ outcomeOpen, state: FAILED });

    expect(screen.getByRole("alert")).toHaveTextContent(title);
    expect(screen.getByRole("alert")).toHaveTextContent("いま使えません");
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("a11y 自動検査に違反しない", async () => {
    const { container } = renderNotice({
      earlierCompletions: 1,
      isChecking: true,
      isUnverifiable: true,
      state: FAILED,
    });

    expect((await axe(container)).violations).toEqual([]);
  });
});
