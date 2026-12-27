import { describe, expect, it, vi } from "vitest";

import { collectComparison, collectImage, type Gh, isNotFound, reasonOf, shaAt } from "./collect";

const repositories = { source: "example/app", images: "example/images" };

const HEAD = "a".repeat(40);
const TIP = "b".repeat(40);
const FORK = "c".repeat(40);
const MERGE = "d".repeat(40);
const OLD = "1".repeat(40);
const NEW = "2".repeat(40);
const OTHER = "3".repeat(40);
const BEFORE_IMAGE = "4".repeat(40);
const AFTER_IMAGE = "5".repeat(40);

const PULL = "repos/example/app/pulls/7";
const BRANCH = "repos/example/app/commits/heads%2Frelease%2Fv1";
const COMPARE = `repos/example/app/compare/${TIP}...${HEAD}?per_page=1`;
const OLD_TREE = `repos/example/images/git/trees/${OLD}?recursive=1`;
const NEW_TREE = `repos/example/images/git/trees/${NEW}?recursive=1`;
const RETAKE = "repos/example/app/pulls?state=open&head=example:baseline-retake/7";

function pointer(ref: string): string {
  return `repos/example/app/contents/baseline/images?ref=${ref}`;
}

function tree(sha: string) {
  return {
    truncated: false,
    tree: [
      { type: "tree", path: "story", sha: OTHER },
      { type: "blob", path: "story/a.png", sha },
    ],
  };
}

const OPEN_PULL: Readonly<Record<string, unknown>> = {
  [PULL]: {
    state: "open",
    title: "題",
    merged: false,
    head: { sha: HEAD },
    base: { ref: "release/v1" },
  },
  [BRANCH]: { sha: TIP },
  [COMPARE]: { merge_base_commit: { sha: FORK } },
  [pointer(TIP)]: { sha: OLD },
  [pointer(FORK)]: { sha: OLD },
  [pointer(HEAD)]: { sha: NEW },
  [OLD_TREE]: tree(BEFORE_IMAGE),
  [NEW_TREE]: tree(AFTER_IMAGE),
};

function notFound(): Error {
  return Object.assign(new Error("Command failed"), { stderr: "gh: Not Found (HTTP 404)" });
}

const MISSING = Symbol("404");

function answering(answers: Readonly<Record<string, unknown>>) {
  return vi.fn<Gh>(async ([command, endpoint = "", ...rest]) => {
    if (command !== "api" || rest.length > 0 || !(endpoint in answers)) {
      throw new Error(`予定外の呼び出しです: ${[command, endpoint, ...rest].join(" ")}`);
    }
    if (answers[endpoint] === MISSING) throw notFound();

    return Buffer.from(JSON.stringify(answers[endpoint]));
  });
}

