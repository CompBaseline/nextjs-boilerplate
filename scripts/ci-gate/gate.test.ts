import { describe, expect, it } from "vitest";

import { INHERITED } from "../delivery/inherit/checks";
import { baseMark, SCOPING_JOB } from "../lib/judged-base";
import { runGate } from "./gate";
import { CONFIRM_INTERVAL, DEADLINE } from "./pace";
import type { ApiResponse, Ports, Subject } from "./reader";

const SUBJECT: Subject = {
  runId: 100,
  pullRequest: 42,
  headSha: "abc",
  headBranch: "feature/a&b",
  baseBranch: "develop",
};
const NEEDS = '{"static":{"result":"success"}}';
const SELF = raw({ id: 100, workflow_id: 9, run_number: 5, name: "CI", status: "in_progress" });

function raw(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 1,
    workflow_id: 7,
    run_number: 1,
    run_attempt: 1,
    check_suite_id: overrides["id"] ?? 1,
    event: "pull_request",
    created_at: "2026-01-01T00:00:00Z",
    name: "Lint",
    path: ".github/workflows/lint.yaml",
    status: "completed",
    conclusion: "success",
    pull_requests: [{ number: SUBJECT.pullRequest }],
    ...overrides,
  };
}

function response(
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): ApiResponse {
  return { status, body: JSON.stringify(body), header: (name) => headers[name] ?? null };
}

function listing(...runs: Record<string, unknown>[]): ApiResponse {
  return response(200, { total_count: runs.length, workflow_runs: runs });
}

type World = Ports & { readonly paths: string[]; readonly lines: string[]; elapsed: () => number };

const SUITES = "/commits/abc/check-suites?per_page=100&page=1";

/** 実行の一覧と食い違わない check suite の一覧。 */
function suitesOf(listed: ApiResponse | undefined): ApiResponse {
  const { workflow_runs: runs = [] } = JSON.parse(listed?.body ?? "{}") as {
    workflow_runs?: readonly Record<string, unknown>[];
  };
  const suites = runs.map(({ check_suite_id: id, status, conclusion }) => ({
    id,
    status,
    conclusion,
    app: { slug: "github-actions" },
  }));
  return response(200, { total_count: suites.length, check_suites: suites });
}

const STARTED_AT = 1_000_000_000;

const NEWEST = "/actions/workflows/";

/**
 * 一覧の応答を順に返し、最後の 1 つを返し続ける。新しい実行を尋ねる要求には、無いと答える。
 * check suite は、直前の一覧に合わせて答え、`paths` には残さない。
 * 時間は待った分だけ進む。
 */
function world(...responses: (ApiResponse | Error)[]): World {
  let clock = STARTED_AT;
  let read = 0;
  let listed: ApiResponse | undefined;
  const paths: string[] = [];
  const lines: string[] = [];

  return {
    paths,
    lines,
    elapsed: () => clock - STARTED_AT,
    get: (path) => {
      if (path === SUITES) return Promise.resolve(suitesOf(listed));
      paths.push(path);
      if (path.startsWith(NEWEST)) return Promise.resolve(listing());
      const answer = responses[Math.min(read, responses.length - 1)];
      read += 1;
      if (answer === undefined || answer instanceof Error) {
        return Promise.reject(answer ?? new Error("応答がありません"));
      }
      listed = answer;
      return Promise.resolve(answer);
    },
    now: () => clock,
    sleep: (milliseconds) => {
      clock += milliseconds;
      return Promise.resolve();
    },
    log: (line) => {
      lines.push(line);
    },
  };
}

const LISTING = "/actions/runs?head_sha=abc&per_page=100&page=1";
const NEWER = `${NEWEST}9/runs?branch=feature%2Fa%26b&event=pull_request&per_page=100`;
const NEWER_RUN = { ...SELF, id: 101, run_number: 6 };

function listings({ paths }: World): string[] {
  return paths.filter((path) => path === LISTING);
}

/** 新しい実行を尋ねる要求に、あると答える。 */
function withNewer(ports: World): Ports {
  return {
    ...ports,
    get: (path) => (path === NEWER ? Promise.resolve(listing(SELF, NEWER_RUN)) : ports.get(path)),
  };
}

function lowUntil(seconds: number): Record<string, string> {
  return {
    "x-ratelimit-remaining": "1",
    "x-ratelimit-reset": String(STARTED_AT / 1000 + seconds),
  };
}

