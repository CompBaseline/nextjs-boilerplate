// container image 参照の走査と解釈。固定対象ファイルの列挙と、行から参照 1 件を取り出す
// 責務を持つ。
//
// 対象は compose の `image:`、Dockerfile の `FROM`、workflow / composite action の
// `uses: docker://`。いずれも「接頭辞・参照・接尾辞」の 3 つに割れるため、書き換えは同じ
// 関数で扱える。
import fs from "node:fs";
import path from "node:path";
import {
  COMPOSITE_ACTION_DIR,
  collectActionDefinitions,
  readDirOrEmpty,
} from "../lib/composite-action-files.js";
import { type FollowedPlace, followInside } from "../lib/followed-file.js";
import { groupAt } from "../lib/regex-groups.js";
import { USES_QUERY } from "../lib/workflow-files.js";
import { readReferences } from "../lib/yaml-references.js";
import { type YamlQuery, type YamlValue, yamlErrorLine, yamlValues } from "../lib/yaml-values.js";
import { dockerfileFromPattern, dockerfileProblems, type Problem } from "./dockerfile.js";

/** container image の参照 1 件。key は `image:tag`。 */
export type ImageRef = {
  /** 例: `alpine` / `mcr.microsoft.com/playwright`。 */
  image: string;
  /** 例: `3.24` / `v1.62.0-noble`。 */
  tag: string;
};

/** 走査するファイルと、その読み方。 */
export type PinTarget = {
  /** 置かれているパス。報告に使う。 */
  file: string;
  /** リンクをたどった先のパス。読み書きに使う。 */
  source: string;
  /** 内容から参照を読む。 */
  read: (data: string) => PinReading;
};

/** 対象ファイル 1 つから読んだ参照。 */
export type PinReading = {
  /** 参照の行。第 1 群が接頭辞、第 2 群が参照、第 3 群が接尾辞。書かれた順。 */
  readonly matches: readonly RegExpExecArray[];
  /** 固定できない参照。順序と重複は問わない。 */
  readonly unparsed: readonly UnparsedReference[];
  /** YAML として読めない行（1 始まり）。読めれば `undefined` */
  readonly brokenAt: number | undefined;
};

/** 固定できない参照 1 件。 */
export type UnparsedReference = {
  /** 行番号（1 始まり）。 */
  readonly line: number;
  /** その行に限った直し方。どの行も同じ直し方なら `undefined` */
  readonly advice: string | undefined;
};

// 走査用パターンは読むたびに作る。`g` 付きの RegExp は `lastIndex` を持ち回り、`matchAll` は
// その時点の値から走査するため、共有すると先頭付近の参照を黙って読み飛ばしうる。

/**
 * compose service の `image: <ref>` 行を捕まえるパターンを作る。
 *
 * @remarks
 * 接尾辞は行末の空白と行コメントを取り込んで保つ。引用符を参照から締め出すのは、含めると
 * `image: "alpine:3.24"` が引用符ごと一致し、`"alpine` を image 名として固定対象に載せてしまう
 * ため。締め出せば一致しなくなり、unparsedReferences が対応記法の外として拾う。
 *
 * @returns 接頭辞・参照・接尾辞の 3 群を持つ、`g` 付きのパターン
 */
