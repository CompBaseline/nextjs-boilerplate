import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it, onTestFinished } from "vitest";
import { parse } from "yaml";

import { stripMarkers } from "./setup/lib/markers"; // boilerplate-only:line
import { CHECKS } from "./static-checks/outcomes";

type Step = {
  readonly id?: string;
  readonly if?: string;
  readonly run?: string;
  readonly uses?: string;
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
const step = (id: string): Step | undefined => staticJob.steps.find((entry) => entry.id === id);
const checks = CHECKS.map((check) => ({ ...check, step: step(check.id) }));

describe("ci.yaml の起動", () => {
  it("pull_request だけで、絞らずに起動する", () => {
    expect(ci.on).toEqual({ pull_request: null });
  });
});

describe("ci.yaml の static", () => {
  it("宣言した検査を、宣言の順に 1 つずつ step として持つ", () => {
    const ids = new Set(CHECKS.map(({ id }) => id));
    const found = staticJob.steps.flatMap(({ id }) =>
      id !== undefined && ids.has(id) ? [id] : [],
    );

    expect(found).toEqual(CHECKS.map(({ id }) => id));
  });

  it("照合の側が知らない検査を持たない", () => {
    const logging = staticJob.steps.filter(({ run }) => run?.includes("| tee "));

    expect(logging.map(({ id }) => id)).toEqual(CHECKS.map(({ id }) => id));
  });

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

  it.each(checks)("$id は、記録を残し、助言でなければ失敗を job に伝える", (check) => {
    // `shell: bash` と書いたときだけ、runner は pipefail を付ける。
    expect(check.step?.shell).toBe("bash");
    expect(check.step?.run).toContain(`tee "\${LOGS}/${check.id}.log"`);
    expect(check.step?.["continue-on-error"]).toBe(check.advisory);
  });

  it("助言だけの検査は、降りるかを決める step が失敗しても job を落とさない", () => {
    const advisory = CHECKS.filter((check) => check.advisory === true);
    const helpers = advisory.flatMap(({ standsDown }) => standsDown ?? []);

    expect(helpers.length).toBeGreaterThan(0);
    for (const helper of helpers) expect(step(helper.step)?.["continue-on-error"]).toBe(true);
  });

  it("結論の照合は、検査が全部終わった後に、途中の失敗に関わらず走る", () => {
    const position = staticJob.steps.findIndex(({ id }) => id === "outcomes");
    const last = staticJob.steps.findIndex(({ id }) => id === CHECKS.at(-1)?.id);

    expect(position).toBeGreaterThan(last);
    expect(step("outcomes")).toEqual({
      name: expect.any(String),
      id: "outcomes",
      if: `\${{ !cancelled() && steps.deps.outcome == 'success' }}`,
      env: { STEPS: `\${{ toJSON(steps) }}` },
      run: "pnpm exec tsx scripts/static-checks",
    });
  });

  it("PR のコードが動く job なので、書き込みの権限も、GITHUB_TOKEN 以外の secret も持たない", () => {
    const secrets = [...JSON.stringify(staticJob).matchAll(/secrets\.(\w+)/g)].map(
      ([, name]) => name,
    );

    expect(new Set(Object.values(staticJob.permissions ?? {}))).toEqual(new Set(["read"]));
    expect(new Set(secrets)).toEqual(new Set(["GITHUB_TOKEN"]));
  });
});

type Outcome = { readonly status: number | null; readonly calls: readonly string[] };

/** step の命令を、道具を代役に替えて、GitHub の runner と同じ shell の設定で走らせる。 */
function runStep(id: string, failing: string, printed = ""): Outcome {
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
  writeFileSync(script, step(id)?.run ?? "");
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
    expect(runStep("gen-drift", "", " M src/adapters/gen/a.ts").status).toBe(1);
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

    expect(ids.toSorted()).toEqual(CHECKS.map(({ id }) => id).toSorted());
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

describe("ci.yaml の report", () => {
  const report = job(ci, "report");
  const post = report.steps.find(({ uses }) => uses === "./.github/actions/upsert-pr-comment");

  it("書き込みの権限を持つので、base だけを取り出し、決めた action のほかは何も走らせない", () => {
    const uses = report.steps.flatMap(({ uses: action }) => action?.split("@")[0] ?? []);
    const checkout = report.steps.find(({ uses: action }) =>
      action?.startsWith("actions/checkout@"),
    );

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
    const running = report.steps.filter(({ run }) => run !== undefined);

    expect(running.map(({ id }) => id)).toEqual(["head"]);
    expect(running[0]?.run?.match(/\$\{?\w+/g)?.toSorted()).toEqual(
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

    const upload = staticJob.steps.find(({ uses }) => uses?.startsWith("actions/upload-artifact@"));

    // 投稿は結論ではないので、渡せなくても static を落とさない。
    expect(upload?.["continue-on-error"]).toBe(true);
    expect(download?.with?.["name"]).toBe(upload?.with?.["name"]);
    expect(download?.with?.["path"]).toBe(`\${{ runner.temp }}/static-report`);
    expect(post?.with?.["body-file"]).toBe(`\${{ runner.temp }}/static-report/report.md`);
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

    expect(step("need")?.with?.["checks"]).toContain(`"status": "${status}"`);
    expect(staticJob.outputs?.["status"]).toBe(status);
    expect(post?.with?.["status"]).toBe(`\${{ needs.static.outputs.status }}`);
  });

  it("投稿の要否を決める側と、投稿する側が、同じ marker を使う", () => {
    const asked = step("need")?.with?.["checks"];

    expect(post?.with?.["marker"]).toBe("<!-- static-result -->");
    expect(asked).toEqual(expect.any(String));
    expect(JSON.parse(String(asked))).toEqual([
      expect.objectContaining({ marker: "<!-- static-result -->" }),
    ]);
  });

  it("投稿するものがあるときだけ起動し、打ち切られた実行、fork、Dependabot では起動しない", () => {
    expect(staticJob.outputs?.["needed"]).toBe(`\${{ steps.need.outputs.needed }}`);
    expect(report.if?.replaceAll(/\s+/g, " ").trim()).toBe(
      [
        `\${{ !cancelled()`,
        "needs.static.outputs.needed != ''",
        "needs.static.outputs.needed != '[]'",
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
    const others = Object.keys(ci.jobs).filter((id) => id !== "ci-gate" && id !== "report");

    // skip は必須を満たしてしまうので、skip になりうる条件は置けない。
    expect(reading.if).toBe("always()");
    expect(reading.needs).toEqual(others);
    expect(reading.permissions).toEqual({ contents: "read", actions: "read" });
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
      run: "pnpm exec tsx scripts/ci-gate",
    });
  });
});
