// @vitest-environment jsdom

import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useLayoutEffect } from "react";
import { describe, expect, it, onTestFinished } from "vitest";

import { ScreenPersonBoundary } from "@/components/viewer-boundary.fixture";
import { failedActionState, succeededActionState } from "@/model/action-state";
import { withOpenSubmission } from "@/model/open-submission.fixture";

import { WITHDRAW_FORM_NAMES } from "../../form-names";
import type { WithdrawUserAction, WithdrawUserState } from "../../form-state";
import { UserWithdrawal, useUserWithdrawal } from "./withdrawal";

const YAMADA = { id: "0195f0c2-0000-7000-8000-000000000001", name: "山田 太郎" };
const SUZUKI = { id: "0195f0c2-0000-7000-8000-000000000003", name: "鈴木 一郎" };
const SATO = { id: "0195f0c2-0000-7000-8000-000000000002", name: "佐藤 花子" };

/** 退会を送る行。 */
function Row({ id, name }: { id: string; name: string }) {
  const { formAction } = useUserWithdrawal();

  return (
    <form action={formAction}>
      <input name={WITHDRAW_FORM_NAMES.userId} type="hidden" value={id} />
      <button type="submit">{name} を退会させる</button>
    </form>
  );
}

/** 一覧が表示されたことを知らせる。 */
function Listed() {
  const { reportListed } = useUserWithdrawal();
  useLayoutEffect(reportListed, [reportListed]);

  return null;
}

function pageOf(place: string, withdrawAction: WithdrawUserAction) {
  return (
    <UserWithdrawal place={place} withdrawAction={withdrawAction}>
      <div key={place}>
        <Listed />
        <Row {...YAMADA} />
        <Row {...SATO} />
        <Row {...SUZUKI} />
      </div>
    </UserWithdrawal>
  );
}

const refusalOf = ({ id, name }: { id: string; name: string }): WithdrawUserState => ({
  ...failedActionState({ formError: "進行中の購入が残っています。" }),
  target: { id, name },
});

const withdraw = ({ name }: { name: string }) =>
  userEvent.click(screen.getByRole("button", { name: `${name} を退会させる` }));

