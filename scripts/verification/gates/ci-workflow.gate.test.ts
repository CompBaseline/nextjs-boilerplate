import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";

import { describe, expect, it, onTestFinished } from "vitest";
import { parse } from "yaml";

import { INHERITED } from "../../delivery/inherit/checks";
import { stripMarkers } from "../../setup/lib/markers"; // boilerplate-only:line
import { CHECKS, type JobId } from "../static-checks/outcomes";

type Step = {
  readonly id?: string;
  readonly if?: string;
  readonly run?: string;
  readonly uses?: string;
  readonly "timeout-minutes"?: number;
  readonly "working-directory"?: string;
  readonly shell?: string;
  readonly env?: Readonly<Record<string, string>>;
  readonly "continue-on-error"?: boolean;
  readonly with?: Readonly<Record<string, string>>;
};
type Matrix = Readonly<Record<string, readonly (string | number)[]>>;
type Job = {
  readonly uses?: string;
  readonly secrets?: Readonly<Record<string, string>>;
  readonly strategy?: { readonly matrix?: Matrix };
  readonly if?: string;
  readonly needs?: string | readonly string[];
  readonly outputs?: Readonly<Record<string, string>>;
  readonly permissions?: Readonly<Record<string, string>>;
  readonly steps: readonly Step[];
};
type Workflow = {
  readonly on: unknown;
  readonly permissions?: Readonly<Record<string, string>>;
  readonly concurrency?: { readonly group: string };
  readonly jobs: Readonly<Record<string, Job>>;
};

/** ほかの workflow を呼ぶ job は `steps` を持たないので、空の並びとして読む。 */
function parseWorkflow(text: string): Workflow {
  const written = parse(text) as Omit<Workflow, "jobs"> & {
    readonly jobs: Readonly<Record<string, Omit<Job, "steps"> & Partial<Pick<Job, "steps">>>>;
  };
  const jobs = Object.entries(written.jobs).map(([id, body]) => [id, { steps: [], ...body }]);

  return { ...written, jobs: Object.fromEntries(jobs) as Workflow["jobs"] };
}

function read(file: string): Workflow {
  return parseWorkflow(readFileSync(`.github/workflows/${file}.yaml`, "utf8"));
}

function job(workflow: Workflow, id: string): Job {
  const found = workflow.jobs[id];
  if (found === undefined) throw new Error(`job ${id} がありません`);
  return found;
}

const ci = read("ci");
const staticJob = job(ci, "static");
const appBuild = job(ci, "app-build");
const step = (id: string, from: Job = staticJob): Step | undefined =>
  from.steps.find((entry) => entry.id === id);
const checks = CHECKS.static.map((check) => ({ ...check, step: step(check.id) }));

/** 検査を走らせる job と、その結果を投稿する job。 */
const PAIRS: readonly {
  readonly checking: JobId;
  readonly posting: string;
  /** 検査の結果のほかに投稿するコメントの marker。 */
  readonly extra: readonly string[];
}[] = [
  { checking: "static", posting: "report", extra: ["<!-- deferred-checks-nudge -->"] },
  { checking: "app-build", posting: "app-report", extra: [] },
];
const everyCheck = PAIRS.flatMap(({ checking }) =>
  CHECKS[checking].map((check) => ({
    ...check,
    checking,
    step: step(check.id, job(ci, checking)),
  })),
);

describe("外への通信の遮断", () => {
  it.each(Object.entries(ci.jobs).filter(([, { uses }]) => uses === undefined))(
    "%s は、条件を付けずに最初の step で遮断する",
    (_id, { steps }) => {
      expect(steps[0]?.uses).toMatch(/^bullfrogsec\/bullfrog@/);
      expect(steps[0]?.if).toBeUndefined();
      expect(steps[0]?.["continue-on-error"]).toBeUndefined();
    },
  );
});

describe("ci.yaml の起動", () => {
  it("pull_request だけで、絞らずに起動する", () => {
    expect(ci.on).toEqual({ pull_request: null });
  });
});

describe.each(PAIRS)("検査を走らせる $checking", ({ checking }) => {
  const running = job(ci, checking);
  const declared = CHECKS[checking].map(({ id }) => id);

  it("宣言した検査を、宣言の順に 1 つずつ step として持つ", () => {
    const ids = new Set(declared);
    const found = running.steps.flatMap(({ id }) => (id !== undefined && ids.has(id) ? [id] : []));

    expect(found).toEqual(declared);
  });

  it("照合の側が知らない検査を持たない", () => {
    const logging = running.steps.filter(({ run }) => run?.includes(`| tee "\${LOGS}/`));
    const recorded = logging.filter(({ run }) => !run?.includes("report.md"));

    expect(recorded.map(({ id }) => id)).toEqual(declared);
  });

  it("結論の照合は、検査が全部終わった後に、途中の失敗に関わらず走る", () => {
    const position = running.steps.findIndex(({ id }) => id === "outcomes");
    const last = running.steps.findIndex(({ id }) => id === declared.at(-1));

    expect(position).toBeGreaterThan(last);
    expect(step("outcomes", running)).toEqual({
      name: expect.any(String),
      id: "outcomes",
      if: `\${{ !cancelled() && steps.deps.outcome == 'success' }}`,
      env: { STEPS: `\${{ toJSON(steps) }}` },
      run: `pnpm exec tsx scripts/verification/static-checks ${checking}`,
    });
  });

  it("PR のコードが動く job なので、書き込みの権限も、GITHUB_TOKEN 以外の secret も持たない", () => {
    const secrets = [...JSON.stringify(running).matchAll(/secrets\.(\w+)/g)].map(
      ([, name]) => name,
    );

    expect(new Set(Object.values(running.permissions ?? {}))).toEqual(new Set(["read"]));
    expect(new Set(secrets)).toEqual(new Set(["GITHUB_TOKEN"]));
  });
});

describe("検査の step", () => {
  it.each(everyCheck)(
    "$checking の $id は、記録を残し、助言でなければ失敗を job に伝える",
    (check) => {
      // `shell: bash` と書いたときだけ、runner は pipefail を付ける。
      expect(check.step?.shell).toBe("bash");
      expect(check.step?.run).toContain(`tee "\${LOGS}/${check.id}.log"`);
      expect(check.step?.["continue-on-error"]).toBe(check.advisory);
    },
  );
});

describe("ci.yaml の static", () => {
  it.each(checks)("$id は、前の検査の結論に関わらず、準備が済んでいれば走る", (check) => {
    const prepared =
      check.id === "lockfile-drift"
        ? "steps.tools.outcome == 'success'"
        : "steps.deps.outcome == 'success'";
    const reachable =
      check.standsDown === undefined
        ? ""
        : ` && steps.${check.id}-scope.outputs.relevant == 'true'`;

    expect(check.step?.if).toBe(`\${{ !cancelled() && ${prepared}${reachable} }}`);
  });

  it("助言だけの検査は、降りるかを決める step が失敗しても job を落とさない", () => {
    const advisory = CHECKS.static.filter((check) => check.advisory === true);
    const helpers = advisory.flatMap(({ standsDown }) => standsDown ?? []);

    expect(helpers.length).toBeGreaterThan(0);
    for (const helper of helpers) expect(step(helper.step)?.["continue-on-error"]).toBe(true);
  });
});

