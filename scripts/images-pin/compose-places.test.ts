import { describe, expect, it } from "vitest";

import { yamlValues } from "../lib/yaml-values";
import { COMPOSE_QUERY } from "./compose-places";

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
  "volumes: [{ type: image, image: { subpath: a }, volume: { labels: { image: a } } }]",
];

/** service と job に書ける項目。 */
const WORKLOAD = [
  ...CONTAINER,
  "build: { additional_contexts: { image: a } }",
  "build: { args: { image: a } }",
  "build: { extra_hosts: { image: a } }",
  "build: { labels: { image: a } }",
  "build: { ssh: { image: a } }",
  "build: { ulimits: { image: 1 } }",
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

describe("COMPOSE_QUERY", () => {
  // ----- 正常系 -----
  it.each([
    ["service", "services: { a: { image: x } }"],
    ["起動前のコンテナ", "services: { a: { pre_start: [{ image: x }] } }"],
    ["job", "jobs: { a: { image: x } }"],
  ])("%s の image を参照として読む", (_, source) => {
    expect(yamlValues(source, COMPOSE_QUERY)).toMatchObject([{ misplaced: false, value: "x" }]);
  });

  it.each([
    ...SERVICE.map((line) => ["service", `services: { a: { ${line} } }`]),
    ...WORKLOAD.map((line) => ["job", `jobs: { a: { ${line} } }`]),
    ...CONTAINER.map((line) => [
      "起動前のコンテナ",
      `services: { a: { pre_start: [{ ${line} }] } }`,
    ]),
  ])("%s で利用者が付けた名前と、参照でない image を数えない: %s", (_, source) => {
    expect(yamlValues(source, COMPOSE_QUERY)).toEqual([]);
  });

  it.each(["configs", "models", "networks", "secrets", "volumes"])(
    "直下の %s に付けた名前と、その中の image を数えない",
    (key) => {
      const source = `${key}: { image: { labels: { image: a } } }`;

      expect(yamlValues(source, COMPOSE_QUERY)).toEqual([]);
    },
  );

  it("x- で始まる項目の中を見ない", () => {
    const source = "x-a: { image: a }\nservices: { a: { x-b: { image: a } } }\n";

    expect(yamlValues(source, COMPOSE_QUERY)).toEqual([]);
  });

  // ----- 異常系 -----
  it.each([
    "image: x",
    "a: { image: x }",
    "services: { a: { a: { image: x } } }",
    "services: { a: { build: { image: x } } }",
    "services: { a: { deploy: { image: x } } }",
    "jobs: { a: { deploy: { labels: { image: x } } } }",
  ])("schema に無い場所の image は、参照か決められないと示す: %s", (source) => {
    expect(yamlValues(source, COMPOSE_QUERY)).toMatchObject([{ misplaced: true, value: "x" }]);
  });
});
