// compose で、イメージの参照を書ける場所と、利用者が名前を付ける場所の一覧。
//
// 出どころは compose-spec の schema/compose-spec.json（commit 6b3a2a93e、2026-11-17）。compose に書ける
// 場所が増えたら、schema で `image` と、利用者が名前を付けるマッピングを確かめて足す。
import { keysOf, namesOf, referenceIn } from "../lib/yaml-shapes.js";
import type { YamlQuery } from "../lib/yaml-values.js";

/** `image` に書く参照の、書き方の名前。 */
export const IMAGE_NOTATION = "image";

/** 割り当てる装置。 */
const DEVICE = keysOf({ options: null });

/** コンテナの中で動かすコマンド。 */
const HOOK = keysOf({ environment: null });

/** service、job、起動前のコンテナに共通する項目。 */
const CONTAINER = {
  annotations: null,
  environment: null,
  extra_hosts: null,
  gpus: DEVICE,
  image: referenceIn(IMAGE_NOTATION),
  labels: null,
  logging: keysOf({ options: null }),
  models: null,
  networks: null,
  storage_opt: null,
  sysctls: null,
  ulimits: null,
  // `image` は、イメージをマウントするときの設定で、参照ではない。
  volumes: keysOf({ image: null, volume: keysOf({ labels: null }) }),
} as const;

/** service と job に共通する項目。 */
const WORKLOAD = {
  ...CONTAINER,
  build: keysOf({
    additional_contexts: null,
    args: null,
    extra_hosts: null,
    labels: null,
    ssh: null,
    ulimits: null,
  }),
  depends_on: null,
} as const;

/** compose の `image` を集める場所。 */
export const COMPOSE_QUERY: YamlQuery = {
  key: "image",
  isExtension: (name) => name.startsWith("x-"),
  root: keysOf({
    configs: null,
    jobs: namesOf(keysOf(WORKLOAD)),
    models: null,
    networks: null,
    secrets: null,
    services: namesOf(
      keysOf({
        ...WORKLOAD,
        deploy: keysOf({
          labels: null,
          resources: keysOf({ reservations: keysOf({ devices: DEVICE }) }),
        }),
        develop: keysOf({ watch: keysOf({ exec: HOOK }) }),
        post_start: HOOK,
        pre_start: keysOf(CONTAINER),
        pre_stop: HOOK,
        provider: keysOf({ options: null }),
      }),
    ),
    volumes: null,
  }),
};