describe("ci.yaml の app-build", () => {
  const position = (id: string): number => appBuild.steps.findIndex((entry) => entry.id === id);
  const condition = (id: string): string | undefined => step(id, appBuild)?.if;

  it("head の build は 1 回だけで、もう 1 回は base の木で行う", () => {
    const builds = appBuild.steps.filter(({ run }) => /\bpnpm build\b/.test(run ?? ""));

    expect(builds.map(({ id, "working-directory": tree }) => [id, tree])).toEqual([
      ["build", undefined],
      ["base-build", "base"],
    ]);
  });

  it("容量は起動より前に測り、base は描画モードの照合より後に取り出す", () => {
    const order = ["build", "render-mode", "base-checkout", "base-build", "bundle-budget", "smoke"];

    expect(order.map(position)).toEqual(order.map(position).toSorted((a, b) => a - b));
    expect(position("build")).toBeGreaterThan(-1);
  });

  it("head の build が通っていれば、描画モード、容量、起動は互いの結論に関わらず走る", () => {
    const built = "!cancelled() && steps.build.outcome == 'success'";
    const taken = "!cancelled() && steps.base-checkout.outcome == 'success'";

    expect(condition("build")).toBe(`\${{ !cancelled() && steps.deps.outcome == 'success' }}`);
    expect(condition("render-mode")).toBe(`\${{ ${built} }}`);
    expect(condition("smoke")).toBe(`\${{ ${built} }}`);
    expect(condition("base-checkout")).toBe(
      `\${{ ${built} && steps.bundle-budget-scope.outputs.relevant == 'true' }}`,
    );
    expect(condition("base-build")).toBe(`\${{ ${taken} }}`);
    expect(condition("bundle-budget")).toBe(`\${{ ${taken} }}`);
  });

  it("赤にしないのは、base の build の失敗と、本文を渡せないことだけ", () => {
    const tolerated = appBuild.steps.filter((entry) => entry["continue-on-error"] === true);

    expect(tolerated.map(({ id, uses }) => id ?? uses?.split("@")[0])).toEqual([
      "base-build",
      "actions/upload-artifact",
    ]);
  });

  it("準備は、差分が届かないとはっきり答えが出たときだけ降りる", () => {
    const start = position("bundle-budget-scope") + 1;
    const preparing = appBuild.steps.slice(start, position("build"));

    expect(preparing.map(({ uses }) => uses?.split("@")[0])).toEqual([
      "./.github/actions/setup-mise",
      "actions/cache",
      "./.github/actions/setup-deps",
    ]);
    expect(new Set(preparing.map((entry) => entry.if))).toEqual(
      new Set([
        "steps.scope.outputs.relevant != 'false' || steps.bundle-budget-scope.outputs.relevant != 'false'",
      ]),
    );
  });

  it("job の全部が降りるのは文書とエージェントの設定だけで、容量の計測は配らないものでも降りる", () => {
    const paths = (id: string): string[] =>
      (step(id, appBuild)?.with?.["ignore"] ?? "").split("\n").filter(Boolean);
    const unread = ["docs/*", "*.md", ".claude/*", ".agents/*", ".cursor/*", ".gemini/*"];

    // テスト、story、public は build が型検査するか成果物へ写すので、全部を降ろす側には置けない。
    expect(paths("scope")).toEqual(unread);
    expect(paths("bundle-budget-scope")).toEqual([
      ...unread,
      "vrt/*",
      ".storybook/*",
      "*.test.ts",
      "*.test.tsx",
      "*.stories.tsx",
    ]);
  });

  it("base の build は、失敗を結論に伝え、ほかの検査の時間を使い切らない", () => {
    const base = step("base-build", appBuild);

    expect(base?.run?.trim().split("\n")).toEqual([
      "pnpm install --frozen-lockfile --ignore-scripts",
      "pnpm build",
    ]);
    expect(base?.["timeout-minutes"]).toBe(6);
    expect(step("bundle-budget", appBuild)?.env).toEqual({
      BASE_BUILD: `\${{ steps.base-build.outcome }}`,
    });
  });

  it("起動の確認は、step の時間の上限より先に自分で諦める", () => {
    const smoke = step("smoke", appBuild);
    const limit = (smoke?.["timeout-minutes"] ?? 0) * 60;

    expect(limit).toBe(300);
    expect(Number(smoke?.env?.["BOOT_SECONDS"])).toBeLessThanOrEqual(limit - 60);
    expect(Number(smoke?.env?.["BOOT_SECONDS"])).toBeGreaterThan(0);
  });

  it("font の配信元が開くのは、この job だけ", () => {
    const open = Object.entries(ci.jobs).filter(([, { steps }]) =>
      steps
        .flatMap((entry) => (entry.with?.["allowed-domains"] ?? "").split("\n"))
        .some((domain) => domain.trim() === "fonts.googleapis.com"),
    );

    expect(open.map(([id]) => id)).toEqual(["app-build"]);
  });
});

type Outcome = { readonly status: number | null; readonly calls: readonly string[] };

type Stage = {
  readonly from?: Job;
  /** `git` が出す文字列。 */
  readonly printed?: string;
  readonly env?: Readonly<Record<string, string>>;
};

/** step の命令を、道具を代役に替えて、GitHub の runner と同じ shell の設定で走らせる。 */
function runStep(
  id: string,
  failing: string,
  { from = staticJob, printed = "", env = {} }: Stage = {},
): Outcome {
  const room = mkdtempSync(join(tmpdir(), "ci-static-"));
  onTestFinished(() => rmSync(room, { recursive: true, force: true }));

  for (const tool of ["make", "pnpm", "git"]) {
    const path = join(room, tool);
    const line = `"${tool} $*"`;
    writeFileSync(
      path,
      `#!/bin/bash\necho ${line} >> "$CALLS"\ncase ${line} in $FAILING) exit 1;; esac\n[ "${tool}" != git ] || printf %s "$PRINTED"\n`,
    );
    chmodSync(path, 0o755);
  }

  const calls = join(room, "calls");
  writeFileSync(calls, "");
  const script = join(room, "step.sh");
  writeFileSync(script, step(id, from)?.run ?? "");
  const { status } = spawnSync("bash", ["--noprofile", "--norc", "-eo", "pipefail", script], {
    cwd: room,
    env: {
      NODE_ENV: "test",
      PATH: `${room}:/usr/bin:/bin`,
      LOGS: ".",
      CALLS: calls,
      FAILING: failing,
      PRINTED: printed,
      BASE_REF: "main",
      ALERT_AT: "400",
      ...env,
    },
  });
  return { status, calls: readFileSync(calls, "utf8").split("\n").filter(Boolean) };
}

describe("static の step の結論", () => {
  it.each(checks)("$id は、命令が全部通れば通る", ({ id }) => {
    const { status, calls } = runStep(id, "");

    expect(status).toBe(0);
    expect(calls.length).toBeGreaterThan(0);
  });

  it.each(checks)("$id は、命令のどれか 1 つが失敗すれば落ちる", ({ id }) => {
    for (const call of runStep(id, "").calls) {
      expect({ call, status: runStep(id, call).status }).toEqual({ call, status: 1 });
    }
  });

  it("gen-drift は、生成し直した結果に差分があれば落ちる", () => {
    expect(runStep("gen-drift", "", { printed: " M src/adapters/gen/a.ts" }).status).toBe(1);
  });

  it("gen-drift は、版の確認、生成、差分の確認を、この順で走らせる", () => {
    expect(runStep("gen-drift", "").calls).toEqual([
      "make api-gen-check",
      "make api-gen",
      "git status --porcelain -- src/adapters/gen mocks",
    ]);
  });

  it.each(["lockfile-drift", "actions-lint"])("%s は、途中が失敗しても残りを走らせる", (id) => {
    const { calls } = runStep(id, "");

    expect(calls.length).toBeGreaterThan(1);
    expect(runStep(id, calls[0] ?? "").calls).toEqual(calls);
  });
});

describe("app-build の step の結論", () => {
  const run = (id: string, failing: string, env: Readonly<Record<string, string>> = {}): Outcome =>
    runStep(id, failing, { from: appBuild, env });

  it.each([
    ["build", "pnpm build"],
    ["render-mode", "pnpm render-mode"],
    ["bundle-budget", "pnpm bundle-budget .next"],
  ])("%s は、%s の結論をそのまま伝える", (id, command) => {
    expect(run(id, "")).toEqual({ status: 0, calls: [command] });
    expect(run(id, command).status).toBe(1);
  });

  it.each([
    ["通っていれば、base と比べる", "success", "pnpm bundle-budget .next base/.next"],
    ["落ちていれば、上限だけを見る", "failure", "pnpm bundle-budget .next"],
  ])("容量の計測は、base の build が%s", (_name, outcome, command) => {
    expect(run("bundle-budget", "", { BASE_BUILD: outcome }).calls).toEqual([command]);
  });

  it.each([
    ["両方の判定で届かなければ、対象外と書く", "true", "対象外です"],
    ["そうでなければ、準備の失敗と書く", "false", "準備が失敗した"],
  ])("検査が走らなかったときの本文は、差分が%s", (_name, outOfScope, expected) => {
    const room = mkdtempSync(join(tmpdir(), "ci-app-report-"));
    onTestFinished(() => rmSync(room, { recursive: true, force: true }));
    const writing = appBuild.steps.find(({ env }) => env?.["OUT_OF_SCOPE"] !== undefined);
    const summary = join(room, "summary.md");

    const { status } = spawnSync("bash", ["-eo", "pipefail", "-c", writing?.run ?? "exit 1"], {
      env: {
        NODE_ENV: "test",
        PATH: "/usr/bin:/bin",
        LOGS: room,
        OUT_OF_SCOPE: outOfScope,
        GITHUB_STEP_SUMMARY: summary,
      },
    });

    expect(writing?.if).toBe(`\${{ !cancelled() && steps.deps.outcome != 'success' }}`);
    expect(writing?.env?.["OUT_OF_SCOPE"]).toBe(
      `\${{ steps.scope.outputs.relevant == 'false' && steps.bundle-budget-scope.outputs.relevant == 'false' }}`,
    );
    expect(status).toBe(0);
    expect(readFileSync(join(room, "report.md"), "utf8")).toContain(expected);
    expect(readFileSync(summary, "utf8")).toContain(expected);
  });
});

type Boot = {
  readonly status: number | null;
  readonly log: string;
  /** server が残した子の pid。無ければ 0。 */
  readonly child: number;
  /** 最後の要求に渡った引数。 */
  readonly request: readonly string[];
};

/** 起動の確認を、server と curl を代役に替えて走らせる。 */
function boot(server: string, curl: string, seconds = 20): Boot {
  const room = mkdtempSync(join(tmpdir(), "ci-smoke-"));
  onTestFinished(() => rmSync(room, { recursive: true, force: true }));

  for (const [tool, body] of [
    ["pnpm", server],
    ["curl", `echo "$*" > "$ROOM/request"\n${curl}`],
    ["sleep", "exit 0"],
  ] as const) {
    writeFileSync(join(room, tool), `#!/bin/bash\n${body}\n`, { mode: 0o755 });
  }

  const { status } = spawnSync(
    "bash",
    ["--noprofile", "--norc", "-eo", "pipefail", "-c", step("smoke", appBuild)?.run ?? "exit 99"],
    {
      cwd: room,
      timeout: 20_000,
      env: {
        NODE_ENV: "test",
        PATH: `${room}:/usr/bin:/bin`,
        LOGS: room,
        ROOM: room,
        BOOT_SECONDS: String(seconds),
      },
    },
  );
  const child = join(room, "child");
  const request = join(room, "request");

  return {
    status,
    log: readFileSync(join(room, "smoke.log"), "utf8"),
    child: existsSync(child) ? Number(readFileSync(child, "utf8")) : 0,
    request: existsSync(request) ? readFileSync(request, "utf8").trim().split(" ") : [],
  };
}

