import { execFileSync, spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it, onTestFinished } from "vitest";
import { parse } from "yaml";
import { z } from "zod";

import { ANSWER_SCHEMA, type Concern, renderIntegrationBody } from "../../closed-loop/integration";
import { renderObservation } from "../../closed-loop/observation";
import { renderWorkerObservation } from "../../closed-loop/worker-feedback";

const repo = path.resolve(import.meta.dirname, "../../..");
const tsx = import.meta.resolve("tsx");
const timeout = 60_000;
const ORIGIN = "example/weekly";
const PERIOD = ["--from", "2026-09-01", "--to", "2026-09-07"];
const SECRET = "Ab3".repeat(20);
const MARKER = "zq7m";
const SCHEDULED_AT = `--import=data:text/javascript,Date.now=()=>${Date.parse("2026-09-06T22:00:00Z")}`;
const RAW_ERROR = "RAW_ERROR_FROM_GH";

const call = z.object({
  args: z.array(z.string()),
  host: z.string().optional(),
  prompt: z.string().optional(),
  repo: z.string().optional(),
  token: z.string().optional(),
});

const mockGh = `#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
const file = (name) => path.join(process.env.WEEKLY_FIXTURE, name);
const read = (name) => JSON.parse(fs.readFileSync(file(name), "utf8"));
const args = process.argv.slice(2);
const { GH_HOST: host, GH_PROMPT_DISABLED: prompt, GH_REPO: repo, GH_TOKEN: token } = process.env;
fs.appendFileSync(file("calls"), JSON.stringify({ args, host, prompt, repo, token }) + "\\n");
console.error("${RAW_ERROR}");
if (token !== "fixture") process.exit(98);
if (args[0] === "api" && args[1] === "graphql") {
  const query = args.find((arg) => arg.startsWith("query=")).replaceAll(/#.*/g, "");
  if (query.includes("query WorkerComments")) {
    const cursor = Number((args.find((arg) => arg.startsWith("cursor=")) ?? "cursor=0").slice(7));
    const pages = read("worker-pages.json");
    const hasNextPage = cursor + 1 < pages.length;
    console.log(JSON.stringify({ data: { repository: {
      nameWithOwner: read("name.json"), issue: {
        number: 40, state: "OPEN", body: "<!-- closed-loop-worker-sink:v1 -->",
        labels: { nodes: [{ name: "feedback-worker-observations" }], pageInfo: { hasNextPage: false } },
        comments: { nodes: pages[cursor], pageInfo: { hasNextPage, endCursor: hasNextPage ? String(cursor + 1) : null } },
      },
    } } }));
    process.exit(0);
  }
  if (query.includes('"feedback-worker-observations"')) {
    console.log(JSON.stringify({ data: { repository: {
      nameWithOwner: read("name.json"),
      issues: { nodes: fs.existsSync(file("worker-pages.json")) ? [{ number: 40, body: "<!-- closed-loop-worker-sink:v1 -->" }] : [], pageInfo: { hasNextPage: false, endCursor: null } },
    } } }));
    process.exit(0);
  }
  if (query.includes('"feedback-integration"')) {
    if (!/filterBy: \\{ labels: \\["feedback-integration"\\], states: \\[OPEN, CLOSED\\] \\}/.test(query)) process.exit(99);
    if (fs.existsSync(file("deny-integrations"))) process.exit(1);
    const all = read("integrations.json");
    const at = Number((args.find((arg) => arg.startsWith("cursor=")) ?? "cursor=0").slice("cursor=".length));
    const more = at + 1 < all.length;
    console.log(JSON.stringify({ data: { repository: { nameWithOwner: read("name.json"), issues: {
      nodes: all.slice(at, at + 1),
      pageInfo: { hasNextPage: more, endCursor: more ? String(at + 1) : null },
    } } } }));
    process.exit(0);
  }
  if (!/issues\\([^)]*filterBy:\\s*\\{\\s*labels:\\s*\\[\\s*"feedback"\\s*\\]/.test(query)) process.exit(99);
  const pages = read("pages.json");
  const cursor = args.find((arg) => arg.startsWith("cursor="));
  const index = cursor === undefined ? 0 : Number(cursor.slice("cursor=".length));
  const hasNextPage = index + 1 < pages.length;
  console.log(JSON.stringify({ data: { repository: { ...(/repository\\(\\s*owner:\\s*\\$owner,\\s*name:\\s*\\$repo\\s*\\)\\s*\\{\\s*nameWithOwner\\s+issues\\(/.test(query) && { nameWithOwner: read("name.json") }), issues: {
    nodes: pages[index],
    pageInfo: { hasNextPage, endCursor: hasNextPage ? String(index + 1) : null },
  } } } }));
} else if (args.includes("GET") && args.at(-1)?.includes("/pulls/")) {
  const number = Number(args.at(-1).split("/").at(-1));
  const timing = read("pulls.json")[number];
  if (timing === undefined) process.exit(1);
  console.log(JSON.stringify({ number, ...timing, base: { repo: { full_name: "example/weekly" } } }));
} else if (args[0] === "issue" && args[1] === "create") {
  if (!args[args.indexOf("--body") + 1] || !args.includes("--body")) process.exit(97);
  const url = read("created.json")[args[args.indexOf("--title") + 1]];
  if (url === undefined) process.exit(1);
  const made = { number: Number(url.split("/").at(-1)), title: args[args.indexOf("--title") + 1], body: args[args.indexOf("--body") + 1] };
  if (made.number && args[args.indexOf("--label") + 1] === "feedback-integration") fs.writeFileSync(file("integrations.json"), JSON.stringify([...read("integrations.json"), made]));
  console.log(url);
} else if (args[0] === "issue" && args[1] === "close") {
  if (read("unclosable.json").includes(Number(args[2]))) process.exit(1);
} else {
  process.exit(99);
}
`;