describe("UserWithdrawal", () => {
  it("送る前は、一覧だけを出す", () => {
    render(pageOf("all-1", () => Promise.resolve({ status: "idle" })));

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "山田 太郎 を退会させる" })).toBeInTheDocument();
  });

  it("別の利用者の退会を続けて送ったら、読まれていない失敗も、新しい順に並べる", async () => {
    const states = [refusalOf(YAMADA), succeededActionState({ name: SATO.name })];

    render(pageOf("all-1", () => Promise.resolve(states.shift() ?? { status: "idle" })));

    await withdraw(YAMADA);
    await screen.findByText("山田 太郎 を退会させられませんでした");
    await withdraw(SATO);

    expect(await screen.findByText("佐藤 花子 を退会させました")).toBeInTheDocument();
    const [newest, earlier, ...others] = screen.getAllByRole("alert");
    expect(newest).toHaveTextContent("佐藤 花子 を退会させました");
    expect(earlier).toHaveTextContent("山田 太郎 を退会させられませんでした");
    expect(others).toEqual([]);
  });

  it("別の利用者の退会が続けて成立したら、どちらの成立も新しい順に出す", async () => {
    const states = [YAMADA, SATO].map(({ name }) => succeededActionState({ name }));

    render(pageOf("all-1", () => Promise.resolve(states.shift() ?? { status: "idle" })));

    await withdraw(YAMADA);
    await screen.findByText("山田 太郎 を退会させました");
    await withdraw(SATO);
    await screen.findByText("佐藤 花子 を退会させました");

    expect(screen.getAllByRole("alert").map(({ textContent }) => textContent)).toEqual([
      expect.stringContaining("佐藤 花子 を退会させました"),
      expect.stringContaining("山田 太郎 を退会させました"),
    ]);
  });

  it("別々の利用者の読まれていない失敗は、いくつあっても新しい順にすべて並べる", async () => {
    const states = [refusalOf(YAMADA), refusalOf(SATO), refusalOf(SUZUKI)];

    render(pageOf("all-1", () => Promise.resolve(states.shift() ?? { status: "idle" })));

    await withdraw(YAMADA);
    await screen.findByText("山田 太郎 を退会させられませんでした");
    await withdraw(SATO);
    await screen.findByText("佐藤 花子 を退会させられませんでした");
    await withdraw(SUZUKI);
    await screen.findByText("鈴木 一郎 を退会させられませんでした");

    const alerts = screen.getAllByRole("alert").map(({ textContent }) => textContent);
    expect(alerts).toEqual([
      expect.stringContaining("鈴木 一郎 を退会させられませんでした"),
      expect.stringContaining("佐藤 花子 を退会させられませんでした"),
      expect.stringContaining("山田 太郎 を退会させられませんでした"),
    ]);
  });

  it("結果の分からない退会と、断られた退会を並べても、見出しを取り違えない", async () => {
    const open = { ...withOpenSubmission(refusalOf(YAMADA), YAMADA.id), target: YAMADA };
    const states: WithdrawUserState[] = [open, refusalOf(SATO)];

    render(
      pageOf("all-1", () => Promise.resolve(states.shift() ?? { status: "idle" })),
      { wrapper: ScreenPersonBoundary },
    );

    await withdraw(YAMADA);
    await screen.findByText("山田 太郎 の退会の結果を確認できませんでした");
    await withdraw(SATO);

    expect(await screen.findByText("佐藤 花子 を退会させられませんでした")).toBeInTheDocument();
    expect(screen.getByText("山田 太郎 の退会の結果を確認できませんでした")).toBeInTheDocument();
  });

  it("同じ利用者の退会を送り直したら、前の失敗を残さない", async () => {
    const states = [refusalOf(YAMADA), succeededActionState({ name: YAMADA.name })];

    render(pageOf("all-1", () => Promise.resolve(states.shift() ?? { status: "idle" })));

    await withdraw(YAMADA);
    await screen.findByText("山田 太郎 を退会させられませんでした");
    await withdraw(YAMADA);

    expect(await screen.findByText("山田 太郎 を退会させました")).toBeInTheDocument();
    expect(screen.getAllByRole("alert")).toHaveLength(1);
  });

  it("その利用者の結果の分からない退会が残っていれば、退会できなかったとは言わない", async () => {
    const open = { ...withOpenSubmission(refusalOf(YAMADA), YAMADA.id), target: YAMADA };

    render(
      pageOf("all-1", () => Promise.resolve<WithdrawUserState>(open)),
      { wrapper: ScreenPersonBoundary },
    );

    await withdraw(YAMADA);

    expect(
      await screen.findByText("山田 太郎 の退会の結果を確認できませんでした"),
    ).toBeInTheDocument();
    expect(screen.queryByText("山田 太郎 を退会させられませんでした")).not.toBeInTheDocument();
  });

  it("場所を移った後に届いた失敗を、移った先の一覧の上に出し、もう一度移ると下げる", async () => {
    const { promise, resolve } = Promise.withResolvers<WithdrawUserState>();
    onTestFinished(() => resolve({ status: "idle" }));
    const withdrawAction = () => promise;
    const { rerender } = render(pageOf("all-1", withdrawAction));

    await withdraw(YAMADA);
    rerender(pageOf("all-2", withdrawAction));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    await act(async () => resolve(refusalOf(YAMADA)));
    expect(screen.getByRole("alert")).toHaveTextContent("山田 太郎 を退会させられませんでした");
    expect(
      screen
        .getByRole("alert")
        .compareDocumentPosition(screen.getByRole("button", { name: "山田 太郎 を退会させる" })),
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);

    rerender(pageOf("active-1", withdrawAction));

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("一覧が出ないまま通り過ぎた場所で届いた失敗は、次の一覧の上にも出し、もう一度移ると下げる", async () => {
    const { promise, resolve } = Promise.withResolvers<WithdrawUserState>();
    onTestFinished(() => resolve({ status: "idle" }));
    const withdrawAction = () => promise;
    const { rerender } = render(pageOf("all-1", withdrawAction));

    await withdraw(YAMADA);
    rerender(
      <UserWithdrawal place="all-99" withdrawAction={withdrawAction}>
        <p>読み込み中</p>
      </UserWithdrawal>,
    );
    await act(async () => resolve(refusalOf(YAMADA)));
    rerender(pageOf("all-3", withdrawAction));

    expect(screen.getByRole("alert")).toHaveTextContent("山田 太郎 を退会させられませんでした");

    rerender(pageOf("all-2", withdrawAction));

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});

describe("useUserWithdrawal", () => {
  it("外側の部品が無ければ、使い方の誤りとして投げる", () => {
    expect(() => render(<Row {...YAMADA} />)).toThrow("UserWithdrawal の内側で使ってください");
  });
});