describe("collectComparison", () => {
  // ----- 正常系 -----
  it("PR の先頭と取り込み先の先頭が指す置き場を比べる", async () => {
    expect(await collectComparison(answering(OPEN_PULL), repositories, 7)).toEqual({
      key: `7:${OLD}:${NEW}`,
      pullRequest: 7,
      title: "題",
      merged: false,
      open: true,
      head: HEAD,
      before: OLD,
      after: NEW,
      movement: "moved",
      pointerPullRequest: null,
      images: [{ path: "story/a.png", kind: "changed", before: BEFORE_IMAGE, after: AFTER_IMAGE }],
    });
  });

  it("merge 済みなら、merge commit の 1 つ目の親を取り込み先とみなす", async () => {
    const gh = answering({
      ...OPEN_PULL,
      [PULL]: { title: "題", merged: true, head: { sha: HEAD }, merge_commit_sha: MERGE },
      [`repos/example/app/commits/${MERGE}`]: { parents: [{ sha: TIP }, { sha: HEAD }] },
    });

    expect(await collectComparison(gh, repositories, 7)).toMatchObject({
      merged: true,
      open: false,
      head: HEAD,
      before: OLD,
      after: NEW,
    });
  });

  it("merge せずに閉じた PR なら、取り込み先のブランチが消えていても、記録されたコミットと比べる", async () => {
    const { [BRANCH]: _branch, ...rest } = OPEN_PULL;
    const gh = answering({
      ...rest,
      [PULL]: {
        state: "closed",
        title: "題",
        merged: false,
        head: { sha: HEAD },
        base: { sha: TIP },
      },
    });

    expect(await collectComparison(gh, repositories, 7)).toMatchObject({
      merged: false,
      open: false,
      before: OLD,
      after: NEW,
    });
  });

  it("取り込み先に置き場が無ければ、すべて新規の画像になる", async () => {
    const gh = answering({ ...OPEN_PULL, [pointer(TIP)]: MISSING, [pointer(FORK)]: MISSING });

    expect(await collectComparison(gh, repositories, 7)).toMatchObject({
      before: null,
      movement: "moved",
      images: [{ path: "story/a.png", kind: "added", before: null, after: AFTER_IMAGE }],
    });
  });

  it("取り込み先の置き場も動いていれば、分かれたと伝える", async () => {
    const gh = answering({ ...OPEN_PULL, [pointer(FORK)]: { sha: OTHER } });

    expect((await collectComparison(gh, repositories, 7)).movement).toBe("diverged");
  });

  it("画像が動いていなければ、置き場を読まずに、撮り直しの PR を案内する", async () => {
    const gh = answering({
      ...OPEN_PULL,
      [pointer(HEAD)]: { sha: OLD },
      [RETAKE]: [{ number: 8 }],
    });

    expect(await collectComparison(gh, repositories, 7)).toMatchObject({
      movement: "unmoved",
      pointerPullRequest: 8,
      images: [],
    });
    expect(gh.mock.calls.flat(2)).not.toContain(OLD_TREE);
  });

  it.each([{ found: [] }, { found: [{}] }, { found: {} }])(
    "撮り直しの PR を読み取れない $found なら、案内しない",
    async ({ found }) => {
      const gh = answering({ ...OPEN_PULL, [pointer(HEAD)]: { sha: OLD }, [RETAKE]: found });

      expect((await collectComparison(gh, repositories, 7)).pointerPullRequest).toBeNull();
    },
  );

  it("merge 済みの PR には、撮り直しの PR を探さない", async () => {
    const gh = answering({
      ...OPEN_PULL,
      [PULL]: { title: "題", merged: true, head: { sha: HEAD }, merge_commit_sha: MERGE },
      [`repos/example/app/commits/${MERGE}`]: { parents: [{ sha: TIP }] },
      [pointer(HEAD)]: { sha: OLD },
      [RETAKE]: [{ number: 8 }],
    });

    expect((await collectComparison(gh, repositories, 7)).pointerPullRequest).toBeNull();
  });

  // ----- 異常系 -----
  it.each([
    { name: "途中で切れた", answer: { truncated: true, tree: [] } },
    { name: "切れていないと言い切らない", answer: { tree: [] } },
    { name: "一覧の無い", answer: { truncated: false } },
  ])("$name 置き場の応答では、画像を数えない", async ({ answer }) => {
    const gh = answering({ ...OPEN_PULL, [NEW_TREE]: answer });

    await expect(collectComparison(gh, repositories, 7)).rejects.toThrow(
      "置き場の一覧が途中で切れているため、動いた画像を数えられません。",
    );
  });

  it.each([
    { name: "応答が値を持たない", change: { [PULL]: null } },
    { name: "題が文字列でない", change: { [PULL]: { head: { sha: HEAD } } } },
    { name: "SHA の形でない", change: { [BRANCH]: { sha: "main" } } },
    {
      name: "親の無い merge commit",
      change: {
        [PULL]: { title: "題", merged: true, head: { sha: HEAD }, merge_commit_sha: MERGE },
        [`repos/example/app/commits/${MERGE}`]: {},
      },
    },
  ])("$name なら、読めないと伝える", async ({ change }) => {
    await expect(
      collectComparison(answering({ ...OPEN_PULL, ...change }), repositories, 7),
    ).rejects.toThrow("GitHub の応答を読めません。");
  });

  it("置き場を探す途中の、見つからない以外の失敗はそのまま伝える", async () => {
    const answer = answering(OPEN_PULL);
    const gh: Gh = async (args) => {
      if (args.at(-1) === pointer(HEAD)) throw new Error("権限がありません");
      return answer(args);
    };

    await expect(collectComparison(gh, repositories, 7)).rejects.toThrow("権限がありません");
  });
});

describe("collectImage", () => {
  it("置き場の中身を、符号化されていないバイト列で取る", async () => {
    const gh = vi.fn<Gh>(async () => Buffer.from([1, 2]));

    expect(await collectImage(gh, "example/images", AFTER_IMAGE)).toEqual(Buffer.from([1, 2]));
    expect(gh).toHaveBeenCalledWith([
      "api",
      "-H",
      "Accept: application/vnd.github.raw",
      `repos/example/images/git/blobs/${AFTER_IMAGE}`,
    ]);
  });
});

describe("isNotFound", () => {
  it("gh が 404 を伝えた失敗を見分ける", () => {
    expect(isNotFound(notFound())).toBe(true);
  });

  it.each([
    new Error("(HTTP 404)"),
    Object.assign(new Error("失敗"), { stderr: "gh: Forbidden (HTTP 403)" }),
    { stderr: "(HTTP 404)" },
  ])("ほかの失敗は、見つからないとは読まない", (error) => {
    expect(isNotFound(error)).toBe(false);
  });
});

describe("shaAt", () => {
  it("位置の区切りを保ったまま、ファイルの SHA を読む", async () => {
    const gh = vi.fn<Gh>(async () => Buffer.from(JSON.stringify({ sha: OLD })));

    expect(await shaAt(gh, "example/images", "story/a #1.png", HEAD)).toBe(OLD);
    expect(gh.mock.calls).toEqual([
      [["api", `repos/example/images/contents/story/a%20%231.png?ref=${HEAD}`]],
    ]);
  });

  it("その位置にファイルが無ければ、無いと答える", async () => {
    const gh: Gh = async () => Promise.reject(notFound());

    expect(await shaAt(gh, "example/images", "a.png", HEAD)).toBeNull();
  });
});

describe("reasonOf", () => {
  it("見つからない失敗には、確かめることを添え、ほかの失敗はそのまま伝える", () => {
    expect(reasonOf(notFound())).toContain("PR か画像が見つかりません。");
    expect(reasonOf(new Error("切断"))).toBe("切断");
  });
});
