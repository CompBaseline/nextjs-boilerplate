import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { applyEgress, rewriteStep, runEgress, WORKFLOW_DIR, workflowNames } from "./apply-check";
import { policyBlock, type StepPolicy } from "./bullfrog-step";
import { type Declaration, parseDeclaration } from "./declaration";

const INDENT = "        ";

const AUDIT_WITH = [`${INDENT}with:`, `${INDENT}  egress-policy: audit`];

/** job 1 つ分の bullfrog の step と、その後ろの checkout。 */
function step(job: string, withLines: readonly string[] = AUDIT_WITH): string {
  return [
    `  ${job}:`,
    "    steps:",
    "      - name: Harden the runner",
    `${INDENT}uses: bullfrogsec/bullfrog@7dee337d # v0.11.1`,
    ...withLines,
    "",
    "      - name: Checkout",
    `${INDENT}uses: actions/checkout@9c091bb2 # v7.0.0`,
    "",
  ].join("\n");
}

/** 方針を当てた後にあるべき step。`with:` の中身は policyBlock が持つ。 */
function applied(job: string, policy: StepPolicy): string {
  return step(job, policyBlock(INDENT, policy));
}

const HEADER = "name: Lint\non: push\n";

const BULLFROG = `${HEADER}jobs:\n${step("lint")}`;

/** BULLFROG へ方針を当てた後にあるべき中身。 */
function lintWith(policy: StepPolicy): string {
  return `${HEADER}jobs:\n${applied("lint", policy)}`;
}

const BLOCK: StepPolicy = { domains: ["github.com", "api.github.com"], ips: [], sudo: false };

const AUDIT: StepPolicy = { domains: null, ips: ["127.0.0.100"], sudo: false };

/** DECLARATION が vrt に当てる方針（sudo を除く）。 */
const VRT = { domains: ["github.com", "mcr.microsoft.com"], ips: ["127.0.0.100"] };

const DECLARATION: Declaration = parseDeclaration(
  [
    "baseline:",
    "  - github.com",
    "ips:",
    "  '127.0.0.100': ローカルの DNS 転送役",
    "workflows:",
    "  vrt:",
    "    - mcr.microsoft.com",
    "jobs:",
    "  vrt:",
    "    build:",
    "      - fonts.example",
    "audit:",
    "  notify: 実行の記録がまだ無い",
    "sudo:",
    "  vrt:",
    "    capture: ホストのパスをマウントする",
  ].join("\n"),
);

let root: string;

/** workflow を 1 本置く。 */
function place(name: string, content = BULLFROG): void {
  writeFileSync(join(root, WORKFLOW_DIR, `${name}.yaml`), content);
}

function read(name: string): string {
  return readFileSync(join(root, WORKFLOW_DIR, `${name}.yaml`), "utf8");
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "egress-apply-"));
  mkdirSync(join(root, WORKFLOW_DIR), { recursive: true });
});

afterEach(() => {
  rmSync(root, { force: true, recursive: true });
});

/** 全 workflow へ宣言を反映し、書いたファイルを返す。 */
function applyAll(): string[] {
  return applyEgress(root, runEgress(root, DECLARATION).changes);
}

describe("WORKFLOW_DIR", () => {
  // ----- 正常系 -----
  it("走査する範囲をリポジトリ相対で示す", () => {
    expect(WORKFLOW_DIR).toBe(".github/workflows");
  });
});