export function composeImagePattern(): RegExp {
  return /^([ \t]+image:[ \t]+)([^\s'"#]+)([ \t]*(?:#.*)?)$/gm;
}

/** compose で、中のキーを利用者が決めるマッピング。 */
const COMPOSE_FREE_FORM = new Set(["environment", "labels", "args"]);

/** compose が読まない拡張の接頭辞。中の定義は、取り込まれた場所で見る。 */
const COMPOSE_EXTENSION = "x-";

/** compose で、直下のキーが利用者の付けた名前になるマッピング。 */
const COMPOSE_NAMED = new Set([
  "services",
  "depends_on",
  "networks",
  "volumes",
  "configs",
  "secrets",
  "models",
]);

/** compose の `image` を集める場所。`image` という名前の環境変数や label は参照ではない。 */
const COMPOSE_QUERY: YamlQuery = {
  key: "image",
  freeForm: (name) => COMPOSE_FREE_FORM.has(name) || name.startsWith(COMPOSE_EXTENSION),
  named: (name) => COMPOSE_NAMED.has(name),
};

/** Dockerfile の行を通さない理由ごとの、書いた人への直し方。 */
const DOCKERFILE_ADVICE: Readonly<Record<Problem, string>> = {
  escape: "escape の宣言か、それに見えるコメントを外し、行の続きには \\ を使ってください",
  text: "ASCII でない文字か制御文字があります。制御文字は消し、文は英語にするか、スクリプトなら別のファイルに分けて COPY してください。コメントの日本語はそのままで構いません",
  continuation:
    "行末の \\ の前に空白を入れ、後ろの空白は消してください。続きが無いなら、\\ を消してください。FROM は続けられないので、1 行にまとめてください",
  name: "知らない命令です。綴りを直すか、前の命令の続きなら、前の行の末尾に空白と \\ を付けてください。前の命令が FROM なら、続けずに 1 行にまとめてください。ONBUILD と MAINTAINER は使えません",
  from: "FROM <image>:<tag> AS <名前> の形で、字下げも続きの \\ も付けずに 1 行で書いてください。tag を省けるのは、scratch と、前の行で宣言した段だけです。引用符、変数、digest だけの参照は使えません",
  stage: "段の名前を、ほかの段と重ならず、scratch でもない名前にしてください",
  flag: "フラグは --名前 か --名前=値 の形で書いてください。値が空なら、値を入れるか、フラグごと外してください。名前は英小文字で始め、英小文字と - だけで書きます。値に使えるのは、英数字と . _ / : @ , = + $ { } * ~ - だけです。引用符と \\ は外してください",
  argument:
    '最初のコマンドか引数を、命令と同じ行に置いてください。引用符で始まるなら、RUN では前にコマンドを置き、COPY と ADD では ["元", "先"] の形で書いてください。- か # か < で始まるなら、RUN では前にコマンドを、COPY と ADD ではパスの前に ./ を置いてください。先頭の \\ は外してください',
  source:
    "先に FROM <image>:<tag> AS <名前> で宣言し、その段の名前で指してください。COPY は --from=<名前>、RUN は --mount=...,from=<名前> です。番号と、いま作っている段は指せません",
  heredoc:
    "スクリプトを別のファイルに分けて COPY してください。heredoc で書くなら、COPY、ADD、RUN の 1 行目に、<<EOF、<<-EOF、<<'EOF' のどれか 1 つを空白で区切って置き、前に引用符、\\、$ を置かず、その行を続けないでください。本文に、FROM、COPY、ADD、RUN、ONBUILD で始まる行は置けません",
  unterminated:
    "heredoc の終わりの行がありません。本文の後に、開始と同じ名前だけの行を置いてください。字下げできるのは <<- のときのタブだけです",
  nested:
    "heredoc の本文か続きの行が、命令の名前で始まっています。スクリプトを別のファイルに分けて COPY してください。新しい命令なら、前の行の末尾の \\ を消してください",
  expansion:
    "ファイルを読み込む < なら、< の直後に空白を入れてください。ほかの場所で < と変数が続くときと、既定値などを付けた変数の展開が < と同じ命令にあるときは、RUN ならスクリプトを別のファイルに分けて COPY し、ENV などなら別の命令に分けてください。1 つの値に両方は書けません",
};

/**
 * Dockerfile の `FROM` を読み、通さない行に直し方を添える。
 *
 * @param data - Dockerfile の内容
 * @returns 読んだ参照
 */
function readDockerfile(data: string): PinReading {
  return {
    matches: [...data.matchAll(dockerfileFromPattern())],
    unparsed: dockerfileProblems(data).map(({ line, problem }) => ({
      line,
      advice: DOCKERFILE_ADVICE[problem],
    })),
    brokenAt: undefined,
  };
}

/**
 * workflow / composite action の `uses: [-] docker://<ref>` 行を捕まえるパターンを作る。
 *
 * @remarks
 * tag を必須にしてあるのは、省略した参照を通すと parseRef が null を返し、固定対象から静かに
 * 外れるため。一致しなければ unparsedReferences が対応記法の外として拾う。
 *
 * @returns 接頭辞・参照・接尾辞の 3 群を持つ、`g` 付きのパターン
 */
export function usesDockerPattern(): RegExp {
  return /^([ \t]*(?:-[ \t]*)?uses:[ \t]*docker:\/\/)((?:[^\s'"@]+\/)?[^\s'"@/:]+:[^\s'"@/]+(?:@[^\s'"]+)?)([ \t]*(?:#.*)?)$/gm;
}

/** `uses:` が image を指すときの接頭辞。 */
const DOCKER_SCHEME = "docker://";

const COMPOSE_PREFIX = "docker-compose";
const YAML_EXTENSIONS = [".yml", ".yaml"];
const DOCKER_DIR = "docker";
const DOCKERFILE = "Dockerfile";
const WORKFLOW_DIR = ".github/workflows";

/**
 * 参照をロックファイルのキーへ写す。
 *
 * @param ref - 参照
 * @returns `image:tag` 形式のキー
 */
export function refKey(ref: ImageRef): string {
  return `${ref.image}:${ref.tag}`;
}

/**
 * 参照文字列を image と tag へ分ける。固定対象でなければ null を返す。
 *
 * @remarks
 * 対象外になるのは、tag を持たない参照（`FROM builder` のようなビルドステージ参照や
 * `scratch`）と、最後の `:` が registry のポート指定だったもの（`localhost:5000/app`）です。
 * 既に付いている digest は捨てて読みます。版の SSOT は tag 側であり、digest はロック
 * ファイルが持つためです。
 *
 * @param reference - 参照の文字列
 * @returns image と tag。固定対象でなければ null
 */
export function parseRef(reference: string): ImageRef | null {
  const digestAt = reference.indexOf("@");
  const name = digestAt < 0 ? reference : reference.slice(0, digestAt);
  const separator = name.lastIndexOf(":");
  if (separator < 0) return null;
  const image = name.slice(0, separator);
  const tag = name.slice(separator + 1);
  if (tag === "" || tag.includes("/")) return null;

  return { image, tag };
}

/**
 * 固定対象ファイルの一覧。
 *
 * @remarks
 * リポジトリ直下の `docker-compose*.yml` / `*.yaml`、`docker/<用途>/Dockerfile`、そして
 * workflow 定義とリポジトリ内 composite action 定義を集めます。走査対象が静かに空になると、
 * そこに書かれた image 参照が検疫・固定・drift 検査のいずれからも外れたまま「すべて固定済み」と
 * 報告されます。
 *
 * workflow 側で拾うのは `uses: docker://` の行だけです。
 *
 * compose と Dockerfile は、リンクをたどった先も対象です。
 *
 * @param root - リポジトリのルート
 * @returns ファイル名順に並べた固定対象
 * @throws compose か `docker/` の中のリンクが、たどれないか、リポジトリの外を指すとき
 */
export function targetFiles(root: string): PinTarget[] {
  const targets: PinTarget[] = [];

  for (const entry of readDirOrEmpty(root)) {
    if (!entry.name.startsWith(COMPOSE_PREFIX)) continue;
    if (!YAML_EXTENSIONS.some((extension) => entry.name.endsWith(extension))) continue;
    const file = path.join(root, entry.name);
    targets.push(...targetAt(file, followInside(root, file), readCompose));
  }

  for (const file of dockerfilePlaces(root)) {
    targets.push(...targetAt(file, followInside(root, file), readDockerfile));
  }

  for (const file of workflowFiles(root)) {
    targets.push({ file, source: fs.realpathSync.native(file), read: readWorkflow });
  }

  return targets.sort((a, b) => a.file.localeCompare(b.file));
}

/**
 * 対象ファイル群から固定対象の参照をキー単位で集める。同一キーは 1 件に畳む。
 *
 * @remarks
 * YAML として読めない定義があれば止めます。読めた分だけを返すと、ロックファイルを書き出す側が、
 * その定義の参照を黙って落とします。
 *
 * @param targets - 走査する対象
 * @returns 参照キーから参照への対応
 * @throws YAML として読めない定義があるとき
 */
export function collectRefs(targets: PinTarget[]): Map<string, ImageRef> {
  const refs = new Map<string, ImageRef>();
  for (const target of targets) {
    const { matches, brokenAt } = target.read(fs.readFileSync(target.source, "utf8"));
    if (brokenAt !== undefined) {
      throw new Error(`${target.file}:${brokenAt}: YAML として読めないため、参照を集められません`);
    }
    for (const match of matches) {
      const ref = parseRef(groupAt(match, 2));
      if (ref) refs.set(refKey(ref), ref);
    }
  }

  return refs;
}

/**
 * 固定できない参照を、1 行に 1 件へ揃えて返す。
 *
 * @remarks
 * 対応記法の外に書かれた参照は、未登録としても未固定としても数えられず、検査が「異常なし」を
 * 返します。固定の網から外れた参照を黙って通さないよう、呼び出し元に落とさせます。
 *
 * @param data - 対象ファイルの内容
 * @param target - 対象ファイルと、その読み方
 * @returns 固定できない参照。行の順
 */
export function unparsedReferences(data: string, target: PinTarget): UnparsedReference[] {
  const byLine = new Map(
    target.read(data).unparsed.map((reference) => [reference.line, reference]),
  );

  return [...byLine.values()].sort((a, b) => a.line - b.line);
}

/**
 * compose の `image` を読む。
 *
 * @param data - compose の内容
 * @returns 読んだ参照
 */
function readCompose(data: string): PinReading {
  return readYamlReferences(data, composeImagePattern(), yamlValues(data, COMPOSE_QUERY), "");
}

/**
 * workflow か composite action の `uses: docker://` を読む。
 *
 * @param data - workflow か composite action の内容
 * @returns 読んだ参照
 */
function readWorkflow(data: string): PinReading {
  const references = yamlValues(data, USES_QUERY).filter(
    ({ value }) => value === undefined || value.startsWith(DOCKER_SCHEME),
  );

  return readYamlReferences(data, usesDockerPattern(), references, DOCKER_SCHEME);
}

/**
 * YAML として読んだ参照から、書き換えられるものと、固定できないものを分ける。
 *
 * @remarks
 * tag の無い参照は、パターンには一致しても固定対象に載らず、`:latest` が動きます。固定できない側に
 * 数えます。
 *
 * @param data - 対象ファイルの内容
 * @param pattern - 参照行のパターン
 * @param references - YAML として読んだ参照
 * @param scheme - 値のうち、パターンの第 2 群より前に付く部分
 * @returns 読んだ参照
 */
function readYamlReferences(
  data: string,
  pattern: RegExp,
  references: readonly YamlValue[],
  scheme: string,
): PinReading {
  const { read, unread } = readReferences(data, pattern, references, (match) => {
    const reference = groupAt(match, 2);

    return parseRef(reference) === null ? undefined : `${scheme}${reference}`;
  });

  return {
    matches: read,
    unparsed: unread.map(({ line }) => ({ line, advice: undefined })),
    brokenAt: yamlErrorLine(data),
  };
}

/**
 * たどった先がファイルなら、固定対象にする。
 *
 * @param file - 置かれているパス
 * @param followed - リンクをたどった先。何も置かれていなければ `undefined`
 * @param read - 内容の読み方
 * @returns 固定対象。ファイルでなければ空
 */
function targetAt(
  file: string,
  followed: FollowedPlace | undefined,
  read: PinTarget["read"],
): PinTarget[] {
  return followed?.isFile === true ? [{ file, source: followed.path, read }] : [];
}

/**
 * Dockerfile を置ける場所 `docker/<用途>/Dockerfile` を並べる。
 *
 * @param root - リポジトリのルート
 * @returns Dockerfile を置けるパス。実際に在るとは限らない
 * @throws リンクが、たどれないか、リポジトリの外を指すとき
 */
function dockerfilePlaces(root: string): string[] {
  const dir = path.join(root, DOCKER_DIR);
  if (followInside(root, dir) === undefined) return [];

  return readDirOrEmpty(dir)
    .map((entry) => path.join(dir, entry.name))
    .filter((place) => followInside(root, place)?.isDirectory === true)
    .map((place) => path.join(place, DOCKERFILE));
}

/**
 * workflow 定義とリポジトリ内 composite action 定義を集める。
 *
 * @remarks
 * 対象の決め方は actions-pin と同一でなければならないため、composite action の走査は共通の
 * 実装を使う。
 *
 * @param root - リポジトリのルート
 * @returns 定義ファイルのパス
 */
function workflowFiles(root: string): string[] {
  const files: string[] = [];

  const workflowDir = path.join(root, WORKFLOW_DIR);
  for (const entry of readDirOrEmpty(workflowDir)) {
    if (!entry.isFile()) continue;
    if (!YAML_EXTENSIONS.some((extension) => entry.name.endsWith(extension))) continue;
    files.push(path.join(workflowDir, entry.name));
  }
  collectActionDefinitions(path.join(root, COMPOSITE_ACTION_DIR), files);

  return files;
}
