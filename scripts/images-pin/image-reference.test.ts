import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { ContainedPath } from "../lib/contained-path";
import {
  actionImagePattern,
  collectRefs,
  composeContextPattern,
  containerPattern,
  imagePattern,
  type PinTarget,
  parseRef,
  refKey,
  targetFiles,
  unparsedReferences,
  usesDockerPattern,
} from "./image-reference";

/** 波括弧で囲んだ変数の展開を組む。 */
const expand = (name: string): string => `\${${name}}`;

let root: string;

/** リポジトリ相対のパスへ内容を書く。途中のディレクトリも作る。 */
function write(relative: string, content: string): string {
  const file = join(root, relative);
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, content);

  return file;
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "images-pin-ref-"));
});

afterEach(() => {
  rmSync(root, { force: true, recursive: true });
});

describe("refKey", () => {
  // ----- 正常系 -----
  it("image と tag を参照の形へ戻す", () => {
    expect(refKey({ image: "alpine", tag: "3.24" })).toBe("alpine:3.24");
  });
});

describe("parseRef", () => {
  // ----- 正常系 -----
  it("image と tag へ分ける", () => {
    expect(parseRef("alpine:3.24")).toEqual({ image: "alpine", tag: "3.24" });
  });

  it("registry を含む参照を最後の : で分ける", () => {
    expect(parseRef("mcr.microsoft.com/playwright:v1.62.0-noble")).toEqual({
      image: "mcr.microsoft.com/playwright",
      tag: "v1.62.0-noble",
    });
  });

  it("既に付いている digest を捨てて読む", () => {
    expect(parseRef("alpine:3.24@sha256:abc")).toEqual({ image: "alpine", tag: "3.24" });
  });

  it("registry のポートと tag を分ける", () => {
    expect(parseRef("localhost:5000/app:1.0")).toEqual({ image: "localhost:5000/app", tag: "1.0" });
  });

  // ----- 異常系 -----
  it("tag を持たない参照を対象外にする", () => {
    expect(parseRef("scratch")).toBeNull();
  });

  it("tag が空の参照を対象外にする", () => {
    expect(parseRef("alpine:")).toBeNull();
  });

  it("最後の : が registry のポートだった参照を対象外にする", () => {
    expect(parseRef("localhost:5000/app")).toBeNull();
  });
});

/** step の断片を、composite action の定義の中へ置く。前に 2 行が付く。 */
const inSteps = (steps: string): string => `runs:\n  steps:\n${steps.replace(/^(?=.)/gm, "    ")}`;

/** 固定対象の置かれているパスを並べる。 */
const places = (): string[] => targetFiles(root).map(({ file }) => file.place);

