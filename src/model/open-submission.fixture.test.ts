import { describe, expect, it } from "vitest";

import { failedActionState } from "./action-state";
import { hasOpenSubmission } from "./open-submission";
import { withOpenSubmission } from "./open-submission.fixture";
import { SCREEN_PERSON } from "./viewer.fixture";

describe("withOpenSubmission", () => {
  it("渡した結果に、画面を開いた人の、その対象の履歴を載せる", () => {
    const failed = failedActionState({ formError: "応答がありません。" });
    const state = withOpenSubmission(failed, "p-1");

    expect(state).toMatchObject(failed);
    expect(hasOpenSubmission(state, SCREEN_PERSON.reference, "p-1")).toBe(true);
    expect(hasOpenSubmission(state, SCREEN_PERSON.reference, "p-2")).toBe(false);
  });

  it("人を渡すと、その人の履歴として載せる", () => {
    const state = withOpenSubmission(failedActionState(), "p-1", "person-1");

    expect(hasOpenSubmission(state, "person-1", "p-1")).toBe(true);
    expect(hasOpenSubmission(state, SCREEN_PERSON.reference, "p-1")).toBe(false);
  });
});
