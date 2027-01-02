import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, onTestFinished } from "vitest";
import { parse } from "yaml";

type Step = {
  readonly id?: string;
  readonly name?: string;
  readonly if?: string;
  readonly uses?: string;
  readonly shell?: string;
  readonly run?: string;
  readonly with?: Readonly<Record<string, string>>;
  readonly env?: Readonly<Record<string, string>>;
  readonly "continue-on-error"?: boolean;
  readonly "timeout-minutes"?: number;
};

type Job = {
  readonly if?: string;
  readonly needs?: string | readonly string[];
  readonly "timeout-minutes"?: number;
  readonly permissions?: Readonly<Record<string, string>>;
  readonly outputs?: Readonly<Record<string, string>>;
  readonly steps: readonly Step[];
};

const { env, jobs } = parse(readFileSync(".github/workflows/code-scan.yaml", "utf8")) as {
  readonly env: { readonly REPORTS: string };
  readonly jobs: Readonly<
    Record<"code-scan" | "code-scan-report", Job> &
      Record<"notify-failure", { readonly if: string; readonly needs: readonly string[] }>
  >;
};
const scanning = jobs["code-scan"];
const sending = jobs["code-scan-report"];

/** 走査の分類の名前。変えると、code scanning の前の所見とつながらなくなる。 */
const CATEGORIES = ["devskim", "bearer", "opengrep"];

const step = (id: string): Step | undefined => scanning.steps.find((each) => each.id === id);
const position = (id: string): number => scanning.steps.findIndex((each) => each.id === id);
const using = (action: string, { steps }: Job): readonly Step[] =>
  steps.filter(({ uses }) => uses?.startsWith(`${action}@`));

/** step の `run` を、runner と同じ bash の呼び方で動かす。`commands` は偽物に差し替える。 */
function runStep(
  id: string,
  given: Readonly<Record<string, string>>,
  commands: Readonly<Record<string, string>> = {},
) {
  const room = mkdtempSync(join(tmpdir(), "code-scan-"));
  onTestFinished(() => rmSync(room, { recursive: true, force: true }));
  const bin = join(room, "bin");
  const output = join(room, "output");
  const log = join(room, "sast.log");
  mkdirSync(bin);
  for (const [name, body] of Object.entries(commands)) {
    writeFileSync(join(bin, name), `#!/bin/bash\n${body}\n`, { mode: 0o755 });
  }
  writeFileSync(output, "");

  const { status } = spawnSync(
    "bash",
    ["--noprofile", "--norc", "-eo", "pipefail", "-c", step(id)?.run ?? "exit 99"],
    {
      env: {
        ...process.env,
        PATH: `${bin}:${process.env["PATH"]}`,
        GITHUB_OUTPUT: output,
        REPORTS: room,
        ...given,
      },
    },
  );
  const outputs = Object.fromEntries(
    readFileSync(output, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]),
  );

  return { status, outputs, log: existsSync(log) ? readFileSync(log, "utf8") : null };
}

const PASSED = { DEVSKIM: "success", BEARER: "success", OPENGREP: "success", SAST: "success" };