describe("targetFiles", () => {
  // ----- 正常系 -----
  it("compose ファイルと docker 配下の Dockerfile を集める", () => {
    write("docker-compose.dev-tools.yml", "");
    write("docker-compose.docs.yaml", "");
    write("docker/tools/Dockerfile", "");

    expect(places()).toEqual([
      join(root, "docker-compose.dev-tools.yml"),
      join(root, "docker-compose.docs.yaml"),
      join(root, "docker/tools/Dockerfile"),
    ]);
  });

  it("compose は image、Dockerfile は FROM、workflow は uses を読む", () => {
    write("docker-compose.dev-tools.yml", "");
    write("docker/tools/Dockerfile", "");
    write(".github/workflows/test.yaml", "");
    const sources = [
      inSteps("- uses: docker://alpine:3.24\n"),
      "services:\n  a:\n    image: alpine:3.24\n",
      "FROM alpine:3.24\n",
    ];

    const counts = targetFiles(root).map(({ read }) =>
      sources.map((source) => read(source).matches.length),
    );

    expect(counts).toEqual([
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ]);
  });

  it("workflow 定義と composite action 定義を対象に含める", () => {
    write(".github/workflows/test.yaml", "");
    write(".github/workflows/lint.yml", "");
    write(".github/actions/setup/action.yml", "");

    expect(places()).toEqual([
      join(root, ".github/actions/setup/action.yml"),
      join(root, ".github/workflows/lint.yml"),
      join(root, ".github/workflows/test.yaml"),
    ]);
  });

  it("同じ対象を続けて読んでも、同じ参照を返す", () => {
    write("docker/tools/Dockerfile", "");
    const [target] = targetFiles(root);
    const lines = () => target?.read("FROM a:1\nFROM b:1\n").matches.map((match) => match[0]);

    expect(lines()).toEqual(["FROM a:1", "FROM b:1"]);
    expect(lines()).toEqual(["FROM a:1", "FROM b:1"]);
  });

  it("2 つの workflow を交互に読んでも、それぞれの参照を返す", () => {
    write(".github/workflows/a.yaml", "");
    write(".github/workflows/b.yaml", "");
    const [a, b] = targetFiles(root);
    const read = (target: PinTarget | undefined, image: string) =>
      target
        ?.read(`jobs:\n  a:\n    steps:\n      - uses: docker://${image}\n`)
        .matches.map((match) => match[2]);

    expect([read(a, "a:1"), read(b, "b:1"), read(a, "a:1"), read(b, "b:1")]).toEqual([
      ["a:1"],
      ["b:1"],
      ["a:1"],
      ["b:1"],
    ]);
  });

  it("入れ子の composite action を対象に含める", () => {
    write(".github/actions/group/setup/action.yaml", "");

    expect(places()).toEqual([join(root, ".github/actions/group/setup/action.yaml")]);
  });

  it("リポジトリ直下の、対象でないリンクはたどらない", () => {
    symlinkSync("none", join(root, "other"));

    expect(targetFiles(root)).toEqual([]);
  });

  it("リンクで置かれた compose と Dockerfile を対象に含める", () => {
    write("shared/compose.yml", "");
    write("shared/tools/Dockerfile", "");
    write("docker/real/Dockerfile", "");
    mkdirSync(join(root, "docker/linked-file"));
    symlinkSync("shared/compose.yml", join(root, "docker-compose.linked.yml"));
    symlinkSync("../shared/tools", join(root, "docker/linked-dir"));
    symlinkSync("../real/Dockerfile", join(root, "docker/linked-file/Dockerfile"));

    expect(places()).toEqual([
      join(root, "docker-compose.linked.yml"),
      join(root, "docker/linked-dir/Dockerfile"),
      join(root, "docker/linked-file/Dockerfile"),
      join(root, "docker/real/Dockerfile"),
    ]);
  });

  // ----- 異常系 -----
  it("compose でない YAML と、拡張子違いの compose を対象にしない", () => {
    write("compose.yml", "");
    write("docker-compose.dev-tools.json", "");

    expect(targetFiles(root)).toEqual([]);
  });

  it("docker 配下でも Dockerfile 以外の名前は対象にしない", () => {
    write("docker/tools/entrypoint.sh", "");

    expect(targetFiles(root)).toEqual([]);
  });

  it("docker 配下の直下ファイルを対象にしない", () => {
    write("docker/images-pin.toml", "");

    expect(targetFiles(root)).toEqual([]);
  });

  it("workflow ディレクトリの YAML 以外を対象にしない", () => {
    write(".github/workflows/README.md", "");

    expect(targetFiles(root)).toEqual([]);
  });

  it("workflow ディレクトリ直下のディレクトリを対象にしない", () => {
    mkdirSync(join(root, ".github", "workflows", "nested.yaml"), { recursive: true });

    expect(targetFiles(root)).toEqual([]);
  });

  it("用途のディレクトリより深い Dockerfile を対象にしない", () => {
    write("docker/tools/nested/Dockerfile", "");

    expect(targetFiles(root)).toEqual([]);
  });

  it("compose や Dockerfile と同じ名前のディレクトリを対象にしない", () => {
    mkdirSync(join(root, "docker-compose.d.yml"));
    mkdirSync(join(root, "docker/tools/Dockerfile"), { recursive: true });

    expect(targetFiles(root)).toEqual([]);
  });

  it.each(["docker", "docker/tools", "docker/tools/Dockerfile", "docker-compose.dev-tools.yml"])(
    "切れたリンクの %s を、対象なしにせず落とす",
    (place) => {
      mkdirSync(join(root, place, ".."), { recursive: true });
      symlinkSync("none", join(root, place));

      expect(() => targetFiles(root)).toThrow(`${join(root, place)}: リンクの先をたどれません`);
    },
  );

  it.each([
    "docker",
    "docker/tools",
    "docker/tools/Dockerfile",
    "docker-compose.dev-tools.yml",
    ".github",
    ".github/workflows",
    ".github/actions",
  ])("リポジトリの外を指すリンクの %s を、対象なしにせず落とす", (place) => {
    mkdirSync(join(root, "repo", place, ".."), { recursive: true });
    mkdirSync(join(root, "outside"));
    symlinkSync(join(root, "outside"), join(root, "repo", place));

    expect(() => targetFiles(join(root, "repo"))).toThrow(
      `${join(root, "repo", place)}: リポジトリの外を指しています`,
    );
  });

  it("対象が無ければ空を返す", () => {
    expect(targetFiles(root)).toEqual([]);
  });
});

describe("imagePattern", () => {
  // ----- 正常系 -----
  it("image 行を接頭辞・参照・接尾辞へ割る", () => {
    const matches = [..."    image: alpine:3.24 # 開発補助\n".matchAll(imagePattern())];

    expect(matches[0]?.slice(1, 4)).toEqual(["    image: ", "alpine:3.24", " # 開発補助"]);
  });

  // ----- 異常系 -----
  it("引用符付きの image 行に一致しない", () => {
    expect([...'    image: "alpine:3.24"\n'.matchAll(imagePattern())]).toEqual([]);
  });

  it("進めた lastIndex を次の呼び出しへ持ち越さない", () => {
    const source = "    image: alpine:3.24\n    image: node:24-alpine\n";
    imagePattern().exec(source);

    expect([...source.matchAll(imagePattern())]).toHaveLength(2);
  });
});

