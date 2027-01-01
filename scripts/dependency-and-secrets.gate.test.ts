import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

type Step = {
  name: string;
  id?: string;
  if?: string;
  uses?: string;
  run?: string;
  shell?: string;
  "timeout-minutes"?: number;
  with?: Record<string, unknown>;
  env?: Record<string, string>;
  "continue-on-error"?: boolean;
};

type Job = {
  if?: string;
  needs?: string;
  permissions?: Record<string, string>;
  "timeout-minutes"?: number;
  env?: Record<string, string>;
  steps: Step[];
};

const workflow = parse(readFileSync(".github/workflows/dependency-and-secrets.yaml", "utf8"));
const jobs: Record<string, Job> = workflow.jobs;
const checking = jobs["dependency-and-secrets"] as Job;
const reporting = jobs["dependency-and-secrets-report"] as Job;

const GRAPH = "steps.dependencies.outputs.relevant == 'true'";
const PROMOTION = "env.PROMOTION == 'true'";

/** 検査と、それが走る条件。 */
const CONDITIONS: Readonly<Record<string, string>> = {
  "secret-scan": "steps.setup-gitleaks.outcome == 'success'",
  "dependency-review": "steps.checkout.outcome == 'success' && github.event_name == 'pull_request'",
  "dependency-scan": `steps.setup-trivy.outcome == 'success' && ${GRAPH}`,
  "dependency-gate": `steps.setup-trivy.outcome == 'success' && ${PROMOTION}`,
  "osv-scan": `steps.setup-osv.outcome == 'success' && ${GRAPH}`,
  "osv-gate": `steps.setup-osv.outcome == 'success' && ${PROMOTION}`,
  "dependency-audit": `steps.install.outcome == 'success' && ${GRAPH}`,
  "tools-cooldown": "steps.install.outcome == 'success' && steps.pins.outputs.relevant == 'true'",
};

/** 撤去を選べる検査。外したリポジトリでは、無いことが正しい。 */
const REMOVABLE = "dependency-review";

const isRemoved = !checking.steps.some((each) => each.id === REMOVABLE);
const checks = Object.keys(CONDITIONS).filter((id) => !(isRemoved && id === REMOVABLE));

function step(id: string): Step {
  const found = checking.steps.find((each) => each.id === id);

  if (found === undefined) throw new Error(`step がありません: ${id}`);

  return found;
}

/** step の `run` を、runner と同じ bash の呼び方で動かす。`make` は偽物に差し替える。 */
function runStep(id: string, env: Readonly<Record<string, string>>, make = "exit 0") {
  const root = mkdtempSync(join(tmpdir(), "dependency-and-secrets-"));
  const bin = join(root, "bin");
  const output = join(root, "output");
  const summary = join(root, "summary");

  mkdirSync(bin);
  writeFileSync(join(bin, "make"), `#!/bin/bash\n${make}\n`, { mode: 0o755 });
  for (const file of [output, summary]) writeFileSync(file, "");

  const local = (text: string) => text.replaceAll("/tmp/", `${root}/`);
  const declared = Object.fromEntries(
    Object.entries(step(id).env ?? {}).map(([key, value]) => [key, local(value)]),
  );
  const result = spawnSync(
    "bash",
    ["--noprofile", "--norc", "-eo", "pipefail", "-c", local(step(id).run ?? "")],
    {
      encoding: "utf8",
      env: {
        ...process.env,
        ...declared,
        PATH: `${bin}:${process.env["PATH"]}`,
        GITHUB_OUTPUT: output,
        GITHUB_STEP_SUMMARY: summary,
        GITHUB_SERVER_URL: "https://github.example",
        GITHUB_REPOSITORY: "o/r",
        GITHUB_RUN_ID: "1",
        GITHUB_EVENT_NAME: "pull_request",
        ...env,
      },
    },
  );
  const outputs = Object.fromEntries(
    readFileSync(output, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]),
  );

  return {
    code: result.status,
    outputs,
    log: (check: string) => {
      const file = join(root, "checks", `${check}.log`);
      return existsSync(file) ? readFileSync(file, "utf8") : null;
    },
  };
}

const settleEnv = (id: string) => id.toUpperCase().replaceAll("-", "_");

