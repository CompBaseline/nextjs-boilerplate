import { describe, expect, it, vi } from "vitest";

const { endIssueAction, reserveIssueAction, sendIssueAction } = vi.hoisted(() => ({
  endIssueAction: vi.fn(),
  reserveIssueAction: vi.fn(),
  sendIssueAction: vi.fn(),
}));
vi.mock("../../../actions", () => ({ endIssueAction, reserveIssueAction, sendIssueAction }));

import { issueActionsFor } from "./issue-actions";

describe("issueActionsFor", () => {
  it("記録・送信・終わらせる操作のどれにも、画面の受給者を渡す", async () => {
    const actions = issueActionsFor("user-1");
    const screen = { person: "person", known: [] };
    const ticket = { ...screen, ref: "ref", attempt: "attempt" };
    const formData = new FormData();

    await actions.reserve(screen, formData);
    await actions.send(ticket, formData);
    await actions.end("person", ["ref"]);

    expect(reserveIssueAction).toHaveBeenCalledExactlyOnceWith("user-1", screen, formData);
    expect(sendIssueAction).toHaveBeenCalledExactlyOnceWith("user-1", ticket, formData);
    expect(endIssueAction).toHaveBeenCalledExactlyOnceWith("user-1", "person", ["ref"]);
  });
});
