import { describe, expect, it } from "vitest";

import { yamlValues } from "../lib/yaml-values";
import { composeQuery, type ScannedFiles } from "./compose-places";

/** 固定の検査が見るファイルを、決めた分だけにする。 */
const FILES: ScannedFiles = {
  isCompose: (place) => place === "c.yml",
  isDockerfile: (place) => place === "docker/a/Dockerfile",
};

const QUERY = composeQuery(FILES);

/** 指す先が検査の場所にある build の中に、項目を足す。 */
const inBuild = (line: string): string =>
  `build: { context: ., dockerfile: docker/a/Dockerfile, ${line} }`;

/** service の定義の中に、項目を置く。 */
const inService = (line: string): string => `services: { a: { ${line} } }`;

/** 書いてはいけない所への直し方だけを取り出す。 */
const refusals = (source: string): (string | undefined)[] =>
  yamlValues(source, QUERY).map(({ advice }) => advice);

/** service、job、起動前のコンテナのどれにも書ける項目。 */
const CONTAINER = [
  "annotations: { image: a }",
  "environment: { image: a }",
  "extra_hosts: { image: a }",
  "gpus: [{ options: { image: a } }]",
  "labels: { image: a }",
  "logging: { options: { image: a } }",
  "models: { image: {} }",
  "networks: { image: { driver_opts: { image: a } } }",
  "storage_opt: { image: a }",
  "sysctls: { image: a }",
  "ulimits: { image: 1 }",
  "volumes: [{ type: volume, image: { subpath: a }, volume: { labels: { image: a } } }]",
];

/** service と job に書ける項目。 */
const WORKLOAD = [
  ...CONTAINER,
  inBuild("additional_contexts: { image: a }"),
  inBuild("args: { image: a }"),
  inBuild("extra_hosts: { image: a }"),
  inBuild("labels: { image: a }"),
  inBuild("ssh: { image: a }"),
  inBuild("ulimits: { image: 1 }"),
  "depends_on: { image: { condition: a } }",
];

/** service だけに書ける項目。 */
const SERVICE = [
  ...WORKLOAD,
  "deploy: { labels: { image: a } }",
  "deploy: { resources: { reservations: { devices: [{ options: { image: a } }] } } }",
  "develop: { watch: [{ exec: { environment: { image: a } } }] }",
  "post_start: [{ environment: { image: a } }]",
  "pre_stop: [{ environment: { image: a } }]",
  "provider: { options: { image: a } }",
];

