import { setImmediate } from "node:timers/promises";
import { describe, expect, it, vi } from "vitest";

import type { Comparison } from "../../../baseline/lib/comparison";
import type { ReviewComment } from "../../../baseline/lib/review-comment";
import {
  composeReviewComment,
  createReviewWriter,
  type Judgement,
  matchesShown,
  readJudgement,
  refusalIn,
} from "./review";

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
  images: [
    { path: "story/a.png", kind: "changed", before: "1".repeat(40), after: "2".repeat(40) },
    { path: "b.png", kind: "changed", before: "1".repeat(40), after: "2".repeat(40) },
  ],
};

const comment: ReviewComment = {
  path: "story/a.png",
  text: "余白が違う",
  before: { pointer: OLD, sha: "1".repeat(40) },
  after: { pointer: NEW, sha: "2".repeat(40) },
};

const second: ReviewComment = { ...comment, path: "b.png" };

const APPROVED = { approved: true, message: "承認されています" };
const JUDGED: Judgement = { ...APPROVED, replaceable: false };
const STALE: Judgement = { approved: false, message: "別の画像に付いています", replaceable: true };
const UNSURE: Judgement = { approved: false, message: "記録がありません", replaceable: false };

const everything = shown.images.map(({ path, before, after }) => ({ path, before, after }));
const approval = { comments: [], accepted: everything };
const comments = (...sent: readonly ReviewComment[]) => ({ comments: sent, accepted: [] });

const LOST = "コメントが GitHub に届いたかを確かめられませんでした";

const COMMENTS = "repos/owner/name/issues/7/comments";
const LABELS = "repos/owner/name/issues/7/labels";

function github({ labelled = false }: { readonly labelled?: boolean } = {}) {
  const state = {
    comments: [] as string[],
    labelled,
    hidden: false,
    writes: [] as string[],
    blobs: new Map<string, string>(),
    elsewhere: new Map<string, string[]>(),
  };
  const failures = new Map<string, Error>();
  const lost = new Set<string>();
  const write = (call: string, input: string | undefined) => {
    state.writes.push(call);
    const failure = failures.get(call);
    if (failure !== undefined && !lost.has(call)) throw failure;
    if (call === `POST ${COMMENTS}`) state.comments.push(JSON.parse(input ?? "").body);
    if (call === `POST ${LABELS}`) {
      expect(JSON.parse(input ?? "")).toEqual({ labels: ["baseline-approve"] });
      state.labelled = true;
    }
    if (call.startsWith("DELETE")) state.labelled = false;
    if (failure !== undefined) throw failure;
  };
  const gh = vi.fn(async (args: readonly string[], input?: string) => {
    const [api, first = "", method = "", endpoint = "", ...rest] = args;
    expect(api).toBe("api");
    if (first === "--method") {
      expect(rest).toEqual(method === "POST" ? ["--input", "-"] : []);
      expect(input === undefined).toBe(method === "DELETE");
      write(`${method} ${endpoint}`, input);
      return Buffer.from("{}");
    }
    if (first === "user") return Buffer.from("me\n");
    const failure = failures.get(`GET ${first.split("?")[0]}`);
    if (failure !== undefined) throw failure;
    if (first.startsWith("repos/owner/images/contents/")) {
      const sha = state.blobs.get(first);
      if (sha === undefined) throw refused("gh: Not Found (HTTP 404)");
      return Buffer.from(JSON.stringify({ sha }));
    }
    expect(args).toContain("--paginate");
    if (first.startsWith(LABELS))
      return Buffer.from(state.labelled ? "bug\nbaseline-approve\n" : "bug\n");
    const [, elsewhere] = /issues\/(\d+)\/comments/.exec(first) ?? [];
    if (elsewhere !== "7") {
      const bodies = state.elsewhere.get(String(elsewhere)) ?? [];
      return Buffer.from(bodies.map((body) => JSON.stringify(body)).join("\n"));
    }
    expect(args.at(-1)).toBe('.[] | select(.user.login == "me") | .body | tojson');
    return Buffer.from(
      state.hidden ? "" : state.comments.map((body) => JSON.stringify(body)).join("\n"),
    );
  });
  const loseResponse = (call: string) => {
    failures.set(call, refused("error connecting to api.github.com"));
    lost.add(call);
  };

  return { gh, state, failures, loseResponse };
}

function labelWrites({ state }: ReturnType<typeof github>): readonly string[] {
  return state.writes.filter((call) => call.includes(LABELS));
}

function refused(stderr: string): Error {
  return Object.assign(new Error("Command failed: gh"), { stderr });
}

function writerFor(
  { gh }: ReturnType<typeof github>,
  comparisons: readonly (Comparison | Error)[] = [shown],
) {
  const judge = vi.fn(async (_number: number, _head: string): Promise<Judgement> => JUDGED);
  const pause = vi.fn(async (): Promise<void> => undefined);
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
    pause,
  });

  return { writer, judge, pause };
}

describe("readJudgement", () => {
  // ----- 正常系 -----
  it.each([
    { kind: "approved", recorded: true, approved: true, replaceable: false },
    { kind: "other-images", recorded: true, approved: false, replaceable: true },
    { kind: "withdrawn", recorded: true, approved: false, replaceable: true },
    { kind: "other-images", recorded: false, approved: false, replaceable: false },
    { kind: "missing", recorded: false, approved: false, replaceable: false },
    { kind: "undetermined", recorded: true, approved: false, replaceable: false },
  ])(
    "$kind で記録が $recorded なら、承認は $approved、付け直しは $replaceable",
    ({ kind, recorded, approved, replaceable }) => {
      expect(readJudgement(`${JSON.stringify({ kind, recorded, message: "理由" })}\n`)).toEqual({
        approved,
        replaceable,
        message: "理由",
      });
    },
  );

  // ----- 異常系 -----
  it.each(["❌ 理由", '{"kind":"other"}'])(
    "読めない判定 %s を、承認とみなさずに投げる",
    (output) => {
      expect(() => readJudgement(output)).toThrow();
    },
  );
});

