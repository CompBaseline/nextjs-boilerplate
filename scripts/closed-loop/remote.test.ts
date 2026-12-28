import { execFileSync } from "node:child_process";

import { describe, expect, it } from "vitest";

import {
  CHECKOUT_UNREADABLE,
  gitEnv,
  githubEnv,
  isCheckoutRoot,
  isIssueOf,
  issueNumberFrom,
  ORIGIN_RENAMED,
  ORIGIN_UNRESOLVED,
  originSlug,
  repositoryNameFrom,
  toRepoSlug,
} from "./remote";

const DECLARED = "config --get-all remote.origin.url";
const FETCHED = "remote get-url origin";
const PUSHED = "remote get-url --push --all origin";

function gitAnswering(answers: Readonly<Record<string, string>>) {
  return (args: readonly string[]): string => {
    const answer = answers[args.join(" ")];
    if (answer === undefined) throw new Error(`想定しない問い合わせ: ${args.join(" ")}`);

    return answer;
  };
}

function originOf(over: Readonly<Record<string, string>> = {}): string | null {
  const url = "https://github.com/owner/repo.git";

  return originSlug(gitAnswering({ [DECLARED]: url, [FETCHED]: url, [PUSHED]: url, ...over }));
}

describe("toRepoSlug", () => {
  // ----- 正常系 -----
  it("https の URL から送出先を導く", () => {
    expect(toRepoSlug("https://github.com/owner/repo.git")).toBe("owner/repo");
  });

  it("ssh の短い綴りから送出先を導く", () => {
    expect(toRepoSlug("git@github.com:owner/repo.git")).toBe("owner/repo");
  });

  it("ssh:// の URL から送出先を導く", () => {
    expect(toRepoSlug("ssh://git@github.com/owner/repo")).toBe("owner/repo");
  });

  it.each([
    "ssh://git@ssh.github.com:443/owner/repo.git",
    "ssh://git@github.com:22/owner/repo.git",
    "https://github.com:443/owner/repo.git",
  ])("GitHub が受け付けるポートの付いた %s も、同じ送出先と読む", (origin) => {
    expect(toRepoSlug(origin)).toBe("owner/repo");
  });

  it.each(["https://github.com/owner/repo.git/", "git@github.com:owner/repo/"])(
    "末尾に / が付いた %s も、同じ送出先と読む",
    (origin) => {
      expect(toRepoSlug(origin)).toBe("owner/repo");
    },
  );

  it("前後の空白を落とす", () => {
    expect(toRepoSlug("  https://github.com/owner/repo\n")).toBe("owner/repo");
  });

  // ----- 異常系 -----
  it("GitHub 以外のホストを送出先にしない", () => {
    expect(toRepoSlug("https://gitlab.com/owner/repo.git")).toBeNull();
    expect(toRepoSlug("git@github.example.com:owner/repo.git")).toBeNull();
  });

  it("owner/repo の 2 段でなければ送出先にしない", () => {
    expect(toRepoSlug("https://github.com/owner")).toBeNull();
    expect(toRepoSlug("https://github.com/owner/repo/extra")).toBeNull();
  });

  it.each([
    "https://github.com/owner/repo%2Fextra",
    "git@github.com:owner/..",
    "git@github.com:owner/.",
    "git@github.com:owner?other/repo",
  ])("宛先の区分を曖昧にする綴り %s を拒む", (origin) => {
    expect(toRepoSlug(origin)).toBeNull();
  });

  it.each([
    "file://github.com/owner/repo",
    "http://github.com/owner/repo",
    "ext::github.com:o/r",
    "https:github.com/owner/repo",
    "https:/github.com/owner/repo",
    "other:name@github.com:owner/repo",
  ])("GitHub との通信に使わない綴り %s を拒む", (origin) => {
    expect(toRepoSlug(origin)).toBeNull();
  });

  it.each([
    "https://github.com:8443/owner/repo",
    "https://github.com:22/owner/repo",
    "https://ssh.github.com:443/owner/repo",
    "ssh://git@github.com:443/owner/repo",
    "ssh://git@ssh.github.com/owner/repo",
    "ssh://git@ssh.github.com:22/owner/repo",
    "git@ssh.github.com:owner/repo",
  ])("GitHub が受け付けない接続先 %s を拒む", (origin) => {
    expect(toRepoSlug(origin)).toBeNull();
  });

  it("URL として読めない綴りを送出先にしない", () => {
    expect(toRepoSlug("")).toBeNull();
    expect(toRepoSlug("not a url")).toBeNull();
    expect(toRepoSlug("https://[github.com/owner/repo")).toBeNull();
  });
});

describe("originSlug", () => {
  // ----- 正常系 -----
  it("取得先と push 先が同じリポジトリなら、その名前を返す", () => {
    expect(originOf()).toBe("owner/repo");
  });

  it("綴りの方式や大文字と小文字だけが違う push 先は、同じリポジトリとみなす", () => {
    expect(originOf({ [PUSHED]: "git@github.com:Owner/Repo.git" })).toBe("owner/repo");
  });

  it("設定に書かれた値が Git の別名なら、別名を開いた後の宛先で決める", () => {
    expect(originOf({ [DECLARED]: "gh:owner/repo" })).toBe("owner/repo");
  });

  // ----- 異常系 -----
  it.each([
    ["push 先が別のリポジトリ", { [PUSHED]: "https://github.com/other/repo" }],
    [
      "複数ある push 先の 1 つだけが別のリポジトリ",
      { [PUSHED]: "https://github.com/owner/repo\nhttps://github.com/other/repo" },
    ],
    ["push 先が GitHub でない", { [PUSHED]: "https://git.example.com/owner/repo" }],
    ["push 先のポートが違う", { [PUSHED]: "https://github.com:8443/owner/repo" }],
    ["push 先が無い", { [PUSHED]: "" }],
    ["取得先が GitHub でない", { [FETCHED]: "https://git.example.com/owner/repo" }],
    ["設定に書かれた値が別のリポジトリ", { [DECLARED]: "https://github.com/other/repo" }],
  ])("%sなら、宛先を決めない", (_, over) => {
    expect(originOf(over)).toBeNull();
  });

  it("Git が答えられなければ、宛先を決めない", () => {
    expect(originSlug(gitAnswering({}))).toBeNull();
  });
});

