import { execFile, execFileSync, spawnSync } from "node:child_process";
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { describe, expect, it, onTestFinished } from "vitest";

import { toProjectSlug } from "../../closed-loop/transcript";

const repo = path.resolve(import.meta.dirname, "../../..");
const tsx = import.meta.resolve("tsx");
const runAsync = promisify(execFile);
const timeout = 60_000;
const mockGh = `#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
const fixture = process.env.FIXTURE_831;
const file = (name) => path.join(fixture, name);
const args = process.argv.slice(2);
const graphql = args[0] === "api" && args[1] === "graphql";
if (args[0] !== "api" || args[graphql ? 2 : 1] !== "--hostname" || args[graphql ? 3 : 2] !== "github.com") process.exit(99);
fs.appendFileSync(file("environments"), [process.env.GH_HOST, process.env.GH_PROMPT_DISABLED, process.env.GH_REPO ?? "-"].join(" ") + "\\n");
if (process.env.GH_TOKEN !== "fixture") process.exit(98);
const state = JSON.parse(fs.readFileSync(file("remote.json"), "utf8"));
if (args.includes("GET") && args.at(-1) === "repos/example/mock-831") {
  if (fs.existsSync(file("deny-name"))) {
    console.error("SECRET_TOKEN_AND_RAW_BODY");
    process.exit(1);
  }
  const renamed = fs.existsSync(file("renamed"));
  console.log(JSON.stringify({ full_name: renamed ? "example/renamed" : "Example/Mock-831" }));
 } else if (graphql && args.some((arg) => arg.includes("query WorkerComments"))) {
  const data = fs.existsSync(file("worker-comments")) ? JSON.parse(fs.readFileSync(file("worker-comments"), "utf8")) : [];
  console.log(JSON.stringify({ data: { repository: { nameWithOwner: "example/mock-831", issue: {
    number: 85, state: "OPEN", body: "<!-- closed-loop-worker-sink:v1 -->",
    labels: { nodes: [{ name: "feedback-worker-observations" }], pageInfo: { hasNextPage: false } },
    comments: { nodes: data, pageInfo: { hasNextPage: false, endCursor: null } },
  } } } }));
} else if (graphql && args.some((arg) => arg.includes("feedback-worker-observations"))) {
  const nodes = fs.existsSync(file("worker-sink")) ? [{ number: 85, body: "<!-- closed-loop-worker-sink:v1 -->" }] : [];
  console.log(JSON.stringify({ data: { repository: { nameWithOwner: "example/mock-831", issues: {
    nodes, pageInfo: { hasNextPage: false, endCursor: null },
  } } } }));
} else if (args.includes("POST") && args.at(-1) === "repos/example/mock-831/issues/85/comments") {
  const body = args.find((arg) => arg.startsWith("body=")).slice("body=".length);
  if (fs.existsSync(file("no-worker-write"))) process.exit(1);
  const comments = fs.existsSync(file("worker-comments")) ? JSON.parse(fs.readFileSync(file("worker-comments"), "utf8")) : [];
  comments.push({ id: String(comments.length + 1), body, authorAssociation: "OWNER" });
  fs.writeFileSync(file("worker-comments"), JSON.stringify(comments));
  if (fs.existsSync(file("lose-worker-reply"))) process.exit(1);
  console.log("OWNER");
} else if (graphql) {
  const fields = args.slice(4).filter((arg, i) => i % 2 === 1 || arg !== "-f");
  const { query, owner, repo, cursor, ...others } = Object.fromEntries(fields.map((field) => field.split(/=(.*)/s, 2)));
  const asked = query.replaceAll(/\\s+/g, " ");
  const expected = "issues(first: 100, after: $cursor, states: [OPEN, CLOSED], orderBy: { field: CREATED_AT, direction: ASC })";
  if (!asked.includes("repository(owner: $owner, name: $repo)") || !asked.includes(expected)) process.exit(97);
  if (owner !== "example" || repo !== "mock-831" || Object.keys(others).length > 0) process.exit(97);
  const cursors = fs.existsSync(file("cursors")) ? JSON.parse(fs.readFileSync(file("cursors"), "utf8")) : {};
  const after = cursor === undefined ? 0 : cursors[cursor];
  if (after === undefined) process.exit(99);
  fs.appendFileSync(file("lookups"), "GET " + after + "\\n");
  if (fs.existsSync(file("deny-get"))) {
    console.error("SECRET_TOKEN_AND_RAW_BODY");
    process.exit(1);
  }
  const rest = state.filter((issue) => !issue.hidden && issue.number > after);
  const rows = rest.slice(0, fs.existsSync(file("crowded")) ? 101 : 100);
  const endCursor = require("node:crypto").randomUUID() + "==";
  fs.writeFileSync(file("cursors"), JSON.stringify({ ...cursors, [endCursor]: rows.at(-1)?.number }));
  console.log(JSON.stringify({
    ...(fs.existsSync(file("partial")) && { errors: [{ message: "SECRET_TOKEN_AND_RAW_BODY" }] }),
    data: { repository: {
      nameWithOwner: after > 0 && fs.existsSync(file("renamed-later")) ? "example/renamed" : "Example/Mock-831",
      issues: {
        nodes: rows.map(({ number, title, body }) => ({ number, title, body: body ?? "" })),
        pageInfo: { hasNextPage: rest.length > rows.length, endCursor },
      },
    } },
  }));
  if (after === 0 && fs.existsSync(file("change-after-first"))) {
    const added = { number: state.length + 1, title: "途中で増えた", body: null };
    fs.writeFileSync(file("remote.json"), JSON.stringify([...state.slice(1), added]));
  }
} else if (args.includes("POST")) {
  if (args.at(-1) !== "repos/example/mock-831/issues") process.exit(99);
  if (args[args.indexOf("--input") + 1] !== "-") process.exit(97);
  const data = JSON.parse(fs.readFileSync(0, "utf8"));
  if (!data.labels.includes("feedback")) process.exit(99);
  const id = /^\\[feedback\\] 開発の窓 (w[\\w-]+)/.exec(data.title)?.[1];
  fs.appendFileSync(file("posts"), id + "\\n");
  if (fs.existsSync(file("pause-post"))) {
    const end = Date.now() + 20_000;
    while (!fs.existsSync(file("release-post")) && Date.now() < end) {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
    }
    if (!fs.existsSync(file("release-post"))) process.exit(1);
  }
  if (fs.existsSync(file("reject-" + id))) {
    process.stdout.write('HTTP/2 422 Unprocessable Entity\\r\\n\\r\\n{"message":"SECRET_TOKEN_AND_RAW_BODY"}');
    process.exit(1);
  }
  const number = state.length + 1;
  const hidden = fs.existsSync(file("hide-" + id));
  state.push({ number, title: data.title, body: data.body, labels: data.labels, hidden });
  fs.writeFileSync(file("remote.json"), JSON.stringify(state));
  if (fs.existsSync(file("break-index"))) fs.mkdirSync(file("main/.agents/private/closed-loop-sent.json"));
  if (hidden) {
    console.error("SECRET_TOKEN_AND_RAW_BODY");
    process.exit(1);
  }
  const owner = fs.existsSync(file("rename-" + id)) ? "renamed" : "example";
  process.stdout.write("HTTP/2 201 Created\\r\\n\\r\\n" +
    JSON.stringify({ html_url: "https://github.com/" + owner + "/mock-831/issues/" + number }));
} else {
  process.exit(99);
}
`;

const mockClaude = `#!/bin/sh
printf '%s\\n' "$@" >"$FIXTURE_831/model-args"
cat >"$FIXTURE_831/model-prompt"
[ ! -e "$FIXTURE_831/deny-model" ] || exit 1
printf '## 結果\\n作業を終えた。\\n\\n## 改善案\\n手順を短くする。\\n\\nkinds: skill\\n'
`;