/** 終了の求めを聞かない子を持ったまま、動き続ける server。 */
const SERVING = `trap "" TERM\n/bin/sleep 60 &\necho $! > "$ROOM/child"\nwait`;
const ONCE_UP = `while [ ! -s "$ROOM/child" ]; do :; done`;

/** 動いている処理か。親に回収されるのを待つだけの処理は、終わったものと読む。 */
function isRunning(pid: number): boolean {
  const { stdout } = spawnSync("ps", ["-o", "stat=", "-p", String(pid)], { encoding: "utf8" });

  return /^[^Z]/.test(stdout.trim());
}

describe("app-build の起動の確認", { timeout: 30_000 }, () => {
  it("応答があれば通り、server の子の処理まで止める", async () => {
    const { status, child, request } = boot(SERVING, ONCE_UP);

    expect(status).toBe(0);
    // 失敗の応答と、失敗するページへの転送を、どちらも応答と数えない。
    expect(request).toEqual(expect.arrayContaining(["--fail", "--location"]));
    expect(request.at(-1)).toBe("http://127.0.0.1:3000/");
    expect(child).toBeGreaterThan(0);
    await expect.poll(() => isRunning(child), { timeout: 5000 }).toBe(false);
  });

  it("応答が無いままなら落ち、server の子の処理まで止める", async () => {
    const { status, log, child } = boot(SERVING, `${ONCE_UP}\nexit 22`, 2);

    expect(status).toBe(1);
    expect(log).toContain("the server never answered /");
    expect(child).toBeGreaterThan(0);
    await expect.poll(() => isRunning(child), { timeout: 5000 }).toBe(false);
  });

  it("応答を待つ間の失敗は記録に並べず、諦めたときに最後の 1 行だけを残す", () => {
    const refusing = `echo x >> "$ROOM/tries"
n=$(wc -l < "$ROOM/tries" | tr -d ' ')
printf 'note %s\\nrefused %s\\n' "$n" "$n" >&2
/bin/sleep 0.2
exit 7`;
    const { status, log } = boot(SERVING, `${ONCE_UP}\n${refusing}`, 2);
    const refusals = log.match(/^(?:note|refused) \d+$/gm) ?? [];

    expect(status).toBe(1);
    expect(refusals).toHaveLength(1);
    expect(Number(/^refused (\d+)$/.exec(refusals[0] ?? "")?.[1])).toBeGreaterThan(1);
  });

  it("途中で応答すれば、それまでの失敗を記録に残さない", () => {
    const { status, log } = boot(
      SERVING,
      `${ONCE_UP}\n[ -e "$ROOM/tried" ] && exit 0\ntouch "$ROOM/tried"\necho refused >&2\nexit 7`,
    );

    expect(status).toBe(0);
    expect(log).not.toContain("refused");
  });

  it("諦めるまでの時間は、回数でなく期限で決まる", () => {
    const { status, log, request } = boot(SERVING, "exit 22", 0);

    expect(status).toBe(1);
    expect(log).toContain("the server never answered /");
    expect(request).toEqual([]);
  });

  it("server が先に終われば、応答を待ち続けずに落ちる", () => {
    const { status, log } = boot("echo broken\nexit 1", "/bin/sleep 0.2\nexit 7");

    expect(status).toBe(1);
    expect(log).toContain("broken");
    expect(log).toContain("the server exited before it answered a request");
  });
});

/** 文書とエージェントの設定。どの検査の降りる差分にも含まれる。 */
const UNREAD = ["docs/*", "*.md", ".claude/*", ".agents/*", ".cursor/*", ".gemini/*"];

describe("static の検査が見る物", () => {
  it.each([
    ["tokens-drift", ["pnpm check:tokens"]],
    ["package-version", ["make version-stamp-check"]],
    ["component-classes", ["pnpm check:classes"]],
    ["shadcn-manifest", ["pnpm check:ui --offline"]],
    ["actions-pin", ["make actions-pin-check"]],
    ["images-pin", ["make images-pin-check"]],
    ["deferred-checks", ["pnpm exec tsx scripts/verification/deferred-checks nudge"]],
    ["md-lint", ["pnpm lint:md"]],
    ["dead-code", ["pnpm knip"]],
    ["typecheck", ["pnpm typecheck"]],
    ["lint", ["pnpm lint:ci"]],
    [
      "lockfile-drift",
      [
        "pnpm install --frozen-lockfile --ignore-scripts",
        "git diff --exit-code -- pnpm-lock.yaml pnpm-workspace.yaml",
      ],
    ],
    [
      "actions-lint",
      [
        "make actionlint",
        "make actions-shellcheck",
        "make actions-comment-secret-lint",
        "make actions-mise-pin-lint",
        "make actions-required-check-lint",
        "make actions-zizmor",
        "make shellcheck",
        "make egress-check",
      ],
    ],
  ])("%s は、決めた命令を走らせる", (id, commands) => {
    const { calls } = runStep(id, "");

    expect(calls).toHaveLength(commands.length);
    for (const [index, command] of commands.entries()) expect(calls[index]).toContain(command);
  });

  it("package-version は、PR の base の名前を渡す", () => {
    expect(step("package-version")?.env).toEqual({
      PACKAGE_VERSION_REF: `\${{ github.base_ref }}`,
    });
  });

  it.each([
    ["dead-code", UNREAD],
    ["deferred-checks", UNREAD],
    [
      "gen-drift",
      [
        ...UNREAD,
        "vrt/*",
        "e2e/*",
        ".storybook/*",
        "*.stories.tsx",
        "public/*",
        "tokens/*",
        "*.css",
      ],
    ],
  ])("%s が降りるのは、結論を変えない差分だけ", (id, ignored) => {
    const written = step(`${id}-scope`)?.with?.["ignore"] ?? "";

    expect(written.split("\n").filter(Boolean)).toEqual(ignored);
  });
});

