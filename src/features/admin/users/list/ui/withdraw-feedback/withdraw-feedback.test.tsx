// @vitest-environment jsdom

import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { axe } from "vitest-axe";

import { failedActionState, idleActionState, succeededActionState } from "@/model/action-state";

import { WithdrawFeedback } from "./withdraw-feedback";

describe("WithdrawFeedback", () => {
  it("送る前は何も出さない", () => {
    const { container } = render(
      <WithdrawFeedback isOutcomeOpen={false} state={idleActionState()} />,
    );

    expect(container).toBeEmptyDOMElement();
  });

  it("成立したら、対象の呼び名を添えて報せる", () => {
    render(
      <WithdrawFeedback
        isOutcomeOpen={false}
        state={succeededActionState({ name: "山田 太郎" })}
      />,
    );

    expect(screen.getByText("山田 太郎 を退会させました")).toBeInTheDocument();
  });

  it("成立の報せに、後始末が同時には終わらないことを添える", () => {
    render(
      <WithdrawFeedback
        isOutcomeOpen={false}
        state={succeededActionState({ name: "山田 太郎" })}
      />,
    );

    expect(screen.getByText(/関連データの処理や一覧への反映には時間がかかる/)).toBeInTheDocument();
  });

  it("対象の読めない失敗は、呼び名を付けずに理由を出す", () => {
    render(
      <WithdrawFeedback
        isOutcomeOpen={false}
        state={failedActionState({ formError: "山田 太郎 は進行中の購入が残っています。" })}
      />,
    );

    expect(screen.getByText("退会させられませんでした")).toBeInTheDocument();
    expect(screen.getByText("山田 太郎 は進行中の購入が残っています。")).toBeInTheDocument();
  });

  it.each([
    { isOutcomeOpen: false, title: "山田 太郎 を退会させられませんでした" },
    { isOutcomeOpen: true, title: "山田 太郎 の退会の結果を確認できませんでした" },
  ])(
    "結果の分からない退会が $isOutcomeOpen なら、見出しは「$title」",
    ({ isOutcomeOpen, title }) => {
      render(
        <WithdrawFeedback
          isOutcomeOpen={isOutcomeOpen}
          state={{
            ...failedActionState({ formError: "応答がありません。" }),
            target: { id: "u-1", name: "山田 太郎" },
          }}
        />,
      );

      expect(screen.getByText(title)).toBeInTheDocument();
      expect(screen.getByText("応答がありません。")).toBeInTheDocument();
    },
  );

  it("理由の無い失敗では、見出しだけを出さない", () => {
    const { container } = render(
      <WithdrawFeedback isOutcomeOpen={false} state={failedActionState({})} />,
    );

    expect(container).toBeEmptyDOMElement();
  });

  it("a11y 検査を通る", async () => {
    const { container } = render(
      <WithdrawFeedback
        isOutcomeOpen={false}
        state={succeededActionState({ name: "山田 太郎" })}
      />,
    );

    expect(
      (await axe(container, { rules: { "color-contrast": { enabled: false } } })).violations,
    ).toEqual([]);
  });
});