function setup() {
  const root = mkdtempSync(path.join(tmpdir(), "closed-loop-send-"));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const main = path.join(root, "main");
  const extra = path.join(root, "second");
  const bin = path.join(root, "bin");
  const index = path.join(main, ".agents/private/closed-loop-sent.json");
  const failure = `${index}.failure`;
  mkdirSync(main);
  mkdirSync(bin);
  symlinkSync(path.join(repo, "node_modules"), path.join(root, "node_modules"));
  writeFileSync(path.join(root, "remote.json"), "[]");
  writeFileSync(path.join(bin, "gh"), mockGh, { mode: 0o700 });
  writeFileSync(path.join(bin, "claude"), mockClaude, { mode: 0o700 });
  writeFileSync(
    path.join(bin, "pnpm"),
    '#!/bin/sh\nshift 3\nprintf "%s\\n" "$*" >>"$FIXTURE_831/launches"\nexec "$TEST_NODE" --import "$TEST_TSX" scripts/closed-loop/send/index.ts "$@"\n',
    { mode: 0o700 },
  );
  const env = {
    ...process.env,
    FIXTURE_831: root,
    GH_TOKEN: "fixture",
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
    // 未指定だと git はメールの既定値を DNS で求め、応答が無い環境では期限まで戻らない。
    GIT_AUTHOR_NAME: "Fixture",
    GIT_AUTHOR_EMAIL: "fixture@example.com",
    GIT_COMMITTER_NAME: "Fixture",
    GIT_COMMITTER_EMAIL: "fixture@example.com",
    PATH: [bin, path.dirname(process.execPath), process.env["PATH"]].join(path.delimiter),
    TEST_NODE: process.execPath,
    TEST_TSX: tsx,
  };
  const gitVariables = execFileSync("git", ["rev-parse", "--local-env-vars"], { encoding: "utf8" })
    .trim()
    .split("\n");
  for (const key of gitVariables) Reflect.deleteProperty(env, key);

  function git(...args: string[]) {
    return execFileSync("git", args, {
      cwd: main,
      env,
      encoding: "utf8",
      stdio: "pipe",
      timeout: 5_000,
      killSignal: "SIGKILL",
    });
  }
  function copyScripts(cwd: string) {
    mkdirSync(path.join(cwd, "scripts"), { recursive: true });
    for (const name of ["closed-loop", "lib"]) {
      cpSync(path.join(repo, "scripts", name), path.join(cwd, "scripts", name), {
        recursive: true,
      });
    }
    mkdirSync(path.join(cwd, ".agents/closed-loop"), { recursive: true });
    copyFileSync(
      path.join(repo, ".agents/closed-loop/send.sh"),
      path.join(cwd, ".agents/closed-loop/send.sh"),
    );
  }
  function addWorktree() {
    git("commit", "--allow-empty", "-qm", "fixture");
    git("worktree", "add", "-q", "--detach", extra);
    copyScripts(extra);
    return extra;
  }
  function mark(id: string, cwd = main) {
    const dir = path.join(cwd, "tmp/closed-loop/marks", id);
    mkdirSync(dir, { recursive: true });
    for (const [name, stamp] of [
      ["openedAt", 100],
      ["implStartedAt", 110],
      ["closedAt", 120],
    ]) {
      writeFileSync(path.join(dir, String(name)), `${stamp}\n`);
    }
  }
  function converseIn(checkout: string, id: string, ...messages: object[]) {
    const cwd = realpathSync(checkout);
    const claudeHome = path.join(realpathSync(root), "claude");
    const transcript = path.join(claudeHome, "projects", toProjectSlug(cwd), `${id}.jsonl`);
    Object.assign(env, { CLAUDE_CONFIG_DIR: claudeHome });
    mkdirSync(path.dirname(transcript), { recursive: true });
    writeFileSync(
      transcript,
      messages
        .map((message) =>
          JSON.stringify({
            ...message,
            sessionId: "session-a",
            cwd,
            timestamp: "1970-01-01T00:01:50Z",
          }),
        )
        .join("\n"),
    );
    writeFileSync(
      path.join(cwd, "tmp/closed-loop/marks", id, "claude"),
      `session-a\n${transcript}\n`,
    );
  }
  function converse(id: string, ...messages: object[]) {
    converseIn(main, id, ...messages);
  }
  function codexRecord(id: string, message: string) {
    const codexHome = path.join(realpathSync(root), "codex");
    const transcript = path.join(codexHome, "sessions", `${id}.jsonl`);
    Object.assign(env, { CODEX_HOME: codexHome });
    mkdirSync(path.dirname(transcript), { recursive: true });
    writeFileSync(
      transcript,
      [
        { type: "session_meta", payload: { id, cwd: realpathSync(main) } },
        {
          type: "event_msg",
          timestamp: "1970-01-01T00:01:50Z",
          payload: { type: "user_message", message },
        },
      ]
        .map((entry) => JSON.stringify(entry))
        .join("\n"),
    );
    writeFileSync(path.join(main, "tmp/closed-loop/marks", id, "codex"), `${id}\n${transcript}\n`);
  }
  function sender(cwd = main, ...args: string[]) {
    const result = spawnSync(
      process.execPath,
      ["--import", tsx, "scripts/closed-loop/send/index.ts", ...args],
      {
        cwd,
        env,
        encoding: "utf8",
        timeout: 20_000,
        killSignal: "SIGKILL",
      },
    );
    if (result.error) throw result.error;
    return result;
  }
  function hook(cwd = main) {
    const result = spawnSync("/bin/sh", [".agents/closed-loop/send.sh", "--hook"], {
      cwd,
      env,
      stdio: "ignore",
      timeout: 20_000,
      killSignal: "SIGKILL",
    });
    if (result.error) throw result.error;
    expect(result.status, "送出フックの終了コード").toBe(0);
  }
  function status(cwd = main) {
    const result = spawnSync("/bin/sh", [".agents/closed-loop/send.sh", "--status"], {
      cwd,
      env,
      encoding: "utf8",
      timeout: 20_000,
      killSignal: "SIGKILL",
    });
    if (result.error) throw result.error;
    expect(result.status, "送出診断の終了コード").toBe(0);
    return result.stdout;
  }
  function touch(name: string) {
    writeFileSync(path.join(root, name), "");
  }
  function lines(name: string): string[] {
    const file = path.join(root, name);
    return existsSync(file) ? readFileSync(file, "utf8").trim().split("\n") : [];
  }
  function setRemote(value: unknown) {
    writeFileSync(path.join(root, "remote.json"), JSON.stringify(value));
  }
  function hasAttempt(id: string) {
    return existsSync(path.join(`${index}.attempts`, id));
  }

  git("init", "-q");
  git("remote", "add", "origin", "https://github.com/example/mock-831.git");
  copyScripts(main);
  return {
    root,
    main,
    env,
    index,
    failure,
    addWorktree,
    mark,
    converse,
    converseIn,
    codexRecord,
    sender,
    hook,
    status,
    git,
    touch,
    lines,
    setRemote,
    hasAttempt,
  };
}

async function until(check: () => boolean) {
  for (let tries = 0; tries < 200; tries++) {
    if (check()) return;
    await delay(25);
  }
  expect(check()).toBe(true);
}

function waitForBackground(check: () => boolean, stage: string) {
  const deadline = performance.now() + 5_000;
  const sleeper = new Int32Array(new SharedArrayBuffer(4));
  while (!check()) {
    if (performance.now() >= deadline) throw new Error(`送出テストの待機期限: ${stage}`);
    Atomics.wait(sleeper, 0, 0, 25);
  }
}

