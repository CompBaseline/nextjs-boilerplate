// compose で、イメージの参照を書ける場所と、参照を固定できないので書いてはいけない場所と、利用者が
// 名前を付ける場所の一覧。
//
// 出どころは compose-spec の schema/compose-spec.json（commit 6b3a2a93e、2026-11-17）と、schema に
// 無いものは moby/buildkit（commit 7cbc3e449、2026-12-29）。compose に書ける場所が増えたら、schema で
// イメージを取る項目と、利用者が名前を付けるマッピングを確かめて足す。

import {
  HARMLESS,
  keysOf,
  namesOf,
  referenceIn,
  refusedWith,
  type YamlLeaf,
  type YamlMappingLeaf,
  type YamlVerdict,
} from "../lib/yaml-shapes.js";
import type { YamlQuery } from "../lib/yaml-values.js";
import { DECLARE_ADVICE, REMOVE_ADVICE } from "./advice.js";

/** `image` に書く参照の、書き方の名前。 */
export const IMAGE_NOTATION = "image";

/** `additional_contexts` に書く参照の、書き方の名前。 */
export const CONTEXT_NOTATION = "additional_contexts";

/** `additional_contexts` の値が、イメージを指すときの接頭辞。 */
export const CONTEXT_SCHEME = "docker-image://";

/** 固定の検査が見るファイルか。どれも、リポジトリのルートからの `/` 区切りのパスで答える。 */
export type ScannedFiles = {
  readonly isDockerfile: (place: string) => boolean;
  readonly isCompose: (place: string) => boolean;
};

const SERVICE_SCHEME = "service:";

/** 名前で始まれば、イメージを取ることがあるビルド引数。 */
const BUILDKIT_ARG_PREFIX = "BUILDKIT_";

/** マウントの種類のうち、イメージを取らないもの。 */
const MOUNT_TYPES: ReadonlySet<string | undefined> = new Set([
  "bind",
  "cluster",
  "npipe",
  "tmpfs",
  "volume",
]);

const CONTEXT_ADVICE =
  "additional_contexts は、1 行に 1 つ <名前>: <値> の形で書いてください。値は、docker-image://<image>:<tag>、service:<名前>、: と変数を含まないパスのどれかにしてください";

const BUILD_ADVICE = `build には context と dockerfile を両方書き、docker/<用途>/Dockerfile を指してください。変数と << は使えません。${DECLARE_ADVICE}`;

/**
 * 条件に合わなければ、書いてはいけないと読む。
 *
 * @param isAllowed - 書いてよいか
 * @param advice - 書いた人への直し方
 * @returns 読み方
 */
function allowed(isAllowed: boolean, advice: string): YamlVerdict {
  return isAllowed ? HARMLESS : { kind: "refused", advice };
}

/**
 * `additional_contexts` の値を読む。
 *
 * @param entry - 書かれたもの
 * @returns 読み方
 */
const contextLeaf: YamlLeaf = ({ value }) => {
  if (value?.startsWith(CONTEXT_SCHEME)) return { kind: "reference", notation: CONTEXT_NOTATION };

  return allowed(
    value !== undefined &&
      !value.includes("$") &&
      (value.startsWith(SERVICE_SCHEME) || !value.includes(":")),
    CONTEXT_ADVICE,
  );
};

/** マッピングで書いた、ビルド引数の名前を読む。 */
const argKeyLeaf: YamlLeaf = ({ name }) =>
  allowed(!name.startsWith(BUILDKIT_ARG_PREFIX), REMOVE_ADVICE);

/** 並びで書いた、ビルド引数の `名前=値` を読む。名前が変数なら、何になるか分からない。 */
const argItemLeaf: YamlLeaf = ({ value = "" }) => {
  const [name = ""] = value.split("=", 1);

  return allowed(!name.startsWith(BUILDKIT_ARG_PREFIX) && !name.includes("$"), REMOVE_ADVICE);
};

/** `sbom` を読む。`true` でも、固定できないイメージを使う。 */
const sbomLeaf: YamlLeaf = ({ plain }) => allowed(plain === "false", REMOVE_ADVICE);

/** マウントの種類を読む。 */
const mountTypeLeaf: YamlLeaf = ({ value }) => allowed(MOUNT_TYPES.has(value), DECLARE_ADVICE);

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
  volumes: keysOf({ image: null, type: mountTypeLeaf, volume: keysOf({ labels: null }) }),
} as const;

/**
 * compose で、固定に関わるものを集める場所を組む。
 *
 * @param files - 固定の検査が見るファイルの見分け方
 * @returns 集める場所
 */
export function composeQuery({ isDockerfile, isCompose }: ScannedFiles): YamlQuery {
  const composePath: YamlLeaf = ({ value }) =>
    allowed(value !== undefined && isCompose(trimmed(value)), DECLARE_ADVICE);

  // compose は、継承や複数のファイルから来た build を、キーごとに重ねる。どの定義も 2 つとも持っていれば、
  // 後の定義が両方を置き換えるので、重ねた結果も、どれか 1 つの定義の組になる。
  const buildMapping: YamlMappingLeaf = (values) => {
    const context = values.get("context");
    const dockerfile = values.get("dockerfile");

    return allowed(
      !values.has("<<") &&
        context !== undefined &&
        dockerfile !== undefined &&
        isDockerfile(joined(context, dockerfile)),
      BUILD_ADVICE,
    );
  };

  /** service と job に共通する項目。 */
  const workload = {
    ...CONTAINER,
    build: keysOf(
      {
        additional_contexts: namesOf(contextLeaf, refusedWith(CONTEXT_ADVICE)),
        args: namesOf(argKeyLeaf, argItemLeaf),
        cache_from: refusedWith(REMOVE_ADVICE),
        dockerfile_inline: refusedWith(DECLARE_ADVICE),
        extra_hosts: null,
        labels: null,
        sbom: sbomLeaf,
        ssh: null,
        ulimits: null,
      },
      refusedWith(BUILD_ADVICE),
      buildMapping,
    ),
    depends_on: null,
    extends: keysOf({ file: composePath }),
  } as const;

  return {
    key: "image",
    isExtension: (name) => name.startsWith("x-"),
    root: keysOf({
      configs: null,
      // project_directory は、取り込んだ定義の相対パスの起点を変える。
      include: keysOf(
        { path: keysOf({}, composePath), project_directory: refusedWith(DECLARE_ADVICE) },
        composePath,
      ),
      jobs: namesOf(keysOf(workload)),
      models: null,
      networks: null,
      secrets: null,
      services: namesOf(
        keysOf({
          ...workload,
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
}

/**
 * パスの先頭の `./` と、末尾の `/` を落とす。`/` だけのパスは、ルートを指すので残す。
 *
 * @param place - 書かれたパス
 * @returns 落としたパス。`.` と `./` は空文字
 */
function trimmed(place: string): string {
  if (place === ".") return "";

  const start = place.startsWith("./") ? 2 : 0;
  const end = place.length > start + 1 && place.endsWith("/") ? -1 : undefined;

  return place.slice(start, end);
}

/**
 * build の指す Dockerfile のパスを組む。
 *
 * @param context - 書かれた `context`
 * @param dockerfile - 書かれた `dockerfile`
 * @returns リポジトリのルートからのパス
 */
function joined(context: string, dockerfile: string): string {
  const directory = trimmed(context);
  const file = dockerfile.startsWith("./") ? dockerfile.slice(2) : dockerfile;

  return directory === "" ? file : `${directory}/${file}`;
}