describe("containerPattern", () => {
  // ----- 正常系 -----
  it("container 行を接頭辞・参照・接尾辞へ割る", () => {
    const [match] = "    container: alpine:3.24 # 補助\n".matchAll(containerPattern());

    expect(match?.slice(1, 4)).toEqual(["    container: ", "alpine:3.24", " # 補助"]);
  });

  // ----- 異常系 -----
  it("引用符付きの container 行に一致しない", () => {
    expect([...'    container: "alpine:3.24"\n'.matchAll(containerPattern())]).toEqual([]);
  });
});

describe("actionImagePattern", () => {
  // ----- 正常系 -----
  it("runs の image 行を接頭辞・参照・接尾辞へ割る", () => {
    const [match] = "  image: docker://alpine:3.24 # 補助\n".matchAll(actionImagePattern());

    expect(match?.slice(1, 4)).toEqual(["  image: docker://", "alpine:3.24", " # 補助"]);
  });

  // ----- 異常系 -----
  it("docker:// の付かない image 行に一致しない", () => {
    expect([..."  image: alpine:3.24\n".matchAll(actionImagePattern())]).toEqual([]);
  });
});

describe("composeContextPattern", () => {
  // ----- 正常系 -----
  it.each(["base", "image", "alpine:3.24", "ghcr.io/a/b"])(
    "名前が %s の行を、接頭辞・参照・接尾辞へ割る",
    (name) => {
      const line = `        ${name}: docker-image://alpine:3.24 # 補助\n`;
      const [match] = line.matchAll(composeContextPattern());

      expect(match?.slice(1, 4)).toEqual([
        `        ${name}: docker-image://`,
        "alpine:3.24",
        " # 補助",
      ]);
    },
  );

  // ----- 異常系 -----
  it.each(["'docker-image://a:1'", "service:a", "../a"])("値が %s の行に一致しない", (value) => {
    expect([...`  a: ${value}\n`.matchAll(composeContextPattern())]).toEqual([]);
  });
});

describe("usesDockerPattern", () => {
  // ----- 正常系 -----
  it("uses: docker:// 行を接頭辞・参照・接尾辞へ割る", () => {
    const matches = [
      ..."      - uses: docker://alpine:3.24 # 補助\n".matchAll(usesDockerPattern()),
    ];

    expect(matches[0]?.slice(1, 4)).toEqual(["      - uses: docker://", "alpine:3.24", " # 補助"]);
  });

  it("digest を参照側へ取り込み接尾辞へ残さない", () => {
    const digest = `sha256:${"0".repeat(64)}`;
    const matches = [
      ...`      - uses: docker://alpine:3.24@${digest}\n`.matchAll(usesDockerPattern()),
    ];

    expect(matches[0]?.[2]).toBe(`alpine:3.24@${digest}`);
  });

  // ----- 異常系 -----
  it("tag を持たない参照に一致しない", () => {
    expect([..."      - uses: docker://alpine\n".matchAll(usesDockerPattern())]).toEqual([]);
  });

  it("registry のポート指定だけで tag を持たない参照に一致しない", () => {
    expect([
      ..."      - uses: docker://localhost:5000/app\n".matchAll(usesDockerPattern()),
    ]).toEqual([]);
  });

  it("owner/repo 形式の uses に一致しない", () => {
    expect([..."      - uses: actions/checkout@v7\n".matchAll(usesDockerPattern())]).toEqual([]);
  });

  it("進めた lastIndex を次の呼び出しへ持ち越さない", () => {
    const source = "      - uses: docker://alpine:3.24\n      - uses: docker://busybox:1.37\n";
    usesDockerPattern().exec(source);

    expect([...source.matchAll(usesDockerPattern())]).toHaveLength(2);
  });
});