const RUNNING = raw({ status: "in_progress", conclusion: null });

const [INHERITABLE] = INHERITED;
if (INHERITABLE === undefined) throw new Error("引き継ぐ検査の一覧が空です");
const HEAD = "a".repeat(40);
const PARENT = "b".repeat(40);
const TIP = "c".repeat(40);
const MERGE = "f".repeat(40);
const INHERITING: Subject = { ...SUBJECT, headSha: HEAD, baseSha: TIP };
const CLAIMED = JSON.stringify({
  static: { result: "success" },
  inherit: { result: "success", outputs: { [INHERITABLE.id]: "inherit" } },
  [INHERITABLE.id]: { result: "skipped" },
});

/** 直前の commit を尋ねる要求に答え、ほかは `ports` に任せる。 */
function withParent(ports: World, appBuildSteps: readonly string[]): Ports {
  const job = { status: "completed", conclusion: "success" };
  const parentRun = {
    ...raw({ id: 50, path: ".github/workflows/ci.yaml", conclusion: "failure" }),
    head_sha: PARENT,
  };
  const checks = INHERITED.flatMap((check) =>
    [...new Set([check.verdict, ...check.machines])].map((name) => ({
      name,
      steps: check.id === INHERITABLE?.id ? appBuildSteps : check.steps,
    })),
  );
  const answers: Readonly<Record<string, unknown>> = {
    [`/commits/${HEAD}`]: {
      sha: HEAD,
      parents: [{ sha: PARENT }],
      files: [{ filename: "baseline/images", status: "modified" }],
    },
    [`/commits/${MERGE}`]: {
      sha: MERGE,
      parents: [{ sha: TIP }, { sha: PARENT }],
      files: [],
    },
    [`/contents/baseline/images?ref=${PARENT}`]: { path: "baseline/images", type: "submodule" },
    [`/contents/baseline/images?ref=${HEAD}`]: { path: "baseline/images", type: "submodule" },
    "/git/ref/heads/develop": { ref: "refs/heads/develop", object: { sha: TIP } },
    [`/compare/${TIP}...${PARENT}?per_page=1`]: { behind_by: 0 },
    [`/actions/runs?head_sha=${PARENT}&per_page=100&page=1`]: {
      total_count: 1,
      workflow_runs: [parentRun],
    },
    [`/commits/${PARENT}/check-suites?app_id=15368&per_page=100&page=1`]: {
      total_count: 1,
      check_suites: [
        { id: 50, status: "completed", conclusion: "failure", app: { slug: "github-actions" } },
      ],
    },
    [`/commits/${PARENT}/check-runs?filter=latest&per_page=100&page=1`]: {
      total_count: 0,
      check_runs: [],
    },
    [`/commits/${PARENT}/status?per_page=100`]: { total_count: 0, statuses: [] },
    [`/commits/${MERGE}/check-runs?filter=latest&per_page=100&page=1`]: {
      total_count: 0,
      check_runs: [],
    },
    [`/commits/${MERGE}/status?per_page=100`]: { total_count: 0, statuses: [] },
    "/actions/runs/50/attempts/1/jobs?exclude_pull_requests=true&per_page=100&page=1": {
      total_count: checks.length + 1,
      jobs: [
        {
          id: 1,
          name: SCOPING_JOB,
          ...job,
          steps: [
            { name: baseMark(TIP), ...job },
            { name: `Judged merge ${MERGE}`, ...job },
          ],
        },
        ...checks.map(({ name, steps }, i) => ({
          id: i + 2,
          name,
          ...job,
          steps: steps.map((step) => ({ name: step, ...job })),
        })),
      ],
    },
  };
  let listed: ApiResponse | undefined;

  return {
    ...ports,
    get: async (path) => {
      if (path in answers) return response(200, answers[path]);
      if (path.startsWith(`/commits/${HEAD}/check-suites`)) return suitesOf(listed);
      const answer = await ports.get(path);
      if (path.startsWith("/actions/runs?")) listed = answer;
      return answer;
    },
  };
}

