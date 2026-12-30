import { describe, expect, it } from "vitest";

import type { SubmissionConclusion } from "@/model/open-submission";

import type { AttemptReport } from "./request";
import { createSubmissionTally } from "./submission-tally";

describe("createSubmissionTally", () => {
  it.each<{ reports: readonly AttemptReport[]; conclusion: SubmissionConclusion }>([
    { reports: [], conclusion: "unsent" },
    { reports: ["sent"], conclusion: "open" },
    { reports: ["sent", "refused"], conclusion: "refused" },
    { reports: ["sent", "completed"], conclusion: "completed" },
    { reports: ["sent", "sent", "refused"], conclusion: "open" },
    { reports: ["sent", "refused", "sent", "refused"], conclusion: "refused" },
    { reports: ["sent", "sent", "completed"], conclusion: "completed" },
  ])("$reports と知らされたら $conclusion と結論する", ({ reports, conclusion }) => {
    const tally = createSubmissionTally();

    for (const report of reports) tally.onAttempt(report);

    expect(tally.conclusion).toBe(conclusion);
  });

  it("送信ごとに別に数える", () => {
    const first = createSubmissionTally();
    const second = createSubmissionTally();

    first.onAttempt("sent");

    expect(first.conclusion).toBe("open");
    expect(second.conclusion).toBe("unsent");
  });
});
