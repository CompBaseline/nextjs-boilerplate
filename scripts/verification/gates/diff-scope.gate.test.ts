import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { parse } from "yaml";

type Step = { id?: string; run?: string; env?: Record<string, string> };

type Call = { args: string[]; env: Record<string, string> };

const TOKEN = "token-for-this-test-".repeat(8);
const ENCODED = Buffer.from(`x-access-token:${TOKEN}`).toString("base64");
const SERVER = "https://git.example.com";
const BASE = "release/v1.0.0";

const action = parse(readFileSync(".github/actions/diff-scope/action.yaml", "utf8"));
const approval = parse(readFileSync(".github/workflows/baseline-approval.yaml", "utf8"));

const steps = {
  "diff-scope": stepOf(action.runs.steps, "decide"),
  "baseline-approval": stepOf(approval.jobs["baseline-approval"].steps, "moved"),
};

type Subject = keyof typeof steps;

/** 元の枝と比べられれば、どちらにも届かないと答える差分。 */
const UNREACHED = { "diff-scope": "docs/a.md", "baseline-approval": "src/a.ts" } as const;

/** 差分が届くときの答えと、届かないときの答え。取れないときは、どちらも届くほうに倒す。 */
const ANSWERS = {
  "diff-scope": { reached: "relevant=true\n", unreached: "relevant=false\n" },
  "baseline-approval": { reached: "moved=true\n", unreached: "moved=false\n" },
} as const;

const WARNINGS = {
  "diff-scope": `::warning::Could not fetch ${BASE}. If the comparison fails too, this check runs in full.`,
  "baseline-approval": `::warning::Could not fetch ${BASE}. If the comparison fails too, the approval label is required.`,
} as const;

const SUBJECTS = ["diff-scope", "baseline-approval"] as const;

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function stepOf(candidates: readonly Step[], id: string): Step & { run: string } {
  const step = candidates.find((candidate) => candidate.id === id);

  if (step?.run === undefined) throw new Error(`step がありません: ${id}`);

  return { ...step, run: step.run };
}

/** 元の枝から分かれ、`changed` だけを変えた枝の checkout を作る。 */
function checkout(changed: string, isShallow: boolean) {
  const root = mkdtempSync(join(tmpdir(), "diff-scope-"));
  const origin = join(root, "origin");
  const work = join(root, "work");
  const env = {
    NODE_ENV: "test" as const,
    PATH: String(process.env["PATH"]),
    HOME: root,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: "t",
    GIT_AUTHOR_EMAIL: "t@example.com",
    GIT_COMMITTER_NAME: "t",
    GIT_COMMITTER_EMAIL: "t@example.com",
  };
  const git = (cwd: string, ...args: string[]) =>
    execFileSync("git", args, { cwd, env, encoding: "utf8", stdio: "pipe" });
  const commit = (path: string) => {
    mkdirSync(dirname(join(origin, path)), { recursive: true });
    writeFileSync(join(origin, path), path);
    git(origin, "add", "--all");
    git(origin, "commit", "--quiet", "--message", path);
  };

  roots.push(root);
  mkdirSync(origin);
  git(origin, "init", "--quiet", "--initial-branch", BASE);
  commit("first.md");
  commit("second.md");
  git(origin, "switch", "--quiet", "--create", "topic");
  commit(changed);
  git(
    root,
    "clone",
    "--quiet",
    "--single-branch",
    "--branch",
    "topic",
    ...(isShallow ? ["--depth=1"] : []),
    `file://${origin}`,
    work,
  );
  // `actions/checkout` と同じく、どの枝を取っても `origin/<枝>` へ入るようにする。
  git(work, "remote", "set-branches", "origin", "*");

  return { root, work, env, git };
}

type Options = {
  changed?: string;
  isShallow?: boolean;
  isRefused?: boolean;
  /** git の記録をファイルに書かせる設定の置き場所。 */
  recording?: "env" | "config";
  /** 失敗させるコマンド。 */
  broken?: string;
  env?: Record<string, string>;
};