/** 検査の結論をまとめる step を動かし、検査ごとの結論を返す。 */
function settle(env: Readonly<Record<string, string>>) {
  const quiet = Object.fromEntries(checks.map((id) => [settleEnv(id), "skipped"]));
  const result = runStep("settle", {
    ...quiet,
    DEPENDENCIES: "false",
    PINS: "false",
    PROMOTION: "false",
    SECRET_SCAN: "success",
    ...(isRemoved ? {} : { DEPENDENCY_REVIEW: "success" }),
    ...env,
  });

  return { ...result, statuses: JSON.parse(result.outputs["statuses"] ?? "{}") };
}

describe("検査の job", () => {
  // ----- 正常系 -----
  it.each(checks)("%s が走る条件は、宣言した表のとおり", (id) => {
    expect(step(id).if).toBe(`\${{ !cancelled() && ${CONDITIONS[id]} }}`);
  });

  it("昇格のゲートの条件は、差分を見ない", () => {
    for (const id of ["setup-trivy", "setup-osv"]) {
      expect(step(id).if).toBe(
        `\${{ !cancelled() && steps.checkout.outcome == 'success' && (${GRAPH} || ${PROMOTION}) }}`,
      );
    }
  });

  it("依存の走査は、lockfile か、走査の道具の版が変わる差分で動く", () => {
    const paths = String(step("dependencies").with?.["only"]).split("\n");

    expect(paths).toEqual(expect.arrayContaining(["pnpm-lock.yaml", "mise.toml"]));
  });

  it("昇格とみなすのは、PR でない実行と、保護ブランチ宛の PR", () => {
    expect(checking.env?.["PROMOTION"]).toBe(
      `\${{ github.event_name != 'pull_request' || contains(fromJSON('["production", "staging", "develop"]'), github.base_ref) || startsWith(github.base_ref, 'release/') || startsWith(github.base_ref, 'hotfix/') }}`,
    );
  });

  it("シークレットの検査と差分の判定は、checkout だけを前提にし、互いの成否を見ない", () => {
    for (const id of ["setup-gitleaks", "dependencies", "pins"]) {
      expect(step(id).if).toBe(`\${{ !cancelled() && steps.checkout.outcome == 'success' }}`);
    }
  });

  it.skipIf(isRemoved)("Dependency Review は、PR のツリーの何かが動くより前に済ませる", () => {
    const order = checking.steps.map(({ id }) => id);

    expect(order.indexOf(REMOVABLE)).toBe(order.indexOf("checkout") + 1);
  });

  it("install を要しない検査は、install より前に済ませる", () => {
    const order = checking.steps.map(({ id }) => id);
    const late = checks.filter((id) => order.indexOf(id) > order.indexOf("install"));

    expect(late).toEqual(["dependency-audit", "tools-cooldown"]);
  });

  it("検査ごとの結論を、投稿の要否を決める step へ全件渡す", () => {
    const { outputs } = settle({});

    expect(JSON.parse(outputs["checks"] ?? "[]")).toEqual(
      checks.map((id) => ({ marker: `<!-- ${id}-result -->`, status: expect.any(String) })),
    );
  });

  // ----- 異常系 -----
  it("書き込みの権限を持たない", () => {
    expect(workflow.permissions).toEqual({ contents: "read" });
    expect(checking.permissions).toEqual({ contents: "read", "pull-requests": "read" });
  });

  it("失敗を飲み込む step を持たない", () => {
    expect(checking.steps.filter((each) => "continue-on-error" in each)).toEqual([]);
  });

  it("検査ごとに時間の上限を持ち、止まった 1 つがほかを巻き込まない", () => {
    const whole = checking["timeout-minutes"] ?? 0;

    for (const id of checks) {
      const limit = step(id)["timeout-minutes"] ?? 0;

      expect(limit, id).toBeGreaterThan(0);
      expect(limit, id).toBeLessThan(whole);
    }
  });

  it.each(checks.filter((id) => id !== REMOVABLE))(
    "%s は、ログを残しながら失敗を step の失敗として返す",
    (id) => {
      const result = runStep(id, { BASE_REF: "x", BASE_SHA: "x" }, "echo 出力; exit 2");

      expect(step(id).shell).toBe("bash");
      expect(result.code).not.toBe(0);
      expect(result.log(id)).toContain("出力");
    },
  );

  it.each([
    { id: "dependency-scan", file: "TRIVY_FS_DETECT_FILE" },
    { id: "osv-scan", file: "OSV_DETECT_FILE" },
  ])("$id は、見つけた・走れなかった・見つからなかったを分ける", ({ id, file }) => {
    const found = runStep(id, {}, `touch "$${file}"`);
    const broken = runStep(id, {}, "exit 2");
    const clean = runStep(id, {});

    expect([found.code, found.outputs["found"]]).toEqual([0, "true"]);
    expect([broken.code, broken.outputs["found"]]).toEqual([2, undefined]);
    expect([clean.code, clean.outputs["found"]]).toEqual([0, undefined]);
  });

  it("届かない差分で降りた検査は skipped とし、理由を本文に書く", () => {
    const { statuses, log } = settle({});

    expect(statuses).toMatchObject({
      "secret-scan": "success",
      "dependency-scan": "skipped",
      "dependency-gate": "skipped",
      "osv-scan": "skipped",
      "osv-gate": "skipped",
      "dependency-audit": "skipped",
      "tools-cooldown": "skipped",
    });
    expect(log("dependency-scan")).toContain("lockfile にも mise.toml にも届かない");
    expect(log("tools-cooldown")).toContain("mise.toml に届かない");
    expect(log("osv-gate")).toContain("保護ブランチではない");
  });

  it("走る理由があるのに走っていない検査は failure とし、降りた検査と混ぜない", () => {
    const { code, statuses, outputs, log } = settle({
      DEPENDENCIES: "true",
      OSV_SCAN: "success",
    });

    expect(code).toBe(1);
    expect(statuses).toMatchObject({
      "dependency-scan": "failure",
      "dependency-audit": "failure",
      "osv-scan": "success",
      "dependency-gate": "skipped",
      "tools-cooldown": "skipped",
    });
    expect(outputs["failed"]).toBe("dependency-scan / dependency-audit");
    expect(JSON.parse(outputs["checks"] ?? "[]")).toContainEqual({
      marker: "<!-- dependency-audit-result -->",
      status: "failure",
    });
    expect(log("dependency-audit")).toContain("準備が失敗した");
  });

  it("差分の判定そのものが失敗したら、降りた検査と読まない", () => {
    expect(settle({ DEPENDENCIES: "", PINS: "" }).statuses).toMatchObject({
      "dependency-scan": "failure",
      "tools-cooldown": "failure",
    });
  });

  it("シークレットの検査が走らなければ、必ず failure にする", () => {
    expect(settle({ SECRET_SCAN: "skipped" }).statuses["secret-scan"]).toBe("failure");
  });

  it("検査が落ちただけなら、結論をまとめる step は落とさない", () => {
    const { code, statuses } = settle({ SECRET_SCAN: "failure" });

    expect([code, statuses["secret-scan"]]).toEqual([0, "failure"]);
  });

  it.each(["dependency-scan", "osv-scan"])("%s は、最後まで走ったときだけ検出とみなす", (id) => {
    expect(step("settle").env?.[id.toUpperCase().replace("-", "_")]).toBe(
      `\${{ steps.${id}.outcome == 'success' && steps.${id}.outputs.found == 'true' && 'findings' || steps.${id}.outcome }}`,
    );
  });

  it("結論をまとめる step が落ちても、投稿の要否は決める", () => {
    expect(step("comments").if).toBe(`\${{ !cancelled() && steps.settle.outputs.checks != '' }}`);
  });

  it("検出は findings のまま渡し、失敗に数えない", () => {
    const { statuses, outputs } = settle({
      DEPENDENCIES: "true",
      DEPENDENCY_SCAN: "findings",
      OSV_SCAN: "findings",
      DEPENDENCY_AUDIT: "success",
    });

    expect(statuses).toMatchObject({ "dependency-scan": "findings", "osv-scan": "findings" });
    expect(outputs["failed"]).toBe("");
  });
});

