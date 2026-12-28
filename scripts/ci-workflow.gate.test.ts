import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it, onTestFinished } from "vitest";
import { parse } from "yaml";

import { stripMarkers } from "./setup/lib/markers"; // boilerplate-only:line
import { CHECKS, type JobId } from "./static-checks/outcomes";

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
type Job = {
  readonly if?: string;
  readonly needs?: string | readonly string[];
  readonly outputs?: Readonly<Record<string, string>>;
  readonly permissions?: Readonly<Record<string, string>>;
  readonly steps: readonly Step[];
};
type Workflow = { readonly on: unknown; readonly jobs: Readonly<Record<string, Job>> };

function read(file: string): Workflow {
  return parse(readFileSync(`.github/workflows/${file}.yaml`, "utf8")) as Workflow;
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
const PAIRS: readonly { readonly checking: JobId; readonly posting: string }[] = [
  { checking: "static", posting: "report" },
  { checking: "app-build", posting: "app-report" },
];
const everyCheck = PAIRS.flatMap(({ checking }) =>
  CHECKS[checking].map((check) => ({
    ...check,
    checking,
    step: step(check.id, job(ci, checking)),
  })),
);

describe("外への通信の遮断", () => {
  it.each(Object.entries(ci.jobs))(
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
      run: `pnpm exec tsx scripts/static-checks ${checking}`,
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

/** 検査の id、個別の workflow の名前、両方が走らせる命令。 */
const SINGLE_WORKFLOWS: readonly (readonly [string, string, readonly string[]])[] = [
  ["tokens-drift", "tokens-drift", ["pnpm check:tokens"]],
  ["package-version", "package-version", ["make version-stamp-check"]],
  ["component-classes", "component-classes", ["pnpm check:classes"]],
  ["shadcn-manifest", "shadcn-drift", ["pnpm check:ui --offline"]],
  ["actions-pin", "actions-pin", ["make actions-pin-check"]],
  ["images-pin", "images-pin", ["make images-pin-check"]],
  ["deferred-checks", "deferred-checks", ["pnpm exec tsx scripts/deferred-checks nudge"]],
  ["md-lint", "md-lint", ["pnpm lint:md"]],
  ["dead-code", "dead-code", ["pnpm knip"]],
  ["typecheck", "typecheck", ["pnpm typecheck"]],
  ["lint", "lint", ["pnpm lint:ci"]],
  ["gen-drift", "gen-drift", ["make api-gen-check", "make api-gen", "-- src/adapters/gen mocks"]],
  [
    "lockfile-drift",
    "lockfile-drift",
    [
      "pnpm install --frozen-lockfile --ignore-scripts",
      "git diff --exit-code -- pnpm-lock.yaml pnpm-workspace.yaml",
    ],
  ],
];

describe("個別の workflow との対応", () => {
  it("照合の側が知る検査の全部に、個別の workflow がある", () => {
    const ids = [...SINGLE_WORKFLOWS.map(([id]) => id), "actions-lint"];

    expect(ids.toSorted()).toEqual(CHECKS.static.map(({ id }) => id).toSorted());
  });

  it.each(SINGLE_WORKFLOWS)("%s は、%s.yaml と同じ命令を走らせる", (id, file, commands) => {
    const single = JSON.stringify(Object.values(read(file).jobs).map(({ steps }) => steps));

    for (const command of commands) {
      expect(step(id)?.run).toContain(command);
      expect(single).toContain(command);
    }
  });

  it("package-version は、個別の workflow と同じく、PR の base の名前を渡す", () => {
    const single = Object.values(read("package-version").jobs).flatMap(({ steps }) => steps);
    const values = [step("package-version"), ...single].flatMap(
      (entry) => entry?.env?.["PACKAGE_VERSION_REF"] ?? [],
    );

    expect(values).toEqual([`\${{ github.base_ref }}`, `\${{ github.base_ref }}`]);
  });

  it("actions-lint は、actions-lint.yaml と同じ検査を同じ順で走らせる", () => {
    const single = job(read("actions-lint"), "actions-lint").steps.find(
      ({ id }) => id === "actions-lint",
    );
    const targets = [...(single?.run ?? "").matchAll(/^\s+'([\w-]+)\|/gm)].map(([, name]) => name);
    const list = /for target in([^;]+);/.exec(step("actions-lint")?.run ?? "")?.[1];

    expect(targets.length).toBeGreaterThan(0);
    expect(list?.split(/[\s\\]+/).filter(Boolean)).toEqual(targets);
  });

  it.each(["dead-code", "gen-drift", "deferred-checks"])(
    "%s が降りる差分は、個別の workflow と同じ",
    (id) => {
      const single = job(read(id), id).steps.find((entry) => entry.id === "scope");

      expect(single?.with?.["ignore"]).toBeDefined();
      expect(step(`${id}-scope`)?.with?.["ignore"]).toBe(single?.with?.["ignore"]);
    },
  );
});

describe.each(PAIRS)("$checking の結果を投稿する $posting", ({ checking, posting }) => {
  const running = job(ci, checking);
  const report = job(ci, posting);
  const artifact = `${checking}-report`;
  const marker = `<!-- ${checking}-result -->`;
  const post = report.steps.find(({ uses }) => uses === "./.github/actions/upsert-pr-comment");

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
      "./.github/actions/upsert-pr-comment",
    ]);
    expect(checkout?.with?.["ref"]).toBe(`\${{ github.event.pull_request.base.sha }}`);
  });

  it("命令を走らせる step は、PR の head を読む 1 つだけで、受け取った本文に触らない", () => {
    const commands = report.steps.filter(({ run }) => run !== undefined);

    expect(commands.map(({ id }) => id)).toEqual(["head"]);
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

    const upload = running.steps.find(({ uses }) => uses?.startsWith("actions/upload-artifact@"));

    // 投稿は結論ではないので、渡せなくても検査の job を落とさない。
    expect(upload?.["continue-on-error"]).toBe(true);
    expect(upload?.with?.["name"]).toBe(artifact);
    expect(download?.with?.["name"]).toBe(artifact);
    expect(download?.with?.["path"]).toBe(`\${{ runner.temp }}/${artifact}`);
    expect(post?.with?.["body-file"]).toBe(`\${{ runner.temp }}/${artifact}/report.md`);
    expect(post?.with).not.toHaveProperty("body-sanitized");
    expect(post?.with).not.toHaveProperty("notes-file");
  });

  it("PR の head が進んでいれば、古い結果を投稿しない", () => {
    expect(post?.if).toBe("steps.head.outputs.current == 'true'");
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
        `needs.${checking}.outputs.needed != '[]'`,
        "github.event.pull_request.head.repo.full_name == github.repository",
        "github.event.pull_request.user.login != 'dependabot[bot]' }}",
      ].join(" && "),
    );
  });
});

/** 結果を読む形の `ci-gate`。 */
// boilerplate-only:replace-begin
const reading = job(
  parse(
    stripMarkers(readFileSync(".github/workflows/ci.yaml", "utf8"), "boilerplate-only").content,
  ) as Workflow,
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
    const posting = new Set(PAIRS.map((pair) => pair.posting));
    const others = Object.keys(ci.jobs).filter((id) => id !== "ci-gate" && !posting.has(id));

    // skip は必須を満たしてしまうので、skip になりうる条件は置けない。
    expect(reading.if).toBe("always()");
    expect(reading.needs).toEqual(others);
    expect(reading.permissions).toEqual({ contents: "read", actions: "read", checks: "read" });
  });

  it("結果を読む step は、失敗をそのまま伝え、PR の head と番号を渡す", () => {
    expect(reading.steps.at(-1)).toEqual({
      name: expect.any(String),
      env: {
        GH_TOKEN: `\${{ secrets.GITHUB_TOKEN }}`,
        NEEDS: `\${{ toJSON(needs) }}`,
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