describe.each(PAIRS)("$checking の結果を投稿する $posting", ({ checking, posting, extra }) => {
  const running = job(ci, checking);
  const report = job(ci, posting);
  const place = `${checking}-report`;
  const artifact = `${place}-\${{ github.run_attempt }}`;
  const marker = `<!-- ${checking}-result -->`;
  const post = report.steps.find(({ with: input }) => input?.["marker"] === marker);

  it("書き込みの権限を持つので、base だけを取り出し、決めた action のほかは何も走らせない", () => {
    const uses = report.steps.flatMap(({ uses: action }) => action?.split("@")[0] ?? []);
    const checkout = report.steps.find(({ uses: action }) =>
      action?.startsWith("actions/checkout@"),
    );

    expect(report.needs).toBe(checking);
    expect(report.permissions).toEqual({ contents: "read", "pull-requests": "write" });
    expect(uses).toEqual([
      "bullfrogsec/bullfrog",
      "actions/checkout",
      "actions/download-artifact",
      ...[marker, ...extra].map(() => "./.github/actions/upsert-pr-comment"),
    ]);
    expect(checkout?.with?.["ref"]).toBe(`\${{ github.event.pull_request.base.sha }}`);
  });

  it("命令を走らせる step は、PR の head を読む物と本文の有無を見る物だけで、本文を読まない", () => {
    const commands = report.steps.filter(({ run }) => run !== undefined);

    expect(commands.map(({ id }) => id)).toEqual(
      extra.length === 0 ? ["head"] : ["head", "bodies"],
    );
    expect(commands[0]?.run?.match(/\$\{?\w+/g)?.toSorted()).toEqual(
      [
        "${GITHUB_REPOSITORY",
        "${PR_NUMBER",
        "${current",
        "${HEAD_SHA",
        "$GITHUB_OUTPUT",
      ].toSorted(),
    );
  });

  it("受け取った本文は、取り出した木の外に置き、書式を解釈させない", () => {
    const download = report.steps.find(({ uses }) =>
      uses?.startsWith("actions/download-artifact@"),
    );

    const upload = running.steps.find(
      ({ uses, with: input }) =>
        uses?.startsWith("actions/upload-artifact@") && input?.["name"] === artifact,
    );

    // 投稿は結論ではないので、渡せなくても検査の job を落とさない。
    expect(upload?.["continue-on-error"]).toBe(true);
    expect(download?.with?.["path"]).toBe(`\${{ runner.temp }}/${place}`);
    expect(post?.with?.["body-file"]).toBe(`\${{ runner.temp }}/${place}/report.md`);
    expect(post?.with).not.toHaveProperty("body-sanitized");
    expect(post?.with).not.toHaveProperty("notes-file");
  });

  it("本文は試行ごとの名前で渡し、投稿だけをやり直しても、渡した試行の物を読む", () => {
    const download = report.steps.find(({ uses }) =>
      uses?.startsWith("actions/download-artifact@"),
    );
    const upload = running.steps.find(({ with: input }) => input?.["name"] === artifact);

    expect(running.outputs?.["report"]).toBe(artifact);
    expect(download?.with?.["name"]).toBe(`\${{ needs.${checking}.outputs.report }}`);
    expect(upload?.with?.["retention-days"]).toBe(30);
  });

  it("PR の head が進んでいれば、古い結果を投稿しない", () => {
    const posts = report.steps.filter(({ uses }) => uses === "./.github/actions/upsert-pr-comment");

    expect(posts.map(({ with: input }) => input?.["marker"])).toEqual([marker, ...extra]);
    for (const { if: condition } of posts) {
      expect(condition).toContain("steps.head.outputs.current == 'true'");
    }
    expect(report.steps.find(({ id }) => id === "head")?.env?.["HEAD_SHA"]).toBe(
      `\${{ github.event.pull_request.head.sha }}`,
    );
  });

  it.each([
    ["同じなら、投稿してよいと答える", "abc", "current=true\n"],
    ["進んでいれば、何も答えない", "def", ""],
  ])("PR の head が%s", (_name, current, expected) => {
    const room = mkdtempSync(join(tmpdir(), "ci-report-"));
    onTestFinished(() => rmSync(room, { recursive: true, force: true }));
    const output = join(room, "output");
    writeFileSync(output, "");
    writeFileSync(
      join(room, "gh"),
      `#!/bin/bash\n[ "$*" = "api repos/owner/name/pulls/42 --jq .head.sha" ] || exit 1\necho ${current}\n`,
    );
    chmodSync(join(room, "gh"), 0o755);

    const script = report.steps.find(({ id }) => id === "head")?.run ?? "exit 1";
    const { status } = spawnSync("bash", ["-eo", "pipefail", "-c", script], {
      env: {
        NODE_ENV: "test",
        PATH: `${room}:/usr/bin:/bin`,
        GITHUB_REPOSITORY: "owner/name",
        GITHUB_OUTPUT: output,
        PR_NUMBER: "42",
        HEAD_SHA: "abc",
      },
    });

    expect(status).toBe(0);
    expect(readFileSync(output, "utf8")).toBe(expected);
  });

  it("投稿の要否を決める側と、投稿する側が、同じ job の結論を読む", () => {
    const status = `\${{ job.status }}`;

    expect(step("need", running)?.with?.["checks"]).toContain(`"status": "${status}"`);
    expect(running.outputs?.["status"]).toBe(status);
    expect(post?.with?.["status"]).toBe(`\${{ needs.${checking}.outputs.status }}`);
  });

  it("投稿の要否を決める側と、投稿する側が、同じ marker を使う", () => {
    const asked = step("need", running)?.with?.["checks"];

    expect(post?.with?.["marker"]).toBe(marker);
    expect(asked).toEqual(expect.any(String));
    expect(JSON.parse(String(asked))).toEqual([expect.objectContaining({ marker })]);
  });

  it("投稿するものがあるときだけ起動し、打ち切られた実行、fork、Dependabot では起動しない", () => {
    expect(running.outputs?.["needed"]).toBe(`\${{ steps.need.outputs.needed }}`);
    expect(report.if?.replaceAll(/\s+/g, " ").trim()).toBe(
      [
        `\${{ !cancelled()`,
        `needs.${checking}.outputs.needed != ''`,
        extra.length === 0
          ? `needs.${checking}.outputs.needed != '[]'`
          : `(needs.${checking}.outputs.needed != '[]' || needs.${checking}.outputs.nudge == 'true')`,
        "github.event.pull_request.head.repo.full_name == github.repository",
        "github.event.pull_request.user.login != 'dependabot[bot]' }}",
      ].join(" && "),
    );
  });
});

describe("先送りの検査を勧めるコメント", () => {
  const report = job(ci, "report");
  const post = report.steps.find(
    ({ with: input }) => input?.["marker"] === "<!-- deferred-checks-nudge -->",
  );
  const handing = staticJob.steps.find(({ with: input }) =>
    input?.["name"]?.startsWith("static-report-"),
  );

  it("延期検査の案内を固定の見出しと保護された本文で投稿する", () => {
    expect(staticJob.outputs?.["nudge"]).toBe(`\${{ steps.deferred-checks.outputs.comment }}`);
    expect(step("deferred-checks")?.run).toContain(`"\${LOGS}/deferred-checks.md"`);
    expect(post?.with).toMatchObject({
      title: "## 🔎 先送りにしている検査の案内",
      "body-file": `\${{ runner.temp }}/static-report/deferred-checks.md`,
    });
    expect(post?.with).not.toHaveProperty("body-sanitized");
  });

  it("検査の結果に投稿するものが無くても、本文を渡す", () => {
    expect(handing?.with?.["path"]?.split("\n").filter(Boolean)).toEqual([
      `\${{ env.LOGS }}/report.md`,
      `\${{ env.LOGS }}/deferred-checks.md`,
    ]);
    expect(handing?.if?.replaceAll(/\s+/g, " ")).toBe(
      `\${{ !cancelled() && steps.need.outputs.needed != '' && (steps.need.outputs.needed != '[]' || steps.deferred-checks.outputs.comment == 'true') }}`,
    );
  });

  it.each([
    {
      asked: "両方",
      result: true,
      nudge: true,
      files: ["report.md", "deferred-checks.md"],
      code: 0,
    },
    { asked: "両方", result: true, nudge: true, files: ["deferred-checks.md"], code: 1 },
    { asked: "両方", result: true, nudge: true, files: ["report.md"], code: 1 },
    { asked: "結果だけ", result: true, nudge: false, files: ["report.md"], code: 0 },
    { asked: "勧めだけ", result: false, nudge: true, files: ["deferred-checks.md"], code: 0 },
    { asked: "勧めだけ", result: false, nudge: true, files: ["report.md"], code: 1 },
  ])("投稿するのが$askedで、本文が $files なら、終了コードは $code", (entry) => {
    const room = mkdtempSync(join(tmpdir(), "ci-bodies-"));
    onTestFinished(() => rmSync(room, { recursive: true, force: true }));
    for (const file of entry.files) writeFileSync(join(room, file), "本文\n");

    const { status } = spawnSync(
      "bash",
      ["-eo", "pipefail", "-c", step("bodies", report)?.run ?? "exit 99"],
      {
        env: {
          NODE_ENV: "test",
          PATH: "/usr/bin:/bin",
          BODIES: room,
          RESULT: String(entry.result),
          NUDGE: String(entry.nudge),
        },
      },
    );

    expect(status).toBe(entry.code);
  });

  it("本文の有無は、投稿の step と同じ答えで見て、投稿が落ちても確かめる", () => {
    const { if: condition, env, ...rest } = step("bodies", report) ?? {};

    expect(condition).toBe(`\${{ !cancelled() && steps.head.outputs.current == 'true' }}`);
    expect(env).toEqual({
      BODIES: `\${{ runner.temp }}/static-report`,
      RESULT: `\${{ needs.static.outputs.needed != '[]' }}`,
      NUDGE: `\${{ needs.static.outputs.nudge == 'true' }}`,
    });
    expect(rest).not.toHaveProperty("continue-on-error");
  });

  it("勧めることが無ければ投稿せず、検査の結果とは互いに待たない", () => {
    const result = report.steps.find(
      ({ with: input }) => input?.["marker"] === "<!-- static-result -->",
    );

    expect(post?.if).toBe(
      `\${{ !cancelled() && steps.head.outputs.current == 'true' && needs.static.outputs.nudge == 'true' }}`,
    );
    expect(result?.if).toBe(
      "steps.head.outputs.current == 'true' && needs.static.outputs.needed != '[]'",
    );
  });
});

/** 前段が通ってから起動する検査。別のファイルを呼ぶ job の全部。 */
const heavy = Object.entries(ci.jobs).filter(([, { uses }]) => uses !== undefined);
const heavyReport = job(ci, "heavy-report");
/** `static` が、差分が届くかを答える検査。 */
const SCOPED = ["test", "vrt", "e2e", "dast"];
/** 結果を PR に投稿しない検査。 */
const SILENT = ["purge-verify"];

const calledBy = ({ uses }: Job): Workflow =>
  read((uses ?? "").replace("./.github/workflows/", "").replace(".yaml", ""));

/** 直前の commit から結果を引き継げる検査。 */
const INHERITABLE = new Set(INHERITED.map(({ id }) => id));

/** 引き継ぎの答えを見る部分を除いた、起動の条件。 */
function conditionOf(id: string, { if: condition = "" }: Job): string {
  if (!INHERITABLE.has(id)) return condition;
  const [, rest] =
    /^\$\{\{ !cancelled\(\) && (.+) && \(needs\.inherit\.result .+\) \}\}$/.exec(condition) ?? [];
  if (rest === undefined) throw new Error(`読めない条件です: ${condition}`);

  return rest;
}

type State = { readonly result: string; readonly answer: string };

/** `==`、`!=` と `&&` だけでできた条件を、`static` の結論と答えで評価する。 */
function starts(condition: string, { result, answer }: State): boolean {
  return condition.split(" && ").every((term) => {
    const [, subject, operator, expected] = /^(\S+) ([!=]=) '([^']*)'$/.exec(term) ?? [];
    if (subject === undefined) throw new Error(`読めない条件です: ${term}`);
    const actual = subject === "needs.static.result" ? result : answer;

    return (actual === expected) === (operator === "==");
  });
}

