import { describe, expect, it } from "vitest";

import { runLabelGate } from "./label-gate";
import { CONFIRM_INTERVAL, MEASUREMENT_DEADLINE } from "./pace";
import type { ApiResponse, Ports, Subject } from "./reader";

const SUBJECT: Subject = { runId: 100, pullRequest: 42, headSha: "abc", headBranch: "x" };
const LABELS = "/issues/42/labels?per_page=100";
const EVENTS = "/issues/42/events?per_page=100&page=1";
const MORE_EVENTS = "/issues/42/events?per_page=100&page=2";
const RUNS = "/actions/runs?head_sha=abc&per_page=100&page=1";

const SUITES = "/commits/abc/check-suites?per_page=100&page=1";

const BEFORE = "2026-01-01T00:00:00Z";
const LABELED = "2026-01-01T00:00:10Z";
const AFTER = "2026-01-01T00:00:12Z";

function raw(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 1,
    workflow_id: 7,
    run_number: 1,
    run_attempt: 1,
    check_suite_id: overrides["id"] ?? 1,
    event: "pull_request",
    created_at: AFTER,
    name: "Accessibility",
    path: ".github/workflows/a11y.yaml",
    status: "completed",
    conclusion: "success",
    pull_requests: [{ number: SUBJECT.pullRequest }],
    ...overrides,
  };
}

const SELF = raw({
  id: 100,
  workflow_id: 9,
  name: "Label Gate",
  path: ".github/workflows/label-gate.yaml",
  status: "in_progress",
});
const EARLIER = raw({ created_at: BEFORE });
const RUNNING = raw({ id: 2, run_number: 2, status: "in_progress" });
const DONE = raw({ id: 2, run_number: 2 });

/** 1 度の読み取りで見える、GitHub の状態。 */
type Moment = {
  readonly labels?: readonly string[];
  readonly events?: readonly Record<string, unknown>[];
  readonly runs?: readonly Record<string, unknown>[];
  /** 実行の一覧から落ちている実行。check suite の一覧にだけ載る。 */
  readonly hidden?: readonly Record<string, unknown>[];
};

const labeled = (name: string, at = LABELED): Record<string, unknown> => ({
  event: "labeled",
  label: { name },
  created_at: at,
});

function answer(body: unknown, status = 200): ApiResponse {
  return { status, body: JSON.stringify(body), header: () => null };
}

type World = Ports & { readonly paths: string[]; readonly lines: string[]; elapsed: () => number };

/** 状態を順に見せ、最後の 1 つを見せ続ける。ラベルを読むたびに次へ進む。check suite の読み取りは `paths` に残さない。 */
function world(...moments: Moment[]): World {
  let clock = 0;
  let index = -1;
  const paths: string[] = [];
  const lines: string[] = [];

  return {
    paths,
    lines,
    elapsed: () => clock,
    now: () => clock,
    sleep: (milliseconds) => {
      clock += milliseconds;
      return Promise.resolve();
    },
    log: (line) => {
      lines.push(line);
    },
    get: (path) => {
      if (path !== SUITES) paths.push(path);
      if (path === LABELS) index = Math.min(index + 1, moments.length - 1);
      const { labels = [], events = [], runs = [], hidden = [] } = moments[index] ?? {};
      if (path === SUITES) {
        const suites = [SELF, ...runs, ...hidden].map((entry) => ({
          id: entry["check_suite_id"],
          status: entry["status"],
          conclusion: entry["conclusion"],
          app: { slug: "github-actions" },
        }));
        return Promise.resolve(answer({ total_count: suites.length, check_suites: suites }));
      }
      if (path === LABELS) return Promise.resolve(answer(labels.map((name) => ({ name }))));
      if (path === EVENTS) return Promise.resolve(answer(events.slice(0, 100)));
      if (path === MORE_EVENTS) return Promise.resolve(answer(events.slice(100)));
      if (path !== RUNS) return Promise.resolve(answer(null, 404));
      return Promise.resolve(
        answer({ total_count: runs.length + 1, workflow_runs: [SELF, ...runs] }),
      );
    },
  };
}