/** step を runner と同じ呼び方で動かす。`git` は呼ばれ方を記録してから、本物へ渡す。 */
function decide(subject: Subject, options: Options = {}) {
  const { changed = "src/a.ts", isShallow = true, isRefused = false } = options;
  const { root, work, env, git } = checkout(changed, isShallow);
  const bin = join(root, "bin");
  const calls = join(root, "calls");
  const output = join(root, "output");
  const records = join(root, "records");
  const targets = ["normal", "event", "perf"].map((name) => join(records, name));
  const real = execFileSync("bash", ["-c", "command -v git"], { env, encoding: "utf8" }).trim();
  const refusal = isRefused ? 'if [ "$1" = "fetch" ]; then env; env >&2; exit 128; fi' : "";

  mkdirSync(bin);
  mkdirSync(calls);
  mkdirSync(records);
  writeFileSync(output, "");
  if (options.recording === "config") {
    writeFileSync(
      join(root, ".gitconfig"),
      [
        "[trace2]",
        `normalTarget = ${targets[0]}`,
        `eventTarget = ${targets[1]}`,
        `perfTarget = ${targets[2]}`,
        "configParams = http.*",
        "",
      ].join("\n"),
    );
  }
  if (options.broken !== undefined) {
    writeFileSync(join(bin, options.broken), "#!/bin/bash\necho half | tee /dev/stderr\nexit 1\n", {
      mode: 0o755,
    });
  }
  writeFileSync(
    join(bin, "git"),
    [
      "#!/bin/bash",
      `file="$(mktemp "${calls}/$(printf '%03d' "$(ls "${calls}" | wc -l)").XXXXXX")"`,
      `{ printf '%s\\0' "$#" "$@"; env -0; } > "$file"`,
      refusal,
      `exec "${real}" "$@"`,
      "",
    ].join("\n"),
    { mode: 0o755 },
  );

  const result = spawnSync(
    "bash",
    ["--noprofile", "--norc", "-eo", "pipefail", "-c", steps[subject].run],
    {
      cwd: work,
      encoding: "utf8",
      env: {
        ...env,
        PATH: `${bin}:${env.PATH}`,
        GITHUB_OUTPUT: output,
        GITHUB_SERVER_URL: SERVER,
        BASE_REF: BASE,
        IGNORE: "docs/*",
        ONLY: "",
        TOKEN,
        ...(options.recording === "env" && {
          GIT_TRACE2: targets[0],
          GIT_TRACE2_EVENT: targets[1],
          GIT_TRACE2_PERF: targets[2],
          GIT_TRACE2_CONFIG_PARAMS: "http.*",
        }),
        ...options.env,
      },
    },
  );

  return {
    status: result.status,
    log: result.stdout + result.stderr,
    answer: readFileSync(output, "utf8"),
    config: readFileSync(join(work, ".git/config"), "utf8"),
    records: targets.map((path) => (existsSync(path) ? readFileSync(path, "utf8") : "")),
    isShallow: git(work, "rev-parse", "--is-shallow-repository").trim() === "true",
    calls: execFileSync("ls", [calls], { encoding: "utf8" })
      .split("\n")
      .filter(Boolean)
      .map((name) => callOf(readFileSync(join(calls, name), "utf8"))),
  };
}

function callOf(record: string): Call {
  const [count, ...rest] = record.split("\0");
  const args = rest.slice(0, Number(count));
  const env = Object.fromEntries(
    rest
      .slice(Number(count))
      .filter(Boolean)
      .map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]),
  );

  return { args, env };
}

const isFetch = (call: Call) => call.args.includes("fetch");
const holdsCredential = (value: unknown) =>
  [TOKEN, ENCODED].some((secret) => JSON.stringify(value).includes(secret));

