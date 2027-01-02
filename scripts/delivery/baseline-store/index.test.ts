import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const ROOT = resolve(import.meta.dirname, "../../..");
const DESTINATION = "refs/heads/snapshot/feature/x";

const env = {
  ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_"))),
  NODE_ENV: "test" as const,
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  LC_ALL: "C",
  GIT_AUTHOR_NAME: "Test",
  GIT_AUTHOR_EMAIL: "test@example.com",
  GIT_COMMITTER_NAME: "Test",
  GIT_COMMITTER_EMAIL: "test@example.com",
};

type Disturbance = {
  readonly failAt?: string;
  readonly moveAt?: string;
  readonly refusesCommit?: boolean;
};

let room: string;
let app: string;
let store: string;
let root: string;

function git(cwd: string, ...args: readonly string[]): string {
  return execFileSync("git", args, { cwd, env, encoding: "utf8" }).trim();
}

/**
 * 偽の `git` を先に置いて、入口を起動する。
 *
 * @param args - 入口へ渡す引数
 * @param disturbance - `failAt` はその git の操作を失敗させ、`moveAt` は保存先を触るその操作の直前に、
 *   保存先を別のコミットへ動かす。`refusesCommit` は、コミットを名指しした取り寄せを断る
 * @returns 終了コードと標準エラー出力
 */
function run(args: readonly string[], disturbance: Disturbance = {}) {
  const { status, stderr } = spawnSync(
    join(ROOT, "node_modules/.bin/tsx"),
    [join(ROOT, "scripts/delivery/baseline-store"), ...args],
    {
      cwd: app,
      encoding: "utf8",
      timeout: 20_000,
      env: {
        ...env,
        PATH: `${join(room, "bin")}:${process.env["PATH"]}`,
        REAL_PATH: process.env["PATH"],
        STORE: store,
        MOVE_TO: root,
        FAIL_AT: disturbance.failAt ?? "",
        MOVE_AT: disturbance.moveAt ?? "",
        REFUSES_COMMIT: disturbance.refusesCommit === true ? "1" : "",
      },
    },
  );

  return { status, stderr };
}

function push(disturbance?: Disturbance) {
  return run(["push", "feature/x"], disturbance);
}

function pointer(): string {
  return git(app, "rev-parse", ":baseline/images");
}

function pointAt(sha: string): void {
  git(app, "update-index", "--cacheinfo", `160000,${sha},baseline/images`);
}

/** 置き場に、手元へ取り込んでいない新しい一式を足す。 */
function publishNewer(): string {
  const seed = join(room, "seed");
  writeFileSync(join(seed, "a.png"), "新しい画像");
  git(seed, "commit", "--quiet", "-am", "新しい一式");
  git(seed, "push", "--quiet", store, "HEAD:refs/heads/snapshot/line");

  return git(seed, "rev-parse", "HEAD");
}

function conflictPointer(): void {
  const stages = [1, 2, 3].map((stage) => `160000 ${root} ${stage}\tbaseline/images`);
  git(app, "update-index", "--force-remove", "baseline/images");
  execFileSync("git", ["update-index", "--index-info"], {
    cwd: app,
    env,
    input: `${stages.join("\n")}\n`,
  });
}

/** 手元の版を、画像を持たない版にする。撮った画像は残す。 */
function emptyStoreHead(): void {
  const images = join(app, "baseline/images");
  git(images, "rm", "--quiet", "--cached", "a.png");
  git(images, "commit", "--quiet", "--allow-empty", "-m", "画像の無い版");
}

function sent(): string {
  return git(store, "for-each-ref", "--format=%(objectname)", DESTINATION);
}

beforeEach(() => {
  room = mkdtempSync(join(tmpdir(), "baseline-store-"));
  app = join(room, "app");
  store = join(room, "store.git");
  mkdirSync(join(room, "bin"));
  writeFileSync(
    join(room, "bin/git"),
    `#!${process.execPath}
const { spawnSync } = require("node:child_process");
const args = process.argv.slice(2);
const command = args[0] === "-C" ? args[2] : args[0];
const real = (...given) =>
  spawnSync("git", given, { stdio: "inherit", env: { ...process.env, PATH: process.env.REAL_PATH } }).status;
if (command === process.env.MOVE_AT && args.at(-1).endsWith("${DESTINATION}")) {
  real("--git-dir", process.env.STORE, "update-ref", "${DESTINATION}", process.env.MOVE_TO);
}
const isRefused =
  process.env.REFUSES_COMMIT === "1" && command === "fetch" && /^[0-9a-f]{40}$/.test(args.at(-1));
process.exitCode = isRefused || command === process.env.FAIL_AT ? 1 : real(...args);
`,
    { mode: 0o755 },
  );

  const seed = join(room, "seed");
  git(room, "init", "--quiet", "--bare", "--initial-branch=main", "store.git");
  git(room, "init", "--quiet", "--initial-branch=main", "seed");
  writeFileSync(join(seed, "a.png"), "前の画像");
  git(seed, "add", "a.png");
  git(seed, "commit", "--quiet", "-m", "根");
  git(seed, "push", "--quiet", store, "main");
  root = git(seed, "rev-parse", "HEAD");

  git(room, "init", "--quiet", "--initial-branch=feature/x", "app");
  git(app, "clone", "--quiet", store, "baseline/images");
  git(app, "update-index", "--add", "--cacheinfo", `160000,${root},baseline/images`);
  writeFileSync(join(app, "baseline/images/a.png"), "撮り直した画像");
});