describe("前段の後に起動する検査", () => {
  it("test、vrt、e2e、dast のほかにもあり、static と、引き継げるなら inherit だけを待つ", () => {
    expect(heavy.map(([id]) => id)).toEqual(expect.arrayContaining(SCOPED));
    for (const [id, body] of heavy) {
      const awaited = INHERITABLE.has(id) ? ["static", "inherit"] : ["static"];

      expect([id, [body.needs].flat()]).toEqual([id, awaited]);
    }
  });

  it.each(heavy)(
    "%s は、static が通り、届かないとはっきり答えていないときだけ起動する",
    (id, body) => {
      const scoped = SCOPED.includes(id);

      const condition = conditionOf(id, body);

      if (scoped) expect(condition).toContain(`needs.static.outputs.${id} `);
      for (const answer of ["true", "", "false"]) {
        const expected = !(scoped && answer === "false");
        expect([answer, starts(condition, { result: "success", answer })]).toEqual([
          answer,
          expected,
        ]);
        for (const result of ["failure", "cancelled", "skipped"]) {
          expect([result, answer, starts(condition, { result, answer })]).toEqual([
            result,
            answer,
            false,
          ]);
        }
      }
    },
  );

  it.each(SCOPED)("%s が届くかの答えは、同じ名前の出力で渡す", (id) => {
    const asked = id === "dast" ? "dast-scope" : "heavy-scope";

    expect(staticJob.outputs?.[id]).toBe(`\${{ steps.${asked}.outputs.relevant }}`);
  });

  it("届かないと答える差分は、文書とエージェントの設定だけで、dast では配信しないものも含む", () => {
    const paths = (id: string): string[] =>
      (step(id)?.with?.["ignore"] ?? "").split("\n").filter(Boolean);
    const unread = ["docs/*", "*.md", ".claude/*", ".agents/*", ".cursor/*", ".gemini/*"];

    expect(paths("heavy-scope")).toEqual(unread);
    expect(paths("dast-scope")).toEqual([
      ...unread,
      "vrt/*",
      "e2e/*",
      ".storybook/*",
      "docs-viewer/*",
      "tokens/*",
      "*.css",
      "*.stories.tsx",
      "*.test.ts",
      "*.test.tsx",
    ]);
    for (const id of ["heavy-scope", "dast-scope"]) {
      expect(step(id)?.uses).toBe("./.github/actions/diff-scope");
      expect(step(id)?.with?.["base-ref"]).toBe(`\${{ github.base_ref }}`);
      expect(step(id)?.with).not.toHaveProperty("only");
      expect(step(id)?.if).toBeUndefined();
      expect(step(id)?.["continue-on-error"]).toBeUndefined();
    }
  });

  it("届くかは、PR のコードが動く前に決める", () => {
    const first = staticJob.steps.findIndex(({ id }) => id === "heavy-scope");
    const before = staticJob.steps.slice(0, first);

    expect(first).toBeGreaterThan(0);
    expect(
      before.every(({ uses }) => /^(bullfrogsec\/bullfrog|actions\/checkout)@/.test(uses ?? "")),
    ).toBe(true);
    expect(staticJob.steps[first + 1]?.id).toBe("dast-scope");
  });

  it.each([
    ["true", { vrt: true, e2e: true }],
    ["", { vrt: true, e2e: true }],
    ["false", { vrt: false, e2e: false }],
  ])("撮り直しに渡す予定は、答えが「%s」のとき、起動の有無と一致する", (answer, expected) => {
    const room = mkdtempSync(join(tmpdir(), "ci-plan-"));
    onTestFinished(() => rmSync(room, { recursive: true, force: true }));
    const writing = staticJob.steps.find(({ run }) => run?.includes("heavy-plan.json"));
    const handing = staticJob.steps.find(({ with: input }) => input?.["name"] === "heavy-plan");
    const starting = (id: string): string =>
      String(starts(job(ci, id).if ?? "", { result: "success", answer }));

    const { status } = spawnSync("bash", ["-eo", "pipefail", "-c", writing?.run ?? "exit 1"], {
      env: {
        NODE_ENV: "test",
        PATH: "/usr/bin:/bin",
        RUNNER_TEMP: room,
        VRT: starting("vrt"),
        E2E: starting("e2e"),
      },
    });

    expect(status).toBe(0);
    expect(JSON.parse(readFileSync(join(room, "heavy-plan.json"), "utf8"))).toEqual(expected);
    for (const name of ["VRT", "E2E"]) {
      expect(writing?.env?.[name]).toBe(`\${{ steps.heavy-scope.outputs.relevant != 'false' }}`);
    }
    expect(handing?.with?.["path"]).toBe(`\${{ runner.temp }}/heavy-plan.json`);
    expect(handing?.["continue-on-error"]).toBeUndefined();
  });
});

/** 権限の強さ。 */
const STRENGTH = ["none", "read", "write"];

/** 呼ばれる側の job の全部が求める権限を、いちばん強いものへまとめる。 */
function permissionsOf(workflow: Workflow): Readonly<Record<string, string>> {
  const asked = Object.values(workflow.jobs).flatMap((body) =>
    body.uses === undefined
      ? [body.permissions ?? workflow.permissions ?? {}]
      : [body.permissions ?? {}, permissionsOf(calledBy(body))],
  );
  const strongest: Record<string, string> = {};
  for (const [scope, access] of asked.flatMap((entry) => Object.entries(entry))) {
    const known = STRENGTH.indexOf(strongest[scope] ?? "none");
    strongest[scope] = STRENGTH[Math.max(known, STRENGTH.indexOf(access))] ?? "none";
  }

  return strongest;
}

/** 呼ばれる側が読むのに、`ci.yaml` が渡さない secret と、その理由。 */
const WITHHELD: Readonly<Record<string, string>> = {
  SLACK_WEBHOOK_URL: "定期実行の失敗の知らせだけで使う",
};

/** matrix の値ごとに、成果物の名前を展開する。1 つの値だけで動く step は、その値の分だけを数える。 */
function artifactsOf({ steps, strategy }: Job): string[] {
  const axes = Object.entries(strategy?.matrix ?? {});

  return steps
    .filter(({ uses }) => uses?.startsWith("actions/upload-artifact@"))
    .flatMap(({ if: condition = "", with: input }) =>
      axes.reduce<string[]>(
        (names, [axis, values]) => {
          const only = new RegExp(`matrix\\.${axis} == (\\w+)`).exec(condition)?.[1];
          const running = values.filter((value) => only === undefined || String(value) === only);

          return names.flatMap((name) =>
            running.map((value) => name.replace(`\${{ matrix.${axis} }}`, String(value))),
          );
        },
        [input?.["name"] ?? "artifact"],
      ),
    );
}

describe("Scripts Check の対象指定", () => {
  it.each([
    { directory: "", file: "", expected: ["make", "scripts-test"] },
    { directory: "scripts/", file: "", expected: ["make", "scripts-test"] },
    { directory: "scripts/verification/", file: "", expected: ["pnpm", "scripts/verification/"] },
    {
      directory: "",
      file: "scripts/verification/gates/e2e-comment.gate.test.ts",
      expected: ["pnpm", "scripts/verification/gates/e2e-comment.gate.test.ts"],
    },
    { directory: "scripts/verification", file: "scripts/doc-links.gate.test.ts", expected: [] },
    { directory: "scripts/../src", file: "", expected: [] },
    { directory: "", file: "scripts/README.md", expected: [] },
    { directory: "", file: "scripts/missing.test.ts", expected: [] },
  ])("directory=$directory file=$file", ({ directory, file, expected }) => {
    const filter = step("run-tests", job(read("scripts-check"), "scripts-check"));
    const run = filter?.run;
    if (run === undefined) throw new Error("scripts-check の実行 step がありません");

    const fakeCommands = [
      'make() { printf "make\\n%s\\n" "$1"; }',
      `pnpm() { printf "pnpm\\n%s\\n" "\${!#}"; }`,
    ].join("\n");
    const result = spawnSync("bash", ["-e", "-c", `${fakeCommands}\n${run}`], {
      cwd: process.cwd(),
      encoding: "utf8",
      env: { ...process.env, TEST_DIRECTORY: directory, TEST_FILE: file },
    });

    expect(result.status).toBe(expected.length === 0 ? 1 : 0);
    if (expected.length > 0) {
      expect(
        result.stdout
          .trim()
          .split("\n")
          .map((line) => line.replace(`${process.cwd()}/`, "")),
      ).toEqual(expected);
    }
  });
});

