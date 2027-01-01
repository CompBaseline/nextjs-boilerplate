// @vitest-environment jsdom

import { render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";

import { idleActionState } from "@/model/action-state";
import { SESSION_ROLE, type Session } from "@/model/session";

import type { DevSessionFormState, DiscardSessionFormState } from "./form-state";
import { DevSessionView } from "./view";

const SESSION: Session = {
  userId: "dev-user",
  role: SESSION_ROLE.admin,
  expiresAt: new Date("2026-08-18T12:00:00+09:00"),
};

const actions = {
  discardAction: vi.fn(async (): Promise<DiscardSessionFormState> => idleActionState()),
  issueAction: vi.fn(async (): Promise<DevSessionFormState> => idleActionState()),
};

const enclose = (content: ReactNode) => <div data-testid="enclosed">{content}</div>;

describe("DevSessionView", () => {
  it("いまの状態を先に置き、発行の指定を後に置く", () => {
    render(
      <DevSessionView
        {...actions}
        authorization={null}
        connectsLiveApi={false}
        defaultIssuer="https://idp.example.test"
        returnUrl="/"
        session={SESSION}
      />,
    );

    const current = screen.getByText("いまの session");
    const issuing = screen.getByText("session を発行する");

    expect(current.compareDocumentPosition(issuing)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it("session があるときは破棄と発行の両方を表示する", () => {
    render(
      <DevSessionView
        {...actions}
        authorization={null}
        connectsLiveApi={false}
        defaultIssuer="https://idp.example.test"
        returnUrl="/account"
        session={SESSION}
      />,
    );

    expect(screen.getByRole("button", { name: "session を捨てる" })).toBeVisible();
    expect(screen.getByRole("button", { name: "この内容で入る" })).toBeVisible();
  });

  it("いまの session の表示だけを囲み、見出しと発行の指定は外に残す", () => {
    render(
      <DevSessionView
        {...actions}
        authorization={null}
        connectsLiveApi={false}
        defaultIssuer="https://idp.example.test"
        enclose={enclose}
        returnUrl="/"
        session={SESSION}
      />,
    );
    const enclosed = within(screen.getByTestId("enclosed"));

    expect(enclosed.getByRole("button", { name: "session を捨てる" })).toBeVisible();
    expect(enclosed.queryByText("いまの session")).not.toBeInTheDocument();
    expect(enclosed.queryByRole("button", { name: "この内容で入る" })).not.toBeInTheDocument();
  });

  it("session を持っていなくても発行の指定は出す", () => {
    render(
      <DevSessionView
        {...actions}
        authorization={null}
        connectsLiveApi={false}
        defaultIssuer="https://idp.example.test"
        returnUrl="/"
        session={null}
      />,
    );

    expect(screen.getByText("いま session は持っていません。")).toBeVisible();
    expect(screen.getByRole("button", { name: "この内容で入る" })).toBeVisible();
  });

  it("a11y 自動検査に違反しない", async () => {
    const { container } = render(
      <DevSessionView
        {...actions}
        authorization={null}
        connectsLiveApi={false}
        defaultIssuer="https://idp.example.test"
        returnUrl="/"
        session={SESSION}
      />,
    );

    expect((await axe(container)).violations).toEqual([]);
  });
});
