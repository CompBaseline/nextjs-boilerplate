import { describe, expect, it } from "vitest";

import {
  type ApiResponse,
  describeRuns,
  ensureInTime,
  fingerprint,
  pause,
  readCompleteListing,
  readLists,
  readMismatches,
  readPage,
  type Session,
  Undecided,
  untilRead,
} from "./reader";
import type { Run } from "./runs";

const SUBJECT = { headSha: "a/b", runId: 100 };
const DEADLINE = 1_000_000;

function run(overrides: Partial<Run> = {}): Run {
  return {
    id: 1,
    workflowId: 7,
    runNumber: 1,
    attempt: 1,
    suiteId: 1,
    event: "pull_request",
    createdAt: 0,
    name: "Lint",
    path: ".github/workflows/lint.yaml",
    conclusion: "success",
    pullRequests: [42],
    ...overrides,
  };
}

function raw(id: number): Record<string, unknown> {
  return {
    id,
    workflow_id: 7,
    run_number: 1,
    run_attempt: 1,
    check_suite_id: id,
    event: "pull_request",
    created_at: "2026-01-01T00:00:00Z",
    path: ".github/workflows/lint.yaml",
    status: "in_progress",
    pull_requests: [],
  };
}

function response(
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): ApiResponse {
  return { status, body: JSON.stringify(body), header: (name) => headers[name] ?? null };
}

function listing(total: number, ...ids: number[]): ApiResponse {
  return response(200, { total_count: total, workflow_runs: ids.map(raw) });
}

type World = Session & {
  readonly paths: string[];
  readonly lines: string[];
  readonly slept: number[];
};

/** 応答を順に返し、最後の 1 つを返し続ける。時間は待った分だけ進む。 */
function world(...responses: (ApiResponse | Error)[]): World {
  let clock = 0;
  const paths: string[] = [];
  const lines: string[] = [];
  const slept: number[] = [];

  return {
    paths,
    lines,
    slept,
    deadline: DEADLINE,
    resumeAt: 0,
    pauses: 0,
    ports: {
      get: (path) => {
        const next = responses[Math.min(paths.length, responses.length - 1)];
        paths.push(path);
        return next instanceof Error || next === undefined
          ? Promise.reject(next ?? new Error("応答がありません"))
          : Promise.resolve(next);
      },
      now: () => clock,
      sleep: (milliseconds) => {
        slept.push(milliseconds);
        clock += milliseconds;
        return Promise.resolve();
      },
      log: (line) => {
        lines.push(line);
      },
    },
  };
}

describe("Undecided", () => {
  // --- 正常系 -------------------------------------------------------

  it("理由を文として持つ", () => {
    expect(new Undecided("理由")).toMatchObject({ message: "理由" });
  });
});

describe("readLists", () => {
  // --- 正常系 -------------------------------------------------------

  it("揃わない一覧は、読み直す", async () => {
    const suite = { id: 5, status: "queued", app: { slug: "github-actions" } };
    const { ports, paths } = world(
      listing(2, 100),
      listing(2),
      listing(2, 100, 1),
      response(200, { total_count: 1, check_suites: [suite] }),
    );

    await expect(readLists(SUBJECT, ports, DEADLINE)).resolves.toMatchObject({
      runs: [{ id: 100 }, { id: 1 }],
      suites: [{ id: 5, conclusion: null }],
    });
    expect(paths[0]).toBe("/actions/runs?head_sha=a%2Fb&per_page=100&page=1");
    expect(paths.at(-1)).toBe("/commits/a%2Fb/check-suites?per_page=100&page=1");
  });

  // --- 異常系 -------------------------------------------------------

  it("渡した期限を越えていれば、読まずに諦める", async () => {
    const { ports, paths } = world(listing(1, 100));

    await expect(readLists(SUBJECT, ports, -1)).rejects.toThrow("時間切れです");
    expect(paths).toEqual([]);
  });
});