describe("呼ばれる側の workflow", () => {
  it.each(SCOPED)("%s は、呼ばれたら、検査の step を必ず起動する", (id) => {
    const called = calledBy(job(ci, id));
    const { jobs } = id === "e2e" ? calledBy(job(called, "suites")) : called;
    const checking = Object.values(jobs).flatMap((body) =>
      body.steps.filter((entry) => entry.id === id).map((entry) => ({ body, entry })),
    );
    const answering = id === "dast" ? "steps.server.outputs.up == 'true'" : undefined;

    expect(checking.length).toBeGreaterThan(0);
    for (const { body, entry } of checking) {
      expect(entry.if).toBe(answering);
      expect(body.if ?? "always()").toMatch(/^(always|!cancelled)\(\)$/);
    }
  });

  it.each(heavy)("%s へは、呼ばれる側が求める権限を、過不足なく渡す", (_id, body) => {
    expect(body.permissions).toEqual(permissionsOf(calledBy(body)));
  });

  it.each(heavy)("%s へは、受け取ると宣言された secret だけを、同じ名前で渡す", (_id, body) => {
    const called = calledBy(body);
    const declared = Object.keys(
      (called.on as { workflow_call?: { secrets?: object } | null }).workflow_call?.secrets ?? {},
    );
    const used = [...JSON.stringify(called.jobs).matchAll(/secrets\.(\w+)/g)].flatMap(([, name]) =>
      name === undefined || name === "GITHUB_TOKEN" ? [] : [name],
    );

    expect(new Set(used)).toEqual(new Set(declared));
    expect(body.secrets ?? {}).toEqual(
      Object.fromEntries(
        declared
          .filter((name) => !(name in WITHHELD))
          .map((name) => [name, `\${{ secrets.${name} }}`]),
      ),
    );
  });

  it("test は、集約が落ちても、shard だけが落ちても、赤で終わる", () => {
    const failing = calledBy(job(ci, "test")).jobs["test"]?.steps.at(-1);

    expect(failing?.run).toBe("exit 1");
    expect(failing?.if).toBe(
      "always() && (steps.test.outputs.status != 'success' || needs.test-shard.result != 'success')",
    );
  });

  it.each([
    ["shard が落ちれば、比較を省いていても失敗", "failure", ["skip"], "failure", "FAIL"],
    ["比べる前に shard が落ちても、失敗", "failure", ["", "run"], "failure", "FAIL"],
    [
      "全部の shard が比べれば、違いが無いと書いて成功",
      "success",
      ["run", "run"],
      "success",
      "no visual change",
    ],
    [
      "全部の shard が省けば、省いたと書いて成功",
      "success",
      ["skip", "skip"],
      "success",
      "skipped",
    ],
    [
      "1 つでも比べていれば、違いが無いと書いて成功",
      "success",
      ["run", "skip"],
      "success",
      "no visual change",
    ],
    [
      "後の shard だけが比べていても、違いが無いと書いて成功",
      "success",
      ["skip", "run"],
      "success",
      "no visual change",
    ],
  ])("vrt は、%sにする", (_name, shards, gates, status, title) => {
    const room = mkdtempSync(join(tmpdir(), "ci-vrt-"));
    onTestFinished(() => rmSync(room, { recursive: true, force: true }));
    const collecting = job(calledBy(job(ci, "vrt")), "vrt");
    const deciding = step("verdict", collecting);
    const output = join(room, "output");
    for (const kind of ["gates", "logs"]) {
      mkdirSync(join(room, "tmp/vrt", kind), { recursive: true });
    }
    for (const [index, gate] of gates.entries()) {
      writeFileSync(join(room, `tmp/vrt/gates/shard-${index + 1}`), `${gate}\n`);
      writeFileSync(join(room, `tmp/vrt/logs/shard-${index + 1}.log`), `${index + 1} 台目\n`);
    }

    const ended = spawnSync(
      "bash",
      ["-c", (deciding?.run ?? "exit 1").replaceAll("/tmp/vrt-comment", join(room, "comment"))],
      {
        cwd: room,
        env: {
          NODE_ENV: "test",
          PATH: "/usr/bin:/bin",
          SHARDS: shards,
          GITHUB_OUTPUT: output,
        },
      },
    );

    expect(ended.status).toBe(0);
    expect(readFileSync(output, "utf8")).toContain(`status=${status}\n`);
    expect(readFileSync(output, "utf8")).toMatch(new RegExp(`title=.*${title}`));
    expect(readFileSync(join(room, "comment/vrt.log"), "utf8")).toBe(
      gates.map((_gate, index) => `${index + 1} 台目\n`).join(""),
    );
    expect(collecting.steps.at(-1)).toMatchObject({
      if: "steps.verdict.outputs.status == 'failure'",
      run: "exit 1",
    });
    expect(collecting.steps.at(-1)).not.toHaveProperty("continue-on-error");
    expect(collecting).not.toHaveProperty("continue-on-error");
  });

  it.each([
    ["vrt-gate: skip", 0, "gate=skip\nstatus=success\n"],
    ["vrt-gate: run", 0, "gate=run\ncompared=true\nstatus=success\n"],
    ["vrt-gate: run", 1, "gate=run\ncompared=true\nstatus=failure\n"],
    ["判定の無いログ", 0, "gate=run\nstatus=success\n"],
    ["vrt-gate: run\nvrt-gate: run", 0, "gate=run\nstatus=success\n"],
    ["vrt-gate: run\nvrt-gate: skip", 0, "gate=skip\nstatus=success\n"],
    ["vrt-gate: skip\nvrt-gate: run", 0, "gate=skip\nstatus=success\n"],
    ["前 vrt-gate: run", 0, "gate=run\nstatus=success\n"],
    ["vrt-gate: run 後", 0, "gate=run\nstatus=success\n"],
  ])("vrt の台は、「%s」と書いて %i で終わった比較を、判定と結論にする", (line, code, written) => {
    const room = mkdtempSync(join(tmpdir(), "ci-vrt-compare-"));
    onTestFinished(() => rmSync(room, { recursive: true, force: true }));
    const comparing = step("vrt", job(calledBy(job(ci, "vrt")), "vrt-shard"));
    writeFileSync(join(room, "make"), `#!/bin/sh\necho '準備'\necho '${line}'\nexit ${code}\n`, {
      mode: 0o755,
    });

    const ended = spawnSync(
      "bash",
      ["-c", (comparing?.run ?? "exit 1").replaceAll("/tmp/vrt-full.log", join(room, "full.log"))],
      {
        cwd: room,
        env: {
          NODE_ENV: "test",
          PATH: `${room}:/usr/bin:/bin`,
          SHARD: "2",
          SHARDS: "4",
          GITHUB_OUTPUT: join(room, "output"),
        },
      },
    );

    expect(ended.status).toBe(0);
    expect(readFileSync(join(room, "output"), "utf8")).toBe(written);
  });

  it.each([
    { title: "保存できなければ", name: "tee" },
    { title: "最後まで読めなければ", name: "grep" },
  ])("vrt の台は、ログを$title、比べたと書かない", ({ name }) => {
    const room = mkdtempSync(join(tmpdir(), "ci-vrt-log-"));
    onTestFinished(() => rmSync(room, { recursive: true, force: true }));
    const comparing = step("vrt", job(calledBy(job(ci, "vrt")), "vrt-shard"));
    const mode = { mode: 0o755 };
    writeFileSync(join(room, "make"), "#!/bin/sh\necho 'vrt-gate: run'\n", mode);
    writeFileSync(join(room, name), `#!/bin/sh\nPATH=/usr/bin:/bin\n${name} "$@"\nexit 1\n`, mode);

    const ended = spawnSync(
      "bash",
      ["-c", (comparing?.run ?? "exit 1").replaceAll("/tmp/vrt-full.log", join(room, "full.log"))],
      {
        cwd: room,
        env: {
          NODE_ENV: "test",
          PATH: `${room}:/usr/bin:/bin`,
          SHARD: "2",
          SHARDS: "4",
          GITHUB_OUTPUT: join(room, "output"),
        },
      },
    );

    expect(ended.status).toBe(0);
    expect(readFileSync(join(room, "full.log"), "utf8")).toBe("vrt-gate: run\n");
    expect(readFileSync(join(room, "output"), "utf8")).toBe("gate=run\nstatus=success\n");
  });

  it.each<{
    status: string;
    gate: string;
    written: readonly string[];
    handed: readonly string[];
  }>([
    {
      status: "failure",
      gate: "run",
      written: ["blob-report/report-2.zip", "tmp/vrt/results/story/diff.png"],
      handed: ["blob/report-2.zip", "gates/shard-2", "logs/shard-2.log", "results/story/diff.png"],
    },
    {
      status: "success",
      gate: "skip",
      written: ["blob-report/report-2.zip", "tmp/vrt/results/story/diff.png"],
      handed: ["blob/report-2.zip", "gates/shard-2", "logs/shard-2.log"],
    },
    { status: "", gate: "", written: [], handed: ["gates/shard-2", "logs/shard-2.log"] },
  ])("vrt の台は、結論が「$status」なら $handed を渡す", ({ status, gate, written, handed }) => {
    const room = mkdtempSync(join(tmpdir(), "ci-vrt-shard-"));
    onTestFinished(() => rmSync(room, { recursive: true, force: true }));
    const gathering = step("gather", job(calledBy(job(ci, "vrt")), "vrt-shard"));
    for (const path of written) {
      mkdirSync(dirname(join(room, path)), { recursive: true });
      writeFileSync(join(room, path), path);
    }
    if (written.length > 0) writeFileSync(join(room, "full.log"), "最後の行\n");

    const ended = spawnSync(
      "bash",
      ["-c", (gathering?.run ?? "exit 1").replaceAll("/tmp/vrt-full.log", join(room, "full.log"))],
      {
        cwd: room,
        env: {
          NODE_ENV: "test",
          PATH: "/usr/bin:/bin",
          SHARD: "2",
          STATUS: status,
          GATE: gate,
          HANDOVER: join(room, "handover"),
        },
      },
    );
    const files = readdirSync(join(room, "handover"), { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => relative(join(room, "handover"), join(entry.parentPath, entry.name)));

    expect(ended.status).toBe(0);
    expect(files.toSorted()).toEqual(handed);
    for (const [from, to] of [
      ["blob-report/", "blob/"],
      ["tmp/vrt/results/", "results/"],
    ] as const) {
      for (const file of files.filter((name) => name.startsWith(to))) {
        expect(readFileSync(join(room, "handover", file), "utf8")).toBe(file.replace(to, from));
      }
    }
    expect(readFileSync(join(room, "handover/logs/shard-2.log"), "utf8")).toBe(
      written.length > 0 ? "最後の行\n" : "",
    );
    expect(readFileSync(join(room, "handover/gates/shard-2"), "utf8")).toBe(`${gate}\n`);
  });

  it("vrt の台は、通っても落ちても 1 つの成果物で渡し、集める job はそれを読む場所へ戻す", () => {
    const vrt = calledBy(job(ci, "vrt"));
    const shard = job(vrt, "vrt-shard");
    const uploads = shard.steps.filter(({ uses }) => uses?.startsWith("actions/upload-artifact@"));
    const collected = job(vrt, "vrt").steps.filter(({ with: given }) => given?.["pattern"]);

    expect(uploads.map(({ with: given }) => given?.["name"])).toEqual([
      `vrt-shard-\${{ matrix.shard }}`,
      "vrt-verified",
    ]);
    expect(uploads.at(-1)?.with?.["retention-days"]).toBe(30);
    expect(step("gather", shard)).toMatchObject({
      if: "always()",
      env: {
        SHARD: `\${{ matrix.shard }}`,
        STATUS: `\${{ steps.vrt.outputs.status }}`,
        GATE: `\${{ steps.vrt.outputs.gate }}`,
        HANDOVER: `\${{ runner.temp }}/vrt-shard`,
      },
    });
    expect(uploads[0]).toMatchObject({
      if: "always()",
      with: { path: `\${{ runner.temp }}/vrt-shard/`, "if-no-files-found": "error" },
    });
    expect(collected.map(({ with: given }) => given)).toEqual([
      { pattern: "vrt-shard-*", path: "tmp/vrt", "merge-multiple": true },
    ]);
  });

  it("vrt は、報告を作れなくても、コメントの本文を渡してから赤で終わる", () => {
    const { steps } = job(calledBy(job(ci, "vrt")), "vrt");
    const report = steps.find(({ with: given }) => given?.["name"] === "vrt-report");
    const handing = steps.findIndex(({ id }) => id === "handover");

    expect(report?.with).toMatchObject({
      path: "tmp/vrt/report.json",
      "if-no-files-found": "warn",
    });
    expect(steps[handing]?.if).toBe("github.event_name == 'pull_request'");
    expect(handing).toBeGreaterThan(steps.findIndex((entry) => entry === report));
    expect(handing).toBeLessThan(steps.length - 1);
    expect(steps.at(-1)?.run).toBe("exit 1");
  });

  it("どれも pull_request では起動せず、呼ばれて走る", () => {
    for (const [id, body] of heavy) {
      const events = Object.keys(calledBy(body).on as object);

      expect([id, events.includes("workflow_call"), events.includes("pull_request")]).toEqual([
        id,
        true,
        false,
      ]);
    }
  });

  it("互いにも、呼ぶ側とも違う group を持ち、呼ぶ側の実行を取り消さない", () => {
    const groups = heavy.map(([, body]) => calledBy(body).concurrency?.group);

    const daily = `\${{ github.event_name == 'schedule' && '-daily' || '' }}`;

    expect(groups).toEqual(
      heavy.map(([id]) => `${id}${id === "e2e" ? daily : ""}-\${{ github.ref }}`),
    );
  });

  it("1 つの実行の中で、成果物の名前が重ならない", () => {
    const e2eSuite = calledBy(job(calledBy(job(ci, "e2e")), "suites"));
    const jobs = [ci, ...heavy.map(([, body]) => calledBy(body)), e2eSuite].flatMap(
      ({ jobs: own }) => Object.values(own),
    );
    const names = jobs.flatMap(artifactsOf);

    expect(names.length).toBeGreaterThan(heavy.length);
    expect(names.toSorted()).toEqual([...new Set(names)].toSorted());
  });

  it("まとめて受け取る指定は、ほかの検査の成果物を拾わない", () => {
    const owners = [
      ["ci", ci] as const,
      ...heavy.map(([id, body]) => [id, calledBy(body)] as const),
      ["e2e", calledBy(job(calledBy(job(ci, "e2e")), "suites"))] as const,
    ];
    const uploads = owners.flatMap(([owner, { jobs }]) =>
      Object.values(jobs).flatMap((body) => artifactsOf(body).map((name) => ({ owner, name }))),
    );
    const patterns = owners.flatMap(([owner, { jobs }]) =>
      Object.values(jobs).flatMap(({ steps }) =>
        steps.flatMap(({ with: input }) => {
          const pattern = input?.["pattern"];
          return pattern === undefined ? [] : [{ owner, prefix: pattern.replace(/\*$/, "") }];
        }),
      ),
    );

    expect(patterns.length).toBeGreaterThan(0);
    for (const { owner, prefix } of patterns) {
      const taken = uploads.filter(({ name }) => name.startsWith(prefix));

      expect(new Set(taken.map((upload) => upload.owner))).toEqual(new Set([owner]));
    }
  });
});

describe("呼ばれた SonarQube Cloud", { skip: !("sonarcloud" in ci.jobs) }, () => {
  const called = "sonarcloud" in ci.jobs ? calledBy(job(ci, "sonarcloud")) : ci;

  it("品質ゲートが赤でも、要約が無くても、SARIF があれば送り、要約が無ければ本文の名前は渡さない", () => {
    const scanning = job(called, "sonarcloud");
    const sending = job(called, "sonarcloud-report");

    expect(sending.if).toBe(`\${{ !cancelled() && needs.sonarcloud.outputs.sarif != '' }}`);
    expect(scanning.outputs?.["sarif"]).toBe(
      `\${{ steps.upload.outcome == 'success' && format('sonarcloud-{0}', github.run_attempt) || '' }}`,
    );
    expect(scanning.outputs?.["report"]).toBe(
      `\${{ steps.upload.outcome == 'success' && steps.summarize.outcome == 'success' && format('sonarcloud-{0}', github.run_attempt) || '' }}`,
    );
    expect(step("upload", scanning)?.if).toBe(
      `\${{ always() && (success() || hashFiles('sonarcloud.sarif') != '') }}`,
    );
  });

  it("結果を GitHub へ渡す step は、どれも失敗を許さず、受け取る側は条件を付けずに動く", () => {
    const sending = job(called, "sonarcloud-report");
    const using = (action: string): Step | undefined =>
      sending.steps.find(({ uses }) => uses?.startsWith(`${action}@`));
    const handing = step("upload", job(called, "sonarcloud"));
    const taking = using("actions/download-artifact");
    const delivering = using("github/codeql-action/upload-sarif");

    expect(handing?.uses).toMatch(/^actions\/upload-artifact@/);
    for (const entry of [handing, taking, delivering]) {
      expect(entry).toBeDefined();
      expect(entry).not.toHaveProperty("continue-on-error");
    }
    expect(taking).not.toHaveProperty("if");
    expect(delivering).not.toHaveProperty("if");
    expect(sending).not.toHaveProperty("continue-on-error");
  });

  it("品質ゲートは、報告を渡せなくても、判定が空でも確かめる", () => {
    const enforcing = job(called, "sonarcloud").steps.at(-1);

    expect(enforcing?.env?.["GATE_STATUS"]).toBe(`\${{ steps.gate.outputs.status }}`);
    expect(enforcing?.if).toBe(`\${{ !cancelled() && steps.gate.outcome == 'success' }}`);
  });

  it.each([
    ["OK", 0],
    ["ERROR", 1],
    ["NONE", 1],
    ["", 1],
  ])("品質ゲートの判定が「%s」なら、終了コードは %i", (status, expected) => {
    const enforcing = job(called, "sonarcloud").steps.at(-1);
    const { status: code } = spawnSync(
      "bash",
      ["--noprofile", "--norc", "-eo", "pipefail", "-c", enforcing?.run ?? "exit 99"],
      {
        env: { NODE_ENV: "test", PATH: "/usr/bin:/bin", GATE_STATUS: status, DASHBOARD_URL: "" },
      },
    );

    expect(code).toBe(expected);
  });

  it("所見は、走査した PR か branch を指して取り、どちらでもない tag は走査の前に断る", () => {
    const { steps } = job(called, "sonarcloud");
    const fetching = steps.find(({ run }) => run?.endsWith("scripts/sonarcloud issues"));
    const refusing = steps.findIndex(
      ({ if: condition }) => condition === "github.ref_type == 'tag'",
    );
    const scanning = steps.findIndex(({ uses }) =>
      uses?.startsWith("SonarSource/sonarqube-scan-action@"),
    );

    expect(fetching?.env?.["PR_NUMBER"]).toBe(`\${{ github.event.pull_request.number }}`);
    expect(fetching?.env?.["BRANCH"]).toBe(`\${{ github.ref_name }}`);
    expect(steps[refusing]?.run).toMatch(/\nexit 1\n$/);
    expect(refusing).toBeLessThan(scanning);
  });

  it("走査は token があるときだけ動き、報告は走査を待つ", () => {
    expect(job(called, "sonarcloud").if).toBe(
      `\${{ needs.preflight.outputs.configured == 'true' }}`,
    );
    expect(job(called, "sonarcloud").needs).toBe("preflight");
    expect(job(called, "sonarcloud-report").needs).toBe("sonarcloud");
  });

  it("未設定の案内だけをそのまま載せ、走査の結果は囲んで載せる", () => {
    const posting = heavyReport.steps.find(
      ({ with: input }) => input?.["marker"] === "<!-- sonarcloud-result -->",
    );
    const unconfigured = "needs.sonarcloud.outputs.status == 'unconfigured'";

    expect(job(called, "preflight").outputs?.["status"]).toBe("unconfigured");
    expect(job(called, "sonarcloud").outputs?.["status"]).not.toContain("unconfigured");
    expect(posting?.with?.["body-sanitized"]).toBe(`\${{ ${unconfigured} }}`);
  });
});

describe("検査の結果を投稿する heavy-report", () => {
  const posted = heavy.map(([id]) => id).filter((id) => !SILENT.includes(id));
  const taking = (id: string): Step | undefined => step(id, heavyReport);
  const posting = (id: string): Step | undefined =>
    heavyReport.steps.find(({ with: input }) => input?.["marker"] === `<!-- ${id}-result -->`);

  it("書き込みの権限を持つので、base だけを取り出し、決めた action のほかは使わない", () => {
    const uses = heavyReport.steps.flatMap(({ uses: action }) => action?.split("@")[0] ?? []);
    const checkout = heavyReport.steps.find(({ uses: action }) =>
      action?.startsWith("actions/checkout@"),
    );

    expect(heavyReport.permissions).toEqual({ contents: "read", "pull-requests": "write" });
    expect(new Set(uses)).toEqual(
      new Set([
        "bullfrogsec/bullfrog",
        "actions/checkout",
        "actions/download-artifact",
        "./.github/actions/upsert-pr-comment",
      ]),
    );
    expect(checkout?.with?.["ref"]).toBe(`\${{ github.event.pull_request.base.sha }}`);
  });

  it("結果を投稿する検査の全部を待ち、static が通ったときだけ、fork と Dependabot のほかで走る", () => {
    expect(heavyReport.needs).toEqual(["static", ...posted]);
    expect(heavyReport.if?.replaceAll(/\s+/g, " ").trim()).toBe(
      [
        `\${{ !cancelled()`,
        "needs.static.result == 'success'",
        "github.event.pull_request.head.repo.full_name == github.repository",
        "github.event.pull_request.user.login != 'dependabot[bot]' }}",
      ].join(" && "),
    );
  });

  it("PR の head を読む step は、ほかの投稿の job と同じ", () => {
    expect(step("head", heavyReport)).toEqual(step("head", job(ci, "report")));
  });

  it.each(posted)("%s の本文は、名前を渡されたものだけを受け取り、ほかの検査を待たない", (id) => {
    const report = `needs.${id}.outputs.report`;

    expect(taking(id)?.if).toBe(
      `\${{ !cancelled() && steps.head.outputs.current == 'true' && ${report} != '' }}`,
    );
    expect(taking(id)?.with).toEqual({
      name: `\${{ ${report} }}`,
      path: `\${{ runner.temp }}/heavy/${id}`,
    });
    expect(taking(id)?.["continue-on-error"]).toBeUndefined();
    expect(posting(id)?.with?.["body-file"]).toMatch(
      new RegExp(`^\\$\\{\\{ runner\\.temp \\}\\}/heavy/${id}/[\\w.-]+$`),
    );
  });

  it.each(posted)("%s の結果は、受け取れたときと、届かないと答えたときだけ投稿する", (id) => {
    const outOfScope = `needs.static.outputs.${id} == 'false'`;
    const taken = `steps.${id}.outcome == 'success'`;

    expect(posting(id)?.if).toBe(
      SCOPED.includes(id)
        ? `\${{ !cancelled() && (${taken} || steps.head.outputs.current == 'true' && ${outOfScope}) }}`
        : `\${{ !cancelled() && ${taken} }}`,
    );
    expect(posting(id)?.with?.["status"]).toBe(
      SCOPED.includes(id)
        ? `\${{ ${outOfScope} && 'success' || needs.${id}.outputs.status }}`
        : `\${{ needs.${id}.outputs.status }}`,
    );
  });

  it.each(posted)("%s の成果物の名前は、作った job が試行の番号を付けて渡す", (id) => {
    const called = calledBy(job(ci, id));
    const declared = (
      called.on as { workflow_call: { outputs: Record<string, { readonly value: string }> } }
    ).workflow_call.outputs;
    const makers = [...(declared["report"]?.value ?? "").matchAll(/jobs\.([\w-]+)\.outputs/g)];

    expect(Object.keys(declared).toSorted()).toEqual(["report", "status", "title"]);
    expect(makers.length).toBeGreaterThan(0);
    for (const [key, { value }] of Object.entries(declared)) {
      const sources = makers.map(([, maker]) => `jobs.${maker}.outputs.${key}`);

      expect(value).toBe(`\${{ ${sources.join(" || ")} }}`);
    }
    for (const [, maker] of makers) {
      const making = job(called, String(maker));
      const [, uploading, prefix] =
        /^\$\{\{ steps\.([\w-]+)\.outcome == 'success' && .*format\('([\w-]+-)\{0\}', github\.run_attempt\) \|\| '' \}\}$/.exec(
          making.outputs?.["report"] ?? "",
        ) ?? [];
      const upload = step(uploading ?? "", making);

      expect(upload?.uses).toMatch(/^actions\/upload-artifact@/);
      expect(upload?.with?.["name"]).toBe(`${prefix}\${{ github.run_attempt }}`);
      expect([maker, upload?.with?.["retention-days"]]).toEqual([maker, 30]);
    }
  });

  it.each(posted)("%s の見出しは、届かないと答えたときは SKIP、ほかは検査の見出しにする", (id) => {
    const title = posting(id)?.with?.["title"] ?? "";
    const own = `needs.${id}.outputs.title`;

    if (!SCOPED.includes(id)) {
      expect(title).toBe(`\${{ ${own} }}`);
      return;
    }
    const [, skipped] =
      /^\$\{\{ needs\.static\.outputs\.\w+ == 'false' && '([^']+)' \|\| \S+ \}\}$/.exec(title) ??
      [];

    expect(skipped).toMatch(new RegExp(`^## ⏭️ ${id}: SKIP`, "i"));
    expect(title).toBe(`\${{ needs.static.outputs.${id} == 'false' && '${skipped}' || ${own} }}`);
  });

  it("起動しなかった検査の本文は、投稿が読む場所に置く", () => {
    const room = mkdtempSync(join(tmpdir(), "ci-heavy-"));
    onTestFinished(() => rmSync(room, { recursive: true, force: true }));
    const writing = heavyReport.steps.find(({ env }) => env?.["HEAVY"] !== undefined);

    const { status } = spawnSync("bash", ["-eo", "pipefail", "-c", writing?.run ?? "exit 1"], {
      env: { NODE_ENV: "test", PATH: "/usr/bin:/bin", HEAVY: join(room, "heavy") },
    });

    expect(status).toBe(0);
    for (const id of SCOPED) {
      const place = (input: string): string =>
        (posting(id)?.with?.[input] ?? "").replace(`\${{ runner.temp }}`, room);

      expect(readFileSync(place("body-file"), "utf8")).toContain("ません");
      if (posting(id)?.with?.["notes-file"] !== undefined) {
        expect(readFileSync(place("notes-file"), "utf8")).toBe("");
      }
    }
  });

  type Need = { readonly result: string; readonly outputs: Readonly<Record<string, string>> };
  const checking = heavyReport.steps.find(({ env }) => env?.["NEEDS"] !== undefined);
  const missing = (over: Readonly<Record<string, Need>>) =>
    spawnSync("bash", ["-eo", "pipefail", "-c", checking?.run ?? "exit 99"], {
      encoding: "utf8",
      env: {
        ...process.env,
        NEEDS: JSON.stringify({
          static: { result: "success", outputs: {} },
          test: { result: "failure", outputs: { report: "test-comment-1" } },
          vrt: { result: "skipped", outputs: {} },
          ...over,
        }),
      },
    });

  it("走った検査の名前がそろい、残りが起動していなければ通る", () => {
    expect(checking?.if).toBe(`\${{ !cancelled() && steps.head.outputs.current == 'true' }}`);
    expect(checking?.env?.["NEEDS"]).toBe(`\${{ toJSON(needs) }}`);
    expect(missing({}).status).toBe(0);
  });

  it.each(["success", "failure", "cancelled"])(
    "%s で終わった検査が名前を渡していなければ、検査の名前を挙げて落ちる",
    (result) => {
      const { status, stdout } = missing({
        e2e: { result, outputs: { report: "" } },
        dast: { result, outputs: {} },
      });

      expect(status).toBe(1);
      expect(stdout).toContain("結果を受け取れなかった検査: e2e、dast");
    },
  );
});

/** 結果を読む形の `ci-gate`。 */
// boilerplate-only:replace-begin
const reading = job(
  parseWorkflow(
    stripMarkers(readFileSync(".github/workflows/ci.yaml", "utf8"), "boilerplate-only").content,
  ),
  "ci-gate",
);
// boilerplate-only:replace-with
// = const reading = job(ci, "ci-gate");
// boilerplate-only:replace-end

describe("ci.yaml の ci-gate", () => {
  // boilerplate-only:begin
  it("ここでは、待たずに通り、ほかの実行を読む権限を持たない", () => {
    const passing = job(ci, "ci-gate");
    const command = passing.steps.at(-1)?.run ?? "exit 1";

    expect(passing.needs).toBeUndefined();
    expect(passing.if).toBeUndefined();
    expect(passing.permissions).toEqual({ contents: "read" });
    expect(spawnSync("bash", ["-c", command]).status).toBe(0);
  });

  // boilerplate-only:end
  it("結果を読む形は、投稿だけの job を除く全部を待ち、必ず走る", () => {
    const posting = new Set([...PAIRS.map((pair) => pair.posting), "heavy-report"]);
    const others = Object.keys(ci.jobs).filter((id) => id !== "ci-gate" && !posting.has(id));

    // skip は必須を満たしてしまうので、skip になりうる条件は置けない。
    expect(reading.if).toBe("always()");
    expect([...(reading.needs ?? [])].toSorted()).toEqual(others.toSorted());
    expect(reading.permissions).toEqual({
      contents: "read",
      actions: "read",
      checks: "read",
      statuses: "read",
    });
  });

  it("結果を読む step は、失敗をそのまま伝え、PR の head と番号を渡す", () => {
    expect(reading.steps.at(-1)).toEqual({
      name: expect.any(String),
      env: {
        GH_TOKEN: `\${{ secrets.GITHUB_TOKEN }}`,
        NEEDS: `\${{ toJSON(needs) }}`,
        BASE_SHA: `\${{ github.event.pull_request.base.sha }}`,
        PR_NUMBER: `\${{ github.event.pull_request.number }}`,
        HEAD_SHA: `\${{ github.event.pull_request.head.sha }}`,
        HEAD_BRANCH: `\${{ github.event.pull_request.head.ref }}`,
      },
      run: "node scripts/ci-gate/index.ts",
    });
  });

  it("結果を読む前に、固定した Node を用意する", () => {
    expect(reading.steps.at(-2)).toMatchObject({
      uses: "./.github/actions/setup-mise",
      with: { tools: "core:node" },
    });
  });
});
