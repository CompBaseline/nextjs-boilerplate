// container image 参照の走査と解釈。固定対象ファイルの列挙と、行から参照 1 件を取り出す
// 責務を持つ。
//
// YAML で参照を書ける場所は、compose-places.ts と workflow-image-places.ts と workflow-places.ts が
// 持つ。どの書き方も「接頭辞・参照・接尾辞」の 3 つに割れるため、書き換えは同じ関数で扱える。
import path from "node:path";

import { actionDefinitions } from "../lib/action-definitions.js";
import { ContainedPath } from "../lib/contained-path.js";
import { groupAt } from "../lib/regex-groups.js";
import { USES_NOTATION, USES_QUERY } from "../lib/workflow-places.js";
import { misplacedAdvice, type ReferenceNotation, readReferences } from "../lib/yaml-references.js";
import { type YamlValue, yamlValues } from "../lib/yaml-values.js";
import {
  CONTEXT_NOTATION,
  CONTEXT_SCHEME,
  composeQuery,
  IMAGE_NOTATION,
  type ScannedFiles,
} from "./compose-places.js";
import {
  dockerfileFromPattern,
  dockerfileProblems,
  dockerfileSyntaxPattern,
  type Problem,
} from "./dockerfile.js";
import {
  ACTION_IMAGE_NOTATION,
  CONTAINER_NOTATION,
  DOCKER_SCHEME,
  JOB_IMAGE_NOTATION,
  WORKFLOW_IMAGE_QUERY,
} from "./workflow-image-places.js";

/** container image の参照 1 件。key は `image:tag`。 */
export type ImageRef = {
  /** 例: `alpine` / `mcr.microsoft.com/playwright`。 */
  image: string;
  /** 例: `3.24` / `v1.62.0-noble`。 */
  tag: string;
};

/** 走査するファイルと、その読み方。 */
export type PinTarget = {
  file: ContainedPath;
  /** 内容から参照を読む。 */
  read: (data: string) => PinReading;
};

/** 対象ファイル 1 つから読んだ参照。 */
type PinReading = {
  /** 参照の行。第 1 群が接頭辞、第 2 群が参照、第 3 群が接尾辞。書かれた順。 */
  readonly matches: readonly RegExpExecArray[];
  /** 固定できない参照。順序と重複は問わない。 */
  readonly unparsed: readonly UnparsedReference[];
  /** 参照を集められない場所の 1 つ。無ければ `undefined` */
  readonly broken: BrokenPlace | undefined;
};