describe("rewriteStep", () => {
  // ----- 正常系 -----
  it("step の with を policyBlock の出力へ差し替え、周りの行を動かさない", () => {
    const { out, malformed, jobs, missing } = rewriteStep(BULLFROG, () => BLOCK);

    expect(out).toBe(lintWith(BLOCK));
    expect(malformed).toEqual([]);
    expect(jobs).toEqual(["lint"]);
    expect(missing).toEqual([]);
  });

  it("監査のままの方針も同じ位置へ差し替える", () => {
    expect(rewriteStep(BULLFROG, () => AUDIT).out).toBe(lintWith(AUDIT));
  });

  it("遮断から監査へ戻すと、遮断の入力を残さない", () => {
    const blocked = rewriteStep(BULLFROG, () => BLOCK).out;

    expect(rewriteStep(blocked, () => AUDIT).out).toBe(lintWith(AUDIT));
  });

  it("step が属する job の名前で方針を引き、見つけた job を返す", () => {
    const data = `${HEADER}jobs:\n${step("lint")}${step("capture")}`;
    const policyOf = (job: string): StepPolicy => ({ ...BLOCK, sudo: job === "capture" });
    const { out, jobs } = rewriteStep(data, policyOf);

    expect(jobs).toEqual(["lint", "capture"]);
    const lint = applied("lint", policyOf("lint"));
    const capture = applied("capture", policyOf("capture"));

    expect(out).toBe(`${HEADER}jobs:\n${lint}${capture}`);
  });

  it("1 つの job に bullfrog が 2 つあれば、その job を 2 度挙げる", () => {
    const twice = step("lint").split("\n").slice(2).join("\n");
    const data = `jobs:\n${step("lint")}${twice}`;

    expect(rewriteStep(data, () => BLOCK).jobs).toEqual(["lint", "lint"]);
  });

  it("既にある with の中身を積み増さずに置き換える", () => {
    const first = rewriteStep(BULLFROG, () => ({ ...BLOCK, ips: ["127.0.0.100"] })).out;
    const narrow: StepPolicy = { ...BLOCK, domains: ["github.com"] };

    expect(rewriteStep(first, () => narrow).out).toBe(lintWith(narrow));
  });

  it("同じ方針を二度当てても結果が変わらない", () => {
    const once = rewriteStep(BULLFROG, () => BLOCK).out;

    expect(rewriteStep(once, () => BLOCK).out).toBe(once);
  });

  it("ファイルの末尾で終わる step も書き換える", () => {
    const uses = `${INDENT}uses: bullfrogsec/bullfrog@7dee337d # v0.11.1`;
    const tail = [uses, ...AUDIT_WITH].join("\n");

    const expected = [uses, ...policyBlock(INDENT, BLOCK)].join("\n");

    expect(rewriteStep(tail, () => BLOCK).out).toBe(expected);
  });

  it("再利用 workflow を呼ぶだけの job は bullfrog が無くても挙げない", () => {
    const notify = "  notify:\n    needs: lint\n    uses: ./.github/workflows/notify.yaml\n";

    expect(rewriteStep(`${BULLFROG}${notify}`, () => BLOCK).missing).toEqual([]);
  });

  it("job と steps のキーに後置コメントがあっても見分ける", () => {
    const data = "jobs: # 一覧\n  lint: # 検査\n    steps: # 手順\n      - run: echo hi\n";

    expect(rewriteStep(data, () => BLOCK).missing).toEqual(["lint"]);
  });

  // ----- 異常系 -----
  it("steps を持つのに bullfrog が無い job を、書き換えずに挙げる", () => {
    const plain = "jobs:\n  lint:\n    steps:\n      - run: echo hi\n";

    expect(rewriteStep(plain, () => BLOCK)).toEqual({
      out: plain,
      malformed: [],
      jobs: [],
      missing: ["lint"],
      read: ["lint"],
      guardLines: [],
    });
  });

  it("jobs の外にある step を直前の job に帰属させない", () => {
    const orphan = step("x").split("\n").slice(1).join("\n");
    const data = `${HEADER}jobs:\n${step("lint")}env:\n  build:\n${orphan}`;

    expect(rewriteStep(data, () => BLOCK).jobs).toEqual(["lint", ""]);
  });

  it("bullfrog の無い job を、jobs の外へ出た時点で閉じて挙げる", () => {
    const orphan = step("x").split("\n").slice(2).join("\n");
    const data = `jobs:\n  test:\n    steps:\n      - run: echo hi\nenv:\n${orphan}`;
    const { missing, jobs } = rewriteStep(data, () => BLOCK);

    expect(missing).toEqual(["test"]);
    expect(jobs).toEqual([""]);
  });

  it("uses: で始まらない行に置いた bullfrog は形の外として挙げる", () => {
    const inline = [
      "jobs:",
      "  lint:",
      "    steps:",
      "      - uses: bullfrogsec/bullfrog@7dee337d # v0.11.1",
      "        with:",
      "          egress-policy: audit",
      "",
    ].join("\n");
    const { out, malformed, missing } = rewriteStep(inline, () => BLOCK);

    expect(malformed).toEqual([4]);
    expect(missing).toEqual([]);
    expect(out).toBe(inline);
  });

  it("bullfrog を名指すコメント行は数えず、step の代わりにもならない", () => {
    const commented = "jobs:\n  lint:\n    steps:\n      # bullfrogsec/bullfrog\n      - run: x\n";
    const { out, malformed, missing } = rewriteStep(commented, () => BLOCK);

    expect(malformed).toEqual([]);
    expect(missing).toEqual(["lint"]);
    expect(out).toBe(commented);
  });

  it("job の名前として読めない行を挙げ、その step を書き換えない", () => {
    const quoted = step("x").replace("  x:", '  "report":');
    const data = `${HEADER}jobs:\n${step("build")}${quoted}`;
    const policyOf = (job: string): StepPolicy =>
      job === "build" ? { ...BLOCK, domains: ["fonts.example"] } : BLOCK;
    const { out, malformed, jobs } = rewriteStep(data, policyOf);

    expect(jobs).toEqual(["build"]);
    expect(malformed).toEqual([data.split("\n").indexOf('  "report":') + 1]);
    expect(out.endsWith(quoted)).toBe(true);
    expect(out.split("fonts.example")).toHaveLength(2);
  });

  it("with が続かない形は書き換えず、行番号を挙げる", () => {
    const odd = `${INDENT}uses: bullfrogsec/bullfrog@7dee337d # v0.11.1\n${INDENT}run: echo\n`;
    const { out, malformed, jobs } = rewriteStep(odd, () => BLOCK);

    expect(malformed).toEqual([1]);
    expect(jobs).toEqual([]);
    expect(out).toBe(odd);
  });

  it("行が続かずに終わる形も書き換えない", () => {
    const odd = `${INDENT}uses: bullfrogsec/bullfrog@7dee337d # v0.11.1`;
    const { out, malformed } = rewriteStep(odd, () => BLOCK);

    expect(malformed).toEqual([1]);
    expect(out).toBe(odd);
  });

  it("with の後で行が尽きる形も書き換えない", () => {
    const odd = `${INDENT}uses: bullfrogsec/bullfrog@7dee337d # v0.11.1\n${INDENT}with:`;
    const { out, malformed } = rewriteStep(odd, () => BLOCK);

    expect(malformed).toEqual([1]);
    expect(out).toBe(odd);
  });

  it("egress-policy が続かない形も書き換えない", () => {
    const odd = [
      `${INDENT}uses: bullfrogsec/bullfrog@7dee337d # v0.11.1`,
      `${INDENT}with:`,
      `${INDENT}  enable-sudo: true`,
      "",
    ].join("\n");
    const { out, malformed } = rewriteStep(odd, () => BLOCK);

    expect(malformed).toEqual([1]);
    expect(out).toBe(odd);
  });
});