describe("閉じた作業窓の送出と復旧", { timeout }, () => {
  it("作成後に索引保存が失敗しても Issue 番号を照合して復旧する", () => {
    const fixture = setup();
    fixture.mark("w1-test");
    fixture.touch("break-index");
    const first = fixture.sender();
    expect(first.status).toBe(1);
    expect(first.stderr).toContain("index-write");
    expect(fixture.hasAttempt("w1-test")).toBe(true);
    rmSync(fixture.index, { recursive: true });
    const second = fixture.sender();
    expect(second.status).toBe(0);
    expect(fixture.lines("posts")).toEqual(["w1-test"]);
    expect(JSON.parse(readFileSync(fixture.index, "utf8")).entries).toEqual([
      { repository: "example/mock-831", windowId: "w1-test", issue: 1, sentAt: expect.any(Number) },
    ]);
    expect(fixture.hasAttempt("w1-test")).toBe(false);
  });

  it.each(["段階打刻あり", "段階打刻なし"])("%sの投稿結果が不明なら再起票せず復元する", (stage) => {
    const fixture = setup();
    fixture.mark("w1-late");
    const root = realpathSync(fixture.main);
    const claudeHome = path.join(root, "claude");
    const transcript = path.join(claudeHome, "projects", toProjectSlug(root), "run.jsonl");
    if (stage === "段階打刻なし") {
      Object.assign(fixture.env, { CLAUDE_CONFIG_DIR: claudeHome });
      const marks = path.join(root, "tmp/closed-loop/marks/w1-late");
      rmSync(path.join(marks, "implStartedAt"));
      mkdirSync(path.dirname(transcript), { recursive: true });
      writeFileSync(
        path.join(marks, "claude"),
        `session-a
${transcript}
`,
      );
      writeFileSync(
        transcript,
        JSON.stringify({
          type: "user",
          sessionId: "session-a",
          cwd: root,
          timestamp: "1970-01-01T00:01:50Z",
          message: { content: [{ type: "text", text: "[Request interrupted by user]" }] },
        }),
      );
    }
    fixture.touch("hide-w1-late");
    expect(fixture.sender().status).toBe(1);
    expect(fixture.hasAttempt("w1-late")).toBe(true);
    if (stage === "段階打刻なし") rmSync(transcript);
    expect(fixture.sender().status).toBe(1);
    expect(fixture.lines("posts")).toEqual(["w1-late"]);
    expect(fixture.sender(fixture.main, "--status").stdout).toContain("要確認: 1 件");
    const remote: Array<{ hidden: boolean }> = JSON.parse(
      readFileSync(path.join(fixture.root, "remote.json"), "utf8"),
    );
    fixture.setRemote(remote.map((issue) => ({ ...issue, hidden: false })));
    expect(fixture.sender().status).toBe(0);
    expect(fixture.hasAttempt("w1-late")).toBe(false);
    expect(fixture.lines("posts")).toEqual(["w1-late"]);
  });

  it("壊れた索引では既存の閉鎖済み Issue だけを復元し、他の窓を次回も保留する", () => {
    const fixture = setup();
    fixture.mark("w1-old");
    fixture.mark("w2-unknown");
    mkdirSync(path.dirname(fixture.index), { recursive: true });
    writeFileSync(fixture.index, "{bad");
    fixture.setRemote([
      {
        number: 51,
        title: "[feedback] 開発の窓 w1-old（1970-01-01）",
        body: null,
        state: "closed",
      },
    ]);
    expect(fixture.sender(fixture.main, "--status").stdout).toContain("索引破損");
    expect(fixture.sender().status).toBe(1);
    expect(fixture.sender().status).toBe(1);
    expect(fixture.lines("posts")).toEqual([]);
    expect(JSON.parse(readFileSync(fixture.index, "utf8")).entries).toEqual([
      { repository: "example/mock-831", windowId: "w1-old", issue: 51, sentAt: expect.any(Number) },
    ]);
    expect(fixture.hasAttempt("w2-unknown")).toBe(true);
  });

  it("2 ページ目の既存 Issue を照合し、索引で別の窓に登録済みの番号は使わない", () => {
    const fixture = setup();
    fixture.mark("w1-occupied");
    fixture.mark("w2-page");
    mkdirSync(path.dirname(fixture.index), { recursive: true });
    writeFileSync(
      fixture.index,
      JSON.stringify({ entries: [{ windowId: "w9-old", issue: 101, sentAt: 1 }] }),
    );
    fixture.setRemote([
      ...Array.from({ length: 100 }, (_, i) => ({ number: i + 1, title: "無関係", body: null })),
      { number: 101, title: "[feedback] 開発の窓 w1-occupied", body: null },
      { number: 102, title: "[feedback] 開発の窓 w2-page", body: null },
    ]);
    expect(fixture.sender().status).toBe(1);
    expect(fixture.lines("lookups")).toEqual(["GET 0", "GET 100"]);
    expect(fixture.lines("posts")).toEqual([]);
    expect(JSON.parse(readFileSync(fixture.index, "utf8")).entries).toEqual([
      { windowId: "w9-old", issue: 101, sentAt: 1 },
      {
        repository: "example/mock-831",
        windowId: "w2-page",
        issue: 102,
        sentAt: expect.any(Number),
      },
    ]);
  });

  it("一覧を読む間に前の Issue が消え、後ろに増えても、既存の Issue を見落とさない", () => {
    const fixture = setup();
    fixture.mark("w1-next");
    fixture.setRemote([
      ...Array.from({ length: 100 }, (_, i) => ({ number: i + 1, title: "無関係", body: null })),
      { number: 101, title: "[feedback] 開発の窓 w1-next", body: null },
      { number: 102, title: "無関係", body: null },
    ]);
    fixture.touch("change-after-first");
    const result = fixture.sender();

    expect(result.status, result.stderr).toBe(0);
    expect(fixture.lines("lookups")).toEqual(["GET 0", "GET 100"]);
    expect(fixture.lines("posts")).toEqual([]);
    expect(JSON.parse(readFileSync(fixture.index, "utf8")).entries).toMatchObject([
      { windowId: "w1-next", issue: 101 },
    ]);
  });

  it("求めた件数より多い一覧が返れば、起票せずに止まる", () => {
    const fixture = setup();
    fixture.mark("w1-crowded");
    fixture.setRemote(
      Array.from({ length: 101 }, (_, i) => ({ number: i + 1, title: "無関係", body: null })),
    );
    fixture.touch("crowded");
    const result = fixture.sender();

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("送出失敗: lookup");
    expect(fixture.lines("posts")).toEqual([]);
  });

  it.each(["renamed-later", "partial"])(
    "一覧の途中で %s になれば、読めたページを使わず、起票せずに止まる",
    (state) => {
      const fixture = setup();
      fixture.mark("w1-partial");
      fixture.setRemote(
        Array.from({ length: 101 }, (_, i) => ({ number: i + 1, title: "無関係", body: null })),
      );
      fixture.touch(state);
      const result = fixture.sender();

      expect(result.status).toBe(1);
      expect(result.stderr).toContain("送出失敗: lookup");
      expect(result.stderr + result.stdout).not.toMatch(/SECRET_TOKEN|example\/renamed/);
      expect(fixture.lines("posts")).toEqual([]);
      expect(existsSync(fixture.index)).toBe(false);
    },
  );

  it("手元の報告は、読めない打刻を待たずに、残りの窓を報告する", () => {
    const fixture = setup();
    fixture.mark("w1-fine");
    const stuck = ["w2-pipe", "w3-empty", "w4-link"];
    const [pipe = "", empty = "", link = ""] = stuck.map((id) => {
      fixture.mark(id);
      return path.join(fixture.main, "tmp/closed-loop/marks", id, "implStartedAt");
    });
    rmSync(pipe);
    execFileSync("mkfifo", [pipe]);
    writeFileSync(empty, "");
    rmSync(link);
    symlinkSync(path.join(fixture.root, "none"), link);
    const report = spawnSync(process.execPath, ["--import", tsx, "scripts/closed-loop/index.ts"], {
      cwd: fixture.main,
      env: fixture.env,
      encoding: "utf8",
      timeout: 5_000,
      killSignal: "SIGKILL",
    });

    expect(report.status, report.stderr).toBe(0);
    const told = /打刻を読めない窓は報告に含めません: (.*)/.exec(report.stderr)?.[1];
    expect(told?.split(" ").sort()).toEqual(stuck);
    expect(report.stdout).toContain("w1-fine");
    expect(stuck.filter((id) => report.stdout.includes(id))).toEqual([]);
  });

  it("別の宛先へ送った窓と同じ番号でも送出を終え、送出済みの窓は送り直さず、宛先を表示しない", () => {
    const fixture = setup();
    const sent = { repository: "example/elsewhere", windowId: "w1-sent", issue: 101, sentAt: 1 };
    fixture.mark("w1-sent");
    fixture.mark("w2-own");
    mkdirSync(path.dirname(fixture.index), { recursive: true });
    writeFileSync(fixture.index, JSON.stringify({ entries: [sent] }));
    fixture.setRemote([{ number: 101, title: "[feedback] 開発の窓 w2-own", body: null }]);
    const result = fixture.sender();

    expect(result.status, result.stderr).toBe(0);
    expect(fixture.lines("posts")).toEqual([]);
    expect(JSON.parse(readFileSync(fixture.index, "utf8")).entries).toEqual([
      sent,
      {
        repository: "example/mock-831",
        windowId: "w2-own",
        issue: 101,
        sentAt: expect.any(Number),
      },
    ]);
    expect(result.stdout + result.stderr + fixture.status()).not.toContain("example/");
  });

  it("認証や一覧取得に失敗したら起票せず、診断に生の出力を残さない", () => {
    const fixture = setup();
    fixture.mark("w1-auth");
    fixture.touch("deny-get");
    const result = fixture.sender();
    expect(result.status).toBe(1);
    expect(result.stdout + result.stderr).not.toContain("SECRET_TOKEN_AND_RAW_BODY");
    const status = fixture.sender(fixture.main, "--status");
    expect(status.stdout).toContain("lookup");
    expect(status.stdout).toContain("再試行候補: 1 件");
    expect(readFileSync(fixture.failure, "utf8")).toMatch(/^\d+ lookup\n$/);
    expect(fixture.lines("posts")).toEqual([]);
  });

  it("確定した拒否は再試行でき、同じ実行中の後続窓にも送出が進む", () => {
    const fixture = setup();
    fixture.mark("w1-rejected");
    fixture.mark("w2-success");
    fixture.touch("reject-w1-rejected");
    const result = fixture.sender();
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("create-rejected");
    expect(result.stdout + result.stderr).not.toContain("SECRET_TOKEN_AND_RAW_BODY");
    expect(fixture.hasAttempt("w1-rejected")).toBe(false);
    expect(fixture.lines("posts")).toEqual(["w1-rejected", "w2-success"]);
    rmSync(path.join(fixture.root, "reject-w1-rejected"));
    expect(fixture.sender().status).toBe(0);
    expect(fixture.lines("posts")).toEqual(["w1-rejected", "w2-success", "w1-rejected"]);
  });

  it("起票の返事が別の名前のリポジトリなら、作った番号を示して止まり、その窓を保留にする", () => {
    const fixture = setup();
    fixture.mark("w1-renamed");
    fixture.mark("w2-next");
    fixture.touch("rename-w1-renamed");
    const result = fixture.sender();

    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/いまの名前に直してください。.*作った issue: #1（w1-renamed）/);
    expect(result.stdout + result.stderr).not.toContain("renamed/mock-831");
    expect(fixture.lines("posts")).toEqual(["w1-renamed"]);
    expect(fixture.hasAttempt("w1-renamed")).toBe(true);
    expect(fixture.hasAttempt("w2-next")).toBe(false);
    expect(existsSync(fixture.index)).toBe(false);
  });

  it.each(["打刻", "保留の印"])(
    "%sが名前付きパイプの窓は、待たずに番号を示して残し、後の窓は送る",
    (kind) => {
      const fixture = setup();
      fixture.mark("w1-pipe");
      fixture.mark("w2-next");
      const attempts = `${fixture.index}.attempts`;
      const mark = path.join(fixture.main, "tmp/closed-loop/marks/w1-pipe/implStartedAt");
      const pipe = kind === "打刻" ? mark : path.join(attempts, "w1-pipe");
      mkdirSync(attempts, { recursive: true });
      rmSync(pipe, { force: true });
      execFileSync("mkfifo", [pipe]);
      const result = fixture.sender();

      expect(result.status).toBe(1);
      expect(result.stderr).toMatch(/(残します|確認待ちです): w1-pipe/);
      expect(fixture.status()).toContain(
        kind === "打刻" ? "打刻を読めない窓: 1 件" : "要確認: 1 件",
      );
      expect(fixture.lines("posts")).toEqual(["w2-next"]);
    },
  );

  it.each([
    ["索引", "", "index-read"],
    ["ロックの持ち主", ".lock/owner", "lock"],
  ])("%sが名前付きパイプなら、待たずに失敗を示して止まる", (_, suffix, stage) => {
    const fixture = setup();
    fixture.mark("w1-same");
    const pipe = `${fixture.index}${suffix}`;
    mkdirSync(path.dirname(pipe), { recursive: true });
    execFileSync("mkfifo", [pipe]);
    if (suffix !== "") utimesSync(path.dirname(pipe), 1, 1);
    const result = fixture.sender();

    expect(result.status).toBe(1);
    expect(result.stderr).toContain(`送出失敗: ${stage}`);
    expect(fixture.lines("posts")).toEqual([]);
  });

  it("古いロックの持ち主が指す先の無いリンクなら、持ち主が無いとみなさずに止まる", () => {
    const fixture = setup();
    fixture.mark("w1-same");
    const lock = `${fixture.index}.lock`;
    mkdirSync(lock, { recursive: true });
    symlinkSync(path.join(fixture.root, "none"), path.join(lock, "owner"));
    utimesSync(lock, 1, 1);
    const result = fixture.sender();

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("送出失敗: lock");
    expect(fixture.lines("posts")).toEqual([]);
  });

  it("失敗の記録が名前付きパイプでも、待たずに診断を示す", () => {
    const fixture = setup();
    mkdirSync(path.dirname(fixture.failure), { recursive: true });
    execFileSync("mkfifo", [fixture.failure]);

    const { status, stdout } = fixture.sender(fixture.main, "--status");

    expect(status).toBe(1);
    expect(stdout).toContain("直近の送出失敗: 記録なし");
    expect(stdout).toContain("読めない失敗の記録: 1 件");
    expect(stdout).toContain("未送出候補: 0 件");
  });

  it("索引が指す先の無いリンクなら、未作成とみなさずに止まる", () => {
    const fixture = setup();
    fixture.mark("w1-same");
    mkdirSync(path.dirname(fixture.index), { recursive: true });
    symlinkSync(path.join(fixture.root, "none"), fixture.index);
    const result = fixture.sender();

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("送出失敗: index-read");
    expect(fixture.lines("posts")).toEqual([]);
  });

  it("打刻を読めない窓だけが残っていれば、送る窓が無くても失敗とする", () => {
    const fixture = setup();
    fixture.mark("w1-broken");
    writeFileSync(path.join(fixture.main, "tmp/closed-loop/marks/w1-broken/closedAt"), "x\n");
    const result = fixture.sender();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("送る窓はありません");
    expect(result.stderr).toContain("残します: w1-broken");
  });

  it.each(["数字でない", "指す先が無い"])(
    "打刻が%s窓は、番号を示して残し、壊れた索引を作り直さない",
    (kind) => {
      const fixture = setup();
      fixture.mark("w1-broken");
      fixture.mark("w2-next");
      const mark = path.join(fixture.main, "tmp/closed-loop/marks/w1-broken/closedAt");
      rmSync(mark);
      if (kind === "数字でない") writeFileSync(mark, "x\n");
      else symlinkSync(path.join(fixture.root, "none"), mark);
      mkdirSync(path.dirname(fixture.index), { recursive: true });
      writeFileSync(fixture.index, "{bad");
      const result = fixture.sender();

      expect(result.status).toBe(1);
      expect(result.stderr).toContain("残します: w1-broken");
      expect(readFileSync(fixture.index, "utf8")).toBe("{bad");
      expect(fixture.lines("posts")).toEqual([]);
    },
  );

  it("打刻を読めない窓は、別の作業ツリーで読めても残し、ほかの窓は開いた順に送る", () => {
    const fixture = setup();
    const second = fixture.addWorktree();
    fixture.mark("w1-same", second);
    fixture.mark("w2-second", second);
    fixture.mark("w1-same");
    fixture.mark("w3-main");
    writeFileSync(path.join(fixture.main, "tmp/closed-loop/marks/w1-same/closedAt"), "x\n");
    const result = fixture.sender();

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("残します: w1-same");
    expect(fixture.lines("posts")).toEqual(["w2-second", "w3-main"]);
  });

  it("壊れた索引があり、打刻を読めない窓があれば、索引を作り直さずに止まる", () => {
    const fixture = setup();
    fixture.mark("w1-same");
    mkdirSync(path.join(fixture.main, "tmp/closed-loop/marks/w2-broken/openedAt"), {
      recursive: true,
    });
    mkdirSync(path.dirname(fixture.index), { recursive: true });
    writeFileSync(fixture.index, "{bad");
    const result = fixture.sender();

    expect(result.status).toBe(1);
    expect(readFileSync(fixture.index, "utf8")).toBe("{bad");
    expect(fixture.lines("posts")).toEqual([]);
  });

  it("打刻の置き場を読めなければ、数だけを示し、ほかの作業ツリーの窓を送って失敗で終わる", () => {
    const fixture = setup();
    const second = fixture.addWorktree();
    fixture.mark("w1-second", second);
    symlinkSync(path.join(fixture.root, "none"), path.join(fixture.main, "tmp"));
    const result = fixture.sender();

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("置き場を読めない作業ツリー: 1 つ");
    expect(result.stderr).not.toContain(fixture.main);
    expect(fixture.lines("posts")).toEqual(["w1-second"]);
    expect(fixture.sender().status).toBe(1);
    expect(fixture.status()).toContain("置き場を読めない作業ツリー: 1 つ");
    expect(fixture.sender(fixture.main, "--dry-run").status).toBe(0);
  });

  it.each(["同じ宛先", "別の宛先"])(
    "%sの作業ツリーの置き場を読めなければ、壊れた索引を作り直さず、読めてから保留にする",
    (destination) => {
      const fixture = setup();
      const second = fixture.addWorktree();
      fixture.mark("w1-main");
      fixture.mark("w2-hidden", second);
      if (destination === "別の宛先") {
        fixture.git("config", "extensions.worktreeConfig", "true");
        fixture.git(
          "-C",
          second,
          "config",
          "--worktree",
          "remote.origin.url",
          "https://github.com/example/elsewhere.git",
        );
      }
      const marks = path.join(second, "tmp/closed-loop/marks");
      const moved = path.join(fixture.root, "moved");
      renameSync(marks, moved);
      symlinkSync(path.join(fixture.root, "none"), marks);
      mkdirSync(path.dirname(fixture.index), { recursive: true });
      writeFileSync(fixture.index, "{bad");

      const result = fixture.sender();
      expect(result.status).toBe(1);
      expect(result.stderr).toContain("送出失敗: index-corrupt");
      expect(readFileSync(fixture.index, "utf8")).toBe("{bad");

      rmSync(marks);
      renameSync(moved, marks);
      fixture.sender();
      expect(fixture.hasAttempt("w2-hidden")).toBe(true);
      expect(fixture.lines("posts")).toEqual([]);
    },
  );

  it("別の番号のリンクで同じ窓を指しても、1 度だけ送る", () => {
    const fixture = setup();
    fixture.mark("w1-real");
    const marks = path.join(fixture.main, "tmp/closed-loop/marks");
    symlinkSync(path.join(marks, "w1-real"), path.join(marks, "w2-alias"));
    const result = fixture.sender();

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("残します: w2-alias");
    expect(fixture.lines("posts")).toEqual(["w1-real"]);
  });

  it("フックは通信を待たず、別 worktree の同時起動も一つの共有ロックで排他する", () => {
    const fixture = setup();
    const second = fixture.addWorktree();
    fixture.mark("w1-concurrent");
    fixture.mark("w1-concurrent", second);
    fixture.mark("w2-other", second);
    fixture.touch("pause-post");
    try {
      fixture.git("config", "--local", "closedLoop.autoSend", "true");
      fixture.hook();
      waitForBackground(() => fixture.lines("posts").length === 1, "最初の POST");
      expect(fixture.hasAttempt("w1-concurrent")).toBe(true);
      const busy = fixture.sender(second);
      expect(busy.status).toBe(0);
      expect(busy.stdout).toContain("別の処理");
      expect(fixture.lines("posts")).toEqual(["w1-concurrent"]);
    } finally {
      fixture.touch("release-post");
      waitForBackground(() => !existsSync(`${fixture.index}.lock`), "共有ロックの解放");
    }
    expect(fixture.sender(second).status).toBe(0);
    expect(fixture.lines("posts")).toEqual(["w1-concurrent", "w2-other"]);
  });

  it("期限を過ぎても生存中のロックを奪わない", () => {
    const fixture = setup();
    fixture.mark("w1-lock");
    const lock = `${fixture.index}.lock`;
    mkdirSync(lock, { recursive: true });
    writeFileSync(path.join(lock, "owner"), `${process.pid}:fixture`);
    utimesSync(lock, 100, 100);
    expect(fixture.sender().stdout).toContain("別の処理");
    expect(fixture.lines("posts")).toEqual([]);
    expect(readFileSync(path.join(lock, "owner"), "utf8")).toBe(`${process.pid}:fixture`);
  });

  it.each(["2147483647:dead", ""])("ロック回収者が停止した後も次回送出を続けられる", (owner) => {
    const fixture = setup();
    fixture.mark("w1-reclaim");
    const lock = `${fixture.index}.lock`;
    const guard = `${lock}.reclaim`;
    mkdirSync(lock, { recursive: true });
    mkdirSync(guard);
    writeFileSync(path.join(guard, "2147483647:dead"), "");
    writeFileSync(path.join(lock, "owner"), owner);
    utimesSync(lock, 100, 100);
    expect(fixture.sender().status).toBe(0);
    expect(fixture.lines("posts")).toEqual(["w1-reclaim"]);
    expect(existsSync(guard)).toBe(false);
  });

  it("dry-run と診断は通信せず、送出状態を更新しない", () => {
    const fixture = setup();
    fixture.mark("w1-dry");
    const privateDir = path.dirname(fixture.index);
    mkdirSync(privateDir, { recursive: true });
    const index = '{"entries":[]}';
    writeFileSync(fixture.index, index);
    const status = fixture.sender(fixture.main, "--status");
    expect(status.status).toBe(0);
    expect(status.stdout).toContain("未送出候補: 1 件");
    expect(fixture.sender(fixture.main, "--dry-run").stdout).toContain("w1-dry");
    expect(readFileSync(fixture.index, "utf8")).toBe(index);
    expect(readdirSync(privateDir)).toEqual(["closed-loop-sent.json"]);
    expect(fixture.lines("lookups")).toEqual([]);
    expect(fixture.lines("posts")).toEqual([]);
  });

  it("Codex は閉じた窓の検証済み所見だけを一度起票し、モデルを呼ばない", () => {
    const fixture = setup();
    const note = [
      "kind: tooling",
      "## Friction",
      "復元時の失敗理由が診断から分からない。",
      "## Evidence",
      "scripts/tool.ts の復元チェックが失敗した。",
      "## Suggested Improvement",
      "診断に失敗した段階を表示する。",
    ].join("\n");
    const directory = (id: string) => path.join(fixture.main, "tmp/closed-loop/marks", id);
    for (const id of ["w1-counts", "w2-invalid", "w3-open", "w4-quoted", "w5-nostage"]) {
      fixture.mark(id);
      fixture.codexRecord(
        id,
        id === "w4-quoted"
          ? "作業ツリーの状態を調べ、インデックスの内容を読みました。scripts/tool.ts の復元チェックが失敗した。出ている番号も確認します。"
          : "ここまでの所見を記録してほしい。",
      );
    }
    writeFileSync(
      path.join(directory("w2-invalid"), "feedbackNote"),
      `${note}\n/Users/example/local`,
    );
    writeFileSync(path.join(directory("w3-open"), "feedbackNote"), note);
    writeFileSync(path.join(directory("w4-quoted"), "feedbackNote"), note);
    writeFileSync(path.join(directory("w5-nostage"), "feedbackNote"), note);
    rmSync(path.join(directory("w5-nostage"), "implStartedAt"));
    rmSync(path.join(directory("w3-open"), "closedAt"));

    const skipped = fixture.sender();
    expect(skipped.status, skipped.stderr).toBe(0);
    expect(skipped.stdout).toContain("Codex の所見なし 1 件 / 起票条件を満たさない所見 2 件");
    expect(fixture.lines("environments")).toEqual([]);

    writeFileSync(path.join(directory("w3-open"), "closedAt"), "120\n");
    const preview = fixture.sender(fixture.main, "--dry-run");
    expect(preview.status, preview.stderr).toBe(0);
    expect(preview.stdout).toContain("診断に失敗した段階を表示する。");
    expect(fixture.lines("environments")).toEqual([]);
    expect(existsSync(fixture.index)).toBe(false);

    expect(fixture.sender(fixture.main, "--dry-run", "--no-summary").stdout).not.toContain(
      "診断に失敗した段階を表示する。",
    );
    const posted = fixture.sender();
    expect(posted.status, posted.stderr).toBe(0);
    expect(fixture.sender().status).toBe(0);
    expect(fixture.lines("posts")).toEqual(["w3-open"]);
    expect(fixture.lines("model-args")).toEqual([]);
    const [issue]: Array<{ labels: string[]; body: string }> = JSON.parse(
      readFileSync(path.join(fixture.root, "remote.json"), "utf8"),
    );
    expect(issue?.labels).toEqual(["feedback", "feedback/tooling"]);
    expect(issue?.body).toContain("Codex が作業中に保存した所見");
    expect(issue?.body).toContain("## 根拠\n\nscripts/tool.ts の復元チェックが失敗した。");
    expect(issue?.body).toContain("診断に失敗した段階を表示する。");
    expect(issue?.body).not.toContain("ここまでの所見を記録してほしい。");
  });

  it("読み取り上限を超えた Codex 所見は未計測で終えず、準備失敗として知らせる", () => {
    const fixture = setup();
    fixture.mark("w1-unreadable");
    fixture.codexRecord("w1-unreadable", "所見を保存する。");
    const notePath = path.join(fixture.main, "tmp/closed-loop/marks/w1-unreadable/feedbackNote");
    writeFileSync(notePath, "a".repeat(4097));

    const result = fixture.sender();

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("読めない所見 1 件");
    expect(result.stderr).toContain("送出失敗: prepare");
    expect(fixture.lines("environments")).toEqual([]);
    expect(fixture.lines("posts")).toEqual([]);
  });

  it("定量値だけの Codex 記録では所見の引用照合ができないため起票しない", () => {
    const fixture = setup();
    fixture.mark("w1-countonly");
    fixture.codexRecord("w1-countonly", "");
    writeFileSync(
      path.join(fixture.main, "tmp/closed-loop/marks/w1-countonly/feedbackNote"),
      "kind: tooling\n## Evidence\n検査の起動に失敗した。\n## Suggested Improvement\n失敗した段階を表示する。\n",
    );

    const result = fixture.sender();
    expect(result.status).toBe(1);
    expect(result.stdout).toContain("読めない所見 1 件");
    expect(fixture.lines("environments")).toEqual([]);
  });

  describe("会話の読解", () => {
    const said = "この作業を最後まで進めてください";
    const talk = [
      { type: "user", message: { content: said } },
      {
        type: "assistant",
        message: {
          content: ["known", "private-skill"].map((skill) => ({
            type: "tool_use",
            name: "Skill",
            input: { skill },
          })),
        },
      },
    ];
    const read = (root: string, name: string) => readFileSync(path.join(root, name), "utf8");

    it("引数なしの送出で、読解・分類・使ったスキルを載せ、発話は載せない", () => {
      const fixture = setup();
      const skill = path.join(fixture.main, ".claude/skills/known");
      mkdirSync(skill, { recursive: true });
      writeFileSync(path.join(skill, "SKILL.md"), "");
      fixture.git("add", ".claude/skills");
      fixture.git(
        "-c",
        "user.name=Fixture",
        "-c",
        "user.email=fixture@example.com",
        "commit",
        "-qm",
        "fixture",
      );
      fixture.mark("w1-read");
      fixture.converse("w1-read", ...talk);

      expect(fixture.sender().status).toBe(0);

      const [issue]: Array<{ labels: string[]; body: string }> = JSON.parse(
        read(fixture.root, "remote.json"),
      );
      expect(issue?.labels).toEqual(["feedback", "feedback/skill"]);
      expect(issue?.body).toContain("## 結果\n\n作業を終えた。");
      expect(issue?.body).toContain("## 改善案\n\n手順を短くする。");
      expect(issue?.body).toContain("- スキル: known 1 回\n");
      expect(issue?.body).not.toContain("private-skill");
      expect(issue?.body).not.toContain(said);
      expect(read(fixture.root, "model-prompt")).toContain(`- \`スキルの前後\`\n  > ${said}`);
      expect(read(fixture.root, "model-args")).not.toContain(said);
      expect(read(fixture.root, "model-args")).toContain("--tools\n\n");
    });

    it("組み立てた本文に秘密らしい形があれば、投稿せずに失敗とする", () => {
      const fixture = setup();
      const secret = "Ab3".repeat(20);
      const skill = path.join(fixture.main, ".claude/skills", secret);
      mkdirSync(skill, { recursive: true });
      writeFileSync(path.join(skill, "SKILL.md"), "");
      fixture.git("add", ".claude/skills");
      fixture.git(
        "-c",
        "user.name=Fixture",
        "-c",
        "user.email=fixture@example.com",
        "commit",
        "-qm",
        "fixture",
      );
      fixture.mark("w1-secret");
      fixture.converse(
        "w1-secret",
        ...JSON.parse(JSON.stringify(talk).replaceAll('"known"', `"${secret}"`)),
      );
      const result = fixture.sender();

      expect(result.status).toBe(1);
      expect(result.stdout + result.stderr).not.toContain(secret);
      expect(fixture.lines("posts")).toEqual([]);
    });

    it("モデルが失敗したら、発話を載せずに集計だけを送る", () => {
      const fixture = setup();
      fixture.mark("w1-failed");
      fixture.converse("w1-failed", ...talk);
      fixture.touch("deny-model");

      expect(fixture.sender().status).toBe(0);

      const [issue]: Array<{ labels: string[]; body: string }> = JSON.parse(
        read(fixture.root, "remote.json"),
      );
      expect(issue?.labels).toEqual(["feedback"]);
      expect(issue?.body).toContain("モデルを呼べなかった");
      expect(issue?.body).not.toContain(said);
    });

    it("--no-summary ではモデルを呼ばない", () => {
      const fixture = setup();
      fixture.mark("w1-skip");
      fixture.converse("w1-skip", ...talk);

      expect(fixture.sender(fixture.main, "--no-summary").status).toBe(0);
      expect(existsSync(path.join(fixture.root, "model-args"))).toBe(false);
      expect(fixture.lines("posts")).toEqual(["w1-skip"]);
    });
  });

  it("引き継いだ環境変数が別のリポジトリを指していても、自分の origin へ自分の窓だけを送る", () => {
    const fixture = setup();
    const other = path.join(fixture.root, "other");
    mkdirSync(other);
    fixture.git("init", "-q", other);
    fixture.git("-C", other, "remote", "add", "origin", "https://github.com/example/other.git");
    fixture.git("config", "--local", "closedLoop.autoSend", "true");
    fixture.mark("w1-own");
    fixture.mark("w1-other", other);
    Object.assign(fixture.env, {
      GIT_DIR: path.join(other, ".git"),
      GIT_WORK_TREE: other,
      GH_REPO: "example/other",
      GH_HOST: "git.example.com",
    });

    expect(fixture.status()).toContain("自動送出: 有効");
    fixture.hook();
    waitForBackground(() => fixture.lines("posts").length === 1, "自動送出の POST");
    waitForBackground(() => !existsSync(`${fixture.index}.lock`), "共有ロックの解放");
    fixture.mark("w1-manual");
    expect(fixture.sender().status).toBe(0);
    expect(fixture.lines("posts")).toEqual(["w1-own", "w1-manual"]);
    expect(new Set(fixture.lines("environments"))).toEqual(new Set(["github.com 1 -"]));
  });

  it("origin を変えた作業ツリーの窓は送らず、残した数だけを示す", () => {
    const fixture = setup();
    const second = fixture.addWorktree();
    fixture.mark("w1-same");
    fixture.mark("w1-elsewhere", second);
    fixture.git("config", "extensions.worktreeConfig", "true");
    const own = fixture.git("config", "--local", "--get", "remote.origin.url").trim();
    fixture.git("config", "--local", "--unset", "remote.origin.url");
    fixture.git("config", "--worktree", "remote.origin.url", own);
    const moved = "https://github.com/example/elsewhere.git";
    fixture.git("-C", second, "config", "--worktree", "remote.origin.url", moved);

    expect(fixture.git("-C", second, "remote", "get-url", "origin").trim()).toBe(moved);
    expect(fixture.status()).toContain("未送出候補: 1 件");

    const result = fixture.sender();

    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain("宛先が違う作業ツリーの窓: 1 件");
    expect(result.stdout + result.stderr).not.toContain("example/elsewhere");
    expect(fixture.lines("posts")).toEqual(["w1-same"]);
  });

  it("壊れた索引を作り直すときは、記録を読めない窓を保留にする", () => {
    const fixture = setup();
    fixture.mark("w1-unread");
    rmSync(path.join(fixture.main, "tmp/closed-loop/marks/w1-unread/implStartedAt"));
    mkdirSync(path.dirname(fixture.index), { recursive: true });
    writeFileSync(fixture.index, "{bad");

    const rebuilt = fixture.sender();

    expect(rebuilt.status).toBe(0);
    expect(rebuilt.stderr).toContain("確認待ちにしました: w1-unread");
    expect(JSON.parse(readFileSync(fixture.index, "utf8"))).toEqual({ entries: [] });
    expect(fixture.hasAttempt("w1-unread")).toBe(true);
    expect(fixture.sender().stderr).toContain(
      "送出は確認待ちです: w1-unread（索引を作り直したとき",
    );
    expect(fixture.lines("posts")).toEqual([]);
  });

  it("保留の印を読めない窓があれば、壊れた索引を作り直さない", () => {
    const fixture = setup();
    fixture.mark("w1-held");
    mkdirSync(path.join(`${fixture.index}.attempts`, "w1-held"), { recursive: true });
    writeFileSync(fixture.index, "{bad");
    const result = fixture.sender();

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("索引を作り直さずに止まりました: w1-held");
    expect(readFileSync(fixture.index, "utf8")).toBe("{bad");
  });

  it("名前が空白で終わる作業ツリーの窓も送る", () => {
    const fixture = setup();
    const spaced = path.join(fixture.root, "spaced ");
    fixture.git("commit", "--allow-empty", "-qm", "fixture");
    fixture.git("worktree", "add", "-q", "--detach", spaced);
    fixture.mark("w1-spaced", spaced);

    expect(fixture.sender().status).toBe(0);
    expect(fixture.lines("posts")).toEqual(["w1-spaced"]);
  });

  it("壊れた索引を作り直すときは、宛先が違う作業ツリーの窓も保留にし、次に送り直さない", () => {
    const fixture = setup();
    const second = fixture.addWorktree();
    fixture.mark("w1-same");
    fixture.mark("w1-elsewhere", second);
    const own = "https://github.com/example/mock-831.git";
    fixture.git("config", "extensions.worktreeConfig", "true");
    fixture.git(
      "-C",
      second,
      "config",
      "--worktree",
      "remote.origin.url",
      "https://github.com/example/elsewhere.git",
    );
    mkdirSync(path.dirname(fixture.index), { recursive: true });
    writeFileSync(fixture.index, "{bad");
    fixture.setRemote([{ number: 7, title: "[feedback] 開発の窓 w1-same", body: null }]);
    const unmarked = ["w1-calm", "w1-open"];
    for (const id of ["w1-unread", ...unmarked]) {
      fixture.mark(id, second);
      rmSync(path.join(second, "tmp/closed-loop/marks", id, "implStartedAt"));
    }
    rmSync(path.join(second, "tmp/closed-loop/marks/w1-open/closedAt"));
    fixture.converseIn(second, "w1-calm", { type: "user", message: { content: "作業" } });
    const rebuilt = fixture.sender();

    expect(rebuilt.status, rebuilt.stderr).toBe(0);
    expect(JSON.parse(readFileSync(fixture.index, "utf8")).entries).toEqual([
      { repository: "example/mock-831", windowId: "w1-same", issue: 7, sentAt: expect.any(Number) },
    ]);
    expect(fixture.hasAttempt("w1-elsewhere")).toBe(true);
    expect(fixture.hasAttempt("w1-unread")).toBe(true);
    expect(unmarked.filter((id) => fixture.hasAttempt(id))).toEqual([]);

    fixture.git("-C", second, "config", "--worktree", "remote.origin.url", own);
    const result = fixture.sender(second);

    expect(result.status).toBe(1);
    for (const id of ["w1-elsewhere", "w1-unread"]) {
      expect(result.stderr).toContain(`送出は確認待ちです: ${id}（索引を作り直したとき`);
      expect(result.stderr).toContain(`共有索引の .attempts にある ${id} の印を消してください`);
    }
    expect(fixture.lines("posts")).toEqual([]);
  });

  it.each([
    ["別の名前で答えた", "renamed", "location"],
    ["名前を答えない", "deny-name", "lookup"],
  ])("GitHub が%sら、照合も送出もせず、索引も保留の印も書かずに止まる", (_, flag, stage) => {
    for (const index of [undefined, "{bad"]) {
      const fixture = setup();
      fixture.mark("w1-named");
      if (index !== undefined) {
        const second = fixture.addWorktree();
        fixture.mark("w1-elsewhere", second);
        fixture.git("config", "extensions.worktreeConfig", "true");
        const moved = "https://github.com/example/elsewhere.git";
        fixture.git("-C", second, "config", "--worktree", "remote.origin.url", moved);
        mkdirSync(path.dirname(fixture.index), { recursive: true });
        writeFileSync(fixture.index, index);
      }
      fixture.touch(flag);
      const result = fixture.sender();

      expect(result.status).toBe(1);
      expect(result.stderr).toContain(`送出失敗: ${stage}`);
      expect(result.stderr.includes("いまの名前に直してください")).toBe(flag === "renamed");
      expect(result.stdout + result.stderr).not.toMatch(/example\/renamed|SECRET_TOKEN/);
      expect(fixture.lines("lookups")).toEqual([]);
      expect(fixture.lines("posts")).toEqual([]);
      expect(existsSync(`${fixture.index}.attempts`)).toBe(false);
      expect(existsSync(fixture.index) ? readFileSync(fixture.index, "utf8") : undefined).toBe(
        index,
      );
    }
  });

  it.each(["フォルダが見えなければ", "フォルダが空なら", "場所に別のクローンがあれば"])(
    "壊れた索引があり、登録された作業ツリーの%s、作り直さずに直し方を示す",
    (state) => {
      const fixture = setup();
      const second = fixture.addWorktree();
      fixture.mark("w1-same");
      fixture.mark("w1-away", second);
      renameSync(second, `${second}-away`);
      if (state !== "フォルダが見えなければ") mkdirSync(second);
      if (state === "場所に別のクローンがあれば") {
        const own = fixture.git("config", "remote.origin.url").trim();
        fixture.git("-C", second, "init", "-q");
        fixture.git("-C", second, "remote", "add", "origin", own);
        fixture.mark("w1-clone", second);
      }
      mkdirSync(path.dirname(fixture.index), { recursive: true });
      writeFileSync(fixture.index, "{bad");
      const result = fixture.sender();

      expect(result.status).toBe(1);
      expect(result.stderr).toMatch(
        /1 つを、作業ツリーとして読めない.*見えるようにしてから.*prune/,
      );
      expect(result.stderr).not.toContain(path.basename(second));
      expect(result.stdout).not.toContain("宛先が違う作業ツリーの窓");
      expect(readFileSync(fixture.index, "utf8")).toBe("{bad");
      expect(fixture.git("worktree", "list")).toContain(path.basename(second));
      expect(fixture.lines("posts")).toEqual([]);
    },
  );

  it("フォルダが見えない作業ツリーがあっても、索引が読めれば送る", () => {
    const fixture = setup();
    const second = fixture.addWorktree();
    fixture.mark("w1-same");
    renameSync(second, `${second}-away`);
    mkdirSync(path.dirname(fixture.index), { recursive: true });
    const sent = { windowId: "w9-old", issue: 101, sentAt: 1 };
    writeFileSync(fixture.index, JSON.stringify({ entries: [sent] }));
    const result = fixture.sender();

    expect(result.status, result.stderr).toBe(0);
    expect(fixture.lines("posts")).toEqual(["w1-same"]);
    expect(JSON.parse(readFileSync(fixture.index, "utf8")).entries).toMatchObject([
      sent,
      { windowId: "w1-same" },
    ]);
  });

  it("保留の印を読めない窓は、番号を示して残し、後の窓は送る", () => {
    const fixture = setup();
    fixture.mark("w1-first");
    fixture.mark("w2-next");
    mkdirSync(path.join(`${fixture.index}.attempts`, "w1-first"), { recursive: true });
    const result = fixture.sender();

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("送出は確認待ちです: w1-first（保留の印を読めません）");
    expect(fixture.lines("posts")).toEqual(["w2-next"]);
    expect(JSON.parse(readFileSync(fixture.index, "utf8")).entries).toMatchObject([
      { windowId: "w2-next" },
    ]);
    expect(fixture.sender().stderr).toContain("送出は確認待ちです: w1-first");
    expect(fixture.lines("posts")).toEqual(["w2-next"]);
  });

  it("壊れた索引があり、宛先が違う作業ツリーの窓も読めなければ、索引を作り直さずに止まる", () => {
    const fixture = setup();
    const second = fixture.addWorktree();
    fixture.mark("w1-same");
    const mark = path.join(second, "tmp/closed-loop/marks/w1-broken/openedAt");
    mkdirSync(mark, { recursive: true });
    fixture.git("config", "extensions.worktreeConfig", "true");
    fixture.git(
      "-C",
      second,
      "config",
      "--worktree",
      "remote.origin.url",
      "https://github.com/example/elsewhere.git",
    );
    mkdirSync(path.dirname(fixture.index), { recursive: true });
    writeFileSync(fixture.index, "{bad");
    const result = fixture.sender();

    expect(result.status).toBe(1);
    expect(readFileSync(fixture.index, "utf8")).toBe("{bad");
    expect(fixture.lines("posts")).toEqual([]);
  });

  it("ほかのリポジトリの中に置いた写しでは、親の設定も索引も使わずに止まる", () => {
    const fixture = setup();
    fixture.mark("w1-copy");
    rmSync(path.join(fixture.main, ".git"), { recursive: true });
    fixture.git("-C", fixture.root, "init", "-q");
    fixture.git("-C", fixture.root, "config", "--local", "closedLoop.autoSend", "true");
    fixture.git(
      "-C",
      fixture.root,
      "remote",
      "add",
      "origin",
      "https://github.com/example/mock-831.git",
    );
    const result = fixture.sender();

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("作業ツリーの根");
    expect(existsSync(path.join(fixture.root, ".agents"))).toBe(false);
    expect(fixture.lines("lookups")).toEqual([]);
    fixture.hook();
    const status = spawnSync("/bin/sh", [".agents/closed-loop/send.sh", "--status"], {
      cwd: fixture.main,
      env: fixture.env,
      encoding: "utf8",
      timeout: 5_000,
    });
    expect(status.stdout).toContain("自動送出: 無効");
    expect(fixture.lines("launches")).toEqual(["--status"]);
  });

  it("宛先が違う作業ツリーの窓を数えられなくても、自分の窓は送る", () => {
    const fixture = setup();
    const second = fixture.addWorktree();
    fixture.mark("w1-same");
    fixture.mark("w1-broken", second);
    const mark = path.join(second, "tmp/closed-loop/marks/w1-broken/openedAt");
    rmSync(mark, { force: true });
    mkdirSync(mark);
    fixture.git("config", "extensions.worktreeConfig", "true");
    fixture.git(
      "-C",
      second,
      "config",
      "--worktree",
      "remote.origin.url",
      "https://github.com/example/elsewhere.git",
    );
    const result = fixture.sender();

    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain("件数を読めません");
    expect(fixture.lines("posts")).toEqual(["w1-same"]);
  });

  it("dry-run の送出先に秘密らしい形があれば、表示しない", () => {
    const fixture = setup();
    const secret = "Ab3".repeat(20);
    fixture.git("remote", "set-url", "origin", `https://github.com/example/${secret}.git`);
    const result = fixture.sender(fixture.main, "--dry-run", "--no-summary");

    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain("送出先: （秘密らしい形を含むため表示しない）");
    expect(result.stdout + result.stderr).not.toContain(secret);
  });

  it("取得先と push 先が違うリポジトリなら、GitHub に問い合わせずに理由を示して止まる", () => {
    const fixture = setup();
    fixture.mark("w1-split");
    fixture.git("remote", "set-url", "--push", "origin", "https://github.com/example/pushed.git");
    const result = fixture.sender();

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("取得先と push 先");
    expect(result.stdout + result.stderr).not.toContain("example/");
    expect(fixture.lines("lookups")).toEqual([]);
    expect(fixture.lines("posts")).toEqual([]);
  });

  it("Git が作業ツリーを読めなければ、確かめる設定を示して止まる", () => {
    const fixture = setup();
    fixture.mark("w1-unreadable");
    rmSync(path.join(fixture.main, ".git"), { recursive: true });
    const result = fixture.sender();

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("safe.directory");
    expect(fixture.lines("lookups")).toEqual([]);
  });

  // boilerplate-only:begin
  it("テンプレートの配布元のクローンだけが既定で有効になり、明示した無効を優先する", () => {
    const fixture = setup();
    for (const [origin, expected] of [
      ["git@github.com:Tomy-ch/nextjs-boilerplate.git", "有効"],
      ["https://github.com/Tomy-ch/nextjs-boilerplate.git", "有効"],
      ["https://github.com/example/nextjs-boilerplate.git", "無効"],
      ["https://example.com/Tomy-ch/nextjs-boilerplate.git", "無効"],
    ] as const) {
      fixture.git("remote", "set-url", "origin", origin);
      expect(fixture.status(), origin).toContain(`自動送出: ${expected}`);
    }

    fixture.git("remote", "set-url", "origin", "https://github.com/Tomy-ch/nextjs-boilerplate.git");
    fixture.git("remote", "set-url", "--push", "origin", "https://github.com/example/pushed.git");
    expect(fixture.status()).toContain("自動送出: 無効");
    fixture.git(
      "remote",
      "set-url",
      "--push",
      "origin",
      "git@github.com:tomy-ch/nextjs-boilerplate/",
    );
    expect(fixture.status()).toContain("自動送出: 有効");
    fixture.git(
      "remote",
      "set-url",
      "--push",
      "origin",
      "ssh://git@ssh.github.com:443/Tomy-ch/nextjs-boilerplate.git",
    );
    expect(fixture.status()).toContain("自動送出: 有効");
    fixture.git(
      "remote",
      "set-url",
      "--push",
      "origin",
      "https://github.com:8443/Tomy-ch/nextjs-boilerplate.git",
    );
    expect(fixture.status()).toContain("自動送出: 無効");
    fixture.git(
      "remote",
      "set-url",
      "--push",
      "origin",
      "git@github.com:tomy-ch/nextjs-boilerplate/",
    );
    fixture.git(
      "remote",
      "set-url",
      "--add",
      "--push",
      "origin",
      "https://github.com/example/b.git",
    );
    expect(fixture.status()).toContain("自動送出: 無効");
    fixture.git("config", "--local", "--unset-all", "remote.origin.pushurl");

    fixture.git("remote", "set-url", "origin", "git@github.com:Tomy-ch/nextjs-boilerplate.git");
    fixture.git("config", "--local", "closedLoop.autoSend", "false");
    expect(fixture.status()).toContain("自動送出: 無効");
  });
  // boilerplate-only:end

  it("パイプの最後を同じプロセスで動かすシェルでも、既定を正しく判定する", () => {
    const fixture = setup();
    const shell = [["/bin/ksh"], ["bash", "-O", "lastpipe"]].find(
      ([candidate = "", ...flags]) =>
        spawnSync(candidate, [...flags, "-c", 'x=1; echo 2 | read x; test "$x" = 2']).status === 0,
    );
    const [command = "", ...options] = shell ?? [];
    const run = (flag: string) =>
      spawnSync(command, [...options, ".agents/closed-loop/send.sh", flag], {
        cwd: fixture.main,
        env: fixture.env,
        encoding: "utf8",
        input: "",
        timeout: 5_000,
      });

    expect(shell).toBeDefined();
    expect(run("--status").stdout).toContain("自動送出: 無効");
    expect(run("--hook").status).toBe(0);
    expect(fixture.lines("launches").filter((line) => !line.includes("--status"))).toEqual([]);
    // boilerplate-only:begin
    fixture.git("remote", "set-url", "origin", "https://github.com/Tomy-ch/nextjs-boilerplate.git");
    expect(run("--status").stdout).toContain("自動送出: 有効");
    fixture.git("remote", "set-url", "--push", "origin", "https://github.com/example/pushed.git");
    expect(run("--status").stdout).toContain("自動送出: 無効");
    // boilerplate-only:end
  });

  it("有効と設定したクローンだけがフックから送出する", () => {
    const fixture = setup();
    const second = fixture.addWorktree();
    fixture.mark("w1-config", second);
    for (const value of [undefined, "false", "invalid"]) {
      if (value !== undefined) fixture.git("config", "--local", "closedLoop.autoSend", value);
      const status = fixture.status(second);
      expect(status).toContain("自動送出: 無効");
      expect(status).toContain("未送出候補: 1 件");
      fixture.hook(second);
    }

    fixture.git("config", "--local", "closedLoop.autoSend", "true");
    expect(fixture.status(second)).toContain("自動送出: 有効");
    fixture.hook(second);
    waitForBackground(() => fixture.lines("posts").length === 1, "有効化後の POST");
    waitForBackground(() => !existsSync(`${fixture.index}.lock`), "共有ロックの解放");
    expect(fixture.lines("posts")).toEqual(["w1-config"]);
    expect(fixture.lines("launches").filter((args) => args === "--background")).toHaveLength(1);
  });

  it("Git が無くても、フックは何も出さずに終わり、使い方は表示できる", () => {
    const fixture = setup();
    fixture.git("config", "--local", "closedLoop.autoSend", "true");
    const bin = path.join(fixture.root, "without-git");
    mkdirSync(bin);
    for (const tool of ["dirname", "cat"]) {
      const target = execFileSync("sh", ["-c", 'command -v "$1"', "sh", tool], {
        encoding: "utf8",
      }).trim();
      symlinkSync(target, path.join(bin, tool));
    }
    const run = (option: string) =>
      spawnSync("/bin/sh", [".agents/closed-loop/send.sh", option], {
        cwd: fixture.main,
        env: { ...fixture.env, PATH: bin },
        encoding: "utf8",
        timeout: 5_000,
      });

    expect(run("--hook")).toMatchObject({ status: 0, stdout: "", stderr: "" });
    expect(run("--help")).toMatchObject({ status: 0, stderr: "" });
    expect(run("--help").stdout).toContain("使い方");
    expect(fixture.lines("launches")).toEqual([]);
  });

  it("依存が無いフックは正常終了し、固定の診断だけを残す", async () => {
    const fixture = setup();
    fixture.git("config", "--local", "closedLoop.autoSend", "true");
    const bin = path.join(fixture.root, "minimal");
    mkdirSync(bin);
    for (const tool of ["dirname", "mkdir", "date", "git", "mv"]) {
      const target = execFileSync("sh", ["-c", 'command -v "$1"', "sh", tool], {
        encoding: "utf8",
      }).trim();
      symlinkSync(target, path.join(bin, tool));
    }
    const result = await runAsync("/bin/sh", [".agents/closed-loop/send.sh", "--hook"], {
      cwd: fixture.main,
      env: { ...fixture.env, PATH: bin },
      timeout: 5_000,
    });
    expect(result.stdout + result.stderr).toBe("");
    const file = path.join(fixture.main, "tmp/closed-loop/send-launch-failure");
    await until(() => existsSync(file));
    expect(readFileSync(file, "utf8")).toMatch(/^\d+ dependency\n$/);
    writeFileSync(file, "123 dependency SECRET_TOKEN_AND_RAW_BODY\n");
    const status = await runAsync("/bin/sh", [".agents/closed-loop/send.sh", "--status"], {
      cwd: fixture.main,
      env: { ...fixture.env, PATH: bin },
      timeout: 5_000,
    });
    expect(status.stdout).toContain("未送出: 不明");
    expect(status.stdout + status.stderr).not.toContain("SECRET_TOKEN_AND_RAW_BODY");
    expect(fixture.lines("posts")).toEqual([]);
  });
});