describe("runGate", () => {
  // --- 正常系 -------------------------------------------------------

  it("ほかの実行が全部通っていて、読み直しても変わらなければ、緑にする", async () => {
    const ports = world(listing(SELF, raw()));

    await expect(runGate(NEEDS, SUBJECT, ports)).resolves.toEqual({
      passed: true,
      reason: "ほかの workflow 1 件は通っています",
    });
    expect(ports.paths).toEqual([LISTING, NEWER, LISTING]);
    expect(ports.elapsed()).toBe(CONFIRM_INTERVAL);
  });

  it("引き継いだ job は、直前の commit で通ったと自分で確かめてから緑にする", async () => {
    const ports = withParent(world(listing(SELF, raw())), INHERITABLE.steps);

    await expect(runGate(CLAIMED, INHERITING, ports)).resolves.toMatchObject({ passed: true });
  });

  it("引き継いだ job があっても base SHA を渡されなければ赤にする", async () => {
    const ports = world(listing(SELF, raw()));

    await expect(runGate(CLAIMED, SUBJECT, ports)).resolves.toEqual({
      passed: false,
      reason: "引き継いだ検査の base を確認できません",
    });
  });

  it("ほかの workflow を待っている間に base が進めば、引き継いだ結果を通さない", async () => {
    const child = world(listing(SELF, raw()));
    const ports = withParent(child, INHERITABLE.steps);

    await expect(
      runGate(CLAIMED, INHERITING, {
        ...ports,
        get: (path) =>
          path === "/git/ref/heads/develop" && child.elapsed() >= CONFIRM_INTERVAL
            ? Promise.resolve(
                response(200, {
                  ref: "refs/heads/develop",
                  object: { sha: "d".repeat(40) },
                }),
              )
            : ports.get(path),
      }),
    ).resolves.toEqual({
      passed: false,
      reason: expect.stringContaining("base の先頭が移動しました"),
    });
  });

  it("PR 以外で起動した実行の失敗は見ない", async () => {
    const pushed = raw({ id: 2, workflow_id: 8, event: "push", conclusion: "failure" });

    await expect(runGate(NEEDS, SUBJECT, world(listing(SELF, raw(), pushed)))).resolves.toEqual({
      passed: true,
      reason: "ほかの workflow 1 件は通っています",
    });
  });

  it("check suite の一覧と食い違う間は待ち、そろってから緑にする", async () => {
    const ports = world(listing(SELF, raw()));
    const hidden = listing(SELF, raw(), raw({ id: 2, conclusion: "failure" }));
    let reads = 0;
    const lagging: Ports = {
      ...ports,
      get: (path) => {
        if (path !== SUITES) return ports.get(path);
        reads += 1;
        return reads === 1 ? Promise.resolve(suitesOf(hidden)) : ports.get(path);
      },
    };

    await expect(runGate(NEEDS, SUBJECT, lagging)).resolves.toMatchObject({ passed: true });
    expect(ports.lines).toEqual(["待っています: 一覧に無い実行（suite 2）"]);
    expect(ports.elapsed()).toBe(20_000 + CONFIRM_INTERVAL);
  });

  it("終わっていない実行を待ち、終わってから緑にする", async () => {
    const ports = world(listing(SELF, RUNNING), listing(SELF, raw()));

    await expect(runGate(NEEDS, SUBJECT, ports)).resolves.toMatchObject({ passed: true });
    expect(ports.lines).toEqual(["待っています: Lint #1（実行中）"]);
    expect(ports.elapsed()).toBe(20_000 + CONFIRM_INTERVAL);
  });

  it("読み直しの間に実行が増えれば、その一覧がもう 1 度続くまで緑にしない", async () => {
    const more = listing(SELF, raw(), raw({ id: 2, workflow_id: 8 }));
    const ports = world(listing(SELF, raw()), more, more);

    await expect(runGate(NEEDS, SUBJECT, ports)).resolves.toMatchObject({
      reason: "ほかの workflow 2 件は通っています",
    });
    expect(listings(ports)).toHaveLength(3);
  });

  it("間に終わっていない実行を挟めば、確認を最初からやり直す", async () => {
    const done = listing(SELF, raw());
    const ports = world(done, listing(SELF, RUNNING), done, done);

    await expect(runGate(NEEDS, SUBJECT, ports)).resolves.toMatchObject({ passed: true });
    expect(listings(ports)).toHaveLength(4);
  });

  it("読み直しの間に増えた実行も待つ", async () => {
    const late = raw({ id: 2, workflow_id: 8, status: "queued", conclusion: null });
    const ports = world(
      listing(SELF, raw()),
      listing(SELF, raw(), late),
      listing(SELF, raw(), raw({ id: 2, workflow_id: 8, conclusion: "failure" })),
    );

    await expect(runGate(NEEDS, SUBJECT, ports)).resolves.toEqual({
      passed: false,
      reason: "通っていない workflow: Lint #1（failure）",
    });
  });

  it("全部のページを読む", async () => {
    const runs = Array.from({ length: 100 }, (_, index) => raw({ id: index + 1000 }));
    const first = response(200, { total_count: 101, workflow_runs: runs.with(0, SELF) });
    const second = response(200, {
      total_count: 101,
      workflow_runs: [raw({ id: 1, conclusion: "failure" })],
    });
    const ports = world(first, second);

    await expect(runGate(NEEDS, SUBJECT, ports)).resolves.toEqual({
      passed: false,
      reason: "通っていない workflow: Lint #1（failure）",
    });
    expect(ports.paths.map((path) => path.slice(-6))).toEqual(["page=1", "page=2"]);
  });

  it("枠の残りが少なければ、枠が戻ってから次を読む", async () => {
    const body = { total_count: 1, workflow_runs: [SELF] };
    const ports = world(response(200, body, lowUntil(60)), listing(SELF));

    const readAt: number[] = [];
    const timed: Ports = {
      ...ports,
      get: (path) => {
        readAt.push(ports.elapsed());
        return ports.get(path);
      },
    };

    await expect(runGate(NEEDS, SUBJECT, timed)).resolves.toMatchObject({ passed: true });
    expect(readAt).toEqual([0, 60_000, 65_000, 65_000, 65_000]);
  });

  it("枠の残りが少なければ、2 つの一覧を突き合わせるのも、枠が戻ってからにする", async () => {
    const body = { total_count: 1, workflow_runs: [SELF] };
    const ports = world(listing(SELF), response(200, body, lowUntil(600)));

    await expect(runGate(NEEDS, SUBJECT, ports)).resolves.toMatchObject({ passed: true });
    expect(ports.elapsed()).toBe(600_000);
  });

  it("新しい実行を尋ねた応答で枠の残りが少なければ、枠が戻ってから一覧を読む", async () => {
    const ports = world(listing(SELF));
    const readAt: number[] = [];
    const low = response(200, { total_count: 0, workflow_runs: [] }, lowUntil(60));
    const timed: Ports = {
      ...ports,
      get: (path) => {
        readAt.push(ports.elapsed());
        return path === NEWER ? Promise.resolve(low) : ports.get(path);
      },
    };

    await expect(runGate(NEEDS, SUBJECT, timed)).resolves.toMatchObject({ passed: true });
    expect(readAt).toEqual([0, 0, CONFIRM_INTERVAL, 60_000, 60_000]);
  });

  it("ページの途中で待ったら、最初のページから読み直す", async () => {
    const runs = Array.from({ length: 100 }, (_, index) => raw({ id: index + 1000 }));
    const first = response(200, { total_count: 101, workflow_runs: runs.with(0, SELF) });
    const changed = [SELF, raw({ conclusion: "failure" })];
    const ports = world(first, response(503, {}), listing(...changed));

    await expect(runGate(NEEDS, SUBJECT, ports)).resolves.toEqual({
      passed: false,
      reason: "通っていない workflow: Lint #1（failure）",
    });
    expect(ports.paths.map((path) => path.slice(-6))).toEqual(["page=1", "page=2", "page=1"]);
  });

  it.each([
    ["通信できない", new Error("切れました"), 20_000],
    ["500 の", response(500, {}), 20_000],
    ["503 の", response(503, {}), 20_000],
    ["429 の", response(429, {}, { "retry-after": "120" }), 120_000],
    ["制限を理由に書いた 403 の", response(403, { message: "secondary rate limit" }), 20_000],
    ["待つ時間の付いた 403 の", response(403, {}, { "retry-after": "1" }), 20_000],
  ])("%sときは、間を空けて読み直す", async (_name, trouble, wait) => {
    const ports = world(trouble, listing(SELF));

    await expect(runGate(NEEDS, SUBJECT, ports)).resolves.toMatchObject({ passed: true });
    expect(ports.elapsed()).toBe(wait + CONFIRM_INTERVAL);
  });

  // --- 異常系 -------------------------------------------------------

  it("needs の job が通っていなければ、ほかを読まずに赤にする", async () => {
    const ports = world(listing(SELF));

    await expect(runGate('{"static":{"result":"failure"}}', SUBJECT, ports)).resolves.toEqual({
      passed: false,
      reason: "通っていない job: static（failure）",
    });
    expect(ports.paths).toEqual([]);
  });

  it("引き継いだ job を、直前の commit で通ったと確かめられなければ、赤にする", async () => {
    const ports = withParent(world(listing(SELF, raw())), ["ほかの step"]);

    await expect(runGate(CLAIMED, INHERITING, ports)).resolves.toEqual({
      passed: false,
      reason: expect.stringContaining(`引き継げない job: ${INHERITABLE.id}`),
    });
  });

  it("赤い実行があれば、残りを待たずに赤にする", async () => {
    const red = raw({ id: 2, workflow_id: 8, name: "Test", conclusion: "failure" });

    await expect(runGate(NEEDS, SUBJECT, world(listing(SELF, RUNNING, red)))).resolves.toEqual({
      passed: false,
      reason: "通っていない workflow: Test #1（failure）",
    });
  });

  it("待つ間に同じ PR の新しい実行が始まれば、赤で終える", async () => {
    const ports = world(listing(SELF, RUNNING));

    await expect(runGate(NEEDS, SUBJECT, withNewer(ports))).resolves.toEqual({
      passed: false,
      reason: "結論を出せません: 同じ PR に新しい実行があります",
    });
    expect(ports.paths).toEqual([LISTING]);
  });

  it("ほかの実行が全部通っていても、同じ PR の新しい実行があれば、赤で終える", async () => {
    await expect(runGate(NEEDS, SUBJECT, withNewer(world(listing(SELF, raw()))))).resolves.toEqual({
      passed: false,
      reason: "結論を出せません: 同じ PR に新しい実行があります",
    });
  });

  it("同じ head の一覧に新しい実行があれば、赤で終える", async () => {
    const ports = world(listing(SELF, raw(), NEWER_RUN));

    await expect(runGate(NEEDS, SUBJECT, ports)).resolves.toEqual({
      passed: false,
      reason: "結論を出せません: 同じ PR に新しい実行があります",
    });
    expect(ports.paths).toHaveLength(1);
  });

  it("読み直しの間に、同じ head に新しい実行が載れば、赤で終える", async () => {
    const ports = world(listing(SELF, raw()), listing(SELF, raw(), NEWER_RUN));

    await expect(runGate(NEEDS, SUBJECT, ports)).resolves.toEqual({
      passed: false,
      reason: "結論を出せません: 同じ PR に新しい実行があります",
    });
    expect(listings(ports)).toHaveLength(2);
  });

  it("PR の分からない新しい実行は、終わるまで待ち、落ちれば赤にする", async () => {
    const unknown = { ...NEWER_RUN, pull_requests: [] };
    const running = listing(SELF, raw(), unknown);
    const failed = listing(SELF, raw(), { ...unknown, status: "completed", conclusion: "failure" });
    const ports = world(running, running, running, failed);

    await expect(runGate(NEEDS, SUBJECT, ports)).resolves.toEqual({
      passed: false,
      reason: "通っていない workflow: CI #6（failure）",
    });
    expect(listings(ports)).toHaveLength(4);
  });

  it("待ちが長引いて期限を越えたら、何も読まずに諦める", async () => {
    const ports = world(listing(SELF, raw()));
    const slow: Ports = { ...ports, sleep: () => ports.sleep(DEADLINE + 1) };

    await expect(runGate(NEEDS, SUBJECT, slow)).resolves.toEqual({
      passed: false,
      reason: "結論を出せません: 時間切れです",
    });
    expect(ports.paths).toEqual([LISTING]);
  });

  it("ページを読む間に期限を越えたら、次を読まずに諦める", async () => {
    const runs = Array.from({ length: 100 }, (_, index) => raw({ id: index + 1000 }));
    const ports = world(response(200, { total_count: 101, workflow_runs: runs.with(0, SELF) }));
    const slow: Ports = {
      ...ports,
      now: () => ports.now() + ports.paths.length * (DEADLINE + 1),
    };

    await expect(runGate(NEEDS, SUBJECT, slow)).resolves.toEqual({
      passed: false,
      reason: "結論を出せません: 時間切れです",
    });
    expect(ports.paths).toHaveLength(1);
  });

  it("最後の応答が期限を越えて届けば、通っていても赤にする", async () => {
    const ports = world(listing(SELF, raw()));
    let reads = 0;
    const slow: Ports = {
      ...ports,
      now: () => ports.now() + (reads < 2 ? 0 : DEADLINE),
      get: (path) => {
        if (path === SUITES) reads += 1;
        return ports.get(path);
      },
    };

    await expect(runGate(NEEDS, SUBJECT, slow)).resolves.toEqual({
      passed: false,
      reason: "結論を出せません: 時間切れです",
    });
    expect(listings(ports)).toHaveLength(2);
  });

  it("判定の対象でない実行の結論が 2 つの一覧で違っても、待たない", async () => {
    const approval = raw({ path: ".github/workflows/baseline-approval.yaml" });
    const ports = world(listing(SELF, approval));
    const skipped = listing(SELF, { ...approval, conclusion: "skipped" });
    const differing: Ports = {
      ...ports,
      get: (path) => (path === SUITES ? Promise.resolve(suitesOf(skipped)) : ports.get(path)),
    };

    await expect(runGate(NEEDS, SUBJECT, differing)).resolves.toMatchObject({ passed: true });
  });

  it("別の PR の実行が増えても、この PR の実行が通っていれば緑にする", async () => {
    const other = raw({ id: 3, pull_requests: [{ number: 99 }] });
    const ports = world(listing(SELF, raw()), listing(SELF, raw(), other));

    await expect(runGate(NEEDS, SUBJECT, ports)).resolves.toMatchObject({ passed: true });
    expect(ports.elapsed()).toBe(CONFIRM_INTERVAL);
  });

  it("一覧から落ちた実行が現れないまま期限を越えたら、赤にする", async () => {
    const ports = world(listing(SELF, raw()));
    const hidden = listing(SELF, raw(), raw({ id: 2, conclusion: "failure" }));
    const dropping: Ports = {
      ...ports,
      get: (path) => (path === SUITES ? Promise.resolve(suitesOf(hidden)) : ports.get(path)),
    };

    await expect(runGate(NEEDS, SUBJECT, dropping)).resolves.toEqual({
      passed: false,
      reason: "結論を出せません: 時間切れです",
    });
  });

  it("check suite を読む権限が無ければ、赤にする", async () => {
    const ports = world(listing(SELF, raw()));
    const refusing: Ports = {
      ...ports,
      get: (path) => (path === SUITES ? Promise.resolve(response(403, {})) : ports.get(path)),
    };

    await expect(runGate(NEEDS, SUBJECT, refusing)).resolves.toEqual({
      passed: false,
      reason: "結論を出せません: GitHub が 403 を返しました",
    });
  });

  it("終わらない実行があれば、期限で赤にする", async () => {
    const ports = world(listing(SELF, RUNNING));

    await expect(runGate(NEEDS, SUBJECT, ports)).resolves.toEqual({
      passed: false,
      reason: "結論を出せません: 時間切れです",
    });
    expect(ports.elapsed()).toBeLessThanOrEqual(25 * 60_000);
    expect(ports.elapsed()).toBeGreaterThan(24 * 60_000 - 1);
    // 最初の 5 分は 20 秒おき、その後は 60 秒おき。1 回ごとに一覧と新しい実行の 2 つを読む。
    expect(ports.paths).toHaveLength(71);
  });

  it.each([404, 403, 401])("%i なら、読み直さずに赤にする", async (status) => {
    const ports = world(response(status, {}));

    await expect(runGate(NEEDS, SUBJECT, ports)).resolves.toEqual({
      passed: false,
      reason: `結論を出せません: GitHub が ${status} を返しました`,
    });
    expect(ports.paths).toHaveLength(1);
  });

  it.each([
    ["読めない needs", "", listing(SELF)],
    ["読めない応答", NEEDS, response(200, {})],
  ])("%sなら、赤にする", async (_name, needs, answer) => {
    await expect(runGate(needs, SUBJECT, world(answer))).resolves.toMatchObject({
      passed: false,
      reason: expect.stringContaining("結論を出せません"),
    });
  });
});