function issue(number: number, improvement: string, createdAt = "2026-09-03T00:00:00Z") {
  return {
    number,
    body: `${renderObservation({
      windowId: `w1-${number}`,
      openedAt: 1,
      closedAt: 2,
      phases: [],
    })}\n\n## 改善案\n\n${improvement}\n`,
    createdAt,
    closedAt: null,
    stateReason: null,
    labels: {
      nodes: [{ name: "feedback" }, { name: "feedback/skill" }],
      pageInfo: { hasNextPage: false },
    },
  };
}

function setup(pages: readonly (readonly ReturnType<typeof issue>[])[]) {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "closed-loop-weekly-")));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const main = path.join(root, "main");
  const other = path.join(root, "other");
  const bin = path.join(root, "bin");
  for (const directory of [main, other, bin]) mkdirSync(directory);
  for (const name of ["closed-loop", "lib"]) {
    cpSync(path.join(repo, "scripts", name), path.join(main, "scripts", name), { recursive: true });
  }
  symlinkSync(path.join(repo, "node_modules"), path.join(main, "node_modules"));
  writeFileSync(path.join(bin, "gh"), mockGh, { mode: 0o700 });
  writeFileSync(
    path.join(bin, "claude"),
    `#!/usr/bin/env node
const fs = require("node:fs");
const file = (name) => process.env.WEEKLY_FIXTURE + "/" + name;
fs.writeFileSync(file("model-args"), JSON.stringify(process.argv.slice(2)));
fs.writeFileSync(file("model-input"), fs.readFileSync(0));
process.stdout.write(fs.readFileSync(file("concerns")));
`,
    {
      mode: 0o700,
    },
  );
  writeFileSync(path.join(root, "pages.json"), JSON.stringify(pages));
  writeFileSync(path.join(root, "created.json"), "{}");
  writeFileSync(path.join(root, "integrations.json"), "[]");
  writeFileSync(path.join(root, "name.json"), JSON.stringify(ORIGIN));
  writeFileSync(path.join(root, "unclosable.json"), "[]");
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    WEEKLY_FIXTURE: root,
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
    GH_TOKEN: "fixture",
    PATH: [bin, path.dirname(process.execPath), process.env["PATH"]].join(path.delimiter),
  };
  const variables = execFileSync("git", ["rev-parse", "--local-env-vars"], { encoding: "utf8" });
  for (const name of variables.trim().split("\n")) Reflect.deleteProperty(env, name);

  function git(cwd: string, ...args: string[]) {
    execFileSync("git", args, { cwd, env, stdio: "pipe", timeout: 5_000 });
  }
  git(main, "init", "-q");
  git(main, "remote", "add", "origin", `https://github.com/${ORIGIN}.git`);
  git(main, "remote", "add", "upstream", "https://github.com/example/upstream.git");
  git(other, "init", "-q");
  git(other, "remote", "add", "origin", "https://github.com/example/upstream.git");

  return {
    root,
    main,
    other,
    env,
    git,
    concerns(
      answer: string | readonly Concern[],
      created: Readonly<Record<string, string>>,
      unclosable: number[] = [],
    ) {
      const text = {
        type: "result",
        subtype: "success",
        is_error: false,
        structured_output: { concerns: answer },
      };
      writeFileSync(
        path.join(root, "concerns"),
        typeof answer === "string" ? answer : JSON.stringify(text),
      );
      writeFileSync(path.join(root, "created.json"), JSON.stringify(created));
      writeFileSync(path.join(root, "unclosable.json"), JSON.stringify(unclosable));
    },
    weekly(...args: string[]) {
      const result = spawnSync(
        process.execPath,
        ["--import", tsx, "scripts/closed-loop/weekly/index.ts", ...args],
        { cwd: main, env, encoding: "utf8", timeout: 20_000 },
      );
      if (result.error) throw result.error;

      return { status: result.status, output: result.stdout + result.stderr };
    },
    calls() {
      const file = path.join(root, "calls");

      return existsSync(file)
        ? readFileSync(file, "utf8")
            .trim()
            .split("\n")
            .map((line) => call.parse(JSON.parse(line)))
        : [];
    },
  };
}

type Fixture = ReturnType<typeof setup>;

function closedBy(fixture: Fixture): readonly number[] {
  return fixture
    .calls()
    .filter(({ args }) => args[1] === "close")
    .map(({ args }) => Number(args[2]));
}

function urlOf(number: number, slug = ORIGIN): string {
  return `https://github.com/${slug}/issues/${number}`;
}

