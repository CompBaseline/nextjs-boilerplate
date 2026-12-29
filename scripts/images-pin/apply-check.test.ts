import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ContainedPath } from "../lib/contained-path";
import { applyPins, rewritePins } from "./apply-check";
import { collectRefs, type PinTarget, targetFiles } from "./image-reference";

const DIGEST = `sha256:${"a".repeat(64)}`;
const OTHER_DIGEST = `sha256:${"b".repeat(64)}`;

const COMPOSE = "docker-compose.dev-tools.yml";
const UNPINNED = `services:\n  a:\n    image: alpine:3.24\n`;
const PINNED = `services:\n  a:\n    image: alpine:3.24@${DIGEST}\n`;

let root: string;

/** リポジトリ相対のパスへ内容を書く。途中のディレクトリも作る。 */
function write(relative: string, content: string): void {
  const file = join(root, relative);
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, content);
}

/** 走査対象の 1 件目。テストは 1 ファイルだけを置いて呼ぶ。 */
function firstTarget(): PinTarget {
  const [target] = targetFiles(root);
  if (target === undefined) {
    throw new Error("走査対象のファイルが置かれていません");
  }
  return target;
}

/** step の断片を、composite action の定義の中へ置く。前に 2 行が付く。 */
const inSteps = (steps: string): string => `runs:\n  steps:\n${steps.replace(/^(?=.)/gm, "    ")}`;

const lock = (entries: [string, string][]) => new Map(entries);

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "images-pin-apply-"));
});

afterEach(() => {
  vi.restoreAllMocks();
  rmSync(root, { force: true, recursive: true });
});