describe("collectRefs", () => {
  // ----- 正常系 -----
  it("compose と Dockerfile の参照をキー単位で畳んで集める", () => {
    write("docker-compose.dev-tools.yml", "services:\n  a:\n    image: alpine:3.24\n");
    write("docker/tools/Dockerfile", "FROM alpine:3.24 AS base\nFROM node:24-alpine\n");

    expect([...collectRefs(targetFiles(root)).keys()]).toEqual(["alpine:3.24", "node:24-alpine"]);
  });

  it("Dockerfile の先頭の # syntax= のイメージを集める", () => {
    write("docker/tools/Dockerfile", "# syntax=docker/dockerfile:1\nFROM alpine:3.24\n");

    expect([...collectRefs(targetFiles(root)).keys()]).toEqual([
      "docker/dockerfile:1",
      "alpine:3.24",
    ]);
  });

  it("固定できない # syntax= があれば、直し方を添えて落とす", () => {
    const file = write("docker/tools/Dockerfile", "# syntax=a\nFROM alpine:3.24\n");

    expect(() => collectRefs(targetFiles(root))).toThrow(`${file}:1: イメージの宣言は、1 行目に`);
  });

  it("platform 指定付きの FROM から参照を取り出す", () => {
    write("docker/tools/Dockerfile", "FROM --platform=linux/amd64 alpine:3.24\n");

    expect([...collectRefs(targetFiles(root)).keys()]).toEqual(["alpine:3.24"]);
  });

  it("workflow の uses: docker:// から参照を取り出す", () => {
    write(".github/workflows/test.yaml", inSteps("      - uses: docker://alpine:3.24\n"));

    expect([...collectRefs(targetFiles(root)).keys()]).toEqual(["alpine:3.24"]);
  });

  it("digest 固定済みの uses: docker:// からも tag 側を版として取り出す", () => {
    write(
      ".github/workflows/test.yaml",
      inSteps(`      - uses: docker://alpine:3.24@sha256:${"0".repeat(64)}\n`),
    );

    expect([...collectRefs(targetFiles(root)).keys()]).toEqual(["alpine:3.24"]);
  });

  it("registry を持つ uses: docker:// から参照を取り出す", () => {
    write(
      ".github/workflows/test.yaml",
      inSteps("      - uses: docker://ghcr.io/owner/app:1.0.0\n"),
    );

    expect([...collectRefs(targetFiles(root)).keys()]).toEqual(["ghcr.io/owner/app:1.0.0"]);
  });

  it("キーに対応する image と tag を集める", () => {
    write("docker/tools/Dockerfile", "FROM localhost:5000/app:1.0\n");

    expect(collectRefs(targetFiles(root))).toEqual(
      new Map([["localhost:5000/app:1.0", { image: "localhost:5000/app", tag: "1.0" }]]),
    );
  });

  // ----- 異常系 -----
  it.each([
    ["environment の値", "    environment:\n      image: other:1.0\n"],
    ["labels の値", "    labels:\n      image: other:1.0\n"],
    ["複数行の文字列の本文", "    command: |\n      image: other:1.0\n"],
  ])("compose の%sを集めない", (_, lines) => {
    write("docker-compose.dev-tools.yml", `services:\n  a:\n    image: alpine:3.24\n${lines}`);

    expect([...collectRefs(targetFiles(root)).keys()]).toEqual(["alpine:3.24"]);
  });

  it.each([
    ["run の本文", inSteps("- run: |\n    uses: docker://other:1.0\n")],
    ["with の値", "runs:\n  steps:\n    - with:\n        uses: docker://other:1.0\n"],
  ])("workflow の%sを集めない", (_, source) => {
    write(".github/workflows/test.yaml", source);

    expect([...collectRefs(targetFiles(root)).keys()]).toEqual([]);
  });

  it.each([
    ["構文が誤っている compose", "docker-compose.dev-tools.yml", "a: 1\nb: ["],
    ["構文が誤っている workflow", ".github/workflows/test.yaml", "a: 1\nb: ["],
    ["指す先の無い alias がある compose", "docker-compose.dev-tools.yml", "a: 1\nb: *c\n"],
    [
      "値が並びの compose の image",
      "docker-compose.dev-tools.yml",
      "services:\n  a: { image: [a] }",
    ],
    ["値が並びの workflow の uses", ".github/workflows/test.yaml", "jobs:\n  a: { uses: [a] }\n"],
  ])("%sを、場所を添えて落とす", (_, place, source) => {
    write("docker-compose.ok.yml", "services:\n  a:\n    image: alpine:3.24\n");
    const file = write(place, source);

    expect(() => collectRefs(targetFiles(root))).toThrow(`${file}:2: YAML として読めないか`);
  });

  it.each([
    ["docker-compose.dev-tools.yml", "image", "a:\n  image: alpine:3.24\n", "compose-places.ts"],
    [
      ".github/workflows/a.yaml",
      "uses",
      "a:\n  uses: docker://alpine:3.24\n",
      "workflow-places.ts",
    ],
    [".github/workflows/b.yaml", "uses", "a:\n  uses: actions/checkout@v7\n", "workflow-places.ts"],
    [".github/workflows/d.yaml", "image", "a:\n  image: alpine:3.24\n", "workflow-places.ts"],
    [".github/workflows/c.yaml", "uses", "a:\n  uses: ./.github/actions/a\n", "workflow-places.ts"],
  ])("%s の、参照か決められない場所の %s を、直し方を添えて落とす", (path, key, source, list) => {
    const file = write(path, source);

    expect(() => collectRefs(targetFiles(root))).toThrow(`${file}:2: この場所の ${key} は`);
    expect(() => collectRefs(targetFiles(root))).toThrow(list);
  });

  it("workflow の container・services と、action の runs のイメージを集める", () => {
    write(
      ".github/workflows/test.yaml",
      "jobs:\n  a:\n    container:\n      image: a:1\n    services:\n      s:\n        image: b:1\n  b:\n    container: c:1\n",
    );
    write(".github/actions/a/action.yml", "runs:\n  using: docker\n  image: docker://d:1\n");

    expect([...collectRefs(targetFiles(root)).keys()].sort()).toEqual(["a:1", "b:1", "c:1", "d:1"]);
  });

  it("compose の additional_contexts のイメージを集める", () => {
    write("docker/a/Dockerfile", "");
    write(
      "docker-compose.dev-tools.yml",
      "services:\n  a:\n    build:\n      context: docker/a\n      dockerfile: Dockerfile\n      additional_contexts:\n        b: docker-image://alpine:3.24\n",
    );

    expect([...collectRefs(targetFiles(root)).keys()]).toEqual(["alpine:3.24"]);
  });

  it("compose の build が、置かれていない Dockerfile を指していれば、直し方を添えて落とす", () => {
    mkdirSync(join(root, "docker/a"), { recursive: true });
    const file = write(
      "docker-compose.dev-tools.yml",
      "services:\n  a:\n    build:\n      context: docker/a\n      dockerfile: Dockerfile\n",
    );

    expect(() => collectRefs(targetFiles(root))).toThrow(
      `${file}:3: build には context と dockerfile を両方書き`,
    );
  });

  it("名前に変数の印を含むファイルを指していても、同じファイルとはみなさない", () => {
    write("docker-compose.$A.yml", "");
    write("docker-compose.dev-tools.yml", "include:\n  - docker-compose.$A.yml\n");

    expect(() => collectRefs(targetFiles(root))).toThrow("検査の場所の中に置いてください");
  });

  it("タグを持つ定義を、直し方を添えて落とす", () => {
    const source = "services:\n  a:\n    image: a:1\n    ports: !reset []\n";
    const file = write("docker-compose.dev-tools.yml", source);

    expect(() => collectRefs(targetFiles(root))).toThrow(`${file}:4: YAML のタグを外してください`);
    expect(targetFiles(root)[0]?.read(source).unparsed).toEqual([
      { line: 4, advice: expect.stringContaining("YAML のタグを外してください") },
    ]);
  });

  it("書き換えられない書き方は、落とさずに集めない", () => {
    write("docker-compose.dev-tools.yml", 'services:\n  a:\n    image: "alpine:3.24"\n');

    expect([...collectRefs(targetFiles(root)).keys()]).toEqual([]);
  });

  it("tag を持たないビルドステージ参照を集めない", () => {
    write("docker/tools/Dockerfile", "FROM alpine:3.24 AS base\nFROM base AS final\n");

    expect([...collectRefs(targetFiles(root)).keys()]).toEqual(["alpine:3.24"]);
  });

  it("uses: owner/repo@ref を集めない", () => {
    write(".github/workflows/test.yaml", inSteps("      - uses: actions/checkout@v7\n"));

    expect([...collectRefs(targetFiles(root)).keys()]).toEqual([]);
  });
});