afterEach(() => {
  rmSync(room, { recursive: true });
});

describe("baseline-store push の入口", { timeout: 30_000 }, () => {
  // ----- 正常系 -----
  it.each(["push", "update-index", "reset"])(
    "git の %s で落ちても、同じ操作でやり直せて、送った先と親の指し先がそろう",
    (failAt) => {
      expect(push({ failAt }).status).toBe(1);

      expect(push().status).toBe(0);
      expect(pointer()).not.toBe(root);
      expect(pointer()).toBe(git(store, "rev-parse", DESTINATION));
      expect(git(join(app, "baseline/images"), "rev-parse", "HEAD")).toBe(pointer());
    },
  );

  it.each(["push", "update-index", "reset"])(
    "指し先を commit しないまま続けて送り、git の %s で落ちても、同じ操作でやり直せる",
    (failAt) => {
      expect(push().status).toBe(0);
      const first = pointer();
      writeFileSync(join(app, "baseline/images/a.png"), "2 回目に撮り直した画像");

      expect(push({ failAt }).status).toBe(1);
      expect(push().status).toBe(0);

      expect(pointer()).not.toBe(first);
      expect(pointer()).toBe(sent());
      expect(git(join(app, "baseline/images"), "rev-parse", "HEAD")).toBe(pointer());
      expect(run(["check"]).status).toBe(0);
    },
  );

  it("指す版が置き場に無く、手元の版が画像を持たなければ送る", () => {
    emptyStoreHead();
    pointAt("1".repeat(40));

    expect(push().status).toBe(0);
    expect(pointer()).toBe(sent());
  });

  // ----- 異常系 -----
  it("手元の一式が、取り込みで進んだ指し先より前の版なら、送らずに止まり、合わせ方を案内する", () => {
    git(app, "commit", "--quiet", "-m", "前の指し先");
    const newer = publishNewer();
    pointAt(newer);

    expect(push()).toEqual({ status: 1, stderr: expect.stringContaining("make baseline-sync") });
    expect(sent()).toBe("");
    expect(pointer()).toBe(newer);
  });

  it("進んだ指し先の版を取り寄せてあっても、手元の一式がその版と違えば送らない", () => {
    const newer = publishNewer();
    git(join(app, "baseline/images"), "fetch", "--quiet", "origin", "snapshot/line");
    pointAt(newer);

    expect(push()).toEqual({ status: 1, stderr: expect.stringContaining("make baseline-sync") });
    expect(sent()).toBe("");
    expect(pointer()).toBe(newer);
  });

  it("撮った画像が無くても、手元の版が前の版なら、合わせ方を案内する", () => {
    git(join(app, "baseline/images"), "restore", "a.png");
    pointAt(publishNewer());

    expect(push()).toEqual({ status: 1, stderr: expect.stringContaining("make baseline-sync") });
  });

  it("手元の版が画像を持たなくても、指す版が置き場に残っていれば送らない", () => {
    emptyStoreHead();

    expect(push()).toEqual({ status: 1, stderr: expect.stringContaining("make baseline-sync") });
    expect(sent()).toBe("");
    expect(pointer()).toBe(root);
  });

  it.each([
    ["撮り直した画像があっても", "撮り直した画像"],
    ["撮り直した画像が無くても", "前の画像"],
  ])("指し先が衝突していれば、%s、送らずに止まり、衝突を残す", (_, image) => {
    writeFileSync(join(app, "baseline/images/a.png"), image);
    conflictPointer();

    expect(push()).toEqual({ status: 1, stderr: expect.stringContaining("衝突しています") });
    expect(sent()).toBe("");
    expect(git(app, "ls-files", "--unmerged").split("\n")).toHaveLength(3);
  });

  it.each([
    ["fetch", "別の撮り直しが保存先へ入りました"],
    ["push", "stale info"],
  ])(
    "やり直しの %s の直前に保存先が別の一式へ替わっていれば、上書きも指し先の更新もせずに止まる",
    (moveAt, reason) => {
      push({ failAt: "update-index" });

      expect(push({ moveAt })).toEqual({ status: 1, stderr: expect.stringContaining(reason) });
      expect(git(store, "rev-parse", DESTINATION)).toBe(root);
      expect(pointer()).toBe(root);
    },
  );
});