describe("rewritePins", () => {
  // ----- 正常系 -----
  it("参照を digest 付きへ固定する", () => {
    write(COMPOSE, UNPINNED);

    const result = rewritePins(UNPINNED, firstTarget(), lock([["alpine:3.24", DIGEST]]));

    expect(result.out).toBe(PINNED);
    expect(result.referenced).toEqual(["alpine:3.24"]);
  });

  it("既に固定された参照をロックファイルの値へ揃える", () => {
    write(COMPOSE, PINNED);

    const result = rewritePins(PINNED, firstTarget(), lock([["alpine:3.24", OTHER_DIGEST]]));

    expect(result.out).toContain(`alpine:3.24@${OTHER_DIGEST}`);
  });

  it("行末のコメントを保つ", () => {
    write(COMPOSE, UNPINNED);
    const data = "services:\n  a:\n    image: alpine:3.24 # 補助ツール\n";

    const result = rewritePins(data, firstTarget(), lock([["alpine:3.24", DIGEST]]));

    expect(result.out).toContain(`alpine:3.24@${DIGEST} # 補助ツール`);
  });

  it("platform 指定とステージ名を保ったまま参照だけを固定する", () => {
    write("docker/tools/Dockerfile", "");
    const data = "FROM --platform=linux/amd64 alpine:3.24 AS build\n";

    const result = rewritePins(data, firstTarget(), lock([["alpine:3.24", DIGEST]]));

    expect(result.out).toBe(`FROM --platform=linux/amd64 alpine:3.24@${DIGEST} AS build\n`);
  });

  it("CRLF の改行を保ったまま Dockerfile を固定する", () => {
    write("docker/tools/Dockerfile", "");
    const data = "FROM alpine:3.24 AS build\r\nRUN a\r\n";

    const result = rewritePins(data, firstTarget(), lock([["alpine:3.24", DIGEST]]));

    expect(result.out).toBe(`FROM alpine:3.24@${DIGEST} AS build\r\nRUN a\r\n`);
  });

  it("CRLF の改行を保ち、alias と << で使い回した定義を 1 度だけ固定する", () => {
    write(COMPOSE, "");
    const source = (image: string) =>
      ["x-a: &a", `  image: ${image}`, "services:", "  a: *a", "  b:", "    <<: *a", ""].join(
        "\r\n",
      );

    const result = rewritePins(source("a:1"), firstTarget(), lock([["a:1", DIGEST]]));

    expect(result.out).toBe(source(`a:1@${DIGEST}`));
    expect(result.referenced).toEqual(["a:1"]);
  });

  it("<< で取り込み、上書きして使わない image も固定する", () => {
    write(COMPOSE, "");
    const source = (from: string, own: string) =>
      [
        "x-a: &a",
        `  image: ${from}`,
        "services:",
        "  a:",
        "    <<: *a",
        `    image: ${own}`,
        "",
      ].join("\n");
    const locked = lock([
      ["a:1", DIGEST],
      ["b:1", OTHER_DIGEST],
    ]);

    expect(rewritePins(source("a:1", "b:1"), firstTarget(), locked).out).toBe(
      source(`a:1@${DIGEST}`, `b:1@${OTHER_DIGEST}`),
    );
  });

  it("リストの記号と別の行に書いた uses: docker:// を固定する", () => {
    write(".github/workflows/test.yaml", "");
    const data = inSteps("- name: a\n  uses: docker://alpine:3.24\n");

    const result = rewritePins(data, firstTarget(), lock([["alpine:3.24", DIGEST]]));

    expect(result.out).toBe(inSteps(`- name: a\n  uses: docker://alpine:3.24@${DIGEST}\n`));
  });

  // ----- 異常系 -----
  it.each([
    ["environment の値", "    environment:\n      image: other:1.0\n"],
    [
      "build の additional_contexts の値",
      "    build:\n      additional_contexts:\n        image: other:1.0\n",
    ],
    ["複数行の文字列の本文", "    command: |\n      image: other:1.0\n"],
  ])("compose の%sは、ロックファイルに在る名前でも書き換えない", (_, lines) => {
    write(COMPOSE, "");

    const result = rewritePins(
      UNPINNED + lines,
      firstTarget(),
      lock([
        ["alpine:3.24", DIGEST],
        ["other:1.0", OTHER_DIGEST],
      ]),
    );

    expect(result.out).toBe(PINNED + lines);
    expect(result.referenced).toEqual(["alpine:3.24"]);
  });

  it("run の本文の uses: docker:// は、未登録に数えず、書き換えない", () => {
    write(".github/workflows/test.yaml", "");
    const data = inSteps("- run: |\n    uses: docker://other:1.0\n");

    expect(rewritePins(data, firstTarget(), lock([]))).toEqual({
      out: data,
      missing: [],
      referenced: [],
    });
    expect(rewritePins(data, firstTarget(), lock([["other:1.0", DIGEST]])).out).toBe(data);
  });

  it("ロックファイルに無い参照を未登録として報告し、行は書き換えない", () => {
    write(COMPOSE, UNPINNED);

    const result = rewritePins(UNPINNED, firstTarget(), lock([]));

    expect(result.missing).toEqual(["alpine:3.24"]);
    expect(result.referenced).toEqual(["alpine:3.24"]);
    expect(result.out).toBe(UNPINNED);
  });

  it("tag を持たない参照を素通しする", () => {
    write("docker/tools/Dockerfile", "");
    const data = "FROM base AS final\n";

    const result = rewritePins(data, firstTarget(), lock([]));

    expect(result.out).toBe(data);
    expect(result.referenced).toEqual([]);
  });
});

