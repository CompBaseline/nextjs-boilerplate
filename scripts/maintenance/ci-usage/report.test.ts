import { describe, expect, it } from "vitest";
import { compareUsage, readInput } from "./report";

const first = { pr: 3, sha: "a".repeat(40) };
const second = { pr: 3, sha: "b".repeat(40) };
const third = { pr: 4, sha: "c".repeat(40) };
const workflow = ".github/workflows/ci.yaml";
const otherWorkflow = ".github/workflows/purge.yaml";
const origin = "2027-01-01T00:00:00Z";
const time = (seconds: number) => new Date(Date.parse(origin) + 1000 * seconds).toISOString();

const selected = (over = {}) => ({
  repository: "CompBaseline/example",
  before: { heads: [first] },
  after: { heads: [second] },
  ...over,
});
const raw = (head: typeof first, over = {}) => ({
  id: 1,
  head_sha: head.sha,
  path: workflow,
  event: "pull_request",
  status: "completed",
  conclusion: "success",
  run_attempt: 1,
  created_at: origin,
  pull_requests: [{ number: head.pr }],
  ...over,
});
const runPage = (...runs: unknown[]) => [{ total_count: runs.length, workflow_runs: runs }];
const job = (seconds = 30, over = {}) => ({
  name: "unit",
  status: "completed",
  conclusion: "success",
  runner_group_name: "GitHub Actions",
  runner_name: "GitHub Actions 1",
  labels: ["ubuntu-24.04"],
  started_at: time(20),
  completed_at: time(20 + seconds),
  ...over,
});

function withFirst(entries: unknown[], jobs: unknown[]) {
  return {
    runs: async (sha: string) => (sha === first.sha ? runPage(...entries) : runPage()),
    jobs: async () => jobs,
  };
}

describe("readInput", () => {
  it("前後の PR head とリポジトリを読む", () => {
    expect(readInput(selected())).toEqual(selected());
  });

  it("同じ SHA を前後に数えない", () => {
    expect(() => readInput(selected({ after: { heads: [first] } }))).toThrow("コミットが複数回");
  });

  it("同じ workflow と job の分類を二重に宣言できない", () => {
    const rule = { workflow, job: "unit", retained: true };
    expect(() =>
      readInput(selected({ before: { heads: [first], templateJobs: [rule, rule] } })),
    ).toThrow("job 分類が重複");
  });

  it("短い SHA や無効な PR 番号を受け付けない", () => {
    expect(() => readInput(selected({ before: { heads: [{ pr: 0, sha: "abc" }] } }))).toThrow();
  });
});