describe("unparsedReferences", () => {
  /** 固定できない参照の行番号だけを取り出す。 */
  const unparsedLines = (data: string, of: PinTarget): number[] =>
    unparsedReferences(data, of).map(({ line }) => line);

  /** step の断片の中で、固定できない参照の行番号を返す。 */
  const linesInSteps = (steps: string, of: PinTarget): number[] =>
    unparsedLines(inSteps(steps), of).map((line) => line - 2);

  const target = (): PinTarget => {
    const [first] = targetFiles(root);
    if (first === undefined) {
      throw new Error("走査対象のファイルが置かれていません");
    }
    return first;
  };

  // ----- 正常系 -----
  it("解釈できた参照を取りこぼしとして数えない", () => {
    write("docker-compose.dev-tools.yml", "services:\n  a:\n    image: alpine:3.24\n");

    expect(unparsedLines("services:\n  a:\n    image: alpine:3.24\n", target())).toEqual([]);
  });

  // ----- 異常系 -----
  it("引用符付きで書かれた compose の image を取りこぼしとして報告する", () => {
    write("docker-compose.dev-tools.yml", "");

    expect(unparsedLines('services:\n  a:\n    image: "alpine:3.24"\n', target())).toEqual([3]);
  });

  it("行全体がコメントなら反応しない", () => {
    write("docker-compose.dev-tools.yml", "");

    expect(unparsedLines('  # image: "alpine:3.24"\n', target())).toEqual([]);
  });

  it("解釈できない FROM を取りこぼしとして報告する", () => {
    write("docker/tools/Dockerfile", "");

    expect(unparsedLines('FROM "alpine:3.24" AS base extra\n', target())).toEqual([1]);
  });

  it.each([
    ["引用符付きのキー", 'services:\n  a:\n    "image": alpine:3.24\n', 3],
    ["flow mapping", "services:\n  a: { image: alpine:3.24 }\n", 2],
    ["次の行に置いた値", "services:\n  a:\n    image:\n      alpine:3.24\n", 3],
  ])("%s で書かれた compose の image を取りこぼしとして報告する", (_, source, line) => {
    write("docker-compose.dev-tools.yml", "");

    expect(unparsedLines(source, target())).toEqual([line]);
  });

  it("同じ行のパターンが YAML と違う値を読んだら、取りこぼしとして報告する", () => {
    write("docker-compose.dev-tools.yml", "");

    expect(
      unparsedLines("services:\n  a:\n    image: alpine:3.24\n      -slim\n", target()),
    ).toEqual([3]);
  });

  it.each(["environment", "labels", "x-metadata"])(
    "compose の service の %s の下の image を参照として数えない",
    (key) => {
      write("docker-compose.dev-tools.yml", "");

      expect(unparsedLines(`services:\n  a:\n    ${key}:\n      image: a\n`, target())).toEqual([]);
    },
  );

  it.each([
    ["知らない項目の中", "services:\n  a: { b: { image: alpine:3.24 } }\n"],
    ["サービスの名前に付けた値", "services:\n  image: alpine:3.24\n"],
    ["サービスと環境変数で使い回した定義", "services:\n  a: &a { image: a:1, environment: *a }\n"],
  ])("%sの image を、直し方を添えて報告し、固定の対象にしない", (_, source) => {
    write("docker-compose.dev-tools.yml", "");

    expect(unparsedReferences(source, target())).toEqual([
      { line: 2, advice: expect.stringMatching(/^この場所の image は.*compose-places\.ts/) },
    ]);
    expect(target().read(source).matches).toEqual([]);
  });

  it.each([
    ["先", "services: { a: { b: { image: a:1 }, image: b:1 } }\n"],
    ["後", "services: { a: { image: b:1, b: { image: a:1 } } }\n"],
  ])("同じ行に 2 件あれば、直し方のある方が%sに書かれていても、そちらを返す", (_, source) => {
    write("docker-compose.dev-tools.yml", "");

    expect(unparsedReferences(source, target())).toEqual([
      { line: 1, advice: expect.stringMatching(/^この場所の image は/) },
    ]);
  });

  it("除くキーと同じ名前のサービスの image は、参照として数える", () => {
    write("docker-compose.dev-tools.yml", "");

    expect(unparsedLines("services:\n  labels:\n    image: alpine\n", target())).toEqual([3]);
  });

  it("registry ポートを tag と誤認する compose の image を取りこぼしとして報告する", () => {
    write("docker-compose.dev-tools.yml", "");

    expect(unparsedLines("services:\n  a:\n    image: localhost:5000/app\n", target())).toEqual([
      3,
    ]);
  });

  it("記法違反と tag 無しが混ざっても行番号順に返す", () => {
    write("docker-compose.dev-tools.yml", "");
    const source = ["services:", "  a:", "    image: alpine", "  b:", '    image: "node:24"'].join(
      "\n",
    );

    expect(unparsedLines(source, target())).toEqual([3, 5]);
  });

  it("tag を持たない Dockerfile の FROM を取りこぼしとして報告する", () => {
    write("docker/tools/Dockerfile", "");

    expect(unparsedLines("FROM alpine\n", target())).toEqual([1]);
  });

  it("取り込まれた拡張の中の image は、参照として数える", () => {
    write("docker-compose.dev-tools.yml", "");
    const source = "x-base: &base\n  image: alpine\nservices:\n  a:\n    <<: *base\n";

    expect(unparsedLines(source, target())).toEqual([2]);
  });

  it("行末に空白のある compose の image を報告しない", () => {
    write("docker-compose.dev-tools.yml", "");

    expect(unparsedLines("services:\n  a:\n    image: alpine:3.24  \n", target())).toEqual([]);
  });

  it.each([
    ["式", `    container: ${expand("{ matrix.image }")}\n`],
    ["tag だけの式", `    container: node:${expand("{matrix.node}")}\n`],
    ["tag の無い名前", "    container: node\n"],
    ["引用符", '    container: "node:24"\n'],
    ["flow mapping", "    container: { image: node:24 }\n"],
  ])("%s で書いた container を取りこぼしとして報告する", (_, container) => {
    write(".github/workflows/test.yaml", "");

    expect(unparsedLines(`jobs:\n  a:\n${container}`, target())).toEqual([3]);
  });

  it("変数を含む compose の image を取りこぼしとして報告する", () => {
    write("docker-compose.dev-tools.yml", "");

    expect(unparsedLines("services:\n  a:\n    image: alpine:$TAG\n", target())).toEqual([3]);
  });

  it("単一引用符で書かれた compose の image を取りこぼしとして報告する", () => {
    write("docker-compose.dev-tools.yml", "");

    expect(unparsedLines("services:\n  a:\n    image: 'alpine:3.24'\n", target())).toEqual([3]);
  });

  it.each([
    ["並び", "image: [alpine:3.24]", 3],
    ["マッピング", "image: { a: alpine }", 3],
  ])("値が%sの compose の image を取りこぼしとして報告する", (_, image, line) => {
    write("docker-compose.dev-tools.yml", "");

    expect(unparsedLines(`services:\n  a:\n    ${image}\n`, target())).toEqual([line]);
  });

  it.each([
    "services",
    "networks",
    "volumes",
    "configs",
    "secrets",
    "depends_on",
    "environment",
    "x-a",
    "image",
  ])("サービスの名前が %s でも、環境変数は数えず、image だけを読む", (name) => {
    write("docker-compose.dev-tools.yml", "");
    const service = (image: string) =>
      `services:\n  ${name}:\n    environment:\n      image: a\n    image: ${image}\n`;

    expect(
      target()
        .read(service("b:1"))
        .matches.map((match) => match[2]),
    ).toEqual(["b:1"]);
    expect(unparsedLines(service("b:1"), target())).toEqual([]);
    expect(unparsedLines(service("[b:1]"), target())).toEqual([5]);
  });

  it("リストの記号と別の行に書いた uses: docker:// を報告しない", () => {
    write(".github/workflows/test.yaml", "");

    expect(linesInSteps("- name: a\n  uses: docker://alpine:3.24\n", target())).toEqual([]);
  });

  it("tag のある uses: docker:// は報告しない", () => {
    write(".github/workflows/test.yaml", "");

    expect(linesInSteps("      - uses: docker://alpine:3.24 # 補助\n", target())).toEqual([]);
  });

  it("tag を持たない uses: docker:// を取りこぼしとして報告する", () => {
    write(".github/workflows/test.yaml", "");

    expect(linesInSteps("      - uses: docker://alpine\n", target())).toEqual([1]);
  });

  it("引用符付きの uses: docker:// を取りこぼしとして報告する", () => {
    write(".github/workflows/test.yaml", "");

    expect(linesInSteps('      - uses: "docker://alpine:3.24"\n', target())).toEqual([1]);
  });

  it("flow mapping で書かれた uses: docker:// を取りこぼしとして報告する", () => {
    write(".github/workflows/test.yaml", "");

    expect(linesInSteps("      - {name: X, uses: docker://alpine:3.24}\n", target())).toEqual([1]);
  });

  it.each([
    ["引用符付きのキーで書かれた uses: docker://", '- "uses": docker://alpine:3.24\n', 1],
    ["値を次の行に置いた uses: docker://", "- uses:\n    docker://alpine:3.24\n", 1],
    ["YAML として読めない定義", "- [\n", 2],
  ])("%s を取りこぼしとして報告する", (_, source, line) => {
    write(".github/workflows/test.yaml", "");

    expect(linesInSteps(source, target())).toEqual([line]);
  });

  it.each(["with", "env"])("step の %s の下の uses を参照として数えない", (key) => {
    write(".github/workflows/test.yaml", "");

    expect(
      unparsedLines(`runs:\n  steps:\n    - ${key}:\n        uses: docker://alpine\n`, target()),
    ).toEqual([]);
  });

  it("uses: owner/repo@ref を取りこぼしとして報告しない", () => {
    write(".github/workflows/test.yaml", "");

    expect(linesInSteps("      - uses: actions/checkout@v7\n", target())).toEqual([]);
  });

  it("run スクリプトが出力する uses: docker:// を取りこぼしとして報告しない", () => {
    write(".github/workflows/test.yaml", "");
    const source = ["# 1 行目", "  - run: |", '      echo "- uses: docker://alpine:3.24"', ""].join(
      "\n",
    );

    expect(linesInSteps(source, target())).toEqual([]);
  });

  it("ブロックが終わった後の uses: docker:// は取りこぼしとして報告する", () => {
    write(".github/workflows/test.yaml", "");
    const source = [
      "# 1 行目",
      "  - run: |",
      '      echo "- uses: docker://alpine:3.24"',
      "  - uses: docker://busybox",
      "",
    ].join("\n");

    expect(linesInSteps(source, target())).toEqual([4]);
  });

  it.each([
    [1, "# escape=`\nFROM scratch", "escape の宣言", "# 説明\nFROM scratch"],
    [2, "FROM scratch\nLABEL a=説明", "英語にするか", "FROM scratch\nLABEL a=note"],
    [1, "FROM scratch\r\r\nRUN a", "制御文字は消し", "FROM scratch\r\nRUN a"],
    [2, "FROM scratch\nRUN a&&\\\n  b", "前に空白を入れ", "FROM scratch\nRUN a&& \\\n  b"],
    [2, "FROM scratch\nRUN a \\\n", "続きが無いなら", "FROM scratch\nRUN a\n"],
    [2, "FROM scratch AS a\nFROM a\\", "1 行にまとめて", "FROM scratch AS a\nFROM a"],
    [2, "FROM scratch\nCOPPY a b", "綴りを直す", "FROM scratch\nCOPY a b"],
    [3, "FROM scratch\nENV a=b\n  c=d", "空白と \\ を付けて", "FROM scratch\nENV a=b \\\n  c=d"],
    [2, "FROM scratch\nAS a", "1 行にまとめて", "FROM scratch AS a"],
    [1, "FROM alpine", "tag を省けるのは", "FROM alpine:3.24"],
    [
      2,
      "FROM scratch AS a\nFROM scratch AS A",
      "ほかの段と重ならず",
      "FROM scratch AS a\nFROM scratch AS b",
    ],
    [
      2,
      'FROM scratch\nCOPY --chown="a:b" c d',
      "引用符と \\ は外して",
      "FROM scratch\nCOPY --chown=a:b c d",
    ],
    [2, "FROM scratch\nCOPY --chown= c d", "フラグごと外して", "FROM scratch\nCOPY c d"],
    [2, "FROM scratch\nCOPY --LINK a b", "英小文字で始め", "FROM scratch\nCOPY --link a b"],
    [2, "FROM scratch\nRUN \\\n  a", "命令と同じ行に置いて", "FROM scratch\nRUN a"],
    [2, 'FROM scratch\nRUN "$A"', "前にコマンドを置き", 'FROM scratch\nRUN exec "$A"'],
    [2, 'FROM scratch\nCOPY "a b" c', '["元", "先"]', 'FROM scratch\nCOPY ["a b", "c"]'],
    [2, "FROM scratch\nCOPY -a b", "./ を置いて", "FROM scratch\nCOPY ./-a b"],
    [2, "FROM scratch\nRUN < a cat", "< で始まるなら", "FROM scratch\nRUN cat < a"],
    [2, "FROM scratch\nRUN \\ls", "先頭の \\ は外して", "FROM scratch\nRUN ls"],
    [
      2,
      "FROM scratch\nCOPY --from=alpine:3.24 a b",
      "COPY は --from=<名前>",
      "FROM alpine:3.24 AS a\nFROM scratch\nCOPY --from=a a b",
    ],
    [
      2,
      "FROM scratch\nRUN --mount=from=alpine:3.24,target=/a b",
      "RUN は --mount=...,from=<名前>",
      "FROM alpine:3.24 AS a\nFROM scratch\nRUN --mount=from=a,target=/a b",
    ],
    [
      2,
      "FROM scratch\nRUN cat<<EOF",
      "どれか 1 つを空白で区切って",
      "FROM scratch\nRUN cat <<EOF\na\nEOF",
    ],
    [2, "FROM scratch\nRUN <<EOF\na", "同じ名前だけの行", "FROM scratch\nRUN <<EOF\na\nEOF"],
    [
      3,
      "FROM scratch\nRUN cat > /a.py <<EOF\nfrom a import b\nEOF",
      "命令の名前で始まっています。スクリプトを別のファイルに分けて COPY",
      "FROM scratch\nCOPY a.py /a.py",
    ],
    [2, "FROM scratch\nRUN a <b$A", "< の直後に空白", "FROM scratch\nRUN a < b$A"],
    [
      2,
      'FROM scratch\nRUN echo "$A<b"',
      "RUN ならスクリプトを別のファイルに分けて COPY",
      "FROM scratch\nCOPY a.sh /a.sh\nRUN /a.sh",
    ],
    [
      2,
      `FROM scratch\nENV A=< B=${expand("C:-b")}`,
      "別の命令に分けて",
      `FROM scratch\nENV A=<\nENV B=${expand("C:-b")}`,
    ],
  ])(
    "Dockerfile の %i 行目に添える直し方のとおりに直せば通る: %j",
    (line, source, advice, fixed) => {
      write("docker/tools/Dockerfile", "");

      expect(unparsedReferences(source, target())).toEqual([
        { line, advice: expect.stringContaining(advice) },
      ]);
      expect(unparsedReferences(fixed, target())).toEqual([]);
    },
  );

  it("続きの行に分けた FROM は、1 行にまとめれば通る", () => {
    write("docker/tools/Dockerfile", "");

    expect(unparsedReferences("FROM alpine:3.24\\\nAS a", target())).toEqual([
      { line: 1, advice: expect.stringContaining("1 行にまとめて") },
      { line: 2, advice: expect.stringContaining("1 行にまとめて") },
    ]);
    expect(unparsedReferences("FROM alpine:3.24 AS a", target())).toEqual([]);
  });

  it("tag を持たない compose の image を、行に限った直し方を添えずに報告する", () => {
    write("docker-compose.dev-tools.yml", "");

    expect(unparsedReferences("services:\n  a:\n    image: alpine\n", target())).toEqual([
      { line: 3, advice: undefined },
    ]);
  });

  it("順不同で重なる報告を、1 行に 1 件へ揃えて行の順に返す", () => {
    const at = (line: number) => ({ line, advice: undefined });
    const unordered: PinTarget = {
      file: ContainedPath.follow(root, root),
      read: () => ({ matches: [], unparsed: [at(3), at(1), at(3)], broken: undefined }),
    };

    expect(unparsedReferences("", unordered)).toEqual([at(1), at(3)]);
  });
});