describe("担当窓の送出", { timeout }, () => {
  function worker(fixture: ReturnType<typeof setup>, id: string) {
    const storage = path.join(fixture.main, ".git/closed-loop-workers/example/mock-831");
    fixture.mark(id, storage);
    writeFileSync(path.join(storage, "tmp/closed-loop/marks", id, "worker-root"), fixture.main);
  }

  it("書き込み応答を失っても窓 ID の照合でコメントを一度だけ送る", () => {
    const fixture = setup();
    worker(fixture, "w1-worker");
    fixture.touch("worker-sink");
    fixture.touch("lose-worker-reply");
    expect(fixture.sender().status).toBe(1);
    expect(fixture.hasAttempt("w1-worker")).toBe(true);
    const recovered = fixture.sender();
    expect(recovered.status, recovered.stderr).toBe(0);
    expect(fixture.hasAttempt("w1-worker")).toBe(false);
    const comments = JSON.parse(readFileSync(path.join(fixture.root, "worker-comments"), "utf8"));
    expect(comments).toHaveLength(1);
    expect(comments[0]?.body).toContain("window_id: w1-worker");
    expect(fixture.lines("posts")).toEqual([]);
  });

  it("未作成を照合した試行だけを窓 ID 指定で再送する", () => {
    const fixture = setup();
    worker(fixture, "w3-worker");
    fixture.touch("worker-sink");
    fixture.touch("no-worker-write");
    expect(fixture.sender().status).toBe(1);
    expect(fixture.hasAttempt("w3-worker")).toBe(true);
    rmSync(path.join(fixture.root, "no-worker-write"));
    const result = fixture.sender(fixture.main, "--retry-unconfirmed", "w3-worker");
    expect(result.status, result.stderr).toBe(0);
    expect(fixture.hasAttempt("w3-worker")).toBe(false);
    const comments = JSON.parse(readFileSync(path.join(fixture.root, "worker-comments"), "utf8"));
    expect(comments).toHaveLength(1);
    expect(comments[0]?.body).toContain("window_id: w3-worker");
  });

  it("公開可能な３節を持つ担当窓は通常の Feedback Issue へ送る", () => {
    const fixture = setup();
    worker(fixture, "w4-worker");
    const folder = path.join(
      fixture.main,
      ".git/closed-loop-workers/example/mock-831/tmp/closed-loop/marks/w4-worker",
    );
    writeFileSync(
      path.join(folder, "worker-note"),
      [
        "kind: ci",
        "## Friction",
        "ゲートの結果を探す手間があった。",
        "## Evidence",
        "集約ジョブに結果が書かれていなかった。",
        "## Suggested Improvement",
        "集約ジョブにリンクを表示する。",
      ].join("\n"),
    );
    const result = fixture.sender();
    expect(result.status, result.stderr).toBe(0);
    expect(fixture.lines("posts")).toEqual(["w4-worker"]);
    expect(existsSync(path.join(fixture.root, "worker-comments"))).toBe(false);
  });

  it("専用 Issue が無ければ書き込まず、登録された後に送出できる", () => {
    const fixture = setup();
    worker(fixture, "w2-worker");
    expect(fixture.sender().status).toBe(1);
    expect(fixture.hasAttempt("w2-worker")).toBe(false);
    expect(existsSync(path.join(fixture.root, "worker-comments"))).toBe(false);
    fixture.touch("worker-sink");
    const result = fixture.sender();
    expect(result.status, result.stderr).toBe(0);
  });
});
