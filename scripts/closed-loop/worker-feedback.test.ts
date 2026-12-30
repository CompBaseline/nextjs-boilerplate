import { describe, expect, it } from "vitest";

import {
  countWorkerObservations,
  parseWorkerFinding,
  parseWorkerObservation,
  renderWorkerObservation,
} from "./worker-feedback";

const note = [
  "kind: ci",
  "## Friction",
  "CI の待機理由を追うのに複数のログを参照した。",
  "## Evidence",
  "ワークフローの判定後にも詳細を別に確認した。",
  "## Suggested Improvement",
  "集約ジョブから判定元のログへのリンクを出す。",
].join("\n");

const measured = {
  windowId: "w1000-worker1",
  openedAt: 10,
  closedAt: 20,
  toolCalls: 4,
  toolFailures: 1,
  interrupts: 2,
  phases: [],
};

describe("parseWorkerFinding", () => {
  it("分類行と最初の見出しの間の空行を許容する", () => {
    expect(parseWorkerFinding(note.replace("## Friction", "\n## Friction"))?.kinds).toEqual(["ci"]);
  });

  it("3節と既知の分類を既存の所見形式に変換する", () => {
    expect(parseWorkerFinding(note)).toMatchObject({
      kinds: ["ci"],
      sections: { 改善案: "集約ジョブから判定元のログへのリンクを出す。" },
    });
  });

  it.each([
    note.replace("kind: ci", "kind: unknown"),
    note.replace("## Friction", "見出しより前の本文\n## Friction"),

    note.replace("## Evidence", "## Friction"),
    note.replace("## Evidence", "## Other"),
    note.replace("ワークフローの判定後にも詳細を別に確認した。", ""),
    note.replace("ワークフローの判定後にも詳細を別に確認した。", "token=" + "Ab3".repeat(20)),
    note + "あ".repeat(2_000),
  ])("公開条件を満たさない所見を拒否する %#", (value) => {
    expect(parseWorkerFinding(value)).toBeUndefined();
  });
});

describe("parseWorkerObservation", () => {
  it("信頼された投稿者の計測値だけを読む", () => {
    const body = renderWorkerObservation(measured);
    expect(parseWorkerObservation(body, "COLLABORATOR")).toEqual(measured);
    expect(parseWorkerObservation(body, "CONTRIBUTOR")).toBeUndefined();
    expect(parseWorkerObservation("計測コメントではない", "OWNER")).toBeUndefined();
    expect(
      parseWorkerObservation(body.split("\n").slice(0, 2).join("\n"), "OWNER"),
    ).toBeUndefined();
    expect(
      parseWorkerObservation(body.replace("window_id: w1000-worker1\n", ""), "OWNER"),
    ).toBeUndefined();
    expect(
      parseWorkerObservation(body.replace("closed_at: 20", "closed_at: 0"), "OWNER"),
    ).toBeUndefined();
    expect(
      parseWorkerObservation(
        body.replace("tool_calls: 4", "tool_calls: 18014398509481984"),
        "OWNER",
      ),
    ).toBeUndefined();
    expect(
      parseWorkerObservation(
        renderWorkerObservation({
          windowId: "w2-test",
          openedAt: null,
          closedAt: 40,
          phases: [],
        }),
        "MEMBER",
      ),
    ).toEqual({ windowId: "w2-test", openedAt: null, closedAt: 40, phases: [] });
    expect(parseWorkerObservation(body + "\n本文", "OWNER")).toBeUndefined();
    expect(
      parseWorkerObservation(body.replace("closed_at: 20", "closedAt: -1"), "MEMBER"),
    ).toBeUndefined();
    expect(parseWorkerObservation(body.replace("closed_at: 20\n", ""), "OWNER")).toBeUndefined();
    expect(parseWorkerObservation(body.replace("w1000-worker1", "bad"), "OWNER")).toBeUndefined();
  });
});

describe("renderWorkerObservation", () => {
  it("専用 Issue の計測に PR 番号と人間の入力回数を含めない", () => {
    expect(renderWorkerObservation({ ...measured, pr: 123, humanPrompts: 5 })).toBe(
      renderWorkerObservation(measured),
    );
  });
});

describe("countWorkerObservations", () => {
  it("終了日の両端を含め、同じ窓を一度だけ数え、欠測は測定済みに入れない", () => {
    const unmeasured = { windowId: "w1001", phases: [], openedAt: 15, closedAt: 30 };
    const missingEnd = { ...unmeasured, windowId: "w1002", closedAt: null };
    const outOfPeriod = { ...measured, windowId: "w1003", closedAt: 31 };
    expect(
      countWorkerObservations([measured, measured, unmeasured, missingEnd, outOfPeriod], {
        from: 20,
        to: 30,
      }),
    ).toEqual({ windows: 2, measured: 1, toolCalls: 4, failures: 1, interrupts: 2 });
  });
});
