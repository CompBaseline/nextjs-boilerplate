import { describe, expect, it, vi } from "vitest";

import type { Comparison } from "../../baseline/lib/comparison";
import type { ReviewComment } from "../../baseline/lib/review-comment";
import { composeReviewComment, createReviewWriter, refusalIn } from "./review";

const [OLD, NEW] = ["a".repeat(40), "b".repeat(40)];

const shown: Comparison = {
  key: "7:a:b",
  pullRequest: 7,
  title: "題",
  merged: false,
  open: true,
  head: "c",
  before: OLD,
  after: NEW,
  movement: "moved",
  pointerPullRequest: null,
  images: [],
};

const comment: ReviewComment = {
  path: "story/a.png",
  text: "余白が違う",
  before: { pointer: OLD, sha: "1".repeat(40) },
  after: { pointer: NEW, sha: "2".repeat(40) },
};

const APPROVED = { approved: true, message: "承認されています" };
const REFUSED = { approved: false, message: "別の画像に付いています" };

const COMMENTS = "repos/owner/name/issues/7/comments";
const LABELS = "repos/owner/name/issues/7/labels";

function github({ labelled = false }: { readonly labelled?: boolean } = {}) {
  const state = { comments: [] as string[], labelled, writes: [] as string[] };
  const failures = new Map<string, Error>();
  const write = (call: string, input: string | undefined) => {
    state.writes.push(call);
    const failure = failures.get(call);
    if (failure !== undefined) throw failure;
    if (call === `POST ${COMMENTS}`) state.comments.push(JSON.parse(input ?? "").body);
    if (call === `POST ${LABELS}`) {
      expect(JSON.parse(input ?? "")).toEqual({ labels: ["baseline-approve"] });
      state.labelled = true;
    }
    if (call.startsWith("DELETE")) state.labelled = false;
  };
  const gh = vi.fn(async (args: readonly string[], input?: string) => {
    const [, first = "", method = "", endpoint = ""] = args;
    if (first === "--method") {
      write(`${method} ${endpoint}`, input);
      return Buffer.from("{}");
    }
    if (first === "user") return Buffer.from("me\n");
    if (first.startsWith(LABELS))
      return Buffer.from(state.labelled ? "bug\nbaseline-approve\n" : "bug\n");
    expect(args).toContain("--paginate");
    expect(args.at(-1)).toContain('select(.user.login == "me")');
    return Buffer.from(state.comments.join("\n"));
  });

  return { gh, state, failures };
}

function refused(stderr: string): Error {
  return Object.assign(new Error("Command failed: gh"), { stderr });
}

function writerFor(
  { gh }: ReturnType<typeof github>,
  comparisons: readonly (Comparison | Error)[] = [shown],
) {
  const judge = vi.fn(async () => APPROVED as { approved: boolean; message: string });
  let read = 0;
  const comparison = async () => {
    const next = comparisons[Math.min(read, comparisons.length - 1)] ?? shown;
    read += 1;
    if (next instanceof Error) throw next;
    return next;
  };
  const writer = createReviewWriter({
    gh,
    repositories: { source: "owner/name", images: "owner/images" },
    comparison,
    judge,
  });

  return { writer, judge };
}

describe("composeReviewComment", () => {
  it("画像ごとに、名前と前後の版と書いた文を並べる", () => {
    const body = composeReviewComment("owner/images", [comment, { ...comment, path: "b.png" }]);

    expect(body.split("\n\n").slice(0, 4)).toEqual([
      "### 基準画像へのコメント",
      "#### story/a.png",
      `[変更前](https://github.com/owner/images/blob/${OLD}/story/a.png) / [変更後](https://github.com/owner/images/blob/${NEW}/story/a.png)`,
      "余白が違う",
    ]);
    expect(body).toContain("#### b.png");
  });

  it.each([
    { side: "before", text: "変更前は無し / [変更後](" },
    { side: "after", text: ") / 変更後は無し" },
  ])("片方しか無い画像では、$side が無いと書く", ({ side, text }) => {
    expect(composeReviewComment("owner/images", [{ ...comment, [side]: null }])).toContain(text);
  });

  it("リンクを閉じる文字を含む名前でも、リンクと見出しを壊さない", () => {
    const body = composeReviewComment("owner/images", [{ ...comment, path: "a/x)[y] `z`#.png" }]);

    expect(body).toContain("#### a/x??y???z??.png");
    expect(body).toContain(`/blob/${NEW}/a/x%29%5By%5D%20%60z%60%23.png)`);
  });
});