const asked = { labels: ["run-a11y"], events: [labeled("run-a11y")] };

const failedAs = (runNumber: number): string =>
  `通っていない計測: Accessibility #${runNumber}（failure）。再実行して直したら、この検査も再実行してください`;

describe("runLabelGate", () => {
  // --- 正常系 -------------------------------------------------------

  it("計測を頼むラベルが無ければ、1 度読んで通す", async () => {
    const ports = world({ labels: ["chore"], runs: [EARLIER] });

    await expect(runLabelGate(SUBJECT, ports)).resolves.toEqual({
      passed: true,
      reason: "計測を頼むラベルはありません",
    });
    expect(ports.paths).toEqual([LABELS, EVENTS, RUNS]);
    expect(ports.elapsed()).toBe(0);
  });

  it("計測が一覧に出て、終わり、答えが変わらないことを確かめてから通す", async () => {
    const ports = world(
      { ...asked, runs: [EARLIER] },
      { ...asked, runs: [RUNNING, EARLIER] },
      { ...asked, runs: [DONE, EARLIER] },
    );

    await expect(runLabelGate(SUBJECT, ports)).resolves.toEqual({
      passed: true,
      reason: "頼まれた計測は通っています: run-a11y",
    });
    expect(ports.lines).toEqual([
      "待っています: run-a11y",
      "待っています: Accessibility #2（実行中）",
    ]);
    expect(ports.elapsed()).toBe(40_000 + CONFIRM_INTERVAL);
  });

  it("確かめる間に計測がもう 1 つ始まれば、それも待つ", async () => {
    const again = raw({ id: 3, run_number: 3, status: "queued" });
    const ports = world(
      { ...asked, runs: [DONE] },
      { ...asked, runs: [again, DONE] },
      { ...asked, runs: [raw({ id: 3, run_number: 3, conclusion: "failure" }), DONE] },
    );

    await expect(runLabelGate(SUBJECT, ports)).resolves.toEqual({
      passed: false,
      reason: failedAs(3),
    });
  });

  it("確かめる間に、終わった計測が増えれば、その一覧がもう 1 度続くまで通さない", async () => {
    const more = { ...asked, runs: [raw({ id: 3, run_number: 3 }), DONE] };
    const ports = world({ ...asked, runs: [DONE] }, more, more);

    await expect(runLabelGate(SUBJECT, ports)).resolves.toMatchObject({ passed: true });
    expect(ports.elapsed()).toBe(CONFIRM_INTERVAL * 2);
  });

  it("確かめる間に計測がやり直されれば、確認を最初からやり直す", async () => {
    const done = { ...asked, runs: [DONE] };
    const ports = world(done, { ...asked, runs: [RUNNING] }, done, done);

    await expect(runLabelGate(SUBJECT, ports)).resolves.toMatchObject({ passed: true });
    expect(ports.elapsed()).toBe(CONFIRM_INTERVAL + 20_000 + CONFIRM_INTERVAL);
  });

  it("記録の途中のページで待ったら、ラベルから読み直す", async () => {
    const renamed = Array.from({ length: 100 }, () => ({ event: "renamed" }));
    const both = {
      labels: ["run-a11y", "run-lighthouse"],
      events: [...renamed, labeled("run-a11y"), labeled("run-lighthouse")],
      runs: [DONE, raw({ id: 3, workflow_id: 8, path: ".github/workflows/lighthouse.yaml" })],
    };
    const ports = world({ ...asked, events: [...renamed, ...asked.events], runs: [DONE] }, both);
    let failures = 1;
    const recovering: Ports = {
      ...ports,
      get: async (path) => {
        const read = await ports.get(path);
        if (path !== MORE_EVENTS || failures === 0) return read;
        failures -= 1;
        return answer({}, 503);
      },
    };

    await expect(runLabelGate(SUBJECT, recovering)).resolves.toEqual({
      passed: true,
      reason: "頼まれた計測は通っています: run-a11y、run-lighthouse",
    });
    expect(ports.paths.slice(0, 7)).toEqual([
      LABELS,
      EVENTS,
      MORE_EVENTS,
      LABELS,
      EVENTS,
      MORE_EVENTS,
      RUNS,
    ]);
  });

  it("付け外しの記録を、全部のページから読む", async () => {
    const events = [...Array.from({ length: 100 }, () => ({ event: "renamed" })), ...asked.events];
    const ports = world({ ...asked, events, runs: [DONE] });

    await expect(runLabelGate(SUBJECT, ports)).resolves.toMatchObject({ passed: true });
    expect(ports.paths.slice(0, 4)).toEqual([LABELS, EVENTS, MORE_EVENTS, RUNS]);
  });

  it("待つ間に付いたラベルの計測も待つ", async () => {
    const both = {
      labels: ["run-a11y", "run-lighthouse"],
      events: [labeled("run-a11y"), labeled("run-lighthouse")],
    };
    const lighthouse = raw({
      id: 3,
      workflow_id: 8,
      name: "Lighthouse",
      path: ".github/workflows/lighthouse.yaml",
    });
    const ports = world(
      { ...asked, runs: [DONE] },
      { ...both, runs: [DONE] },
      { ...both, runs: [DONE, lighthouse] },
    );

    await expect(runLabelGate(SUBJECT, ports)).resolves.toEqual({
      passed: true,
      reason: "頼まれた計測は通っています: run-a11y、run-lighthouse",
    });
    expect(ports.lines).toEqual(["待っています: run-lighthouse"]);
  });

  // --- 異常系 -------------------------------------------------------

  it("計測が落ちていれば、ラベルが外れていても赤にする", async () => {
    const ports = world({ runs: [raw({ conclusion: "failure" })] });

    await expect(runLabelGate(SUBJECT, ports)).resolves.toEqual({
      passed: false,
      reason: failedAs(1),
    });
  });

  it("落ちた計測があれば、ほかの計測が終わるのを待たずに赤にする", async () => {
    const ports = world({ ...asked, runs: [raw({ conclusion: "failure" }), RUNNING] });

    await expect(runLabelGate(SUBJECT, ports)).resolves.toEqual({
      passed: false,
      reason: failedAs(1),
    });
    expect(ports.elapsed()).toBe(0);
  });

  it("計測の途中でラベルが外れても、終わるまで待ち、落ちれば赤にする", async () => {
    const removed = { event: "unlabeled", label: { name: "run-a11y" }, created_at: AFTER };
    const events = [...asked.events, removed];
    const ports = world(
      { events, runs: [RUNNING] },
      { events, runs: [raw({ id: 2, run_number: 2, conclusion: "failure" })] },
    );

    await expect(runLabelGate(SUBJECT, ports)).resolves.toMatchObject({ passed: false });
    expect(ports.lines).toEqual(["待っています: Accessibility #2（実行中）"]);
  });

  it("計測が一覧に出る前にラベルが外れても、出て終わるまで待ち、落ちれば赤にする", async () => {
    const removed = { event: "unlabeled", label: { name: "run-a11y" }, created_at: LABELED };
    const events = [...asked.events, removed];
    const ports = world(
      { events, runs: [EARLIER] },
      { events, runs: [RUNNING, EARLIER] },
      { events, runs: [raw({ id: 2, run_number: 2, conclusion: "failure" }), EARLIER] },
    );

    await expect(runLabelGate(SUBJECT, ports)).resolves.toEqual({
      passed: false,
      reason: failedAs(2),
    });
    expect(ports.lines).toEqual([
      "待っています: run-a11y",
      "待っています: Accessibility #2（実行中）",
    ]);
  });

  it("取り消しが、後の計測より先に見えても、後の計測を待つ", async () => {
    const cancelled = raw({ created_at: BEFORE, conclusion: "cancelled" });
    const ports = world({ ...asked, runs: [cancelled] }, { ...asked, runs: [DONE, cancelled] });

    await expect(runLabelGate(SUBJECT, ports)).resolves.toMatchObject({ passed: true });
    expect(ports.lines).toEqual(["待っています: run-a11y"]);
  });

  it("最後の応答が期限を越えて届けば、通っていても赤にする", async () => {
    const ports = world({ ...asked, runs: [DONE] });
    let reads = 0;
    const slow: Ports = {
      ...ports,
      now: () => ports.now() + (reads < 2 ? 0 : MEASUREMENT_DEADLINE),
      get: (path) => {
        if (path === SUITES) reads += 1;
        return ports.get(path);
      },
    };

    await expect(runLabelGate(SUBJECT, slow)).resolves.toEqual({
      passed: false,
      reason: "結論を出せません: 時間切れです",
    });
    expect(ports.paths.filter((path) => path === RUNS)).toHaveLength(2);
  });

  it("頼まれた計測が無くても、応答が期限を越えて届けば、赤にする", async () => {
    const ports = world({ runs: [EARLIER] });
    let late = 0;
    const slow: Ports = {
      ...ports,
      now: () => late,
      get: (path) => {
        if (path === SUITES) late = MEASUREMENT_DEADLINE + 1;
        return ports.get(path);
      },
    };

    await expect(runLabelGate(SUBJECT, slow)).resolves.toEqual({
      passed: false,
      reason: "結論を出せません: 時間切れです",
    });
  });

  it.each([
    ["頼まれた計測が無くても", {}],
    ["頼まれた計測が通っていても", asked],
  ])("%s、落ちた計測が一覧から落ちている間は待ち、現れたら赤にする", async (_name, moment) => {
    const failed = raw({ id: 3, run_number: 3, conclusion: "failure" });
    const ports = world(
      { ...moment, runs: [DONE], hidden: [failed] },
      { ...moment, runs: [DONE, failed] },
    );

    await expect(runLabelGate(SUBJECT, ports)).resolves.toEqual({
      passed: false,
      reason: failedAs(3),
    });
    expect(ports.lines).toEqual(["待っています: 一覧に無い実行（suite 3）"]);
  });

  it("通った計測のやり直しが、check suite の一覧にだけ現れている間は待つ", async () => {
    const ports = world({ ...asked, runs: [DONE] });
    let reads = 0;
    const rerunning: Ports = {
      ...ports,
      get: async (path) => {
        const read = await ports.get(path);
        if (path !== SUITES) return read;
        reads += 1;
        return reads === 1 ? { ...read, body: read.body.replaceAll("success", "failure") } : read;
      },
    };

    await expect(runLabelGate(SUBJECT, rerunning)).resolves.toMatchObject({ passed: true });
    expect(ports.lines).toEqual([expect.stringContaining("2 つの一覧で結論が違う")]);
  });

  it("check suite を読む前に待ったら、待つ間に付いたラベルから読み直す", async () => {
    const failed = raw({ id: 3, run_number: 3, conclusion: "failure" });
    const ports = world({}, { ...asked, runs: [failed] });
    let reads = 0;
    const troubled: Ports = {
      ...ports,
      get: (path) => {
        if (path === SUITES) reads += 1;
        return path === SUITES && reads === 1 ? Promise.resolve(answer({}, 503)) : ports.get(path);
      },
    };

    await expect(runLabelGate(SUBJECT, troubled)).resolves.toEqual({
      passed: false,
      reason: failedAs(3),
    });
  });

  it("実行の一覧を読む間に待ったら、古いラベルで赤にせず、読み直す", async () => {
    const cancelled = raw({ created_at: BEFORE, conclusion: "cancelled" });
    const ports = world({ runs: [cancelled] }, { ...asked, runs: [cancelled, DONE] });
    let reads = 0;
    const troubled: Ports = {
      ...ports,
      get: (path) => {
        if (path === RUNS) reads += 1;
        return path === RUNS && reads === 1 ? Promise.resolve(answer({}, 503)) : ports.get(path);
      },
    };

    await expect(runLabelGate(SUBJECT, troubled)).resolves.toMatchObject({ passed: true });
  });

  it.each([
    ["実行の一覧", RUNS],
    ["check suite の一覧", SUITES],
  ])("確かめる間に%sを読み直したら、確認を最初からやり直す", async (_name, flaky) => {
    const ports = world({ ...asked, runs: [DONE] });
    let reads = 0;
    const troubled: Ports = {
      ...ports,
      get: (path) => {
        if (path === flaky) reads += 1;
        return path === flaky && reads === 2 ? Promise.resolve(answer({}, 503)) : ports.get(path);
      },
    };

    await expect(runLabelGate(SUBJECT, troubled)).resolves.toMatchObject({ passed: true });
    expect(ports.elapsed()).toBe(CONFIRM_INTERVAL + 20_000 + CONFIRM_INTERVAL);
  });

  it("別の PR の計測が変わり続けても、この PR の計測が通っていれば緑にする", async () => {
    const other = (id: number) => raw({ id, pull_requests: [{ number: 99 }] });
    const ports = world(
      { ...asked, runs: [DONE, other(3)] },
      { ...asked, runs: [DONE, other(3), other(4)] },
      {
        ...asked,
        runs: [
          DONE,
          other(3),
          other(4),
          raw({ id: 5, conclusion: "failure", pull_requests: [{ number: 99 }] }),
        ],
      },
    );

    await expect(runLabelGate(SUBJECT, ports)).resolves.toMatchObject({ passed: true });
    expect(ports.elapsed()).toBe(CONFIRM_INTERVAL);
  });

  it.each([
    ["計測でない", { path: ".github/workflows/lint.yaml" }],
    ["別の PR の計測の", { pull_requests: [{ number: 99 }] }],
  ])("%s実行の結論が 2 つの一覧で違っても、待たない", async (_name, overrides) => {
    const other = raw({ id: 3, conclusion: "neutral", ...overrides });
    const ports = world({ runs: [other] });
    const ahead: Ports = {
      ...ports,
      get: async (path) => {
        const read = await ports.get(path);
        return path === SUITES
          ? { ...read, body: read.body.replaceAll("neutral", "failure") }
          : read;
      },
    };

    await expect(runLabelGate(SUBJECT, ahead)).resolves.toMatchObject({ passed: true });
  });

  it.each(["failure", "cancelled"])(
    "ラベルが 1 度も付いていなくても、再実行した計測は終わるまで待ち、%s なら赤にする",
    async (conclusion) => {
      const retried = { ...RUNNING, run_attempt: 2 };
      const ports = world(
        { runs: [retried] },
        { runs: [{ ...retried, status: "completed", conclusion }] },
      );

      await expect(runLabelGate(SUBJECT, ports)).resolves.toMatchObject({
        passed: false,
        reason: expect.stringContaining(conclusion),
      });
      expect(ports.lines).toHaveLength(1);
    },
  );

  it("計測が一覧に出ないまま期限を越えたら、赤にする", async () => {
    const ports = world({ ...asked, runs: [EARLIER] });

    await expect(runLabelGate(SUBJECT, ports)).resolves.toEqual({
      passed: false,
      reason: "結論を出せません: 時間切れです",
    });
    expect(ports.elapsed()).toBeGreaterThan(MEASUREMENT_DEADLINE - 60_001);
    expect(ports.elapsed()).toBeLessThanOrEqual(MEASUREMENT_DEADLINE);
  });

  it.each([LABELS, EVENTS, RUNS])("%s を読む権限が無ければ、赤にする", async (refused) => {
    const ports = world({ ...asked, runs: [DONE] });
    const refusing: Ports = {
      ...ports,
      get: (path) => (path === refused ? Promise.resolve(answer({}, 403)) : ports.get(path)),
    };

    await expect(runLabelGate(SUBJECT, refusing)).resolves.toEqual({
      passed: false,
      reason: "結論を出せません: GitHub が 403 を返しました",
    });
  });

  it.each([LABELS, EVENTS])("%s が一時的に読めなければ、読み直す", async (flaky) => {
    let failures = 1;
    const ports = world({ ...asked, runs: [DONE] });
    const recovering: Ports = {
      ...ports,
      get: (path) => {
        if (path !== flaky || failures === 0) return ports.get(path);
        failures -= 1;
        return Promise.resolve(answer({}, 502));
      },
    };

    await expect(runLabelGate(SUBJECT, recovering)).resolves.toEqual({
      passed: true,
      reason: "頼まれた計測は通っています: run-a11y",
    });
    expect(ports.lines).toEqual(["読み直します: 502"]);
  });
});
