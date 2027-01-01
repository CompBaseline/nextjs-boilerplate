import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parse } from "yaml";

type Step = {
  readonly id?: string;
  readonly if?: string;
  readonly uses?: string;
  readonly run?: string;
  readonly env?: Readonly<Record<string, string>>;
  readonly with?: Readonly<Record<string, string>>;
  readonly "continue-on-error"?: boolean;
};

const { jobs } = parse(readFileSync(".github/workflows/suppression-expiry.yaml", "utf8")) as {
  jobs: { "suppression-expiry": { steps: readonly Step[] } };
};
const { steps } = jobs["suppression-expiry"];
const expiry = steps.find(({ id }) => id === "expiry");
const subject = steps.find(({ id }) => id === "subject");
const raise = steps.find(({ uses }) => uses === "./.github/actions/upsert-issue");

let room: string;
let report: string;

/**
 * issue の題と本文を選ぶ step を動かす。
 *
 * @returns step の終了コード、選んだ題、issue に載る本文
 */
function choose() {
  const output = join(room, "output");
  writeFileSync(output, "");

  const { status } = spawnSync("bash", ["-e", "-c", subject?.run ?? "exit 99"], {
    env: {
      ...process.env,
      SUPPRESSION_REPORT: report,
      RUN_URL: "https://example.com/runs/1",
      GITHUB_OUTPUT: output,
    },
  });

  return {
    status,
    title: /^title=(.*)$/m.exec(readFileSync(output, "utf8"))?.[1],
    body: readFileSync(report, "utf8"),
  };
}

beforeEach(() => {
  room = mkdtempSync(join(tmpdir(), "suppression-expiry-"));
  report = join(room, "report.md");
});

afterEach(() => {
  rmSync(room, { recursive: true });
});

describe("suppression-expiry の issue", () => {
  // ----- 正常系 -----
  it("検査が本文を書いていれば、その本文を、抑止が残っている題で出す", () => {
    writeFileSync(report, "期限を過ぎた抑止\n");

    expect(choose()).toEqual({
      status: 0,
      title: "[Suppression] 撤回条件を満たした抑止が残っている",
      body: "期限を過ぎた抑止\n",
    });
  });

  it("検査が書く先、題を選ぶ step が読む先、issue の本文が同じファイルを指す", () => {
    const path = expiry?.env?.["SUPPRESSION_REPORT"];

    expect(path).toBeDefined();
    expect(subject?.env?.["SUPPRESSION_REPORT"]).toBe(path);
    expect(raise?.with?.["body-file"]).toBe(path);
    expect(raise?.with?.["title"]).toBe(`\${{ steps.subject.outputs.title }}`);
  });

  // ----- 異常系 -----
  it("検査が本文を書かずに終わっていれば、動いていないことを、実行の URL を添えて出す", () => {
    const { status, title, body } = choose();

    expect(status).toBe(0);
    expect(title).toBe("[Suppression] 抑止の検査が動いていない");
    expect(body).toContain("分かっていません");
    expect(body).toContain("https://example.com/runs/1");
  });

  it("準備で落ちて検査が飛ばされた回も issue にし、取り消した回は issue にしない", () => {
    const condition = `\${{ !cancelled() && steps.expiry.outcome != 'success' }}`;

    expect(subject?.if).toBe(condition);
    expect(raise?.if).toBe(condition);
  });

  it("検査が落ちた回は、issue を作った後に job も落とす", () => {
    const last = steps.at(-1);

    expect(expiry?.["continue-on-error"]).toBe(true);
    expect(last?.if).toBe(`\${{ steps.expiry.outcome == 'failure' }}`);
    expect(last?.run).toBe("exit 1");
  });
});