describe("週次の宛先", { timeout }, () => {
  it("引き継いだ環境変数や upstream に依らず、読み取り・作成・終了のすべてを origin に向ける", () => {
    const fixture = setup([[issue(1, "手順を減らす")], [issue(2, "文書を直す")]]);
    fixture.concerns([{ title: "skill: 手順", sources: [1, 2], body: "説明" }], {
      "skill: 手順": urlOf(10),
    });
    Object.assign(fixture.env, {
      GIT_DIR: path.join(fixture.other, ".git"),
      GIT_WORK_TREE: fixture.other,
      GH_REPO: "example/upstream",
      GH_HOST: "git.example.com",
    });
    const { status, output } = fixture.weekly(...PERIOD, "--consolidate");
    const calls = fixture.calls();

    expect(status, output).toBe(0);
    expect(calls.map(({ args }) => args.slice(0, 2).join(" "))).toEqual([
      "api graphql",
      "api graphql",
      "api graphql",
      "api graphql",
      "issue create",
      "issue close",
      "issue close",
    ]);
    for (const { args, ...environment } of calls) {
      expect(environment).toEqual({ host: "github.com", prompt: "1", token: "fixture" });
      if (args[0] === "api") {
        expect(args).toEqual(expect.arrayContaining(["owner=example", "repo=weekly"]));
      } else {
        expect(args[args.indexOf("-R") + 1]).toBe(ORIGIN);
      }
    }
    expect(closedBy(fixture)).toEqual([1, 2]);

    const { args: created } = z
      .object({ args: z.array(z.string()) })
      .parse(calls.find(({ args }) => args[1] === "create"));
    const body = created[created.indexOf("--body") + 1];
    expect(body).toContain("説明");
    expect(body).toContain("- #1\n- #2");
    expect(JSON.parse(readFileSync(path.join(fixture.root, "model-args"), "utf8"))).toEqual([
      "-p",
      "--safe-mode",
      "--tools",
      "",
      "--strict-mcp-config",
      "--no-session-persistence",
      "--model",
      "sonnet",
      "--output-format",
      "json",
      "--json-schema",
      JSON.stringify(ANSWER_SCHEMA),
    ]);
  });

  it("GitHub が origin と別の名前で答えたら、何も書き込まず、名前を出さずに止まる", () => {
    const fixture = setup([[issue(1, "手順を減らす")]]);
    writeFileSync(path.join(fixture.root, "name.json"), JSON.stringify("example/renamed"));
    fixture.concerns([{ title: "skill: 手順", sources: [1], body: "説明" }], {
      "skill: 手順": urlOf(10),
    });
    const { status, output } = fixture.weekly(...PERIOD, "--consolidate");

    expect(status).toBe(1);
    expect(output).toContain("いまの名前に直してください");
    expect(output).not.toContain("example/");
    expect(fixture.calls()).toHaveLength(1);
  });

  it("起票の返事が別の名前のリポジトリなら、残りの起票と閉鎖を止め、作った番号と直す所を示す", () => {
    const fixture = setup([[issue(1, "a を直す"), issue(2, "b を直す"), issue(3, "c を直す")]]);
    fixture.concerns(
      ["doc: 文書", "skill: 手順", "ci: 検査"].map((title, index) => ({
        title,
        sources: [index + 1],
        body: "説明",
      })),
      {
        "doc: 文書": urlOf(10),
        "skill: 手順": urlOf(11, "example/renamed"),
        "ci: 検査": urlOf(12),
      },
    );
    const { status, output } = fixture.weekly(...PERIOD, "--consolidate");

    expect(status).toBe(1);
    expect(fixture.calls().filter(({ args }) => args[1] === "create")).toHaveLength(2);
    expect(closedBy(fixture)).toEqual([]);
    expect(output).toContain("いまの名前に直してください");
    expect(output).toContain("作った issue: #10 #11");
    expect(output).not.toContain("example/renamed");
  });

  it("モデルを動かせなければ、確かめる所を示し、何も書き込まない", () => {
    const fixture = setup([[issue(1, "手順を減らす")]]);
    const { output } = fixture.weekly(...PERIOD, "--consolidate");

    expect(output).toContain("claude が動くか、版が古くないか");
    expect(fixture.calls()).toHaveLength(3);
  });

  it("ほかのリポジトリの中に置いた写しでは、GitHub に問い合わせずに止まる", () => {
    const fixture = setup([[issue(1, "手順を減らす")]]);
    rmSync(path.join(fixture.main, ".git"), { recursive: true });
    fixture.git(fixture.root, "init", "-q");
    fixture.git(fixture.root, "remote", "add", "origin", "https://github.com/example/parent.git");
    const { status, output } = fixture.weekly(...PERIOD);

    expect(status).toBe(1);
    expect(output).toContain("作業ツリーの根");
    expect(output).not.toContain("example/");
    expect(fixture.calls()).toEqual([]);
  });

  it("根拠ごとに、統合先をすべて挙げ、完了とは別の理由で閉じる", () => {
    const fixture = setup([[issue(1, "a を直す"), issue(2, "b を直す"), issue(3, "c を直す")]]);
    fixture.concerns(
      [
        { title: "doc: 文書", sources: [1, 2], body: "説明" },
        { title: "skill: 手順", sources: [2, 3], body: "説明" },
      ],
      {
        "doc: 文書": urlOf(10),
        "skill: 手順": urlOf(100),
      },
    );
    const { status, output } = fixture.weekly(...PERIOD, "--consolidate");
    const closed = fixture.calls().filter(({ args }) => args[1] === "close");

    expect(status, output).toBe(0);
    expect(
      closed.map(({ args }) => [
        args[2],
        args[args.indexOf("--reason") + 1],
        args[args.indexOf("--comment") + 1]?.match(/#\d+/g),
      ]),
    ).toEqual([
      ["1", "not planned", ["#10"]],
      ["2", "not planned", ["#10", "#100"]],
      ["3", "not planned", ["#100"]],
    ]);
  });

  it.each([
    ["GitHub 以外", ["set-url", "origin", `https://name:${"x".repeat(8)}@git.example.com/o/r`]],
    ["取得先と違う push 先", ["set-url", "--push", "origin", "https://github.com/example/pushed"]],
  ])("origin が%sを指すなら、GitHub に問い合わせず、URL を出さずに止まる", (_, args) => {
    const fixture = setup([[issue(1, "手順を減らす")]]);
    fixture.git(fixture.main, "remote", ...args);
    const { status, output } = fixture.weekly(...PERIOD);

    expect(status).toBe(1);
    expect(output).toContain("取得先と push 先");
    expect(output).not.toContain("://");
    expect(fixture.calls()).toEqual([]);
  });
});

describe("週次の期間", { timeout }, () => {
  it("月曜の始まりから日曜の終わりまでに投稿された所見だけを報告する", () => {
    const fixture = setup([
      [
        issue(1, "直前", "2026-08-30T14:59:59Z"),
        issue(2, "始まり", "2026-08-30T15:00:00Z"),
        issue(3, "終わり", "2026-09-06T14:59:59Z"),
        issue(4, "直後", "2026-09-06T15:00:00Z"),
      ],
    ]);
    const { status, output } = fixture.weekly("--from", "2026-08-31", "--to", "2026-09-06");

    expect(status, output).toBe(0);
    expect(output).toContain("所見 2 件");
    expect(output).toContain("#2 始まり");
    expect(output).toContain("#3 終わり");
    expect(output).not.toContain("直前");
    expect(output).not.toContain("直後");
  });
});

describe("週次の引数", { timeout }, () => {
  it.each([
    ["知らない引数", ["--from", "2026-09-01", "memo-text"], "引数を読めません"],
    ["値の無い指定", ["--from"], "引数を読めません"],
    ["暦に無い日", ["--from=2026-02-29"], "解釈できない"],
    ["日付に続けた語", ["--from=2026-09-01 memo-text"], "YYYY-MM-DD"],
  ])("%sは、GitHub に問い合わせず、入力を写さずに止まる", (_, args, reason) => {
    const fixture = setup([[]]);
    const { status, output } = fixture.weekly(...args);

    expect(status).toBe(1);
    expect(output).toContain(reason);
    expect(output).not.toContain("memo-text");
    expect(output).not.toContain("2026-02-29");
    expect(fixture.calls()).toEqual([]);
  });
});

describe("週次の workflow が渡す期間", { timeout }, () => {
  const source = readFileSync(path.join(repo, ".github/workflows/closed-loop-weekly.yaml"), "utf8");
  const { jobs } = z
    .object({
      jobs: z.object({
        remeasure: z.object({
          steps: z.array(
            z.object({
              name: z.string().optional(),
              run: z.string().optional(),
              env: z.record(z.string(), z.string()).optional(),
            }),
          ),
        }),
      }),
    })
    .parse(parse(source));
  const step = jobs.remeasure.steps.find(({ name }) => name === "Re-measure the period");

  function remeasure(event: unknown) {
    const fixture = setup([[]]);
    const root = path.dirname(fixture.main);
    writeFileSync(path.join(root, "event.json"), JSON.stringify(event));
    writeFileSync(
      path.join(root, "bin", "pnpm"),
      `#!/bin/sh\n[ "$1 $2 $3" = "exec tsx scripts/closed-loop/weekly" ] || exit 99\nscript=$3\nshift 3\nexec node --import '${tsx}' "$script/index.ts" "$@"\n`,
      { mode: 0o700 },
    );
    const summary = path.join(root, "summary");
    const { GH_TOKEN: _unused, ...inherited } = fixture.env;
    const wired = Object.fromEntries(
      Object.entries(step?.env ?? {}).map(([name, value]) => [
        name,
        value.replaceAll(/\$\{\{ secrets\.GITHUB_TOKEN \}\}/g, "fixture"),
      ]),
    );
    const result = spawnSync(
      "bash",
      ["-ex", "-c", (step?.run ?? "").replaceAll("/tmp/", "$FIXTURE_ROOT/")],
      {
        cwd: fixture.main,
        env: {
          ...inherited,
          ...wired,
          NODE_OPTIONS: SCHEDULED_AT,
          FIXTURE_ROOT: root,
          GITHUB_EVENT_PATH: path.join(root, "event.json"),
          GITHUB_STEP_SUMMARY: summary,
        },
        encoding: "utf8",
        timeout: 20_000,
      },
    );

    return {
      status: result.status,
      log: result.stdout + result.stderr,
      summary: readFileSync(summary, "utf8"),
      calls: fixture.calls(),
    };
  }

  it("GitHub の認証には、実行ごとに発行されるトークンだけを渡す", () => {
    expect(step?.env?.["GH_TOKEN"]).toMatch(/^\$\{\{ secrets\.GITHUB_TOKEN \}\}$/);
  });

  it("入力の値を、workflow の式で展開しない", () => {
    expect(source).not.toMatch(/\$\{\{[^}]*(?:inputs\.(?:from|to)\b|github\.event\b)/);
  });

  it.each([
    [
      "両端の指定",
      { inputs: { from: "2026-09-01", to: "2026-09-03" } },
      "2026-09-01 〜 2026-09-03",
    ],
    ["from だけの指定", { inputs: { from: "2026-09-01", to: "" } }, "2026-09-01 〜 2026-09-07"],
    ["to だけの指定", { inputs: { from: "", to: "2026-09-10" } }, "2026-09-04 〜 2026-09-10"],
  ])("手動実行では、%sの期間を報告する", (_, event, period) => {
    const { status, log, summary } = remeasure(event);

    expect(status, log).toBe(0);
    expect(log).toContain(`期間 ${period}`);
    expect(summary).toContain(`期間 ${period}`);
  });

  it("定期実行では、引数の無い実行と同じ期間を報告する", () => {
    const { status, log, summary } = remeasure({ schedule: "0 22 * * 0" });
    const direct = setup([[]]);
    direct.env["NODE_OPTIONS"] = SCHEDULED_AT;

    expect(status, log).toBe(0);
    for (const report of [summary, direct.weekly().output]) {
      expect(report).toContain("期間 2026-08-31 〜 2026-09-06");
    }
  });

  it("日付でない入力は、問い合わせず、値をどこにも出さずに失敗とする", () => {
    const { status, log, summary, calls } = remeasure({ inputs: { from: SECRET, to: "" } });

    expect(status, log).toBe(1);
    expect(log).toContain("日付は YYYY-MM-DD で指定する");
    expect(log).not.toContain(SECRET);
    expect(summary).not.toContain(SECRET);
    expect(calls).toEqual([]);
  });

  it("イベントと期間の引数を同時に渡したら、問い合わせずに断る", () => {
    const fixture = setup([[]]);
    const { status, output } = fixture.weekly("--event", ...PERIOD);

    expect(status).toBe(1);
    expect(output).toContain("一緒に使えません");
    expect(fixture.calls()).toEqual([]);
  });

  it("イベントの無い場所では、使える場所を示して止まる", () => {
    const fixture = setup([[]]);
    Reflect.deleteProperty(fixture.env, "GITHUB_EVENT_PATH");
    const { status, output } = fixture.weekly("--event");

    expect(status).toBe(1);
    expect(output).toContain("GitHub Actions の中だけ");
  });
});

describe("週次の公開範囲", { timeout }, () => {
  const NAMED: readonly (readonly [string, string])[] = [
    ["オプションに渡した値", ["--db-token", `"${MARKER}"`].join(" ")],
    ["認証のヘッダーの値", ["Authorization", `鍵${MARKER}`].join(": ")],
    ["トークンの項目の値", ["token", `12.${MARKER}`].join(": ")],
    ["パスワードの変数の値", ["DB_PASS", MARKER].join("=")],
    ["囲んだパスワードの値", ["password", `"鍵 ${MARKER}"`].join(": ")],
  ];

  const HELD: typeof NAMED = [["値だけで分かる形", `値は ${SECRET}`], ...NAMED];

  it.each(HELD)(
    "投稿済みの所見に秘密らしい形（%s）があっても、報告に出さず、所見としては数える",
    (_, text) => {
      const fixture = setup([[issue(1, text), issue(2, "手順を減らす")]]);
      const { status, output } = fixture.weekly(...PERIOD);

      expect(status, output).toBe(0);
      expect(output).not.toContain(SECRET);
      expect(output).not.toContain(MARKER);
      expect(output).toContain("所見 2 件");
      expect(output).toContain("#2 手順を減らす");
      expect(fixture.calls()).toHaveLength(2);
    },
  );

  it.each(NAMED)("本文に%sを含む関心を投稿せず、その根拠を閉じない", (_, text) => {
    const fixture = setup([[issue(1, "a を直す"), issue(2, "b を直す")]]);
    fixture.concerns(
      [
        { title: "doc: 文書", sources: [1], body: text },
        { title: "skill: 手順", sources: [2], body: "説明" },
      ],
      {
        "doc: 文書": urlOf(10),
        "skill: 手順": urlOf(11),
      },
    );
    const { status, output } = fixture.weekly(...PERIOD, "--consolidate");

    expect(status, output).toBe(0);
    expect(fixture.calls().filter(({ args }) => args[1] === "create")).toHaveLength(1);
    expect(closedBy(fixture)).toEqual([2]);
    expect(output).not.toContain(MARKER);
  });

  it("秘密らしい形を含む関心だけを投稿せず、その根拠を閉じない", () => {
    const fixture = setup([[issue(1, "a を直す"), issue(2, "b を直す"), issue(3, "c を直す")]]);
    fixture.concerns(
      [
        { title: SECRET, sources: [1, 2], body: "説明" },
        { title: "skill: 手順", sources: [1, 3], body: "説明" },
      ],
      {
        "skill: 手順": urlOf(10),
        [SECRET]: urlOf(11),
      },
    );
    const { status, output } = fixture.weekly(...PERIOD, "--consolidate");
    const created = fixture.calls().filter(({ args }) => args[1] === "create");

    expect(status, output).toBe(0);
    expect(created).toHaveLength(1);
    expect(closedBy(fixture)).toEqual([3]);
    expect(output).toContain("1 の関心は投稿せず、その大元も閉じません: 根拠 #1 #2");
    expect(output).not.toContain(SECRET);
  });

  it.each([
    ["根拠の無い関心", { title: "doc: 文書", sources: [], body: "説明" }],
    ["説明の無い関心", { title: "doc: 文書", sources: [2], body: "" }],
    ["知らない番号を挙げた関心", { title: "doc: 文書", sources: [99], body: "説明" }],
    ["同じ題の関心", { title: "skill: 手順", sources: [2], body: "説明" }],
  ])("%sが 1 つでもあれば、何も作らず、何も閉じず、やり直すよう伝える", (_, concern) => {
    const fixture = setup([[issue(1, "a を直す"), issue(2, "b を直す")]]);
    fixture.concerns([{ title: "skill: 手順", sources: [1], body: "説明" }, concern], {
      "skill: 手順": urlOf(10),
      "doc: 文書": urlOf(11),
    });
    const { status, output } = fixture.weekly(...PERIOD, "--consolidate");

    expect(status, output).toBe(1);
    expect(fixture.calls()).toHaveLength(3);
    expect(output).toContain("もう一度実行してください");
    expect(output).toContain("何も作らず、何も閉じていません");
  });

  it.each([
    ["作成に失敗した", undefined],
    ["返事から番号を読めない", "https://github.com/example/weekly"],
  ])("%s関心の根拠は閉じず、ほかの関心の根拠だけを閉じる", (_, url) => {
    const fixture = setup([[issue(1, "a を直す"), issue(2, "b を直す"), issue(3, "c を直す")]]);
    fixture.concerns(
      [
        { title: "doc: 文書", sources: [1, 2], body: "説明" },
        { title: "skill: 手順", sources: [2, 3], body: "説明" },
      ],
      { "skill: 手順": urlOf(10), ...(url === undefined ? {} : { "doc: 文書": url }) },
      [3],
    );
    const { status, output } = fixture.weekly(...PERIOD, "--consolidate");

    expect(status, output).toBe(1);
    expect(closedBy(fixture)).toEqual([3]);
    expect(output).toContain("統合 issue を作れませんでした（この関心だけ飛ばす）: 根拠 #1 #2");
    expect(output).toContain("#3 を閉じられませんでした（畳み先 #10）");
    expect(output).toContain("#2 は開いたままです（畳み先 #10）");
    expect(output).toContain("もう一度は畳みません");
    expect(output).not.toContain(RAW_ERROR);
  });

  it("起票か終了に失敗した回の次は、残った所見だけを畳み、作った関心を作り直さない", () => {
    const fixture = setup([[issue(1, "a を直す"), issue(2, "b を直す"), issue(3, "c を直す")]]);
    const answer = [
      { title: "doc: 文書", sources: [1, 2], body: "説明" },
      { title: "skill: 手順", sources: [2, 3], body: "説明" },
    ];
    fixture.concerns(answer, { "skill: 手順": urlOf(10) }, [3]);
    expect(fixture.weekly(...PERIOD, "--consolidate").status).toBe(1);

    fixture.concerns([{ title: "doc: 文書", sources: [1], body: "説明" }], {
      "doc: 文書": urlOf(11),
      "skill: 手順": urlOf(12),
    });
    const { status, output } = fixture.weekly(...PERIOD, "--consolidate");
    const created = fixture.calls().filter(({ args }) => args[1] === "create");

    expect(status, output).toBe(0);
    expect(created.map(({ args }) => args[args.indexOf("--title") + 1])).toEqual([
      "doc: 文書",
      "skill: 手順",
      "doc: 文書",
    ]);
    expect(closedBy(fixture)).toEqual([3, 1]);
    const asked = readFileSync(path.join(fixture.root, "model-input"), "utf8");
    expect(asked.match(/^## 所見 #\d+$/gm)).toEqual(["## 所見 #1"]);
    expect(output).toContain("#2 は開いたままです（畳み先 #10）");
    expect(output).toContain("#3 は開いたままです（畳み先 #10）");
  });

  it("起票だけに失敗した回も、失敗で終わる", () => {
    const fixture = setup([[issue(1, "a を直す")]]);
    fixture.concerns([{ title: "doc: 文書", sources: [1], body: "説明" }], {});
    const { status, output } = fixture.weekly(...PERIOD, "--consolidate");

    expect(status, output).toBe(1);
    expect(closedBy(fixture)).toEqual([]);
  });

  it("起票できても、大元を 1 つでも閉じられなければ失敗で終わる", () => {
    const fixture = setup([[issue(1, "a を直す"), issue(2, "b を直す")]]);
    fixture.concerns(
      [{ title: "doc: 文書", sources: [1, 2], body: "説明" }],
      { "doc: 文書": urlOf(10) },
      [1],
    );
    const { status, output } = fixture.weekly(...PERIOD, "--consolidate");

    expect(status, output).toBe(1);
    expect(closedBy(fixture)).toEqual([1, 2]);
    expect(output).toContain("#1 を閉じられませんでした（畳み先 #10）");
  });

  it("すべての所見に畳み先があれば、モデルを呼ばず、何も書き込まずに畳み先を知らせる", () => {
    const fixture = setup([[issue(1, "a を直す")]]);
    const body = renderIntegrationBody({ title: "x", sources: [1, 7], body: "説明" });
    writeFileSync(
      path.join(fixture.root, "integrations.json"),
      JSON.stringify([{ number: 10, body }]),
    );
    const { status, output } = fixture.weekly(...PERIOD, "--consolidate");

    expect(status, output).toBe(0);
    expect(output).toContain("#1 は開いたままです（畳み先 #10）");
    expect(output).not.toContain("#7");
    expect(existsSync(path.join(fixture.root, "model-args"))).toBe(false);
    expect(fixture.calls()).toHaveLength(3);
  });

  it("前の統合の 2 ページ目にある根拠も、畳み先があるとみなす", () => {
    const fixture = setup([[issue(1, "a を直す")]]);
    const bodies = [7, 1].map((source) =>
      renderIntegrationBody({ title: "x", sources: [source], body: "説明" }),
    );
    writeFileSync(
      path.join(fixture.root, "integrations.json"),
      JSON.stringify(bodies.map((body, index) => ({ number: 10 + index, body }))),
    );
    const { status, output } = fixture.weekly(...PERIOD, "--consolidate");

    expect(status, output).toBe(0);
    expect(output).toContain("#1 は開いたままです（畳み先 #11）");
    expect(existsSync(path.join(fixture.root, "model-args"))).toBe(false);
  });

  it("前の統合を読めなければ、モデルを呼ばず、何も作らず、何も閉じない", () => {
    const fixture = setup([[issue(1, "a を直す")]]);
    writeFileSync(path.join(fixture.root, "deny-integrations"), "");
    const { status, output } = fixture.weekly(...PERIOD, "--consolidate");

    expect(status).toBe(1);
    expect(output).toContain("何も作らず、何も閉じていません");
    expect(output).not.toContain(RAW_ERROR);
    expect(existsSync(path.join(fixture.root, "model-args"))).toBe(false);
    expect(fixture.calls()).toHaveLength(3);
  });

  it.each([
    ["大元の番号", 2],
    ["同じ回に作った番号", 10],
    ["前の統合の番号", 9],
  ])("起票の返事が%sを指せば、残りの起票を止め、1 つも閉じない", (_, number) => {
    const fixture = setup([[issue(1, "a を直す"), issue(2, "b を直す"), issue(3, "c を直す")]]);
    const body = renderIntegrationBody({ title: "x", sources: [], body: "説明" });
    writeFileSync(
      path.join(fixture.root, "integrations.json"),
      JSON.stringify([{ number: 9, body }]),
    );
    fixture.concerns(
      ["a", "b", "c"].map((title, index) => ({ title, sources: [index + 1], body: "説明" })),
      { a: urlOf(10), b: urlOf(number), c: urlOf(12) },
    );
    const { status, output } = fixture.weekly(...PERIOD, "--consolidate");

    expect(status).toBe(1);
    expect(output).toContain(`既にある #${number} を指しています`);
    expect(output).toMatch(/作った issue: #10$/m);
    expect(fixture.calls().filter(({ args }) => args[1] === "create")).toHaveLength(2);
    expect(closedBy(fixture)).toEqual([]);
  });

  it("最初の起票の返事が既にある番号なら、作った issue は無いと知らせる", () => {
    const fixture = setup([[issue(1, "a を直す")]]);
    fixture.concerns([{ title: "a", sources: [1], body: "説明" }], { a: urlOf(1) });
    const { status, output } = fixture.weekly(...PERIOD, "--consolidate");

    expect(status).toBe(1);
    expect(output).toMatch(/作った issue: なし$/m);
    expect(closedBy(fixture)).toEqual([]);
  });

  it("モデルの答えを読めなければ、答えの中身を出さない", () => {
    const fixture = setup([[issue(1, "a を直す")]]);
    fixture.concerns(`{"type":"result","result":"${MARKER}`, {});
    const { status, output } = fixture.weekly(...PERIOD, "--consolidate");

    expect(status).toBe(1);
    expect(output).toContain("もう一度実行してください");
    expect(output).not.toContain(MARKER);
  });
});

describe("週次の統合案起票", { timeout }, () => {
  function publishInputs(fixture: Fixture, proposal: string, sources: string) {
    const dir = path.join(fixture.main, "tmp", "closed-loop");
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "proposal.json"), proposal);
    writeFileSync(path.join(dir, "sources.json"), sources);
    return fixture.weekly("--publish-drafts");
  }

  function proposals(
    fixture: ReturnType<typeof setup>,
    concerns: readonly object[],
    presented = [1, 2],
  ) {
    return publishInputs(fixture, JSON.stringify({ concerns }), JSON.stringify(presented));
  }

  it("提示した根拠をワークフローと同じ固定パスに保存する", () => {
    const fixture = setup([[issue(1, "手順を減らす")]]);
    const dir = path.join(fixture.main, "tmp", "closed-loop");

    const result = fixture.weekly("--draft-prompt");

    expect(result.status, result.output).toBe(0);
    expect(result.output).toContain("手順を減らす");
    expect(JSON.parse(readFileSync(path.join(dir, "sources.json"), "utf8"))).toEqual([1]);
  });

  it("起票に任意のファイル引数を渡せない", () => {
    const fixture = setup([[issue(1, "手順を減らす")]]);

    const result = fixture.weekly("--publish-drafts", path.join(fixture.root, "other.json"));

    expect(result.status, result.output).toBe(1);
    expect(result.output).toContain("引数を読めません");
    expect(fixture.calls()).toEqual([]);
  });

  it("部分失敗後に同じ提案を再実行すると起票済み案を再利用し、残りだけを起票する", () => {
    const fixture = setup([[issue(1, "手順を減らす"), issue(2, "画面の説明を直す")]]);
    const concerns = [
      { title: "作業手順を短くする", sources: [1], body: "案の説明" },
      { title: "画面の説明を短くする", sources: [2], body: "別案の説明" },
    ];
    fixture.concerns(concerns, { 作業手順を短くする: urlOf(10) });
    const first = proposals(fixture, concerns);
    expect(first.status, first.output).toBe(1);
    fixture.concerns(concerns, { 作業手順を短くする: urlOf(10), 画面の説明を短くする: urlOf(11) });
    const second = proposals(fixture, concerns);
    expect(second.status, second.output).toBe(0);
    expect(second.output).toContain("起票済み");
    const created = fixture.calls().filter(({ args }) => args[1] === "create");
    expect(created).toHaveLength(3);
    expect(created[0]?.args).toContain("feedback/skill");
    expect(created[2]?.args).toContain("画面の説明を短くする");
    expect(closedBy(fixture)).toEqual([]);
  });

  it.each([
    { draft: { title: "対象外の根拠", sources: [99], body: "案の説明" }, manifest: [1, 99] },
    { draft: { title: "提示されていない根拠", sources: [2], body: "案の説明" }, manifest: [1] },
    {
      draft: { title: "公開できない案", sources: [2], body: "token=" + "Ab3".repeat(20) },
      manifest: [1, 2],
    },
  ])("後ろに $draft.title がある提案は一件も起票しない", ({ draft, manifest }) => {
    const fixture = setup([[issue(1, "手順を減らす"), issue(2, "画面の説明を直す")]]);
    const result = proposals(
      fixture,
      [{ title: "最初の正常案", sources: [1], body: "案の説明" }, draft],
      manifest,
    );
    expect(result.status, result.output).toBe(1);
    expect(fixture.calls().filter(({ args }) => args[0] === "issue")).toEqual([]);
  });

  it("不正なモデル出力の断片をログへ出さない", () => {
    const fixture = setup([[issue(1, "手順を減らす")]]);
    const result = publishInputs(fixture, "PRIVATE_OUTPUT_SENTINEL", "[1]");
    expect(result.status).toBe(1);
    expect(result.output).not.toContain("PRIVATE_OUTPUT_SENTINEL");
    expect(fixture.calls().filter(({ args }) => args[0] === "issue")).toEqual([]);
  });

  it.each([
    { proposalSize: 56_001, manifestSize: 0, input: "統合案" },
    { proposalSize: 0, manifestSize: 1_001, input: "根拠一覧" },
  ])("$input が容量上限を超えたときは起票しない", ({ proposalSize, manifestSize, input }) => {
    const fixture = setup([[issue(1, "手順を減らす")]]);
    const result = publishInputs(
      fixture,
      proposalSize > 0 ? " ".repeat(proposalSize) : '{"concerns":[]}',
      manifestSize > 0 ? " ".repeat(manifestSize) : "[1]",
    );

    expect(result.status, result.output).toBe(1);
    expect(result.output).toContain(`${input}の容量上限を超えました`);
    expect(fixture.calls().filter(({ args }) => args[0] === "issue")).toEqual([]);
  });
});

describe("担当窓の週次レポート", { timeout }, () => {
  it("専用 Issue の後続ページと GitHub の PR 時刻を週次に反映する", () => {
    const stamp = Date.parse("2026-09-03T00:00:00Z") / 1_000;
    const inside = renderWorkerObservation({
      windowId: "w100",
      openedAt: stamp - 10,
      closedAt: stamp,
      phases: [],
      toolCalls: 2,
    });
    const missing = renderWorkerObservation({
      windowId: "w101",
      openedAt: stamp - 5,
      closedAt: stamp,
      phases: [],
    });
    const out = renderWorkerObservation({
      windowId: "w102",
      openedAt: stamp,
      closedAt: stamp + 30 * 86_400,
      phases: [],
      toolCalls: 20,
    });
    const feedback = issue(1, "説明を揃える");
    feedback.body =
      renderObservation({
        windowId: "w110",
        openedAt: stamp - 20,
        closedAt: stamp,
        pr: 30,
        phases: [{ from: "openedAt", to: "prOpenedAt", sec: 20 }],
      }) + "\n\n## 改善案\n\n説明を揃える\n";
    const fixture = setup([[feedback]]);
    writeFileSync(
      path.join(fixture.root, "worker-pages.json"),
      JSON.stringify([
        [{ id: "a", body: inside, authorAssociation: "OWNER" }],
        [
          { id: "b", body: inside, authorAssociation: "OWNER" },
          { id: "c", body: missing, authorAssociation: "MEMBER" },
          { id: "d", body: out, authorAssociation: "COLLABORATOR" },
        ],
      ]),
    );
    writeFileSync(
      path.join(fixture.root, "pulls.json"),
      JSON.stringify({
        30: { created_at: "2026-09-03T00:00:00Z", merged_at: "2026-09-03T00:10:00Z" },
      }),
    );
    const result = fixture.weekly(...PERIOD);
    expect(result.status, result.output).toBe(0);
    expect(result.output).toContain("担当窓: 2 件 / 道具を計測した窓: 1 件 / 呼び出し: 2 回");
    expect(result.output).toContain("PR 公開からマージまで 10 分");
  });
});