describe("readCompleteListing", () => {
  // --- 正常系 -------------------------------------------------------

  it("揃っていれば、1 度で返す", async () => {
    const session = world(listing(1, 100));

    await expect(readCompleteListing(SUBJECT, session)).resolves.toMatchObject({
      self: { id: 100 },
    });
    expect(session.slept).toEqual([]);
  });

  // --- 異常系 -------------------------------------------------------

  it("3 度読んでも揃わなければ、理由を付けて諦める", async () => {
    const session = world(listing(1, 1));

    await expect(readCompleteListing(SUBJECT, session)).rejects.toThrow(
      "この gate の実行がありません",
    );
    expect(session.paths).toHaveLength(3);
    expect(session.slept).toEqual([20_000, 20_000]);
  });
});

describe("readMismatches", () => {
  const self = run({ id: 100, suiteId: 100, conclusion: null });
  const found = { kind: "complete", runs: [], self, suiteIds: new Set([100, 1]) } as const;
  const suites = (total: number, ...entries: [number, string | null][]): ApiResponse =>
    response(200, {
      total_count: total,
      check_suites: entries.map(([id, conclusion]) => ({
        id,
        status: conclusion === null ? "in_progress" : "completed",
        conclusion,
        app: { slug: "github-actions" },
      })),
    });
  const FILL = Array.from({ length: 98 }, (_, index): [number, string] => [
    index + 1000,
    "success",
  ]);
  const filled = { ...found, suiteIds: new Set([100, 1, ...FILL.map(([id]) => id)]) };
  const all: [number, string | null][] = [
    [100, null],
    [1, "success"],
  ];

  // --- 正常系 -------------------------------------------------------

  it("食い違いが無ければ、空を返す", async () => {
    const session = world(suites(2, ...all));

    await expect(readMismatches("a/b", found, [run()], session)).resolves.toEqual([]);
    expect(session.paths).toEqual(["/commits/a%2Fb/check-suites?per_page=100&page=1"]);
  });

  it("全部のページを読む", async () => {
    const session = world(suites(101, ...FILL, ...all), suites(101, [2, "failure"]));

    await expect(readMismatches("a", filled, [run()], session)).resolves.toEqual([
      "一覧に無い実行（suite 2）",
    ]);
    expect(session.paths.map((path) => path.slice(-6))).toEqual(["page=1", "page=2"]);
  });

  it("途中で待ったら、最初のページから読み直す", async () => {
    const session = world(
      suites(101, ...all, [9, "failure"]),
      response(503, {}),
      suites(2, ...all),
    );

    await expect(readMismatches("a", found, [run()], session)).resolves.toEqual([]);
    expect(session.paths.map((path) => path.slice(-6))).toEqual(["page=1", "page=2", "page=1"]);
  });

  // --- 異常系 -------------------------------------------------------

  it.each([
    ["件数より少ない", [suites(500, ...all), suites(500)]],
    ["重なりのある", [suites(3, ...all, [1, "success"])]],
    ["ページごとに件数の違う", [suites(101, ...FILL, ...all), suites(102, [2, "success"])]],
  ])("%s一覧は、食い違いとする", async (_name, responses) => {
    const session = world(...responses);

    await expect(readMismatches("a", found, [run()], session)).resolves.toEqual([
      "check suite の一覧の件数が合いません",
    ]);
    expect(session.paths).toHaveLength(responses.length);
  });

  it("この gate の check suite が無ければ、食い違いとする", async () => {
    const session = world(suites(1, [1, "success"]));

    await expect(readMismatches("a", found, [run()], session)).resolves.toHaveLength(1);
  });
});

describe("untilRead", () => {
  // --- 正常系 -------------------------------------------------------

  it("読めるまで、最初から読み直す", async () => {
    const results = [null, null, "読めた"];

    await expect(untilRead(() => Promise.resolve(results.shift() ?? null))).resolves.toBe("読めた");
    expect(results).toEqual([]);
  });
});