describe("createReviewWriter", () => {
  // ----- 正常系 -----
  it("コメントを 1 件にまとめて投稿する", async () => {
    const github7 = github();
    const { writer } = writerFor(github7);

    await writer.comment(shown, [comment, { ...comment, path: "b.png" }]);

    expect(github7.state.writes).toEqual([`POST ${COMMENTS}`]);
    expect(github7.state.comments[0]).toContain("#### b.png");
  });

  it("送り直しても、もう投稿したコメントは送らない", async () => {
    const github7 = github();
    const { writer } = writerFor(github7);
    await writer.comment(shown, [comment]);

    await writer.comment(shown, [comment]);
    expect(github7.state.comments).toHaveLength(1);

    await writer.comment(shown, [comment, { ...comment, path: "b.png" }]);
    expect(github7.state.comments).toHaveLength(2);
    expect(github7.state.comments[1]).not.toContain("story/a.png");
  });

  it.each([
    { name: "文", change: { text: "色が違う" } },
    { name: "画像", change: { after: { pointer: NEW, sha: "3".repeat(40) } } },
  ])("$name が変われば、別のコメントとして送る", async ({ change }) => {
    const github7 = github();
    const { writer } = writerFor(github7);

    await writer.comment(shown, [comment]);
    await writer.comment(shown, [{ ...comment, ...change }]);

    expect(github7.state.comments).toHaveLength(2);
  });

  it("上限ちょうどの長さまでは投稿する", async () => {
    const github7 = github();
    const { writer } = writerFor(github7);
    const room = 65_536 - composeReviewComment("owner/images", [{ ...comment, text: "" }]).length;

    await writer.comment(shown, [{ ...comment, text: "x".repeat(room) }]);
    expect(github7.state.comments[0]).toHaveLength(65_536);

    await expect(
      writer.comment(shown, [{ ...comment, text: "y".repeat(room + 1) }]),
    ).rejects.toThrow("コメントが長すぎて");
    expect(github7.state.comments).toHaveLength(1);
  });

  it("ラベルが無ければ付け、判定を返す", async () => {
    const github7 = github();
    const { writer, judge } = writerFor(github7);

    expect(await writer.approve(shown)).toEqual(APPROVED);
    expect(github7.state.writes).toEqual([`POST ${LABELS}`]);
    expect(judge.mock.calls).toEqual([[7, "c"]]);
  });

  it("いまの画像への承認がもう付いていれば、付け直さない", async () => {
    const github7 = github({ labelled: true });
    const { writer } = writerFor(github7);

    expect(await writer.approve(shown)).toEqual(APPROVED);
    expect(github7.state.writes).toEqual([]);
  });

  it("前の画像に付いたラベルは、外してから付け直す", async () => {
    const github7 = github({ labelled: true });
    const { writer, judge } = writerFor(github7);
    judge.mockResolvedValueOnce(REFUSED);

    expect(await writer.approve(shown)).toEqual(APPROVED);
    expect(github7.state.writes).toEqual([`DELETE ${LABELS}/baseline-approve`, `POST ${LABELS}`]);
  });

  it("外す前に別の人が外していても、付け直す", async () => {
    const github7 = github({ labelled: true });
    github7.failures.set(`DELETE ${LABELS}/baseline-approve`, refused("gh: Not Found (HTTP 404)"));
    const { writer, judge } = writerFor(github7);
    judge.mockResolvedValueOnce(REFUSED);

    expect(await writer.approve(shown)).toEqual(APPROVED);
  });

  it("付けた後に判定を調べられなくても、付いたことは伝える", async () => {
    const github7 = github();
    const { writer, judge } = writerFor(github7);
    judge.mockRejectedValueOnce(new Error("切断"));

    expect(await writer.approve(shown)).toMatchObject({
      approved: false,
      message: expect.stringContaining("調べられませんでした"),
    });
    expect(github7.state.labelled).toBe(true);
  });

  // ----- 異常系 -----
  it("前の投稿が終わるまで、次の投稿を始めない", async () => {
    const github7 = github();
    const { writer } = writerFor(github7);

    const results = await Promise.allSettled([
      writer.comment(shown, [comment]),
      writer.comment(shown, [comment]),
      writer.approve(shown),
    ]);

    expect(results.map(({ status }) => status)).toEqual(["fulfilled", "rejected", "rejected"]);
    expect(github7.state.writes).toHaveLength(1);
    await expect(writer.approve(shown)).resolves.toEqual(APPROVED);
  });

  it("投稿に失敗したら GitHub の理由を伝え、もう 1 度送れる", async () => {
    const github7 = github();
    const { writer } = writerFor(github7);
    github7.failures.set(`POST ${COMMENTS}`, refused("gh: Forbidden (HTTP 403)\n"));

    await expect(writer.comment(shown, [comment])).rejects.toThrow(
      "GitHub に書き込めませんでした（gh: Forbidden (HTTP 403)）。",
    );
    github7.failures.clear();
    await writer.comment(shown, [comment]);
    expect(github7.state.comments).toHaveLength(1);
  });

  it("gh を起動できなければ、その理由をそのまま伝える", async () => {
    const github7 = github();
    const { writer } = writerFor(github7);
    github7.failures.set(`POST ${COMMENTS}`, new Error("spawn gh ENOENT"));

    await expect(writer.comment(shown, [comment])).rejects.toThrow("spawn gh ENOENT");
  });

  it.each([
    { name: "画像が変わった", change: { key: "7:a:z" } },
    { name: "merge された", change: { merged: true, open: false } },
    { name: "閉じられた", change: { open: false } },
    { name: "取り込み先も画像を動かした", change: { movement: "diverged" } },
  ] as const)("開いた後に$name PR には、ラベルを付けない", async ({ change }) => {
    const github7 = github();
    const { writer } = writerFor(github7, [{ ...shown, ...change }]);

    await expect(writer.approve(shown)).rejects.toThrow("baseline-approve は付けていません");
    expect(github7.state.writes).toEqual([]);
  });

  it.each([
    { name: "画像が変わった", next: { ...shown, key: "7:a:z" }, reason: "付けている間に" },
    { name: "確かめ直せない", next: new Error("切断"), reason: "確かめられませんでした" },
  ])("ラベルを付けた後に$nameら、ラベルを外す", async ({ next, reason }) => {
    const github7 = github();
    const { writer } = writerFor(github7, [shown, next]);

    await expect(writer.approve(shown)).rejects.toThrow(
      new RegExp(`${reason}.*baseline-approve は外しました`),
    );
    expect(github7.state.labelled).toBe(false);
  });

  it("付けた後に外せなければ、手で外すように伝える", async () => {
    const github7 = github();
    github7.failures.set(`DELETE ${LABELS}/baseline-approve`, refused("gh: (HTTP 500)"));
    const { writer } = writerFor(github7, [shown, { ...shown, key: "7:a:z" }]);

    await expect(writer.approve(shown)).rejects.toThrow("GitHub の画面で外してください");
  });
});

describe("refusalIn", () => {
  it("不合格の終了コードなら、判定の文を返す", () => {
    const error = Object.assign(new Error("exit"), { code: 1, stdout: "❌ 理由\n" });

    expect(refusalIn(error)).toEqual({ approved: false, message: "❌ 理由" });
  });

  it.each([
    Object.assign(new Error("調べられない"), { code: 2, stdout: "" }),
    Object.assign(new Error("起動できない"), { code: "ENOENT", stdout: "" }),
    "切断",
  ])("判定まで進まなかった失敗 %s は、そのまま投げる", (error) => {
    expect(() => refusalIn(error)).toThrow();
  });
});