describe("知らせるだけの make のターゲット", () => {
  /** スキャナーを、決めた終了コードを返す偽物に差し替えて make を動かす。`flag` は、その終了コードを選ぶ引数。 */
  function scan(target: string, tool: string, variable: string, code: number, flag = "") {
    const root = mkdtempSync(join(tmpdir(), "scan-"));
    const found = join(root, "found");

    writeFileSync(
      join(root, tool),
      `#!/bin/bash\n[[ " $* " == *"${flag}"* ]] || exit 0\nexit ${code}\n`,
      { mode: 0o755 },
    );

    const { status } = spawnSync("make", [target], {
      env: { ...process.env, PATH: `${root}:${process.env["PATH"]}`, [variable]: found },
    });

    return [status, existsSync(found)];
  }

  // ----- 正常系 -----
  it.each([
    {
      target: "trivy-fs",
      tool: "trivy",
      variable: "TRIVY_FS_DETECT_FILE",
      detected: 10,
      flag: " --exit-code 10 ",
    },
    {
      target: "osv-scan",
      tool: "osv-scanner",
      variable: "OSV_DETECT_FILE",
      detected: 1,
      flag: "",
    },
  ])(
    "$target は、検出では落ちず、検出したことだけを伝える",
    ({ target, tool, variable, detected, flag }) => {
      expect(scan(target, tool, variable, detected, flag)).toEqual([0, true]);
      expect(scan(target, tool, variable, 0)).toEqual([0, false]);
    },
  );

  // ----- 異常系 -----
  it.each([
    { target: "trivy-fs", tool: "trivy", variable: "TRIVY_FS_DETECT_FILE", broken: 1 },
    { target: "osv-scan", tool: "osv-scanner", variable: "OSV_DETECT_FILE", broken: 127 },
  ])("$target は、走れなかったら落ち、検出とは伝えない", ({ target, tool, variable, broken }) => {
    expect(scan(target, tool, variable, broken)).toEqual([2, false]);
  });
});