describe("isCheckoutRoot", () => {
  const PREFIX = "rev-parse --show-prefix";

  // ----- 正常系 -----
  it("作業ツリーの根なら、根と答える", () => {
    expect(isCheckoutRoot(gitAnswering({ [PREFIX]: "\n" }))).toBe(true);
  });

  // ----- 異常系 -----
  it.each([
    ["ほかのリポジトリの中", { [PREFIX]: "vendor/copy/\n" }],
    ["Git が答えられない場所", {}],
  ])("%sなら、根と答えない", (_, answers) => {
    expect(isCheckoutRoot(gitAnswering(answers))).toBe(false);
  });
});

describe("CHECKOUT_UNREADABLE", () => {
  // ----- 正常系 -----
  it("確かめる所を伝える", () => {
    expect(CHECKOUT_UNREADABLE).toContain("作業ツリーの根");
    expect(CHECKOUT_UNREADABLE).toContain("safe.directory");
  });
});

describe("ORIGIN_RENAMED", () => {
  // ----- 正常系 -----
  it("直す所を伝える", () => {
    expect(ORIGIN_RENAMED).toContain("origin の取得先と push 先");
  });
});

describe("repositoryNameFrom", () => {
  // ----- 正常系 -----
  it("GitHub が使っている名前を読む", () => {
    expect(repositoryNameFrom('{"id":1,"full_name":"Owner/Repo"}')).toBe("Owner/Repo");
  });

  // ----- 異常系 -----
  it.each(["", "null", "[]", '"owner/repo"', "{}", '{"full_name":1}'])(
    "名前の無い応答 %s を拒む",
    (raw) => {
      expect(() => repositoryNameFrom(raw)).toThrow(SyntaxError);
    },
  );
});

describe("isIssueOf", () => {
  // ----- 正常系 -----
  it("大文字と小文字の違いだけなら、送出先の Issue とみなす", () => {
    expect(isIssueOf("https://github.com/Owner/Repo/issues/12", "owner/repo")).toBe(true);
  });

  // ----- 異常系 -----
  it.each(["https://github.com/owner/repo-2/issues/12", "https://github.com/other/repo/issues/12"])(
    "別のリポジトリの Issue %s を、送出先の Issue とみなさない",
    (url) => {
      expect(isIssueOf(url, "owner/repo")).toBe(false);
    },
  );
});

describe("ORIGIN_UNRESOLVED", () => {
  // ----- 正常系 -----
  it("確かめる所を伝える", () => {
    expect(ORIGIN_UNRESOLVED).toContain("取得先と push 先");
  });
});

describe("gitEnv", () => {
  const inherited = { NODE_ENV: "test", PATH: "/bin", GH_TOKEN: "x" } as const;

  // ----- 正常系 -----
  it.each(
    execFileSync("git", ["rev-parse", "--local-env-vars"], { encoding: "utf8" }).trim().split("\n"),
  )("Git がリポジトリごとの値とする %s を外し、ほかは残す", (name) => {
    expect(gitEnv({ ...inherited, [name]: "x" })).toEqual(inherited);
  });

  it("渡した環境を書き換えない", () => {
    const env = { ...inherited, GIT_DIR: "/elsewhere" };
    gitEnv(env);

    expect(env.GIT_DIR).toBe("/elsewhere");
  });
});

describe("githubEnv", () => {
  // ----- 正常系 -----
  it("宛先を変える変数を外し、ホストを固定し、認証は残す", () => {
    const env = githubEnv({
      NODE_ENV: "test",
      GH_TOKEN: "x",
      GH_REPO: "other/repo",
      GH_HOST: "git.example.com",
      GIT_DIR: "/elsewhere",
    });

    expect(env).toEqual({
      NODE_ENV: "test",
      GH_TOKEN: "x",
      GH_HOST: "github.com",
      GH_PROMPT_DISABLED: "1",
    });
  });
});

describe("issueNumberFrom", () => {
  // ----- 正常系 -----
  it("URL の末尾を issue の番号として読む", () => {
    expect(issueNumberFrom("https://github.com/o/r/issues/581")).toBe(581);
  });

  it("送出先が指定されているときは一致する Issue だけを読む", () => {
    expect(issueNumberFrom("https://github.com/Owner/Repo/issues/12", "owner/repo")).toBe(12);
  });

  // ----- 異常系 -----
  it("送出先と違うリポジトリの Issue は読まない", () => {
    expect(() => issueNumberFrom("https://github.com/other/repo/issues/12", "owner/repo")).toThrow(
      TypeError,
    );
  });

  it("番号を読めなければ、落として先へ進まず例外で止める", () => {
    expect(() => issueNumberFrom("https://github.com/o/r/issues/")).toThrow(TypeError);
    expect(() => issueNumberFrom("まったく URL でない")).toThrow("番号を読めない");
    expect(() => issueNumberFrom("https://github.com/o/r/issues/9007199254740993")).toThrow(
      TypeError,
    );
  });
});