describe.each(SUBJECTS)("%s が元の枝を取る処理", (subject) => {
  // ----- 認証の渡し方 -----
  it("step へは、job の token を渡す", () => {
    expect(steps[subject].env?.["TOKEN"]).toBe(
      subject === "diff-scope" ? `\${{ inputs.github-token }}` : `\${{ github.token }}`,
    );
  });

  it.each([
    ["浅い checkout", true],
    ["全履歴の checkout", false],
  ])("%sで、認証を、サーバーに限った設定として、取得の 1 回にだけ渡す", (_name, isShallow) => {
    const { calls, answer } = decide(subject, { changed: UNREACHED[subject], isShallow });

    expect(answer).toBe(ANSWERS[subject].unreached);

    expect(calls.filter(isFetch)).toHaveLength(1);
    expect(calls.find(isFetch)?.env).toMatchObject({
      GIT_CONFIG_COUNT: "2",
      GIT_CONFIG_KEY_0: `http.${SERVER}/.extraheader`,
      GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${ENCODED}`,
    });
    expect(calls.filter(holdsCredential)).toEqual(calls.filter(isFetch));
    expect(calls.map((call) => call.args).filter(holdsCredential)).toEqual([]);
  });

  it("認証を渡す取得は、ほかの場所への転送に従わない", () => {
    expect(decide(subject).calls.find(isFetch)?.env).toMatchObject({
      GIT_CONFIG_KEY_1: `http.${SERVER}/.followRedirects`,
      GIT_CONFIG_VALUE_1: "false",
    });
  });

  it("認証を、作業フォルダの設定に残さない", () => {
    expect(holdsCredential(decide(subject).config)).toBe(false);
  });

  it("token が空なら、認証なしで取って判定する", () => {
    const { calls, answer, log } = decide(subject, { env: { TOKEN: "" } });

    expect(calls.find(isFetch)?.env).not.toHaveProperty("GIT_CONFIG_COUNT");
    expect(calls.find(isFetch)?.env).not.toHaveProperty("GIT_TRACE2");
    expect(answer).toBe(
      subject === "diff-scope" ? ANSWERS[subject].reached : ANSWERS[subject].unreached,
    );
    expect(log).not.toContain("::add-mask::");
    expect(log).not.toContain("::warning::");
  });

  // ----- 出力 -----
  it.each([
    ["取れたとき", {}],
    ["取れなかったとき", { isRefused: true }],
    ["命令を表示するとき", { env: { SHELLOPTS: "xtrace" } }],
    [
      "詳しい出力を求めたとき",
      {
        env: { GIT_TRACE: "1", GIT_CURL_VERBOSE: "1", GIT_TRACE_CURL: "1", GIT_TRACE_REDACT: "0" },
      },
    ],
  ] satisfies [string, Options][])("%s、認証の値は隠す指示の行にしか出ない", (_name, options) => {
    const lines = decide(subject, options).log.split("\n");

    expect(lines.filter(holdsCredential)).toEqual([`::add-mask::${ENCODED}`]);
  });

  it.each(["env", "config"] as const)(
    "認証の値を、ほかのファイルにも残さない（%s）",
    (recording) => {
      const { calls, records } = decide(subject, { recording, env: { GIT_TRACE_REDACT: "0" } });

      expect(calls.find(isFetch)?.env["GIT_TRACE_REDACT"]).toBe("1");
      expect(records).not.toContain("");
      expect(holdsCredential(records)).toBe(false);
    },
  );

  // ----- 取れなかったとき -----
  it.each([
    ["取得", { isRefused: true }],
    ["認証の準備", { broken: "base64" }],
  ] satisfies [string, Options][])(
    "%sに失敗したら警告を 1 行出し、届くものとして答える",
    (_name, options) => {
      const { status, answer, log } = decide(subject, { changed: UNREACHED[subject], ...options });

      expect(status).toBe(0);
      expect(answer).toBe(ANSWERS[subject].reached);
      expect(log.split("\n").filter((line) => line.startsWith("::warning::"))).toEqual([
        WARNINGS[subject],
      ]);
    },
  );

  it("認証の準備に失敗したら、途中までの値を出さず、取りにも行かない", () => {
    const { calls, log } = decide(subject, { broken: "base64" });

    expect(calls.filter(isFetch)).toEqual([]);
    expect(log).not.toContain("::add-mask::");
    expect(log).not.toContain("half");
  });
});

describe("diff-scope の判定", () => {
  // ----- 正常系 -----
  it("token を渡されなければ、job の token を使う", () => {
    expect(action.inputs["github-token"]).toMatchObject({
      required: false,
      default: `\${{ github.token }}`,
    });
  });

  it.each([
    ["ignore に無いパス", "src/a.ts", { IGNORE: "docs/*", ONLY: "" }, "reached"],
    ["ignore に在るパス", "docs/a.md", { IGNORE: "docs/*", ONLY: "" }, "unreached"],
    ["only に在るパス", "mise.toml", { IGNORE: "", ONLY: "mise.toml" }, "reached"],
    ["only に無いパス", "src/a.ts", { IGNORE: "", ONLY: "mise.toml" }, "unreached"],
  ] as const)("%sだけの差分に、取った枝と比べて答える", (_name, changed, env, answer) => {
    expect(decide("diff-scope", { changed, env }).answer).toBe(ANSWERS["diff-scope"][answer]);
  });

  it.each([
    ["浅い checkout は、浅いまま 1 つだけ取る", true],
    ["全履歴の checkout は、全履歴のまま取る", false],
  ])("%s", (_name, isShallow) => {
    const result = decide("diff-scope", { isShallow });

    expect(result.isShallow).toBe(isShallow);
    expect(result.calls.find(isFetch)?.args.includes("--depth=1")).toBe(isShallow);
  });
});

describe("baseline-approval の判定", () => {
  // ----- 正常系 -----
  it.each([
    ["基準画像", "baseline/images", "reached"],
    ["ほかのファイル", "src/a.ts", "unreached"],
  ] as const)("%sだけの差分に、取った枝と比べて答える", (_name, changed, answer) => {
    expect(decide("baseline-approval", { changed }).answer).toBe(
      ANSWERS["baseline-approval"][answer],
    );
  });
});