describe("readPage", () => {
  const parse = (body: string): unknown => JSON.parse(body);

  // --- 正常系 -------------------------------------------------------

  it("応答の本文を読む", async () => {
    const session = world(response(200, { a: 1 }));

    await expect(readPage("/x", parse, session)).resolves.toEqual({ a: 1 });
    expect(session.paths).toEqual(["/x"]);
    expect(session.slept).toEqual([]);
  });

  it("利用枠が戻る前なら、読まずに待って null を返す", async () => {
    const session = world(response(200, {}));
    session.resumeAt = 5_000;

    await expect(readPage("/x", parse, session)).resolves.toBeNull();
    expect(session.paths).toEqual([]);
    expect(session.slept).toEqual([5_000]);
    expect(session.pauses).toBe(1);
  });

  it("利用枠の残りが少なければ、読めたものを返し、次に読める時刻を残す", async () => {
    const low = { "x-ratelimit-remaining": "1", "x-ratelimit-reset": "60" };
    const session = world(response(200, {}, low));

    await expect(readPage("/x", parse, session)).resolves.toEqual({});
    expect(session.resumeAt).toBe(60_000);
    expect(session.slept).toEqual([]);
  });

  it.each([
    ["通信できない", new Error("切れました"), 20_000, ["切れました", "読み直します: 応答なし"]],
    ["500 の", response(500, {}), 20_000, ["読み直します: 500"]],
    ["429 の", response(429, {}, { "retry-after": "120" }), 120_000, ["読み直します: 429"]],
    ["制限を理由に書いた 403 の", response(403, "rate limit"), 20_000, ["読み直します: 403"]],
  ])("%sときは、待ってから null を返す", async (_name, trouble, wait, lines) => {
    const session = world(trouble);

    await expect(readPage("/x", parse, session)).resolves.toBeNull();
    expect(session.slept).toEqual([wait]);
    expect(session.lines).toEqual(lines);
  });

  // --- 異常系 -------------------------------------------------------

  it.each([401, 403, 404])("%i なら、待たずに諦める", async (status) => {
    const session = world(response(status, {}));

    await expect(readPage("/x", parse, session)).rejects.toThrow(
      `GitHub が ${status} を返しました`,
    );
    expect(session.slept).toEqual([]);
  });
});

describe("ensureInTime", () => {
  const at = (now: number): Session => {
    const session = world();
    return { ...session, ports: { ...session.ports, now: () => now } };
  };

  // --- 正常系 -------------------------------------------------------

  it("期限ちょうどまでは通す", () => {
    expect(() => ensureInTime(at(DEADLINE))).not.toThrow();
  });

  // --- 異常系 -------------------------------------------------------

  it("期限を越えていれば諦める", () => {
    expect(() => ensureInTime(at(DEADLINE + 1))).toThrow("時間切れです");
  });
});

describe("pause", () => {
  // --- 正常系 -------------------------------------------------------

  it("期限ちょうどに終わるなら待つ", async () => {
    const session = world();
    await pause(DEADLINE, session);

    expect(session.slept).toEqual([DEADLINE]);
  });

  // --- 異常系 -------------------------------------------------------

  it("終わりが期限を越えるなら、待たずに諦める", async () => {
    const session = world();

    await expect(pause(DEADLINE + 1, session)).rejects.toThrow("時間切れです");
    expect(session.slept).toEqual([]);
  });
});

describe("describeRuns", () => {
  // --- 正常系 -------------------------------------------------------

  it("名前と結論を並べ、終わっていないものは実行中と書く", () => {
    const runs = [run({ conclusion: "failure" }), run({ name: "Test", conclusion: null })];

    expect(describeRuns(runs)).toBe("Lint #1（failure）、Test #1（実行中）");
  });

  it("再実行は、何度目の試行かも書く", () => {
    const retried = run({ runNumber: 8, attempt: 2, conclusion: "cancelled" });

    expect(describeRuns([retried])).toBe("Lint #8（cancelled、2 回目の試行）");
  });
});

describe("fingerprint", () => {
  const listed = [run(), run({ id: 2, conclusion: null })];

  // --- 正常系 -------------------------------------------------------

  it("並びだけが違う一覧は、同じとみなす", () => {
    expect(fingerprint(listed.toReversed())).toBe(fingerprint(listed));
  });

  it.each([
    ["実行が増えた", [...listed, run({ id: 3 })]],
    ["結論が変わった", [run({ conclusion: "failure" }), run({ id: 2, conclusion: null })]],
    ["別の実行に代わった", [run({ id: 4 }), run({ id: 2, conclusion: null })]],
  ])("%s一覧は、違うとみなす", (_name, runs) => {
    expect(fingerprint(runs)).not.toBe(fingerprint(listed));
  });
});