describe("workflowNames", () => {
  // ----- 正常系 -----
  it("拡張子を外した名前を並べる", () => {
    place("vrt");
    place("lint");

    expect(workflowNames(root)).toEqual(["lint", "vrt"]);
  });

  // ----- 異常系 -----
  it("yml の定義も数え、YAML 以外は数えない", () => {
    place("vrt");
    writeFileSync(join(root, WORKFLOW_DIR, "lint.yml"), BULLFROG);
    writeFileSync(join(root, WORKFLOW_DIR, "README.md"), "# not a workflow");

    expect(workflowNames(root)).toEqual(["lint", "vrt"]);
  });
});

describe("runEgress", () => {
  // ----- 異常系 -----
  it("食い違いを挙げるだけで、書き換えない", () => {
    place("lint");

    expect(runEgress(root, DECLARATION).changes).toEqual([
      {
        file: `${WORKFLOW_DIR}/lint.yaml`,
        content: lintWith({ ...BLOCK, domains: ["github.com"], ips: ["127.0.0.100"] }),
      },
    ]);
    expect(read("lint")).toBe(BULLFROG);
  });

  it("job・形の外・監査のままを挙げ、固定済みのファイルは食い違いにしない", () => {
    place("lint");
    applyAll();
    place("vrt", `${HEADER}jobs:\n${step("capture")}`);
    place("notify");
    place(
      "odd",
      "jobs:\n  odd:\n    steps:\n      - uses: bullfrogsec/bullfrog@7dee337d # v0.11.1\n",
    );

    const report = runEgress(root, DECLARATION);

    expect(report.changes.map(({ file }) => file)).toEqual([
      `${WORKFLOW_DIR}/notify.yaml`,
      `${WORKFLOW_DIR}/vrt.yaml`,
    ]);
    expect(report.jobs).toEqual(["lint/lint", "notify/lint", "vrt/capture"]);
    expect(report.malformed).toEqual([`${WORKFLOW_DIR}/odd.yaml:4`]);
    expect(report.audited).toEqual(["notify"]);
  });

  it("yml の定義も宣言と突き合わせる", () => {
    writeFileSync(join(root, WORKFLOW_DIR, "lint.yml"), BULLFROG);

    expect(runEgress(root, DECLARATION).changes.map(({ file }) => file)).toEqual([
      `${WORKFLOW_DIR}/lint.yml`,
    ]);
  });

  it.each([
    ["4 桁の字下げ", "jobs:\n    lint:\n        steps:\n            - run: echo hi\n", 2],
    ["1 行で書いた steps", "jobs:\n  lint:\n    steps: [{ run: echo hi }]\n", 2],
    ["引用符付きの job 名", 'jobs:\n  "lint":\n    steps:\n      - run: echo hi\n', 2],
  ])("%s の job を、読み飛ばさずに位置で 1 度だけ挙げる", (_, content, line) => {
    place("lint", content);

    expect(runEgress(root, DECLARATION).malformed).toEqual([`${WORKFLOW_DIR}/lint.yaml:${line}`]);
  });

  it("bullfrog が最初の step でない job を挙げる", () => {
    place("lint", BULLFROG.replace("    steps:\n", "    steps:\n      - run: echo hi\n"));

    const report = runEgress(root, DECLARATION);

    expect(report.exposed).toEqual(["lint/lint"]);
    expect(report.missing).toEqual([]);
  });

  it("最初の step が alias で、本文の中にだけ bullfrog の形がある job を挙げる", () => {
    const [, , ...lines] = step("b").split("\n");
    const quoted = lines.map((line) => `    ${line}`).join("\n");
    const shared = step("a").replace("- name: Harden", "- &g\n        name: Harden");
    const source = `${HEADER}jobs:\n${shared}  b:\n    steps:\n      - *g\n      - run: |\n${quoted}\n`;

    place("lint", source);

    expect(rewriteStep(source, () => BLOCK).jobs).toEqual(["a", "b"]);
    expect(runEgress(root, DECLARATION).exposed).toEqual(["lint/b"]);
  });

  it("最初の step の bullfrog に方針を書けず、後の bullfrog にだけ書ける job を挙げる", () => {
    const [name, steps, ...lines] = step("lint").split("\n");
    const quoted = lines.join("\n").replace("uses: bullfrogsec", '"uses": bullfrogsec');

    place("lint", ["jobs:", name, steps, quoted + lines.join("\n")].join("\n"));

    const report = runEgress(root, DECLARATION);

    expect(report.jobs).toEqual(["lint/lint"]);
    expect(report.exposed).toEqual(["lint/lint"]);
  });

  it("YAML として読めない定義を、違反なしと読まずに投げる", () => {
    place("lint", "jobs: [\n");

    expect(() => runEgress(root, DECLARATION)).toThrow("YAML として読めません");
  });

  it("bullfrog の無い job を workflow/job の形で挙げる", () => {
    place("lint", "jobs:\n  lint:\n    steps:\n      - run: echo hi\n");

    const report = runEgress(root, DECLARATION);

    expect(report.missing).toEqual(["lint/lint"]);
    expect(report.exposed).toEqual([]);
  });
});