describe("applyPins", () => {
  // ----- 正常系 -----
  it("固定した内容をファイルへ書き戻す", () => {
    write(COMPOSE, UNPINNED);

    const report = applyPins(root, targetFiles(root), lock([["alpine:3.24", DIGEST]]), false);

    expect(report.updated).toEqual([COMPOSE]);
    expect(readFileSync(join(root, COMPOSE), "utf8")).toBe(PINNED);
  });

  it("固定済みなら書き換えない", () => {
    write(COMPOSE, PINNED);

    const report = applyPins(root, targetFiles(root), lock([["alpine:3.24", DIGEST]]), false);

    expect(report.updated).toEqual([]);
  });

  it("検証だけの実行では書き換えずに未固定を報告する", () => {
    write(COMPOSE, UNPINNED);

    const report = applyPins(root, targetFiles(root), lock([["alpine:3.24", DIGEST]]), true);

    expect(report.drifted).toEqual([COMPOSE]);
    expect(readFileSync(join(root, COMPOSE), "utf8")).toBe(UNPINNED);
  });

  it("ロックファイルと違う digest を、検証だけなら未固定として挙げ、そうでなければ揃える", () => {
    write(COMPOSE, `services:\n  a:\n    image: alpine:3.24@${OTHER_DIGEST}\n`);
    const run = (dryRun: boolean) =>
      applyPins(root, targetFiles(root), lock([["alpine:3.24", DIGEST]]), dryRun);

    expect(run(true).drifted).toEqual([COMPOSE]);
    expect(run(false).updated).toEqual([COMPOSE]);
    expect(readFileSync(join(root, COMPOSE), "utf8")).toBe(PINNED);
  });

  it("同じ参照が複数のファイルにあれば、どちらも固定する", () => {
    write(COMPOSE, UNPINNED);
    write("docker-compose.docs.yaml", UNPINNED);

    const report = applyPins(root, targetFiles(root), lock([["alpine:3.24", DIGEST]]), false);

    expect(report.updated).toEqual([COMPOSE, "docker-compose.docs.yaml"]);
    expect(readFileSync(join(root, COMPOSE), "utf8")).toBe(PINNED);
    expect(readFileSync(join(root, "docker-compose.docs.yaml"), "utf8")).toBe(PINNED);
  });

  it("リンクで置かれた compose は、リンクを残したまま、たどった先を固定する", () => {
    write("shared/compose.yml", UNPINNED);
    symlinkSync("shared/compose.yml", join(root, COMPOSE));

    const report = applyPins(root, targetFiles(root), lock([["alpine:3.24", DIGEST]]), false);

    expect(report.updated).toEqual([COMPOSE]);
    expect(lstatSync(join(root, COMPOSE)).isSymbolicLink()).toBe(true);
    expect(readFileSync(join(root, "shared/compose.yml"), "utf8")).toBe(PINNED);
  });

  it("同じファイルを指すリンクが 2 つあれば、どちらの場所も挙げ、1 度だけ固定する", () => {
    write("shared/compose.yml", UNPINNED);
    symlinkSync("shared/compose.yml", join(root, COMPOSE));
    symlinkSync("shared/compose.yml", join(root, "docker-compose.docs.yaml"));
    const run = (dryRun: boolean) =>
      applyPins(root, targetFiles(root), lock([["alpine:3.24", DIGEST]]), dryRun);

    const written = vi.spyOn(ContainedPath.prototype, "write");

    expect(run(true).drifted).toEqual([COMPOSE, "docker-compose.docs.yaml"]);
    expect(written).not.toHaveBeenCalled();
    expect(run(false).updated).toEqual([COMPOSE, "docker-compose.docs.yaml"]);
    expect(written.mock.calls).toEqual([[PINNED]]);
    expect(readFileSync(join(root, "shared/compose.yml"), "utf8")).toBe(PINNED);
    expect(run(true).drifted).toEqual([]);
  });

  it.each([
    [COMPOSE, "services:\n  a:\n    image: ", ""],
    ["docker/a/Dockerfile", "# syntax=", "\r\nFROM scratch"],
    [".github/workflows/a.yaml", "jobs:\n  a:\n    container: ", ""],
    [".github/workflows/a.yaml", "jobs:\n  a:\n    container:\n      image: ", ""],
    [".github/workflows/a.yaml", "jobs:\n  a:\n    services:\n      b:\n        image: ", ""],
    [".github/actions/a/action.yml", "runs:\n  using: docker\n  image: docker://", " # 補助"],
  ])("%s の %j に書いた参照は、1 度固定すれば、次は差分が出ない", (place, before, after) => {
    write(place, `${before}alpine:3.24${after}\n`);
    const run = (dryRun: boolean) =>
      applyPins(root, targetFiles(root), lock([["alpine:3.24", DIGEST]]), dryRun);

    expect(run(true).drifted).toEqual([place]);
    expect(run(false).updated).toEqual([place]);
    expect(readFileSync(join(root, place), "utf8")).toBe(
      `${before}alpine:3.24@${DIGEST}${after}\n`,
    );
    expect(run(true)).toMatchObject({ drifted: [], unparsed: [] });
  });

  it.each(["// a", '{"a":"b"}', "\uFEFF# a", "#!/a"])(
    "1 行目が %j の Dockerfile があれば、集めるのも、固定も、検査も止める",
    (first) => {
      const place = "docker/a/Dockerfile";
      const source = `${first}\nFROM alpine:3.24@${DIGEST}\n`;
      write(place, source);
      write(COMPOSE, UNPINNED);
      const files = targetFiles(root);

      expect(() => collectRefs(files)).toThrow("1 行目は、//、{、#!、BOM で始めないで");

      for (const dryRun of [true, false])
        expect(applyPins(root, files, lock([["alpine:3.24", DIGEST]]), dryRun)).toMatchObject({
          unparsed: [expect.stringContaining(`${place}:1`)],
          updated: [],
        });

      expect(readFileSync(join(root, place), "utf8")).toBe(source);
      expect(readFileSync(join(root, COMPOSE), "utf8")).toBe(UNPINNED);
    },
  );

  it("1 行目がふつうのコメントの Dockerfile は、集めて、検査を通す", () => {
    write("docker/a/Dockerfile", `# a\nFROM alpine:3.24@${DIGEST}\n`);
    const files = targetFiles(root);

    expect([...collectRefs(files).keys()]).toEqual(["alpine:3.24"]);
    expect(applyPins(root, files, lock([["alpine:3.24", DIGEST]]), true)).toMatchObject({
      drifted: [],
      unparsed: [],
    });
  });

  it("同じファイルを違う読み方で読んでも、両方の固定を残す", () => {
    const BOTH = "jobs:\n  a:\n";
    const BUILD =
      "    build:\n      context: .\n      dockerfile: docker/a/Dockerfile\n      additional_contexts:\n";
    write("docker/a/Dockerfile", "");
    write(
      ".github/workflows/test.yaml",
      `${BOTH}    uses: docker://alpine:3.24\n${BUILD}        b: docker-image://nginx:1.31\n`,
    );
    symlinkSync(".github/workflows/test.yaml", join(root, COMPOSE));

    applyPins(
      root,
      targetFiles(root),
      lock([
        ["alpine:3.24", DIGEST],
        ["nginx:1.31", OTHER_DIGEST],
      ]),
      false,
    );

    expect(readFileSync(join(root, COMPOSE), "utf8")).toBe(
      `${BOTH}    uses: docker://alpine:3.24@${DIGEST}\n${BUILD}        b: docker-image://nginx:1.31@${OTHER_DIGEST}\n`,
    );
  });

  // ----- 異常系 -----
  it("読み方が分かれる文字を持つ定義は、参照も書き換えずに報告する", () => {
    const source = "services:\n  a:\n    image: alpine:3.24 # 補助\u2028    image: alpine:3.24\n";
    write(COMPOSE, source);

    const report = applyPins(root, targetFiles(root), lock([["alpine:3.24", DIGEST]]), false);

    expect(report.unparsed).toEqual([expect.stringContaining(`${COMPOSE}:3（見えない文字 U+2028`)]);
    expect(report.updated).toEqual([]);
    expect(readFileSync(join(root, COMPOSE), "utf8")).toBe(source);
  });

  it.each([
    ["先", "docker-compose.a.yaml"],
    ["後", "docker-compose.z.yaml"],
  ])(
    "書いてはいけない項目があれば、直し方を添えて報告し、%sに読むファイルも書き換えない",
    (_, other) => {
      const refused = `${UNPINNED}    build: docker/a\n`;
      const pinnable = "services:\n  b:\n    image: alpine:3.24\n";
      write(COMPOSE, refused);
      write(other, pinnable);

      const report = applyPins(root, targetFiles(root), lock([["alpine:3.24", DIGEST]]), false);

      expect(report.unparsed).toEqual([
        expect.stringContaining("context と dockerfile を両方書き"),
      ]);
      expect(report.updated).toEqual([]);
      expect(readFileSync(join(root, COMPOSE), "utf8")).toBe(refused);
      expect(readFileSync(join(root, other), "utf8")).toBe(pinnable);
    },
  );

  it("参照でない値だけが使うロックファイルのエントリを、孤児として報告する", () => {
    write(COMPOSE, `${PINNED}    environment:\n      image: other:1.0\n`);

    const report = applyPins(
      root,
      targetFiles(root),
      lock([
        ["alpine:3.24", DIGEST],
        ["other:1.0", OTHER_DIGEST],
      ]),
      true,
    );

    expect(report.orphans).toEqual(["other:1.0"]);
  });

  it("未登録があれば 1 ファイルも書き換えない", () => {
    write(COMPOSE, UNPINNED);
    write("docker-compose.docs.yaml", "services:\n  b:\n    image: nginx:1.31\n");

    const report = applyPins(root, targetFiles(root), lock([["alpine:3.24", DIGEST]]), false);

    expect(report.missing).toEqual(["nginx:1.31"]);
    expect(report.updated).toEqual([]);
    expect(readFileSync(join(root, COMPOSE), "utf8")).toBe(UNPINNED);
  });

  it("どこからも参照されないロックファイルのエントリを孤児として報告する", () => {
    write(COMPOSE, PINNED);

    const report = applyPins(
      root,
      targetFiles(root),
      lock([
        ["alpine:3.24", DIGEST],
        ["nginx:1.31", OTHER_DIGEST],
      ]),
      true,
    );

    expect(report.orphans).toEqual(["nginx:1.31"]);
  });

  it("解釈できない記法を位置付きで報告し、書き換えを止める", () => {
    const source = 'services:\n  a:\n    image: "alpine:3.24"\n  b:\n    image: alpine:3.24\n';
    write(COMPOSE, source);

    const report = applyPins(root, targetFiles(root), lock([["alpine:3.24", DIGEST]]), false);

    expect(report.unparsed).toEqual([`${COMPOSE}:3`]);
    expect(report).toMatchObject({ missing: [], orphans: [], updated: [] });
    expect(readFileSync(join(root, COMPOSE), "utf8")).toBe(source);
  });

  it("通さない Dockerfile があれば、直し方を添えて挙げ、ほかのファイルも書き換えない", () => {
    write(COMPOSE, UNPINNED);
    write("docker/tools/Dockerfile", "FROM scratch\nRUN \\\n  ls\n");

    const report = applyPins(root, targetFiles(root), lock([["alpine:3.24", DIGEST]]), false);

    expect(report.unparsed).toEqual([
      expect.stringMatching(/^docker\/tools\/Dockerfile:2（最初のコマンドか引数を、命令と同じ行に/),
    ]);
    expect(report.updated).toEqual([]);
    expect(readFileSync(join(root, COMPOSE), "utf8")).toBe(UNPINNED);
  });

  it("検証だけの実行でも、通さない Dockerfile を直し方を添えて挙げる", () => {
    write(COMPOSE, PINNED);
    write("docker/tools/Dockerfile", "FROM scratch\nRUN \\\n  ls\n");

    const report = applyPins(root, targetFiles(root), lock([["alpine:3.24", DIGEST]]), true);

    expect(report).toEqual({
      missing: [],
      drifted: [],
      updated: [],
      orphans: [],
      unparsed: [
        expect.stringMatching(
          /^docker\/tools\/Dockerfile:2（最初のコマンドか引数を、命令と同じ行に/,
        ),
      ],
    });
  });

  it("孤児だけがあるときも、1 ファイルも書き換えない", () => {
    write(COMPOSE, UNPINNED);

    const report = applyPins(
      root,
      targetFiles(root),
      lock([
        ["alpine:3.24", DIGEST],
        ["nginx:1.31", OTHER_DIGEST],
      ]),
      false,
    );

    expect(report.orphans).toEqual(["nginx:1.31"]);
    expect(report.updated).toEqual([]);
    expect(readFileSync(join(root, COMPOSE), "utf8")).toBe(UNPINNED);
  });

  it("後ろのファイルを読めなければ、前のファイルも書き換えない", () => {
    write(COMPOSE, UNPINNED);
    const unreadable = {
      ...firstTarget(),
      file: ContainedPath.follow(root, join(root, "missing.yml")),
    };

    expect(() =>
      applyPins(root, [firstTarget(), unreadable], lock([["alpine:3.24", DIGEST]]), false),
    ).toThrow("ENOENT");
    expect(readFileSync(join(root, COMPOSE), "utf8")).toBe(UNPINNED);
  });
});