describe("compareUsage", () => {
  it("job ごとに切り上げ、同名の job を workflow で区別して前後を集計する", async () => {
    const templateJobs = [
      { workflow, job: "unit", retained: true },
      { workflow: otherWorkflow, job: "unit", retained: false },
    ];
    const input = readInput(
      selected({
        before: { heads: [first, third], templateJobs },
        after: { heads: [second], templateJobs },
      }),
    );
    const report = await compareUsage(input, {
      runs: async (sha) => {
        if (sha === first.sha) {
          return runPage(
            raw(first),
            raw(first, { id: 2, path: otherWorkflow }),
            raw(first, { id: 3, pull_requests: [{ number: 99 }] }),
          );
        }
        return sha === second.sha
          ? runPage(raw(second, { id: 4, path: otherWorkflow }))
          : runPage(raw(third, { id: 5 }));
      },
      jobs: async (id) => {
        if (id === 1)
          return [
            job(61),
            job(1, { conclusion: "skipped", runner_name: null }),
            job(43, { labels: ["self-hosted"] }),
            job(13, { conclusion: "cancelled", runner_name: null }),
          ];
        if (id === 2) return [job(0)];
        if (id === 4) return [job(1)];
        if (id === 5) return [job(30)];
        throw new Error("対象外の PR の job を読んだ");
      },
    });

    expect(report.before.upstream).toEqual({
      heads: 2,
      jobs: { total: 3, median: 1.5 },
      runnerSeconds: { total: 91, median: 45.5 },
      roundedJobMinutes: { total: 4, median: 2 },
      elapsedSeconds: { median: 65.5, p95: 81 },
    });
    expect(report.before.heads[0]?.runIds).toEqual([1, 2]);
    expect(report.before.templateProjection?.roundedJobMinutes).toEqual({ total: 3, median: 1.5 });
    expect(report.after.templateProjection).toEqual({
      heads: 1,
      jobs: { total: 0, median: 0 },
      runnerSeconds: { total: 0, median: 0 },
      roundedJobMinutes: { total: 0, median: 0 },
      elapsedSeconds: null,
    });
  });

  it("未分類の job があれば上流だけを集計し、未分類の出現数を出す", async () => {
    const input = readInput(selected({ before: { heads: [first], templateJobs: [] } }));
    const report = await compareUsage(input, withFirst([raw(first)], [job(), job()]));

    expect(report.before.templateProjection).toBeNull();
    expect(report.before.unclassifiedTemplateJobs).toEqual([{ workflow, job: "unit", count: 2 }]);
    expect(report.before.heads[0]?.templateProjection).toBeNull();
    expect(report.before.upstream?.jobs.total).toBe(2);
    expect(report.after.upstream).toBeNull();
  });

  it("実行に PR 番号が残っていなければ、確認済みの実行 ID で集計する", async () => {
    const input = readInput(selected({ before: { heads: [{ ...first, verifiedRunIds: [1] }] } }));
    const report = await compareUsage(
      input,
      withFirst([raw(first, { pull_requests: [] })], [job()]),
    );

    expect(report.before.measuredHeads).toBe(1);
  });

  it("実行の PR 番号も確認済み ID も無いときは除外する", async () => {
    const source = withFirst([raw(first, { pull_requests: [] })], []);
    const report = await compareUsage(readInput(selected()), source);

    expect(report.before.excluded).toEqual([
      {
        head: first,
        excluded: "PR を特定できない実行があります",
      },
    ]);
  });

  it("別の PR の実行を確認済みと指定しても、未確認の実行は除外する", async () => {
    const report = await compareUsage(
      readInput(selected({ before: { heads: [{ ...first, verifiedRunIds: [2] }] } })),
      withFirst(
        [raw(first, { pull_requests: [] }), raw(first, { id: 2, pull_requests: [{ number: 99 }] })],
        [],
      ),
    );

    expect(report.before.excluded[0]?.excluded).toBe("PR を特定できない実行があります");
  });

  it.each([
    [
      raw(first, { pull_requests: [{ number: 3 }, { number: 4 }] }),
      [job()],
      "複数の PR に紐づく実行があります",
    ],
    [raw(first, { conclusion: "cancelled" }), [job()], "未完了または取り消された実行があります"],
    [raw(first, { run_attempt: 2 }), [job()], "再実行を含むため初回試行の比較対象外です"],
    [raw(first), [job(10, { status: "in_progress" })], "実行一覧と job の完了状態が一致しません"],
    [raw(first), [job(10, { conclusion: null })], "実行一覧と job の完了状態が一致しません"],
    [
      raw(first),
      [job(10, { runner_group_name: "company" })],
      "種別を特定できない runner の job があります",
    ],
    [raw(first), [job(10, { runner_name: null })], "job に runner の割り当て記録がありません"],
    [raw(first), [], "完了した実行の job が取得できません"],
  ])("比較できない head は理由と一緒に出す %#", async (entry, jobs, reason) => {
    const report = await compareUsage(readInput(selected()), withFirst([entry], jobs));

    expect(report.before.excluded).toEqual([{ head: first, excluded: reason }]);
    expect(report.before.upstream).toBeNull();
  });

  it("全 job が見送られても、計測済み head をゼロとして残す", async () => {
    const report = await compareUsage(
      readInput(selected()),
      withFirst([raw(first, { conclusion: "skipped" })], []),
    );

    expect(report.before.upstream).toMatchObject({
      heads: 1,
      jobs: { total: 0, median: 0 },
      runnerSeconds: { total: 0, median: 0 },
      roundedJobMinutes: { total: 0, median: 0 },
      elapsedSeconds: null,
    });
  });

  it("実行が登録され始めたばかりならまだ集計しない", async () => {
    const report = await compareUsage(
      readInput(selected()),
      withFirst([raw(first)], [job()]),
      Date.parse(origin) + 119_000,
    );

    expect(report.before.excluded[0]?.excluded).toBe("実行一覧の登録直後です");
  });

  it("job を取得する間に再実行が始まった head は除外する", async () => {
    const source = withFirst([raw(first)], [job()]);
    let reads = 0;
    const report = await compareUsage(readInput(selected()), {
      ...source,
      runs: async (sha) =>
        sha === first.sha ? runPage(raw(first, { run_attempt: ++reads })) : runPage(),
    });

    expect(report.before.excluded[0]?.excluded).toBe("計測中に実行一覧が変わりました");
  });

  it.each([
    [{ started_at: null }, "開始または終了時刻がありません"],
    [{ completed_at: null }, "開始または終了時刻がありません"],
    [{ started_at: time(-1) }, "時刻の順序が不正です"],
    [{ completed_at: time(1) }, "時刻の順序が不正です"],
  ])("不正な時刻をゼロとして集計しない %#", async (over, reason) => {
    await expect(
      compareUsage(readInput(selected()), withFirst([raw(first)], [job(30, over)])),
    ).rejects.toThrow(reason);
  });
});