describe("baseline-store check の入口", { timeout: 30_000 }, () => {
  // ----- 正常系 -----
  it("手元の版が指し先と同じなら、撮った画像があっても通す", () => {
    expect(run(["check"])).toEqual({ status: 0, stderr: "" });
  });

  it("指す版が置き場に無く、手元の版が画像を持たなければ通す", () => {
    emptyStoreHead();
    pointAt("1".repeat(40));

    expect(run(["check"]).status).toBe(0);
  });

  it("置き場を取り込んでいなければ通す", () => {
    pointAt("1".repeat(40));
    rmSync(join(app, "baseline/images"), { recursive: true });

    expect(run(["check"]).status).toBe(0);
  });

  // ----- 異常系 -----
  it("手元の版が指し先と違えば止まり、送り直しと合わせ直しの両方を案内する", () => {
    pointAt(publishNewer());

    const { status, stderr } = run(["check"]);

    expect(status).toBe(1);
    expect(stderr).toContain("make baseline-push");
    expect(stderr).toContain("make baseline-sync");
  });

  it("手元の版が画像を持たなくても、まだ取り寄せていない指す版が置き場に残っていれば止まる", () => {
    emptyStoreHead();
    pointAt(publishNewer());

    expect(run(["check"])).toEqual({
      status: 1,
      stderr: expect.stringContaining("make baseline-sync"),
    });
  });

  it("コミットを名指しした取り寄せが断られても、指す版が置き場に残っていれば止まる", () => {
    emptyStoreHead();
    pointAt(publishNewer());

    expect(run(["check"], { refusesCommit: true })).toEqual({
      status: 1,
      stderr: expect.stringContaining("make baseline-sync"),
    });
  });

  it("指す版が置き場に残っているかを確かめられなければ止まる", () => {
    emptyStoreHead();
    pointAt("1".repeat(40));

    expect(run(["check"], { failAt: "fetch" })).toEqual({
      status: 2,
      stderr: expect.stringContaining("確かめられませんでした"),
    });
  });

  it("指し先が衝突していれば止まる", () => {
    conflictPointer();

    expect(run(["check"])).toEqual({
      status: 1,
      stderr: expect.stringContaining("衝突しています"),
    });
  });
});

describe("撮り直しの make", { timeout: 30_000 }, () => {
  /** 確認に少し時間が掛かる `pnpm` を先に置き、並べて走る make を起動する。`checkStatus` は確認の終了コード。 */
  function make(checkStatus: number, ...goals: readonly string[]) {
    const calls = join(room, "calls");
    cpSync(join(ROOT, "Makefile"), join(app, "Makefile"));
    cpSync(join(ROOT, ".makefiles"), join(app, ".makefiles"), { recursive: true });
    writeFileSync(calls, "");
    for (const name of ["pnpm", "docker"]) {
      writeFileSync(
        join(room, "bin", name),
        `#!/bin/sh
echo "${name} $*" >> "${calls}"
case "$*" in *"baseline-store check"*) sleep 1; exit ${checkStatus} ;; esac
`,
        { mode: 0o755 },
      );
    }
    const { status } = spawnSync("make", ["-j4", ...goals], {
      cwd: app,
      encoding: "utf8",
      timeout: 20_000,
      env: {
        ...env,
        PATH: `${join(room, "bin")}:${process.env["PATH"]}`,
        REAL_PATH: process.env["PATH"],
      },
    });

    return { status, calls: readFileSync(calls, "utf8").trim().split("\n") };
  }

  // ----- 正常系 -----
  it("確認が通れば、一緒に指定した検査と Storybook の build を共有する", () => {
    const { calls } = make(0, "vrt-update", "a11y");

    expect(calls).toEqual([
      expect.stringContaining("baseline-store check"),
      "pnpm build-storybook",
    ]);
  });

  // ----- 異常系 -----
  it.each([[["vrt-update"]], [["vrt-update", "a11y"]], [["e2e-update"]]])(
    "%s は、手元の基準画像の確認が失敗すれば、build も撮影も始めない",
    (goals) => {
      const { status, calls } = make(1, ...goals);

      expect(status).not.toBe(0);
      expect(calls).toEqual([expect.stringContaining("baseline-store check")]);
    },
  );
});