describe("投稿の job", () => {
  // ----- 正常系 -----
  it("検査が落ちても、投稿する結果があれば起動する", () => {
    expect(reporting.needs).toBe("dependency-and-secrets");
    expect(reporting.if).toContain("!cancelled()");
    expect(reporting.if).toContain("needs.dependency-and-secrets.outputs.needed != ''");
    expect(reporting.if).toContain("needs.dependency-and-secrets.outputs.needed != '[]'");
  });

  it("検査ごとに 1 つずつ、要るものだけを投稿する", () => {
    const posts = reporting.steps.filter((each) => each.uses?.endsWith("/upsert-pr-comment"));

    expect(posts.map((each) => each.with?.["marker"])).toEqual(
      checks.map((id) => `<!-- ${id}-result -->`),
    );
    for (const post of posts) {
      expect(post.if).toBe(`\${{ contains(fromJSON(env.NEEDED), '${post.with?.["marker"]}') }}`);
    }
  });

  // ----- 異常系 -----
  it("base を checkout し、PR のコードも install も動かさない", () => {
    const checkouts = reporting.steps.filter((each) => each.uses?.startsWith("actions/checkout@"));

    expect(checkouts.map((each) => each.with?.["ref"])).toEqual([
      `\${{ github.event.pull_request.base.sha }}`,
    ]);
    expect(reporting.steps.filter((each) => each.run !== undefined)).toEqual([]);
    expect(reporting.steps.filter((each) => each.uses?.includes("/setup-"))).toEqual([]);
  });

  it("書き込めるのは PR コメントだけ", () => {
    expect(reporting.permissions).toEqual({ contents: "read", "pull-requests": "write" });
  });

  it("fork と Dependabot の PR では起動しない", () => {
    expect(reporting.if).toContain(
      "github.event.pull_request.head.repo.full_name == github.repository",
    );
    expect(reporting.if).toContain("github.event.pull_request.user.login != 'dependabot[bot]'");
  });
});

describe("週次の実行", () => {
  // ----- 正常系 -----
  it("PR・週次・手動で起動し、PR の対象を絞らない", () => {
    expect(workflow.on).toEqual({
      pull_request: null,
      schedule: [{ cron: expect.any(String) }],
      workflow_dispatch: null,
    });
  });

  it.each([
    { job: "notify-detection-trivy", check: "dependency-scan" },
    { job: "notify-detection-osv", check: "osv-scan" },
  ])("$check の検出は、ほかの検査が落ちた週も知らせる", ({ job, check }) => {
    expect(jobs[job]?.if).toBe(
      `\${{ !cancelled() && github.event_name == 'schedule' && fromJSON(needs.dependency-and-secrets.outputs.statuses || '{}')['${check}'] == 'findings' }}`,
    );
  });

  // ----- 異常系 -----
  it("落ちた週と打ち切られた週を知らせる", () => {
    expect(jobs["notify-failure"]?.if).toBe(
      `\${{ always() && github.event_name == 'schedule' && contains(fromJSON('["failure", "cancelled"]'), needs.dependency-and-secrets.result) }}`,
    );
  });
});