describe("composeQuery", () => {
  // ----- 正常系 -----
  it.each([
    ["service", "services: { a: { image: x } }"],
    ["起動前のコンテナ", "services: { a: { pre_start: [{ image: x }] } }"],
    ["job", "jobs: { a: { image: x } }"],
  ])("%s の image を参照として読む", (_, source) => {
    expect(yamlValues(source, QUERY)).toMatchObject([{ misplaced: false, value: "x" }]);
  });

  it.each([
    ...SERVICE.map((line) => ["service", `services: { a: { ${line} } }`]),
    ...WORKLOAD.map((line) => ["job", `jobs: { a: { ${line} } }`]),
    ...CONTAINER.map((line) => [
      "起動前のコンテナ",
      `services: { a: { pre_start: [{ ${line} }] } }`,
    ]),
  ])("%s で利用者が付けた名前と、参照でない image を数えない: %s", (_, source) => {
    expect(yamlValues(source, QUERY)).toEqual([]);
  });

  it.each(["configs", "models", "networks", "secrets", "volumes"])(
    "直下の %s に付けた名前と、その中の image を数えない",
    (key) => {
      const source = `${key}: { image: { labels: { image: a } } }`;

      expect(yamlValues(source, QUERY)).toEqual([]);
    },
  );

  it("x- で始まる項目の中を見ない", () => {
    const source = "x-a: { image: a }\nservices: { a: { x-b: { image: a } } }\n";

    expect(yamlValues(source, QUERY)).toEqual([]);
  });

  // ----- 異常系 -----
  it.each([
    "image: x",
    "a: { image: x }",
    "services: { a: { a: { image: x } } }",
    inService(inBuild("image: x")),
    "services: { a: { deploy: { image: x } } }",
    "jobs: { a: { deploy: { labels: { image: x } } } }",
  ])("schema に無い場所の image は、参照か決められないと示す: %s", (source) => {
    expect(yamlValues(source, QUERY)).toMatchObject([{ misplaced: true, value: "x" }]);
  });

  it("additional_contexts の docker-image:// を、image と違う書き方の参照として読む", () => {
    const line = inBuild("additional_contexts: { image: 'docker-image://x:1' }");

    expect(yamlValues(inService(line), QUERY)).toMatchObject([
      { misplaced: false, notation: "additional_contexts", value: "docker-image://x:1" },
    ]);
  });

  it.each([
    inBuild("additional_contexts: { b: ../x }"),
    inBuild("additional_contexts: { b: 'service:x' }"),
    inBuild("args: { A: $B }"),
    inBuild("args: [A=$B, C, 1]"),
    inBuild("sbom: false"),
    "build: { context: docker/a, dockerfile: Dockerfile }",
    "build: { context: ./docker/a/, dockerfile: ./Dockerfile }",
    "build: { context: ./, dockerfile: docker/a/Dockerfile }",
    "volumes: [$A:/a, { type: bind }, { type: cluster }, { type: npipe }, { type: tmpfs }]",
    "extends: b",
    "extends: { service: b, file: c.yml }",
    "extends: { service: b, file: ./c.yml }",
  ])("イメージを取らないものと、検査の場所を指すものを通す: %s", (line) => {
    expect(yamlValues(inService(line), QUERY)).toEqual([]);
  });

  it.each(["include: [c.yml]", "include: [{ path: c.yml }]", "include: [{ path: [./c.yml] }]"])(
    "検査の場所にある compose の取り込みを通す: %s",
    (source) => {
      expect(yamlValues(source, QUERY)).toEqual([]);
    },
  );

  // ----- 異常系 -----
  it.each([
    "build: docker/a",
    "build: { context: docker/a }",
    "build: { dockerfile: docker/a/Dockerfile }",
    "build: { context: 1, dockerfile: docker/a/Dockerfile }",
    "build: { context: /, dockerfile: docker/a/Dockerfile }",
    "build: { context: //, dockerfile: docker/a/Dockerfile }",
    "build: { context: ///, dockerfile: docker/a/Dockerfile }",
    "build: { context: ., dockerfile: docker/b/Dockerfile }",
    "build: { context: 'https://a/b.git', dockerfile: docker/a/Dockerfile }",
    "build: { context: docker/a, dockerfile: /Dockerfile }",
    inBuild("<<: { target: x }"),
  ])("検査の場所の Dockerfile を指すと分からない build を落とす: %s", (line) => {
    expect(refusals(inService(line))).toEqual([
      expect.stringContaining("context と dockerfile を両方書き"),
    ]);
  });

  it.each([
    "{ b: 'https://a/b' }",
    "{ b: 'oci-layout://a' }",
    "{ b: $A }",
    "{ b: 1 }",
    "['b=../x']",
  ])("additional_contexts の、イメージを取らないと分からない値を落とす: %s", (value) => {
    expect(refusals(inService(inBuild(`additional_contexts: ${value}`)))).toEqual([
      expect.stringContaining("<名前>: <値> の形で"),
    ]);
  });

  it.each([
    "args: { BUILDKIT_SYNTAX: a }",
    "args: [BUILDKIT_SYNTAX=a]",
    "args: [BUILDKIT_SYNTAX]",
    "args: { BUILDKIT_ATTEST_SBOM: a }",
    "args: [BUILDKIT_OTHER=a]",
    "args: [$A=b]",
    "cache_from: [a]",
    "sbom: true",
    'sbom: "false"',
    "sbom: generator=a",
  ])("固定できないイメージを取り込みうる build の項目を落とす: %s", (line) => {
    expect(refusals(inService(inBuild(line)))).toEqual([expect.stringContaining("外してください")]);
  });

  it.each([
    inService(inBuild("dockerfile_inline: FROM a")),
    inService("volumes: [{ type: image, source: a }]"),
    inService("volumes: [{ type: $A, source: a }]"),
    inService("extends: { service: b, file: d.yml }"),
    "include: [d.yml]",
    "include: [{ path: [c.yml, d.yml] }]",
    "include: [{ path: c.yml, project_directory: . }]",
  ])("検査の場所の外へ、イメージの宣言を置ける書き方を落とす: %s", (source) => {
    expect(refusals(source)).toEqual([expect.stringContaining("FROM で宣言し")]);
  });
});