/** 参照を集められない場所。 */
type BrokenPlace = {
  /** 行番号（1 始まり）。 */
  readonly line: number;
  /** 集められない理由。 */
  readonly reason: string;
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
 * compose と、workflow の `container`・`services` の `image: <ref>` 行を捕まえるパターンを作る。
 *
 * @remarks
 * 接尾辞は行末の空白と行コメントを取り込んで保つ。引用符を参照から締め出すのは、含めると
 * `image: "alpine:3.24"` が引用符ごと一致し、`"alpine` を image 名として固定対象に載せてしまう
 * ため。締め出せば一致しなくなり、unparsedReferences が対応記法の外として拾う。
 *
 * @returns 接頭辞・参照・接尾辞の 3 群を持つ、`g` 付きのパターン
 */
export function imagePattern(): RegExp {
  return /^([ \t]+image:[ \t]+)([^\s'"#]+)([ \t]*(?:#.*)?)$/gm;
}

/**
 * workflow の `container: <ref>` 行を捕まえるパターンを作る。
 *
 * @returns 接頭辞・参照・接尾辞の 3 群を持つ、`g` 付きのパターン
 */
export function containerPattern(): RegExp {
  return /^([ \t]+container:[ \t]+)([^\s'"#]+)([ \t]*(?:#.*)?)$/gm;
}

/**
 * action の `runs` の `image: docker://<ref>` 行を捕まえるパターンを作る。
 *
 * @returns 接頭辞・参照・接尾辞の 3 群を持つ、`g` 付きのパターン
 */
export function actionImagePattern(): RegExp {
  return /^([ \t]+image:[ \t]+docker:\/\/)([^\s'"#]+)([ \t]*(?:#.*)?)$/gm;
}

/**
 * compose の `additional_contexts` の `<名前>: docker-image://<ref>` 行を捕まえるパターンを作る。
 *
 * @returns 接頭辞・参照・接尾辞の 3 群を持つ、`g` 付きのパターン
 */
export function composeContextPattern(): RegExp {
  return /^([ \t]+[\w./@:-]+:[ \t]+docker-image:\/\/)([^\s'"#]+)([ \t]*(?:#.*)?)$/gm;
}

/** Dockerfile の行を通さない理由ごとの、書いた人への直し方。 */
const DOCKERFILE_ADVICE: Readonly<Record<Problem, string>> = {
  escape: String.raw`escape の宣言か、それに見えるコメントを外し、行の続きには \ を使ってください`,
  syntax:
    "イメージの宣言は、1 行目に # syntax=<image>:<tag> の形で、余分な空白を入れずに書いてください。ほかの行の、宣言に見えるコメントは、書き換えるか外してください。1 行目は、//、{、#!、BOM で始めないでください",
  text: "ASCII でない文字か制御文字があります。制御文字は消し、文は英語にするか、スクリプトなら別のファイルに分けて COPY してください。コメントの日本語はそのままで構いません",
  continuation: String.raw`行末の \ の前に空白を入れ、後ろの空白は消してください。続きが無いなら、\ を消してください。FROM は続けられないので、1 行にまとめてください`,
  name: String.raw`知らない命令です。綴りを直すか、前の命令の続きなら、前の行の末尾に空白と \ を付けてください。前の命令が FROM なら、続けずに 1 行にまとめてください。ONBUILD と MAINTAINER は使えません`,
  from: String.raw`FROM <image>:<tag> AS <名前> の形で、字下げも続きの \ も付けずに 1 行で書いてください。tag を省けるのは、scratch と、前の行で宣言した段だけです。引用符、変数、digest だけの参照は使えません`,
  stage: "段の名前を、ほかの段と重ならず、scratch でもない名前にしてください",
  flag: String.raw`フラグは --名前 か --名前=値 の形で書いてください。値が空なら、値を入れるか、フラグごと外してください。名前は英小文字で始め、英小文字と - だけで書きます。値に使えるのは、英数字と . _ / : @ , = + $ { } * ~ - だけです。引用符と \ は外してください`,
  argument: String.raw`最初のコマンドか引数を、命令と同じ行に置いてください。引用符で始まるなら、RUN では前にコマンドを置き、COPY と ADD では ["元", "先"] の形で書いてください。- か # か < で始まるなら、RUN では前にコマンドを、COPY と ADD ではパスの前に ./ を置いてください。先頭の \ は外してください`,
  source:
    "先に FROM <image>:<tag> AS <名前> で宣言し、その段の名前で指してください。COPY は --from=<名前>、RUN は --mount=...,from=<名前> です。番号と、いま作っている段は指せません",
  heredoc: String.raw`スクリプトを別のファイルに分けて COPY してください。heredoc で書くなら、COPY、ADD、RUN の 1 行目に、<<EOF、<<-EOF、<<'EOF' のどれか 1 つを空白で区切って置き、前に引用符、\、$ を置かず、その行を続けないでください。本文に、FROM、COPY、ADD、RUN、ONBUILD で始まる行は置けません`,
  unterminated:
    "heredoc の終わりの行がありません。本文の後に、開始と同じ名前だけの行を置いてください。字下げできるのは <<- のときのタブだけです",
  nested: String.raw`heredoc の本文か続きの行が、命令の名前で始まっています。スクリプトを別のファイルに分けて COPY してください。新しい命令なら、前の行の末尾の \ を消してください`,
  expansion:
    "ファイルを読み込む < なら、< の直後に空白を入れてください。ほかの場所で < と変数が続くときと、既定値などを付けた変数の展開が < と同じ命令にあるときは、RUN ならスクリプトを別のファイルに分けて COPY し、ENV などなら別の命令に分けてください。1 つの値に両方は書けません",
};

/**
 * Dockerfile の `FROM` と先頭の `# syntax=` を読み、通さない行に直し方を添える。
 *
 * @param data - Dockerfile の内容
 * @returns 読んだ参照
 */
function readDockerfile(data: string): PinReading {
  const problems = dockerfileProblems(data);
  const syntax = problems.find(({ problem }) => problem === "syntax");

  return {
    matches: [
      ...data.matchAll(dockerfileSyntaxPattern()),
      ...data.matchAll(dockerfileFromPattern()),
    ],
    unparsed: problems.map(({ line, problem }) => ({
      line,
      advice: DOCKERFILE_ADVICE[problem],
    })),
    broken: syntax && { line: syntax.line, reason: DOCKERFILE_ADVICE.syntax },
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

const COMPOSE_PREFIX = "docker-compose";
const YAML_EXTENSIONS = [".yml", ".yaml"];
const DOCKER_DIR = "docker";
const DOCKERFILE = "Dockerfile";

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
 * workflow 側で拾うのは、`uses: docker://` と、`container`・`services`・`runs` のイメージです。
 *
 * compose と Dockerfile は、リンクをたどった先も対象です。
 *
 * @param root - リポジトリのルート
 * @returns ファイル名順に並べた固定対象
 * @throws リンクがたどれないか、リポジトリの外を指すとき。workflow と composite action の中にリンクがあるとき
 */
export function targetFiles(root: string): PinTarget[] {
  const top = ContainedPath.follow(root, root);
  const compose = top
    .names()
    .filter(isComposeName)
    .map((name) => top.child(name));

  const dockerfiles = dockerfilePlaces(top.child(DOCKER_DIR));

  return [
    ...filesOf(
      compose,
      composeReader({
        isDockerfile: isOneOf(root, dockerfiles),
        isCompose: isOneOf(root, compose),
      }),
    ),
    ...filesOf(dockerfiles, readDockerfile),
    ...filesOf(actionDefinitions(root), readWorkflow),
  ].sort((a, b) => a.file.place.localeCompare(b.file.place));
}

/**
 * 対象ファイル群から固定対象の参照をキー単位で集める。同一キーは 1 件に畳む。
 *
 * @remarks
 * 参照を集められない定義があれば止めます。読めた分だけを返すと、ロックファイルを書き出す側が、
 * その定義の参照を黙って落とします。
 *
 * @param targets - 走査する対象
 * @returns 参照キーから参照への対応
 * @throws YAML として読めないか、参照の値が文字列でないか、参照の場所か決められない定義があるとき
 */
export function collectRefs(targets: PinTarget[]): Map<string, ImageRef> {
  const refs = new Map<string, ImageRef>();
  for (const target of targets) {
    const { matches, broken } = target.read(target.file.read());
    if (broken !== undefined) {
      throw new Error(`${target.file.place}:${broken.line}: ${broken.reason}`);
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
 * 同じ行に 2 件以上あれば、直し方のあるものを残します。
 *
 * @param data - 対象ファイルの内容
 * @param target - 対象ファイルと、その読み方
 * @returns 固定できない参照。行の順
 */
export function unparsedReferences(data: string, target: PinTarget): UnparsedReference[] {
  const byLine = new Map<number, UnparsedReference>();
  for (const reference of target.read(data).unparsed) {
    if (byLine.get(reference.line)?.advice === undefined) byLine.set(reference.line, reference);
  }

  return [...byLine.values()].sort((a, b) => a.line - b.line);
}

/**
 * compose の読み方を組む。
 *
 * @param files - 固定の検査が見るファイルの見分け方
 * @returns 内容から参照を読む関数
 */
function composeReader(files: ScannedFiles): PinTarget["read"] {
  const query = composeQuery(files);

  return (data) =>
    readYamlReferences(data, COMPOSE_NOTATIONS, yamlValues(data, query), MISPLACED_IMAGE);
}

/**
 * workflow か composite action の、`uses: docker://` と、ほかのイメージの参照を読む。
 *
 * @param data - workflow か composite action の内容
 * @returns 読んだ参照
 */
function readWorkflow(data: string): PinReading {
  const references = yamlValues(data, USES_QUERY).filter(
    ({ misplaced, value }) => misplaced || value === undefined || value.startsWith(DOCKER_SCHEME),
  );

  const uses = readYamlReferences(data, USES_NOTATIONS, references, MISPLACED_USES);
  const images = readYamlReferences(
    data,
    WORKFLOW_IMAGE_NOTATIONS,
    yamlValues(data, WORKFLOW_IMAGE_QUERY),
    MISPLACED_WORKFLOW_IMAGE,
  );

  return {
    matches: [...uses.matches, ...images.matches].sort((a, b) => a.index - b.index),
    unparsed: [...uses.unparsed, ...images.unparsed],
    broken: uses.broken ?? images.broken,
  };
}

/**
 * YAML に書く参照の、書き方 1 つを組む。
 *
 * @param name - 書き方の名前
 * @param pattern - 参照の行のパターン。第 2 群が参照
 * @param scheme - 値のうち、第 2 群より前に付く部分
 * @returns 書き方
 */
function notationOf(name: string, pattern: () => RegExp, scheme: string): ReferenceNotation {
  return {
    name,
    pattern,
    textOf: (match) => {
      const reference = groupAt(match, 2);
      // 変数は、展開した後の名前も tag も分からない。
      const isFixed = parseRef(reference) !== null && !reference.includes("$");

      return isFixed ? `${scheme}${reference}` : undefined;
    },
  };
}

const COMPOSE_NOTATIONS = [
  notationOf(IMAGE_NOTATION, imagePattern, ""),
  notationOf(CONTEXT_NOTATION, composeContextPattern, CONTEXT_SCHEME),
];
const USES_NOTATIONS = [notationOf(USES_NOTATION, usesDockerPattern, DOCKER_SCHEME)];
const WORKFLOW_IMAGE_NOTATIONS = [
  notationOf(JOB_IMAGE_NOTATION, imagePattern, ""),
  notationOf(CONTAINER_NOTATION, containerPattern, ""),
  notationOf(ACTION_IMAGE_NOTATION, actionImagePattern, DOCKER_SCHEME),
];

const MISPLACED_IMAGE = misplacedAdvice("image", "scripts/images-pin/compose-places.ts");
const MISPLACED_USES = misplacedAdvice("uses", "scripts/lib/workflow-places.ts");
const MISPLACED_WORKFLOW_IMAGE = misplacedAdvice("image", "scripts/lib/workflow-places.ts");
const UNREADABLE =
  "YAML として読めないか、参照の値が文字列でないため、参照を集められません。書き方を直してください";

/**
 * YAML として読んだ参照から、書き換えられるものと、固定できないものを分ける。
 *
 * @remarks
 * tag の無い参照は、パターンには一致しても固定対象に載らず、`:latest` が動きます。固定できない側に
 * 数えます。
 *
 * @param data - 対象ファイルの内容
 * @param notations - 書き換えられる書き方
 * @param references - YAML として読んだ参照
 * @param misplacedText - 参照の場所か決められない値への説明と直し方
 * @returns 読んだ参照
 */
function readYamlReferences(
  data: string,
  notations: readonly ReferenceNotation[],
  references: readonly YamlValue[],
  misplacedText: string,
): PinReading {
  const { read, unread } = readReferences(data, notations, references);

  const broken = references.find(({ misplaced, value }) => misplaced || value === undefined);

  return {
    matches: read,
    unparsed: unread.map(({ line, misplaced, advice }) => ({
      line,
      advice: misplaced ? misplacedText : advice,
    })),
    broken: broken && {
      line: broken.line,
      reason: broken.misplaced ? misplacedText : (broken.advice ?? UNREADABLE),
    },
  };
}

/**
 * compose のファイル名か。
 *
 * @param name - ファイル名
 * @returns compose のファイル名なら真
 */
function isComposeName(name: string): boolean {
  return (
    name.startsWith(COMPOSE_PREFIX) && YAML_EXTENSIONS.some((extension) => name.endsWith(extension))
  );
}

/**
 * ファイルが置かれている場所だけを、固定対象にする。
 *
 * @param places - 確かめたパス
 * @param read - 内容の読み方
 * @returns 固定対象
 */
function filesOf(places: readonly ContainedPath[], read: PinTarget["read"]): PinTarget[] {
  return places.filter(({ kind }) => kind === "file").map((file) => ({ file, read }));
}

/**
 * リポジトリのルートからのパスが、並べたファイルのどれかを指すかを見分ける関数を作る。
 *
 * @param root - リポジトリのルート
 * @param places - 確かめたパス
 * @returns 見分ける関数。受け取るのは `/` 区切りのパス
 */
function isOneOf(root: string, places: readonly ContainedPath[]): (place: string) => boolean {
  const known = new Set(
    places.filter(({ kind }) => kind === "file").map(({ place }) => path.relative(root, place)),
  );

  return (place) => !place.includes("$") && known.has(place);
}

/**
 * Dockerfile を置ける場所 `docker/<用途>/Dockerfile` を並べる。
 *
 * @param dir - `docker` ディレクトリ
 * @returns Dockerfile を置けるパス。実際に在るとは限らない
 * @throws リンクが、たどれないか、リポジトリの外を指すとき
 */
function dockerfilePlaces(dir: ContainedPath): ContainedPath[] {
  return dir
    .names()
    .map((name) => dir.child(name))
    .filter(({ kind }) => kind === "directory")
    .map((purpose) => purpose.child(DOCKERFILE));
}