describe("走査する job", () => {
  it("読み取り専用の走査 job で Opengrep 2.x の配布名を解決する", () => {
    expect(step("setup-mise")?.env?.["MISE_AQUA_REGISTRIES"]).toBe(
      `file://\${{ github.workspace }}/.github/aqua-registry/opengrep.yaml`,
    );
    expect(existsSync(".github/aqua-registry/opengrep.yaml")).toBe(true);
  });

  it("書き込みの権限を持たず、送る action もコメントする action も呼ばない", () => {
    expect(scanning.permissions).toEqual({ contents: "read", "pull-requests": "read" });
    expect(using("github/codeql-action/upload-sarif", scanning)).toEqual([]);
    expect(scanning.steps.map(({ uses }) => uses)).not.toContain(
      "./.github/actions/upsert-pr-comment",
    );
  });

  it("DevSkim は、ほかの step が木へ物を足す前に走り、報告は木の外へ書く", () => {
    expect(position("devskim")).toBeGreaterThan(0);
    expect(position("devskim")).toBeLessThan(position("setup-mise"));
    expect(env.REPORTS).toMatch(/^\/tmp\//);
    for (const id of ["devskim", "bearer", "opengrep"]) {
      expect(step(id)?.run).toContain(`"\${REPORTS}/${id}.sarif"`);
    }
  });

  it("前の走査が落ちても、次の走査は走る", () => {
    const relevant = (id: string) => `steps.${id}-scope.outputs.relevant == 'true'`;
    const passed = (id: string) => `steps.${id}.outcome == 'success'`;
    const conditions = {
      "install-devskim": relevant("devskim"),
      devskim: passed("install-devskim"),
      "devskim-sarif": passed("devskim"),
      "setup-mise": `(${relevant("bearer")} || ${relevant("sast")})`,
      install: passed("setup-mise"),
      bearer: `${passed("install")} && ${relevant("bearer")}`,
      "bearer-sarif": passed("bearer"),
      sast: `${passed("install")} && ${relevant("sast")}`,
      opengrep: `contains(fromJSON('["success", "failure"]'), steps.sast.outcome)`,
      "opengrep-sarif": passed("opengrep"),
    };

    for (const [id, condition] of Object.entries(conditions)) {
      expect(step(id)?.if).toBe(`\${{ !cancelled() && ${condition} }}`);
    }
    for (const { "continue-on-error": tolerated } of scanning.steps) {
      expect(tolerated).toBeUndefined();
    }
  });

  it("走査の上限を合わせても、報告を渡す時間が job に残る", () => {
    const limits = ["devskim", "bearer", "sast", "opengrep"].map(
      (id) => step(id)?.["timeout-minutes"] ?? Number.POSITIVE_INFINITY,
    );
    const total = limits.reduce((sum, limit) => sum + limit, 0);

    expect(total).toBeLessThan(scanning["timeout-minutes"] ?? 0);
  });

  it("SAST のゲートは runner に pipefail が有効なシェルを指定する", () => {
    expect(step("sast")?.shell).toBe("bash");
  });

  it.each([
    ["exit 0", 0],
    ["echo 所見; exit 2", 2],
  ])("SAST のゲートは、`%s` の終了コード %i をそのまま返す", (make, code) => {
    const { status, log } = runStep("sast", {}, { make });

    expect(status).toBe(code);
    expect(log).toBe(code === 0 ? "" : "所見\n");
  });
});

describe("走査ごとの結論", () => {
  it("全部が通れば、全部の報告を渡し、落ちた名前は空にする", () => {
    expect(runStep("settle", PASSED)).toMatchObject({
      status: 0,
      outputs: {
        sarif: JSON.stringify(CATEGORIES),
        failed: "",
        "sast-status": "success",
        "sast-title": "## ✅ SAST: PASS (opengrep)",
      },
    });
  });

  it("SAST に所見があれば SAST だけを落ちたとし、報告は渡す", () => {
    expect(runStep("settle", { ...PASSED, SAST: "failure" }).outputs).toEqual({
      sarif: JSON.stringify(CATEGORIES),
      failed: "sast",
      "sast-status": "failure",
      "sast-title": "## ❌ SAST: FAIL (opengrep)",
    });
  });

  it.each(["failure", "cancelled", "skipped", ""])(
    "走るはずの走査が「%s」で終われば、その名前を挙げ、ほかの報告は渡す",
    (outcome) => {
      const { outputs } = runStep("settle", { ...PASSED, DEVSKIM: outcome, BEARER: outcome });

      expect(outputs).toMatchObject({ sarif: '["opengrep"]', failed: "devskim / bearer" });
    },
  );

  it("報告の一覧を作れなければ、空の一覧で通さずに落ちる", () => {
    const { status, outputs } = runStep("settle", PASSED, { jq: "exit 1" });

    expect(status).toBe(1);
    expect(outputs).not.toHaveProperty("sarif");
  });

  it("差分が届かない走査は、落ちたとも、送るともしない", () => {
    const standdown = Object.fromEntries(Object.keys(PASSED).map((key) => [key, "standdown"]));
    const { outputs, log } = runStep("settle", standdown);

    expect(outputs).toEqual({
      sarif: "[]",
      failed: "",
      "sast-status": "success",
      "sast-title": "## ⏭️ SAST: SKIP (走査対象に届かない差分)",
    });
    expect(log).toContain("走査していません");
  });

  it("SAST のゲートが走れなかったら、コメントに載せる結論を出さない", () => {
    const { outputs } = runStep("settle", { ...PASSED, OPENGREP: "skipped", SAST: "skipped" });

    expect(outputs).toEqual({ sarif: '["devskim","bearer"]', failed: "opengrep" });
  });
});

describe("送る job", () => {
  it("PR のコードを動かさず、送る先の commit だけを、走査した木から読む", () => {
    const [base, scanned, ...others] = using("actions/checkout", sending);

    expect(others).toEqual([]);
    expect(base?.with?.["ref"]).toBe(`\${{ github.event.pull_request.base.sha || github.sha }}`);
    expect(base?.with).not.toHaveProperty("path");
    expect(scanned?.with?.["path"]).toBe("scanned");
    expect(scanned?.with).not.toHaveProperty("ref");
    expect(sending.steps.filter(({ run }) => run !== undefined).map(({ id }) => id)).toEqual([
      "head",
    ]);
  });

  it("走査が落ちていても、受け取る物があれば動く", () => {
    expect(sending.needs).toBe("code-scan");
    expect(sending.if).toBe(`\${{ !cancelled() && needs.code-scan.outputs.report != '' }}`);
  });

  it("送信だけを再実行しても走査が作った試行の報告を取る", () => {
    const download = sending.steps.find(({ id }) => id === "take");

    expect(step("hand")?.with?.["name"]).toBe(`code-scan-\${{ github.run_attempt }}`);
    expect(scanning.outputs?.["report"]).toBe(
      `\${{ steps.hand.outcome == 'success' && format('code-scan-{0}', github.run_attempt) || '' }}`,
    );
    expect(download?.with?.["name"]).toBe(`\${{ needs.code-scan.outputs.report }}`);
  });

  it("送る報告も、直すコメントも無ければ、何も渡さず起動しない", () => {
    const some = (value: string) => `!contains(fromJSON('["", "[]"]'), ${value})`;
    const post = sending.steps.find(({ uses }) => uses === "./.github/actions/upsert-pr-comment");

    expect(step("hand")?.if).toBe(
      `\${{ !cancelled() && (${some("steps.settle.outputs.sarif")} || ${some("steps.comment.outputs.needed")}) }}`,
    );
    expect(scanning.outputs?.["report"]).toContain("steps.hand.outcome == 'success' && ");
    expect(sending.steps.find(({ id }) => id === "head")?.if).toBe(
      `\${{ !cancelled() && ${some("needs.code-scan.outputs.comment")} }}`,
    );
    expect(post?.if).toContain("steps.head.outputs.current == 'true'");
  });

  it("報告は 1 つずつ送り、送れなければ落ちる", () => {
    const uploads = using("github/codeql-action/upload-sarif", sending);

    expect(uploads.map(({ with: input }) => input?.["category"])).toEqual(CATEGORIES);
    for (const { if: condition, with: input, ...upload } of uploads) {
      const category = input?.["category"];

      expect(upload).not.toHaveProperty("continue-on-error");
      expect(input?.["sarif_file"]).toBe(`\${{ env.REPORTS }}/${category}.sarif`);
      expect(input?.["checkout_path"]).toBe(`\${{ github.workspace }}/scanned`);
      expect(condition).toBe(
        `\${{ !cancelled() && steps.take.outcome == 'success' && contains(fromJSON(needs.code-scan.outputs.sarif), '${category}') }}`,
      );
    }
  });

  it("コメントを投稿できなくても、落とさない", () => {
    const post = sending.steps.find(({ uses }) => uses === "./.github/actions/upsert-pr-comment");

    expect(post?.with?.["marker"]).toBe("<!-- sast-result -->");
    expect(post?.["continue-on-error"]).toBe(true);
    expect(sending.steps.find(({ id }) => id === "head")?.["continue-on-error"]).toBe(true);
  });
});

describe("週次の失敗の知らせ", () => {
  it("走査と送信のどちらが落ちても、取り消されても知らせる", () => {
    const { needs, if: condition } = jobs["notify-failure"];

    expect(needs).toEqual(["code-scan", "code-scan-report"]);
    expect(condition).toContain("contains(needs.*.result, 'failure')");
    expect(condition).toContain("contains(needs.*.result, 'cancelled')");
  });
});
