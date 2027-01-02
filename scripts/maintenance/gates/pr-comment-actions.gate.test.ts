import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { parse } from "yaml";

type Comment = { id: number; body: string; user: { type: string } };

const MARKER = "<!-- a-result -->";

/** action の中の script を取り出し、偽の GitHub で動かす。 */
async function run(
  name: string,
  env: Readonly<Record<string, string>>,
  github: { comments?: readonly Comment[]; unreadable?: boolean; pr?: boolean } = {},
) {
  const action = parse(readFileSync(`.github/actions/${name}/action.yaml`, "utf8"));
  const script: string = action.runs.steps[0].with.script;
  const outputs: Record<string, string> = {};
  const posted: { comment_id?: number; body: string }[] = [];
  const failed = vi.fn();

  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);

  const AsyncFunction = (async () => undefined).constructor as FunctionConstructor;
  await new AsyncFunction("github", "context", "core", "require", script)(
    {
      paginate: async () => {
        if (github.unreadable) throw new Error("rate limit");
        return github.comments ?? [];
      },
      rest: {
        issues: {
          listComments: undefined,
          updateComment: async (input: { comment_id: number; body: string }) => posted.push(input),
          createComment: async (input: { body: string }) => posted.push(input),
        },
      },
    },
    {
      repo: { owner: "o", repo: "r" },
      sha: "0123456789",
      payload: github.pr === false ? {} : { pull_request: { number: 1, head: { sha: "abcdef0" } } },
    },
    {
      setOutput: (key: string, value: string) => {
        outputs[key] = value;
      },
      setFailed: failed,
      warning: () => undefined,
      info: () => undefined,
    },
    (id: string) => process.getBuiltinModule(id),
  );

  return { outputs, posted, failed };
}

const comment = (body: string, type = "Bot"): Comment => ({ id: 7, body, user: { type } });

const need = async (status: string, github: Parameters<typeof run>[2] = {}) => {
  const { outputs } = await run(
    "comment-need",
    { CHECKS: JSON.stringify([{ marker: MARKER, status }]) },
    github,
  );
  return JSON.parse(outputs["needed"] as string);
};

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("comment-need", () => {
  // ----- 正常系 -----
  it.each(["failure", "findings", ""])("緑でない結果（%o）は投稿が要る", async (status) => {
    expect(await need(status)).toEqual([MARKER]);
  });

  it.each(["success", "skipped"])(
    "緑の結果（%s）は、前のコメントが無ければ要らない",
    async (status) => {
      expect(await need(status)).toEqual([]);
    },
  );

  it.each(["success", "skipped"])(
    "緑の結果（%s）でも、赤いコメントが残っていれば要る",
    async (status) => {
      const comments = [comment(`${MARKER}\n<!-- result: failure -->\n## ❌`)];

      expect(await need(status, { comments })).toEqual([MARKER]);
    },
  );

  it("緑のコメントが残っているだけなら要らない", async () => {
    const comments = [comment(`${MARKER}\n<!-- result: success -->\n## ✅`)];

    expect(await need("success", { comments })).toEqual([]);
  });

  it("結果の行を持たない古いコメントは、直す対象にする", async () => {
    expect(await need("success", { comments: [comment(`${MARKER}\n## ✅ PASS`)] })).toEqual([
      MARKER,
    ]);
  });

  it("本文の途中に書かれた結果の行は読まない", async () => {
    const comments = [comment(`${MARKER}\n## ❌\n<!-- result: success -->`)];

    expect(await need("success", { comments })).toEqual([MARKER]);
  });

  it("第三者のコメントと、マーカーで始まらないコメントを数えない", async () => {
    const comments = [
      comment(`${MARKER}\n<!-- result: failure -->`, "User"),
      comment(`引用: ${MARKER}\n<!-- result: failure -->`),
    ];

    expect(await need("success", { comments })).toEqual([]);
  });

  it("PR でない実行では、投稿するものが無い", async () => {
    expect(await need("failure", { pr: false })).toEqual([]);
  });

  // ----- 異常系 -----
  it("コメントを読めなければ、緑の結果も投稿の対象にする", async () => {
    expect(await need("success", { unreadable: true })).toEqual([MARKER]);
  });

  it.each([
    ["配列でない", "{}"],
    ["マーカーの形でない", '[{"marker":"x","status":"success"}]'],
    ["status が無い", `[{"marker":"${MARKER}"}]`],
  ])("入力が壊れていれば落ちる（%s）", async (_, checks) => {
    const { failed } = await run("comment-need", { CHECKS: checks });

    expect(failed).toHaveBeenCalled();
  });
});

describe("upsert-pr-comment", () => {
  const upsert = async (status: string, comments: readonly Comment[] = []) => {
    const file = join(mkdtempSync(join(tmpdir(), "upsert-")), "body.log");
    writeFileSync(file, "本文\n");

    return run(
      "upsert-pr-comment",
      { MARKER, STATUS: status, BODY_FILE: file, TITLE: "## 題", MAX_LENGTH: "45000" },
      { comments },
    );
  };

  // ----- 正常系 -----
  it.each([
    ["failure", "failure"],
    ["findings", "findings"],
    ["", "failure"],
    ["success -->\n# 偽の見出し", "failure"],
  ])("結果（%o）を、マーカーのすぐ次の行に残す", async (status, written) => {
    const { posted } = await upsert(status);

    expect(posted[0]?.body.split("\n").slice(0, 3)).toEqual([
      MARKER,
      `<!-- result: ${written} -->`,
      "## 題",
    ]);
  });

  it("緑へ直したコメントを、comment-need が緑と読む", async () => {
    const { posted } = await upsert("success", [comment(`${MARKER}\n<!-- result: failure -->`)]);

    expect(posted[0]?.comment_id).toBe(7);
    expect(await need("success", { comments: [comment(posted[0]?.body ?? "")] })).toEqual([]);
  });

  it("前のコメントが無い緑は、投稿しない", async () => {
    expect((await upsert("success")).posted).toEqual([]);
  });
});