describe("applyEgress", () => {
  // ----- 正常系 -----
  it("固有分を持つ workflow にはそれを足し、全 job に IP を書き込む", () => {
    place("vrt");

    expect(applyAll()).toEqual([`${WORKFLOW_DIR}/vrt.yaml`]);
    expect(read("vrt")).toBe(lintWith({ ...VRT, sudo: false }));
  });

  it("sudo を残すと宣言された job にだけ enable-sudo: true を書く", () => {
    place("vrt", `${HEADER}jobs:\n${step("scope")}${step("capture")}`);

    applyAll();

    const scope = applied("scope", { ...VRT, sudo: false });
    const capture = applied("capture", { ...VRT, sudo: true });

    expect(read("vrt")).toBe(`${HEADER}jobs:\n${scope}${capture}`);
  });

  it("job の固有分は、宣言された job にだけ足す", () => {
    place("vrt", `${HEADER}jobs:\n${step("scope")}${step("build")}`);

    applyAll();

    const scope = applied("scope", { ...VRT, sudo: false });
    const build = applied("build", {
      ...VRT,
      domains: [...VRT.domains, "fonts.example"],
      sudo: false,
    });

    expect(read("vrt")).toBe(`${HEADER}jobs:\n${scope}${build}`);
  });

  it("固定済みなら書き込まない", () => {
    place("lint");
    applyAll();

    expect(applyAll()).toEqual([]);
  });

  it("監査のままと宣言された workflow には、監査の方針を書く", () => {
    place("notify");
    applyAll();

    expect(read("notify")).toBe(lintWith(AUDIT));
  });

  it("書き換えたファイルの権限を揃える", () => {
    place("lint");
    chmodSync(join(root, WORKFLOW_DIR, "lint.yaml"), 0o600);
    applyAll();

    expect(statSync(join(root, WORKFLOW_DIR, "lint.yaml")).mode & 0o777).toBe(0o644);
  });
});