describe("matchesShown", () => {
  // ----- 正常系 -----
  it.each([
    { name: "全部", accepted: everything.toReversed() },
    { name: "一部", accepted: everything.slice(1) },
    { name: "0 枚", accepted: [] },
  ])("いまの中身のまま承認した画像なら、$name でも合うとみなす", ({ accepted }) => {
    expect(matchesShown(shown, accepted)).toBe(true);
  });

  // ----- 異常系 -----
  it.each([
    { name: "同じ画像が 2 度ある", change: [everything[0], everything[0]] },
    { name: "比較に無い画像がある", change: [{ ...everything[1], path: "c" }] },
    { name: "変更前の中身が違う", change: [{ ...everything[1], before: "x" }] },
    { name: "変更後の中身が違う", change: [{ ...everything[1], after: "x" }] },
  ])("$name なら合わないとみなす", ({ change }) => {
    expect(matchesShown(shown, change as typeof everything)).toBe(false);
  });
});

const POSTING = "00000000-0000-4000-8000-000000000000";

const status = {
  images: shown.images,
  accepted: new Set(["story/a.png"]),
  posting: POSTING,
};

describe("composeReviewComment", () => {
  it("画像ごとに、区切り線、名前、前後の版、囲んだ文、印の順に並べる", () => {
    const body = composeReviewComment(
      "owner/images",
      [comment, { ...second, before: null }],
      status,
    );

    expect(body.replaceAll(/[0-9a-f]{64}/g, "<印>")).toBe(`### 基準画像へのコメント

承認した画像: 1 / 2 枚

**未承認**

- \`b.png\`

**承認**

- \`story/a.png\`

<!-- vrt-compare-status:<印>:${POSTING} -->

-----

#### story/a.png

[変更前](https://github.com/owner/images/blob/${OLD}/story/a.png) / [変更後](https://github.com/owner/images/blob/${NEW}/story/a.png)

\`\`\`text
余白が違う
\`\`\`

<!-- vrt-compare:<印> -->

-----

#### b.png

変更前は無し / [変更後](https://github.com/owner/images/blob/${NEW}/b.png)

\`\`\`text
余白が違う
\`\`\`

<!-- vrt-compare:<印> -->`);
  });

  it.each([
    { side: "before", text: "変更前は無し / [変更後](" },
    { side: "after", text: ") / 変更後は無し" },
  ])("片方しか無い画像では、$side が無いと書く", ({ side, text }) => {
    expect(composeReviewComment("owner/images", [{ ...comment, [side]: null }], status)).toContain(
      text,
    );
  });

  it.each([
    { name: "1 枚も承認していない", accepted: [], titles: ["**未承認**"], count: "0 / 2" },
    {
      name: "全部を承認した",
      accepted: ["story/a.png", "b.png"],
      titles: ["**承認**"],
      count: "2 / 2",
    },
  ])("$nameときは、無い方の見出しを出さない", ({ accepted, titles, count }) => {
    const body = composeReviewComment("owner/images", [], {
      ...status,
      accepted: new Set(accepted),
    });

    expect(body.match(/^\*\*.*\*\*$/gm)).toEqual(titles);
    expect(body).toContain(`承認した画像: ${count} 枚`);
    expect(body).not.toContain("-----");
  });

  it("画像が多くて上限を超えるときは、未承認を先に残し、出せない枚数を書く", () => {
    const images = Array.from({ length: 2_000 }, (_, index) => ({
      ...(shown.images[0] as (typeof shown.images)[number]),
      path: `story/${String(index).padStart(80, "0")}.png`,
    }));
    const accepted = new Set(images.slice(100).map(({ path }) => path));

    const body = composeReviewComment("owner/images", [comment], {
      images,
      accepted,
      posting: POSTING,
    });

    expect(body.length).toBeLessThanOrEqual(65_536);
    expect(body).toContain("承認した画像: 1900 / 2000 枚");
    expect(body).toContain("#### story/a.png");
    const [pending = "", approved = ""] = body.split("**承認**");
    expect(pending.match(/^- `/gm)).toHaveLength(100);
    expect(pending).not.toContain("ほか");
    const named = approved.match(/^- `/gm)?.length ?? 0;
    expect(named).toBeGreaterThan(400);
    expect(approved).toContain(`- ほか ${1_900 - named} 枚`);
  });

  it("未承認だけで上限を超えるなら、承認の名前は 1 つも出さずに枚数だけを書く", () => {
    const images = Array.from({ length: 2_000 }, (_, index) => ({
      ...(shown.images[0] as (typeof shown.images)[number]),
      path: `story/${String(index).padStart(80, "0")}.png`,
    }));
    const accepted = new Set(images.slice(0, 100).map(({ path }) => path));

    const body = composeReviewComment("owner/images", [], { images, accepted, posting: POSTING });

    expect(body).toContain("**承認**\n\n- ほか 100 枚\n\n<!--");
  });

  it.each([
    { text: "`色` が違う", fence: "```" },
    { text: "```\n開いたまま", fence: "````" },
    { text: "短い ``` と\n長い ````` が\n混ざる", fence: "``````" },
  ])("書いた文 $text は、その中のどの並びより長い $fence で囲む", ({ text, fence }) => {
    expect(composeReviewComment("owner/images", [{ ...comment, text }], status)).toContain(
      `\n\n${fence}text\n${text}\n${fence}\n\n<!-- vrt-compare:`,
    );
  });

  it("リンクを閉じる文字を含む名前でも、リンクと見出しを壊さない", () => {
    const body = composeReviewComment(
      "owner/images",
      [{ ...comment, path: "a/x)[y] `z`#.png" }],
      status,
    );

    expect(body).toContain("#### a/x??y???z??.png");
    expect(body).toContain(`/blob/${NEW}/a/x%29%5By%5D%20%60z%60%23.png)`);
  });
});

const REMOVAL = `DELETE ${LABELS}/baseline-approve`;
const MOVED = [shown, { ...shown, key: "7:a:z" }];

function removals({ state }: ReturnType<typeof github>): number {
  return state.writes.filter((call) => call === REMOVAL).length;
}

describe("createReviewWriter", () => {
  // ----- 正常系 -----
  it("コメントを 1 件にまとめて投稿し、ラベルには触れない", async () => {
    const github7 = github();
    const { writer } = writerFor(github7);

    expect(await writer.post(shown, comments(comment, second))).toEqual({
      commented: true,
      posted: true,
      comments: 2,
      labelled: false,
      verdict: null,
      labelKept: false,
      failure: null,
    });

    expect(github7.state.writes).toEqual([`POST ${COMMENTS}`]);
    expect(github7.state.comments[0]).toContain("#### b.png");
  });

  it("コメントを送り終えてから、ラベルを付けて判定を返す", async () => {
    const github7 = github();
    const { writer, judge } = writerFor(github7);

    expect(await writer.post(shown, { ...approval, comments: [comment] })).toEqual({
      commented: true,
      posted: true,
      comments: 1,
      labelled: true,
      verdict: APPROVED,
      labelKept: false,
      failure: null,
    });
    expect(github7.state.writes).toEqual([`POST ${COMMENTS}`, `POST ${LABELS}`]);
    expect(judge.mock.calls).toEqual([[7, "c"]]);
  });

  it("別に起動した後の送り直しでも、まとめて投稿したコメントはどれも送らない", async () => {
    const github7 = github();
    await writerFor(github7).writer.post(shown, comments(comment, second));

    await writerFor(github7).writer.post(shown, comments(comment, second));
    expect(github7.state.comments).toHaveLength(1);

    const third = { ...comment, text: "色が違う" };
    await writerFor(github7).writer.post(shown, comments(comment, second, third));
    expect(github7.state.comments).toHaveLength(2);
    expect(github7.state.comments[1]?.match(/^#### /gm)).toHaveLength(1);
    expect(github7.state.comments[1]).toContain("\n色が違う\n");
  });

  it("GitHub の一覧に投稿がまだ出ていなくても、2 度は送らない", async () => {
    const github7 = github();
    github7.state.hidden = true;
    const { writer } = writerFor(github7);

    await writer.post(shown, comments(comment));
    const result = await writer.post(shown, comments(comment));

    expect(result.failure).toBeNull();
    expect(github7.state.comments).toHaveLength(1);
  });

  it("別の PR には、同じ画像への同じ文でも投稿する", async () => {
    const github7 = github();
    const bodies: string[] = [];
    const { gh } = github7;
    const answer = gh.getMockImplementation();
    gh.mockImplementation(async (args, input) => {
      const endpoint = args.find((arg) => arg.startsWith("repos/")) ?? "";
      if (!endpoint.startsWith("repos/owner/name/issues/8/")) {
        return answer?.(args, input) ?? Buffer.from("");
      }
      if (input !== undefined) bodies.push(JSON.parse(input).body);
      return Buffer.from("");
    });
    const { writer } = writerFor(github7);
    await writer.post(shown, comments(comment));

    await writer.post({ ...shown, pullRequest: 8 }, comments(comment));

    expect(bodies).toHaveLength(1);
    expect(bodies[0]).toMatch(/^#### .*story\/a\.png/m);
    expect(bodies[0]).toContain("余白が違う");
  });

  it.each([
    { name: "そのまま", around: (mark: string) => mark },
    {
      name: "囲みを閉じたように見せて",
      around: (mark: string) => `\`\`\`\n\n${mark}\n\n\`\`\`text`,
    },
    { name: "別の改行で区切って", around: (mark: string) => `前\u2028${mark}\r${mark}` },
  ])("コメントの中に$name書き写した印は、投稿したものとして数えない", async ({ around }) => {
    const github7 = github();
    const mark = String(
      /<!-- vrt-compare:[0-9a-f]{64} -->/.exec(
        composeReviewComment("owner/images", [second], status),
      )?.[0],
    );
    await writerFor(github7).writer.post(shown, comments({ ...comment, text: around(mark) }));

    await writerFor(github7).writer.post(shown, comments(second));

    expect(github7.state.comments).toHaveLength(2);
  });

  it("この道具のものでないコメントにある印は、投稿したものとして数えない", async () => {
    const github7 = github();
    github7.state.comments.push(`引用\n${composeReviewComment("owner/images", [comment], status)}`);

    await writerFor(github7).writer.post(shown, comments(comment));

    expect(github7.state.comments[1]).toContain(`#### ${comment.path}`);
  });

  it("ほかの起動が後から別の状況を投稿していれば、前に自分が送った状況でも送り直す", async () => {
    const github7 = github();
    const [mine, other] = [writerFor(github7).writer, writerFor(github7).writer];
    const some = { comments: [], accepted: everything.slice(0, 1) };

    await mine.post(shown, some);
    await other.post(shown, { ...some, accepted: everything.slice(1) });
    await mine.post(shown, some);

    expect(github7.state.comments).toHaveLength(3);
  });

  it("GitHub が改行を書き換えて返しても、投稿したものとして数える", async () => {
    const github7 = github();
    const body = composeReviewComment("owner/images", [comment], status);
    github7.state.comments.push(body.replaceAll("\n", "\r\n"));

    await writerFor(github7).writer.post(shown, {
      comments: [comment],
      accepted: everything.slice(0, 1),
    });

    expect(github7.state.writes).toEqual([]);
  });

  it.each([
    { name: "文", change: { text: "色が違う" } },
    { name: "変更前の画像", change: { before: { pointer: OLD, sha: "3".repeat(40) } } },
    { name: "変更後の画像", change: { after: { pointer: NEW, sha: "3".repeat(40) } } },
  ])("$name が変われば、別のコメントとして送る", async ({ change }) => {
    const github7 = github();
    for (const pointer of [OLD, NEW]) {
      const side = pointer === OLD ? "1" : "2";
      github7.state.blobs.set(
        `repos/owner/images/contents/story/a.png?ref=${pointer}`,
        (Object.values(change)[0] as { pointer?: string }).pointer === pointer
          ? "3".repeat(40)
          : side.repeat(40),
      );
    }
    const { writer } = writerFor(github7);

    await writer.post(shown, comments(comment));
    await writer.post(shown, comments({ ...comment, ...change }));

    expect(github7.state.comments).toHaveLength(2);
  });

  it("いまの画像へのコメントには、送られた値ではなく、開いている比較の版でリンクを付ける", async () => {
    const github7 = github();
    const other = "e".repeat(40);
    const { writer } = writerFor(github7);

    await writer.post(
      shown,
      comments({ ...comment, after: { pointer: other, sha: "2".repeat(40) } }),
    );

    expect(github7.state.comments[0]).toContain(`/blob/${NEW}/story/a.png`);
    expect(github7.state.comments[0]).not.toContain(other);
  });

  it.each([
    { name: "追加", side: "before" as const, text: "変更前は無し / [変更後](" },
    { name: "削除", side: "after" as const, text: ") / 変更後は無し" },
  ])("$nameされた画像へのコメントも、いまの版で送る", async ({ side, text }) => {
    const github7 = github();
    const images = shown.images.map((image) => ({ ...image, [side]: null }));
    const { writer } = writerFor(github7);

    await writer.post({ ...shown, images }, comments({ ...comment, [side]: null }));

    expect(github7.state.comments[0]).toContain(text);
  });

  it("前の画像へのコメントは、その版にその画像があるときだけ、前の版のリンクで送る", async () => {
    const github7 = github();
    const past = "e".repeat(40);
    const old = { ...comment, before: null, after: { pointer: past, sha: "3".repeat(40) } };
    const { writer } = writerFor(github7);

    expect(await writer.post(shown, comments(old))).toMatchObject({
      commented: false,
      failure: expect.stringContaining("story/a.png へのコメントを書いたときの画像"),
    });
    expect(github7.state.writes).toEqual([]);

    github7.state.blobs.set(`repos/owner/images/contents/story/a.png?ref=${past}`, "3".repeat(40));
    expect((await writer.post(shown, comments(old))).failure).toBeNull();
    expect(github7.state.comments[0]).toContain(
      `変更前は無し / [変更後](https://github.com/owner/images/blob/${past}/`,
    );
  });

  it("変更前だけが前の画像でも、書いたときの版を確かめて、その版のリンクで送る", async () => {
    const github7 = github();
    const past = "e".repeat(40);
    const old = { ...comment, before: { pointer: past, sha: "3".repeat(40) } };
    const { writer } = writerFor(github7);
    const at = (pointer: string) => `repos/owner/images/contents/story/a.png?ref=${pointer}`;
    github7.state.blobs.set(at(NEW), "2".repeat(40));
    github7.state.blobs.set(at(past), "4".repeat(40));

    expect((await writer.post(shown, comments(old))).failure).toContain("確かめられません");
    expect(github7.state.writes).toEqual([]);

    github7.state.blobs.set(at(past), "3".repeat(40));
    expect((await writer.post(shown, comments(old))).failure).toBeNull();
    expect(github7.state.comments[0]).toContain(
      `[変更前](https://github.com/owner/images/blob/${past}/story/a.png`,
    );
  });

  it("上限を超えたら、まず画像の一覧を縮め、それでも収まらないコメントは投稿しない", async () => {
    const github7 = github();
    const { writer } = writerFor(github7);
    const room =
      65_536 -
      composeReviewComment("owner/images", [{ ...comment, text: "" }], {
        images: shown.images,
        accepted: new Set(),
        posting: POSTING,
      }).length;

    await writer.post(shown, comments({ ...comment, text: "x".repeat(room) }));
    expect(github7.state.comments[0]).toHaveLength(65_536);

    await writer.post(shown, comments({ ...comment, text: "y".repeat(room + 1) }));
    expect(github7.state.comments[1]).toContain("- ほか 1 枚");

    const over = await writer.post(shown, comments({ ...comment, text: "z".repeat(65_300) }));
    expect(over).toMatchObject({
      commented: false,
      failure: expect.stringContaining("コメントが長すぎて"),
    });
    expect(github7.state.comments).toHaveLength(2);
  });

  it("コメントが無くても承認の状況を投稿し、変わるたびに、投稿済みのコメントを除いて投稿する", async () => {
    const github7 = github();
    const some = { comments: [comment], accepted: everything.slice(0, 1) };
    const none = { comments: [comment], accepted: [] };
    const statuses = () =>
      github7.state.comments.map((body) => /承認した画像: (\d)/.exec(body)?.[1]).join("");

    await writerFor(github7).writer.post(shown, { ...some, comments: [] });
    expect(github7.state.comments[0]).not.toContain("-----");

    for (const submission of [some, some, none, some]) {
      expect((await writerFor(github7).writer.post(shown, submission)).commented).toBe(true);
    }
    expect(statuses()).toBe("1101");
    expect(github7.state.comments.map((body) => body.includes("####"))).toEqual([
      false,
      true,
      false,
      false,
    ]);
  });

  it("GitHub の一覧に状況がまだ出ていなくても、同じ状況は 2 度送らない", async () => {
    const github7 = github();
    github7.state.hidden = true;
    const { writer } = writerFor(github7);
    const some = { comments: [], accepted: everything.slice(0, 1) };

    await writer.post(shown, some);
    await writer.post(shown, some);

    expect(github7.state.comments).toHaveLength(1);
  });

  it.each([
    { name: "変更前", change: { before: "3".repeat(40) } },
    { name: "変更後", change: { after: "3".repeat(40) } },
  ])("承認した枚数が同じでも、$nameの画像が変われば、状況を投稿し直す", async ({ change }) => {
    const github7 = github();
    const [first, ...rest] = shown.images as [
      (typeof shown.images)[number],
      ...typeof shown.images,
    ];
    const changed = { ...shown, images: [{ ...first, ...change }, ...rest] };
    const accepted = everything.slice(1);

    await writerFor(github7).writer.post(shown, { comments: [], accepted });
    await writerFor(github7).writer.post(changed, { comments: [], accepted });

    expect(github7.state.comments).toHaveLength(2);
  });

  it.each([
    { name: "merge 済みの", change: { merged: true, open: false } },
    { name: "閉じた", change: { open: false } },
    { name: "取り込み先も画像を動かした", change: { movement: "diverged" as const } },
  ])("全部を承認しても、開いた時点で$name PR には、状況だけを投稿する", async ({ change }) => {
    const github7 = github();
    const { writer } = writerFor(github7);

    expect(await writer.post({ ...shown, ...change }, approval)).toEqual({
      commented: true,
      posted: true,
      comments: 0,
      labelled: false,
      verdict: null,
      labelKept: false,
      failure: null,
    });
    expect(github7.state.writes).toEqual([`POST ${COMMENTS}`]);
    expect(github7.state.comments[0]).toContain("承認した画像: 2 / 2 枚");
  });

  it("承認を全部外したら、起動し直した後でも、0 枚になった状況を 1 度だけ送る", async () => {
    const github7 = github();
    await writerFor(github7).writer.post(shown, approval);
    const nothing = { comments: [], accepted: [] };

    const first = await writerFor(github7).writer.post(shown, nothing);
    const again = await writerFor(github7).writer.post(shown, nothing);

    expect(first).toMatchObject({ posted: true, labelKept: true, failure: null });
    expect(again).toMatchObject({ commented: true, posted: false, failure: null });
    expect(github7.state.comments).toHaveLength(2);
    expect(github7.state.comments[1]).toContain("承認した画像: 0 / 2 枚");
    expect(github7.state.labelled).toBe(true);
  });

  it("前に状況を送ったかを、この起動の投稿と、PR に付いているものの両方から答える", async () => {
    const github7 = github();
    const { writer } = writerFor(github7);
    expect(await writer.hasStatus(7)).toBe(false);

    await writer.post(shown, approval);
    expect(await writerFor(github7).writer.hasStatus(7)).toBe(true);

    github7.state.hidden = true;
    expect(await writer.hasStatus(7)).toBe(true);
    expect(await writer.hasStatus(8)).toBe(false);
  });

  it("前に送ったコメントを除き、新しく投稿した件数を返す", async () => {
    const github7 = github();
    await writerFor(github7).writer.post(shown, comments(comment));

    const result = await writerFor(github7).writer.post(shown, comments(comment, second));

    expect(result).toMatchObject({ posted: true, comments: 1 });
  });

  it("前に状況を送ったかは、訊かれた PR のコメントから答える", async () => {
    const github7 = github();
    await writerFor(github7).writer.post(shown, approval);
    github7.state.elsewhere.set("8", github7.state.comments.splice(0));
    const { writer } = writerFor(github7);

    expect(await writer.hasStatus(8)).toBe(true);
    expect(await writer.hasStatus(7)).toBe(false);
  });

  it.each([true, false])(
    "一部だけの承認では、ラベルには触れず、付いているか（%s）を伝える",
    async (labelled) => {
      const github7 = github({ labelled });
      const { writer, judge } = writerFor(github7);

      expect(await writer.post(shown, { comments: [], accepted: everything.slice(0, 1) })).toEqual({
        commented: true,
        posted: true,
        comments: 0,
        labelled: false,
        verdict: null,
        labelKept: labelled,
        failure: null,
      });

      expect(github7.state.writes).toEqual([`POST ${COMMENTS}`]);
      expect(judge).not.toHaveBeenCalled();
    },
  );

  it("ラベルを付けられない PR では、付いているラベルのことを伝えない", async () => {
    const github7 = github({ labelled: true });

    const result = await writerFor(github7).writer.post(
      { ...shown, merged: true, open: false },
      comments(comment),
    );

    expect(result.labelKept).toBe(false);
  });

  it("いまの画像への承認がもう付いていれば、付け直さない", async () => {
    const github7 = github({ labelled: true });
    const { writer } = writerFor(github7);

    expect(await writer.post(shown, approval)).toMatchObject({
      labelled: false,
      verdict: APPROVED,
    });
    expect(labelWrites(github7)).toEqual([]);
  });

  it("前の画像に付いたラベルは、外してから付け直す", async () => {
    const github7 = github({ labelled: true });
    const { writer, judge } = writerFor(github7);
    judge.mockResolvedValueOnce(STALE);

    expect((await writer.post(shown, approval)).verdict).toEqual(APPROVED);
    expect(labelWrites(github7)).toEqual([`DELETE ${LABELS}/baseline-approve`, `POST ${LABELS}`]);
  });

  it("外す前に別の人が外していても、付け直す", async () => {
    const github7 = github({ labelled: true });
    github7.failures.set(`DELETE ${LABELS}/baseline-approve`, refused("gh: Not Found (HTTP 404)"));
    const { writer, judge } = writerFor(github7);
    judge.mockResolvedValueOnce(STALE);

    expect((await writer.post(shown, approval)).verdict).toEqual(APPROVED);
  });

  it("付けた後の判定が不承認なら、その判定と理由をそのまま返す", async () => {
    const github7 = github();
    const { writer, judge } = writerFor(github7);
    judge.mockResolvedValueOnce(UNSURE);

    expect((await writer.post(shown, approval)).verdict).toEqual({
      approved: false,
      message: "記録がありません",
    });
  });

  it("付けた後に判定を調べられなくても、付いたことは伝える", async () => {
    const github7 = github();
    const { writer, judge } = writerFor(github7);
    judge.mockRejectedValueOnce(new Error("切断"));

    expect((await writer.post(shown, approval)).verdict).toMatchObject({
      approved: false,
      message: expect.stringContaining("調べられませんでした"),
    });
    expect(github7.state.labelled).toBe(true);
  });

  it("応答が途切れても、GitHub に届いていれば、送れたものとして続ける", async () => {
    const github7 = github();
    github7.loseResponse(`POST ${COMMENTS}`);
    github7.loseResponse(`POST ${LABELS}`);
    const { writer } = writerFor(github7);

    expect(await writer.post(shown, { ...approval, comments: [comment, second] })).toEqual({
      commented: true,
      posted: true,
      comments: 2,
      labelled: true,
      verdict: APPROVED,
      labelKept: false,
      failure: null,
    });
    expect(github7.state.comments).toHaveLength(1);
  });

  // ----- 異常系 -----
  it("ラベルが付いているかを読めなくても、コメントは送り、分からないと伝える", async () => {
    const github7 = github({ labelled: true });
    github7.failures.set(`GET ${LABELS}`, refused("gh: Server Error (HTTP 500)"));

    const result = await writerFor(github7).writer.post(shown, comments(comment));

    expect(result).toEqual({
      commented: true,
      posted: true,
      comments: 1,
      labelled: false,
      verdict: null,
      labelKept: null,
      failure: null,
    });
    expect(github7.state.writes).toEqual([`POST ${COMMENTS}`]);
  });

  it("前に状況を送っていなければ、何も無い投稿を断る", async () => {
    const github7 = github();

    const result = await writerFor(github7).writer.post(shown, { comments: [], accepted: [] });

    expect(result).toMatchObject({
      commented: false,
      failure: expect.stringContaining("送るものがありません"),
    });
    expect(github7.state.writes).toEqual([]);
  });

  it("画像が 1 枚も無くなった PR では、何も無い投稿を、全部の承認とみなさない", async () => {
    const github7 = github();
    await writerFor(github7).writer.post(shown, { ...approval, accepted: everything.slice(1) });

    const result = await writerFor(github7).writer.post(
      { ...shown, images: [] },
      { comments: [], accepted: [] },
    );

    expect(result.failure).toContain("送るものがありません");
    expect(labelWrites(github7)).toEqual([]);
  });

  it("前の投稿が終わるまで、次の投稿を始めない", async () => {
    const github7 = github();
    const { writer } = writerFor(github7);

    const results = await Promise.allSettled([
      writer.post(shown, comments(comment)),
      writer.post(shown, comments(comment)),
    ]);

    expect(results).toMatchObject([{ status: "fulfilled" }, { status: "rejected" }]);
    expect(github7.state.writes).toHaveLength(1);
    expect((await writer.post(shown, approval)).verdict).toEqual(APPROVED);
  });

  it("コメントを断られたら GitHub の理由を伝え、ラベルを付けず、もう 1 度送れる", async () => {
    const github7 = github();
    const { writer } = writerFor(github7);
    github7.failures.set(`POST ${COMMENTS}`, refused("gh: Forbidden (HTTP 403)\n"));

    expect(await writer.post(shown, { ...approval, comments: [comment] })).toEqual({
      commented: false,
      posted: false,
      comments: 0,
      labelled: false,
      verdict: null,
      labelKept: false,
      failure: "GitHub に書き込めませんでした（gh: Forbidden (HTTP 403)）。",
    });
    expect(github7.state.writes).toEqual([`POST ${COMMENTS}`]);
    github7.failures.clear();
    expect((await writer.post(shown, comments(comment))).commented).toBe(true);
    expect(github7.state.comments).toHaveLength(1);
  });

  it("届いたかを確かめられないコメントは送り直さず、一覧に出たら、送れたものとして扱う", async () => {
    const github7 = github();
    github7.loseResponse(`POST ${COMMENTS}`);
    github7.state.hidden = true;
    const { writer } = writerFor(github7);
    const lost = {
      commented: false,
      posted: false,
      comments: 0,
      labelled: false,
      verdict: null,
      labelKept: false,
      failure: expect.stringContaining(LOST),
    };

    expect(await writer.post(shown, { ...approval, comments: [comment] })).toEqual(lost);
    expect(await writer.post(shown, comments(comment, second))).toEqual(lost);
    expect(github7.state.writes).toEqual([`POST ${COMMENTS}`]);

    github7.state.hidden = false;
    expect((await writer.post(shown, { ...approval, comments: [comment] })).verdict).toEqual(
      APPROVED,
    );
    expect(github7.state.comments).toHaveLength(1);
  });

  it.each([
    { name: "新しいコメント", latest: approval, next: { ...approval, comments: [comment] } },
    {
      name: "一覧から消えた状況の後の、前と同じ状況",
      latest: { ...approval, accepted: everything.slice(1) },
      next: approval,
    },
  ])(
    "$name の応答が途切れたとき、前に送った同じ状況を、届いた印とは数えない",
    async ({ latest, next }) => {
      const github7 = github();
      const { writer } = writerFor(github7);
      await writer.post(shown, approval);
      await writer.post(shown, latest);
      github7.state.comments.splice(1);
      github7.state.writes.length = 0;
      github7.failures.set(`POST ${COMMENTS}`, refused("error connecting to api.github.com"));

      for (const _ of ["1 回目", "送り直し"]) {
        expect(await writer.post(shown, next)).toMatchObject({
          commented: false,
          failure: expect.stringContaining(LOST),
        });
      }
      expect(github7.state.writes).toEqual([`POST ${COMMENTS}`]);
    },
  );

  it("状況だけの投稿も、届いたかを確かめられなければ送り直さない", async () => {
    const github7 = github();
    github7.loseResponse(`POST ${COMMENTS}`);
    github7.state.hidden = true;
    const { writer } = writerFor(github7);
    const some = { comments: [], accepted: everything.slice(0, 1) };

    expect((await writer.post(shown, some)).failure).toContain(LOST);
    expect((await writer.post(shown, some)).failure).toContain(LOST);

    expect(github7.state.writes).toHaveLength(1);
  });

  it("届いたか分からなかった状況も、一覧に出た後なら、承認を変えて戻したときにまた送れる", async () => {
    const github7 = github();
    const { writer } = writerFor(github7);
    const [some, others] = [everything.slice(0, 1), everything.slice(1)].map((accepted) => ({
      comments: [],
      accepted,
    })) as [typeof approval, typeof approval];
    github7.loseResponse(`POST ${COMMENTS}`);
    github7.state.hidden = true;
    expect((await writer.post(shown, some)).failure).toContain(LOST);
    github7.state.hidden = false;
    github7.failures.clear();

    expect((await writer.post(shown, others)).posted).toBe(true);
    expect((await writer.post(shown, some)).posted).toBe(true);

    expect(github7.state.comments).toHaveLength(3);
  });

  it("届いたか分からない状況があっても、承認を変えた後の状況は送れる", async () => {
    const github7 = github();
    const { writer } = writerFor(github7);
    github7.failures.set(`POST ${COMMENTS}`, refused("error connecting to api.github.com"));
    await writer.post(shown, { comments: [], accepted: everything.slice(0, 1) });
    github7.failures.clear();

    const result = await writer.post(shown, { comments: [], accepted: everything.slice(1) });

    expect(result).toMatchObject({ posted: true, failure: null });
    expect(github7.state.comments).toHaveLength(1);
  });

  it("応答が途切れた後の一覧も読めなければ、届いたとはみなさない", async () => {
    const github7 = github();
    const { writer } = writerFor(github7);
    const { gh } = github7;
    const answer = gh.getMockImplementation();
    gh.mockImplementation(async (args, input) => {
      if (args[2] !== "POST") return answer?.(args, input) ?? Buffer.from("");
      github7.failures.set(`GET ${COMMENTS}`, new Error("切断"));
      throw new Error("切断");
    });

    expect((await writer.post(shown, comments(comment))).failure).toContain(LOST);
  });

  it("GitHub を読めなければ、その理由を伝え、何も書き込まない", async () => {
    const github7 = github();
    github7.failures.set(`GET ${COMMENTS}`, refused("gh: Not Found (HTTP 404)"));
    const { writer } = writerFor(github7);

    expect((await writer.post(shown, comments(comment))).failure).toContain(
      "PR か画像が見つかりません。",
    );
    expect(github7.state.writes).toEqual([]);
  });

  it("いまの画像への承認かを確かめられないラベルは、外さずに残す", async () => {
    const github7 = github({ labelled: true });
    const { writer, judge } = writerFor(github7);
    judge.mockResolvedValueOnce(UNSURE);

    expect(await writer.post(shown, approval)).toMatchObject({
      verdict: null,
      labelKept: false,
      failure: expect.stringMatching(
        /確かめられませんでした（記録がありません）。ラベルは変えていません/,
      ),
    });
    expect(labelWrites(github7)).toEqual([]);
  });

  it.each([
    { name: "画像が変わった", change: { key: "7:a:z" } },
    { name: "merge された", change: { merged: true, open: false } },
    { name: "閉じられた", change: { open: false } },
    { name: "取り込み先も画像を動かした", change: { movement: "diverged" } },
  ] as const)("開いた後に$name PR には、ラベルを付けない", async ({ change }) => {
    const github7 = github();
    const { writer } = writerFor(github7, [{ ...shown, ...change }]);

    expect(await writer.post(shown, { ...approval, comments: [comment] })).toMatchObject({
      commented: true,
      posted: true,
      comments: 1,
      labelled: false,
      verdict: null,
      labelKept: false,
      failure: expect.stringContaining("baseline-approve は付けていません"),
    });
    expect(github7.state.writes).toEqual([`POST ${COMMENTS}`]);
  });

  describe.each([
    { response: "応答を受け取った", lost: false },
    { response: "応答が途切れた", lost: true },
  ])("ラベルを付けて$responseとき", ({ lost }) => {
    it.each([
      { name: "画像が変わった", next: { ...shown, key: "7:a:z" }, reason: "付けている間に" },
      { name: "PR が閉じた", next: { ...shown, open: false }, reason: "付けている間に" },
      {
        name: "PR が merge された",
        next: { ...shown, open: false, merged: true },
        reason: "付けている間に",
      },
      {
        name: "取り込み先も画像を動かした",
        next: { ...shown, movement: "diverged" as const },
        reason: "付けている間に",
      },
      { name: "確かめ直せない", next: new Error("切断"), reason: "確かめられませんでした" },
    ])("$nameら、ラベルを外し、承認として扱わない", async ({ next, reason }) => {
      const github7 = github();
      if (lost) github7.loseResponse(`POST ${LABELS}`);
      const { writer, judge } = writerFor(github7, [shown, next]);

      const { verdict, failure } = await writer.post(shown, approval);

      expect(verdict).toBeNull();
      expect(failure).toMatch(new RegExp(`${reason}.*baseline-approve は外しました`));
      expect(labelWrites(github7)).toEqual([`POST ${LABELS}`, `DELETE ${LABELS}/baseline-approve`]);
      expect(judge).not.toHaveBeenCalled();
    });
  });

  it("ラベルを断られたら、GitHub の理由を伝える", async () => {
    const github7 = github();
    github7.failures.set(`POST ${LABELS}`, refused("gh: Forbidden (HTTP 403)"));
    const { writer } = writerFor(github7);

    expect((await writer.post(shown, approval)).failure).toContain("(HTTP 403)");
    expect(labelWrites(github7)).toEqual([`POST ${LABELS}`]);
  });

  it.each([
    { name: "付いていない", breaks: false },
    { name: "ラベルも読めない", breaks: true },
  ])("ラベルの応答が途切れて$nameなら、確かめるように伝える", async ({ breaks }) => {
    const github7 = github();
    github7.failures.set(`POST ${LABELS}`, refused("error connecting to api.github.com"));
    const { writer } = writerFor(github7);
    const { gh } = github7;
    const answer = gh.getMockImplementation();
    gh.mockImplementation(async (args, input) => {
      if (args[3] === LABELS && breaks) github7.failures.set(`GET ${LABELS}`, new Error("切断"));
      return answer?.(args, input) ?? Buffer.from("");
    });

    expect(await writer.post(shown, approval)).toMatchObject({
      verdict: null,
      labelKept: false,
      failure: expect.stringContaining("baseline-approve が付いたかを確かめられませんでした"),
    });
  });

  it.each([
    { name: "届いたか分からない失敗", stderr: "error connecting to api.github.com", tries: 3 },
    { name: "GitHub の側の失敗", stderr: "gh: Bad Gateway (HTTP 502)", tries: 3 },
    { name: "呼び出しの数の制限", stderr: "gh: Too Many Requests (HTTP 429)", tries: 3 },
    { name: "権限の不足", stderr: "gh: Forbidden (HTTP 403)", tries: 1 },
  ])(
    "付けた後に$nameで外せなければ、$tries 回だけ試し、手で外すように伝える",
    async ({ stderr, tries }) => {
      const github7 = github();
      github7.failures.set(`DELETE ${LABELS}/baseline-approve`, refused(stderr));
      const { writer, pause } = writerFor(github7, [shown, { ...shown, key: "7:a:z" }]);

      expect((await writer.post(shown, approval)).failure).toContain(
        "GitHub の画面で外してください",
      );
      expect(labelWrites(github7).filter((call) => call.startsWith("DELETE"))).toHaveLength(tries);
      expect(pause).toHaveBeenCalledTimes(tries - 1);
    },
  );

  it("外す応答が途切れたら、間を空け終えるまで、次を試さない", async () => {
    const github7 = github();
    github7.failures.set(REMOVAL, refused("error connecting to api.github.com"));
    const { writer, pause } = writerFor(github7, MOVED);
    const waiting = Promise.withResolvers<void>();
    pause.mockReturnValueOnce(waiting.promise);

    const posting = writer.post(shown, approval);
    await vi.waitFor(() => expect(pause).toHaveBeenCalledOnce());
    await setImmediate();
    expect(removals(github7)).toBe(1);

    github7.failures.clear();
    waiting.resolve();
    expect((await posting).failure).toContain("baseline-approve は外しました");
    expect(removals(github7)).toBe(2);
    expect(github7.state.labelled).toBe(false);
  });

  it("外れたことが記録に出るのが遅れても、次の応答で、外したと伝える", async () => {
    const github7 = github();
    github7.failures.set(REMOVAL, refused("error connecting to api.github.com"));
    const { writer, pause } = writerFor(github7, MOVED);
    pause.mockImplementationOnce(async () => {
      github7.state.labelled = false;
      github7.failures.set(REMOVAL, refused("gh: Not Found (HTTP 404)"));
    });

    expect((await writer.post(shown, approval)).failure).toContain("baseline-approve は外しました");
    expect(removals(github7)).toBe(2);
  });

  it("どれも応答が途切れ、外れたかも読めなければ、手で外すように伝える", async () => {
    const github7 = github();
    github7.loseResponse(REMOVAL);
    const { writer, pause } = writerFor(github7, MOVED);
    pause.mockImplementation(async () => {
      github7.failures.set(`GET ${LABELS}`, new Error("切断"));
    });

    expect((await writer.post(shown, approval)).failure).toContain("GitHub の画面で外してください");
    expect(removals(github7)).toBe(3);
  });

  it("最後の試しが届いて応答だけ途切れたら、外したと伝える", async () => {
    const github7 = github();
    github7.failures.set(REMOVAL, refused("error connecting to api.github.com"));
    const { writer, pause } = writerFor(github7, MOVED);
    pause
      .mockResolvedValueOnce(undefined)
      .mockImplementationOnce(async () => github7.loseResponse(REMOVAL));

    expect((await writer.post(shown, approval)).failure).toContain("baseline-approve は外しました");
    expect(removals(github7)).toBe(3);
  });
});

describe("refusalIn", () => {
  it("不合格の終了コードなら、判定の出力を返す", () => {
    const error = Object.assign(new Error("exit"), { code: 1, stdout: "❌ 理由\n" });

    expect(refusalIn(error)).toBe("❌ 理由\n");
  });

  it.each([
    Object.assign(new Error("調べられない"), { code: 2, stdout: "" }),
    Object.assign(new Error("起動できない"), { code: "ENOENT", stdout: "" }),
    "切断",
  ])("判定まで進まなかった失敗 %s は、そのまま投げる", (error) => {
    expect(() => refusalIn(error)).toThrow();
  });
});
