// `uses:` 行の走査と解釈。固定対象ファイルの列挙と、行から参照 1 件を取り出す責務を持つ。
import { actionDefinitions } from "../lib/action-definitions.js";
import type { ContainedPath } from "../lib/contained-path.js";
import { groupsAt } from "../lib/regex-groups.js";
import { USES_NOTATION, USES_QUERY } from "../lib/workflow-places.js";
import {
  lineNumberAt,
  misplacedAdvice,
  type ReferenceNotation,
  type ReferenceReading,
  readReferences,
} from "../lib/yaml-references.js";
import { yamlValues } from "../lib/yaml-values.js";

/** GitHub Actions の参照 1 件。 */
export type ActionRef = {
  /** `owner/repo`。 */
  repo: string;
  /** `codeql-action/init` のようなサブパス。無ければ空文字。 */
  sub: string;
  /** 固定対象の版。 */
  tag: string;
};

/**
 * `uses: [-] owner/repo[/sub]@<ref> [# <tag>]` に一致する走査用パターン。
 *
 * @remarks
 * 空白を `[ \t]` に限定するのは、`\s` だと改行を食って複数行が 1 マッチに結合するため。
 * 引用符を値から締め出すのは、含めると `uses: "owner/repo@v1"` が引用符ごと一致し、
 * `"owner` を owner として取り込んで固定対象に載せてしまうため。締め出せば一致しなくなり、
 * {@link unparsedUses} が対応記法の外として拾う。
 *
 * 呼び出しごとに作るのは、`g` 付きの RegExp が `lastIndex` を持ち回り、`matchAll` はその時点の
 * 値から走査するため。共有すると {@link collectRefs} が先頭付近の `uses:` を黙って読み飛ばしうる。
 *
 * @returns 新しい `gm` 付きの RegExp
 */
export function usesPattern(): RegExp {
  return /^([ \t]*(?:-[ \t]*)?uses:[ \t]*)([^@\s'"]+)@([^\s#'"]+)(?:[ \t]*#[ \t]*(\S+))?[ \t]*$/gm;
}

// registry の image を直接実行するステップの記法。
const DOCKER_SCHEME = "docker://";

/**
 * container image への参照か。
 *
 * @remarks
 * `git ls-remote` で解決できないため、この機構の対象ではない。digest 固定は images-pin が担う
 * （走査対象に workflow / composite action を含む）。
 *
 * @param value - `uses:` の値
 * @returns `docker://` で始まれば true
 */
function isDockerRef(value: string): boolean {
  return value.startsWith(DOCKER_SCHEME);
}

// 固定対象になりうる値の形。owner/repo で始まるものだけを通す。
const REPO_VALUE_PATTERN = /^[^/\s]+\/[^/\s]+/;

// 版として受け付ける文字集合。GitHub の tag / branch 名として現実的な範囲だけを通す。
const TAG_PATTERN = /^[A-Za-z0-9._+/-]+$/;

const REPO_SEGMENTS = 2;

/**
 * 版として受け付ける文字だけで書かれているか。
 *
 * @param tag - 版
 * @returns 受け付けるなら true
 */
export function isSupportedTag(tag: string): boolean {
  return TAG_PATTERN.test(tag);
}

/**
 * ロックファイルの参照キー。
 *
 * @param ref - 参照
 * @returns `owner/repo@tag`
 */
export function refKey(ref: ActionRef): string {
  return `${ref.repo}@${ref.tag}`;
}

/**
 * `uses:` に書き戻すパス。サブパスを持つアクションは owner/repo/sub の形に復元する。
 *
 * @param ref - 参照
 * @returns `owner/repo` または `owner/repo/sub`
 */
export function refPath(ref: ActionRef): string {
  return ref.sub === "" ? ref.repo : `${ref.repo}/${ref.sub}`;
}

/**
 * `uses:` 行の path / ref / 末尾コメントから参照を組み立てる。
 *
 * @remarks
 * ローカル参照（`./...`）、container image 参照（`docker://...`）、owner/repo の形を成さない
 * ものは固定対象外として null を返す。
 *
 * @param usesPath - `@` より前の値
 * @param ref - `@` より後ろの値
 * @param comment - 末尾コメントの版。無ければ undefined
 * @returns 参照。固定対象外なら null
 */
export function parseUses(
  usesPath: string,
  ref: string,
  comment: string | undefined,
): ActionRef | null {
  if (usesPath.startsWith(".")) return null;
  if (isDockerRef(usesPath)) return null;
  const segments = usesPath.split("/");
  if (segments.length < REPO_SEGMENTS) return null;
  return {
    repo: `${segments[0]}/${segments[1]}`,
    sub: segments.slice(REPO_SEGMENTS).join("/"),
    // 固定済みの行では @ 側が SHA になっているため、版はコメント側が持つ。
    tag: comment || ref,
  };
}

/**
 * 固定対象ファイルの一覧。workflow 定義と、リポジトリ内 composite action の定義を集める。
 *
 * @param root - リポジトリルート
 * @returns 対象ファイル（整列済み）
 * @throws 中にリンクがあるか、ディレクトリがリポジトリの外を指すとき
 */
export function targetFiles(root: string): ContainedPath[] {
  return actionDefinitions(root).sort((a, b) => a.place.localeCompare(b.place));
}

/**
 * 対象ファイル群から固定対象の参照をキー単位で集める。同一キーが複数箇所に現れても 1 件に畳む。
 *
 * @param files - 対象ファイル
 * @returns 参照キーから参照への対応
 */
export function collectRefs(files: ContainedPath[]): Map<string, ActionRef> {
  const refs = new Map<string, ActionRef>();
  for (const file of files) {
    const data = file.read();
    for (const match of usesMatches(data)) {
      const [usesPath, ref, comment] = groupsAt(match, 2, 3, 4);
      const parsed = parseUses(usesPath, ref, comment);
      if (parsed) refs.set(refKey(parsed), parsed);
    }
  }
  return refs;
}

/**
 * 参照として書かれた `uses:` の行を返す。
 *
 * @param data - workflow の内容
 * @returns {@link usesPattern} の一致。書かれた順
 */
export function usesMatches(data: string): readonly RegExpExecArray[] {
  return readUses(data).read;
}

/** 書き換えられる `uses` の書き方。 */
const USES: ReferenceNotation = {
  name: USES_NOTATION,
  pattern: usesPattern,
  textOf: (match) => {
    const [usesPath, ref] = groupsAt(match, 2, 3);

    return `${usesPath}@${ref}`;
  },
};

/**
 * YAML として読んだ `uses` と、{@link usesPattern} の一致を突き合わせる。
 *
 * @param data - workflow の内容
 * @returns 読めた一致と、読めていない `uses`
 */
function readUses(data: string): ReferenceReading {
  return readReferences(data, [USES], yamlValues(data, USES_QUERY));
}

/** 参照の場所か決められない `uses` への説明と直し方。 */
const MISPLACED_USES = misplacedAdvice("uses", "scripts/lib/workflow-places.ts");

/**
 * {@link usesPattern} で解釈できなかった `uses:` の位置を返す。
 *
 * @remarks
 * usesPattern が見るのは 1 行 1 ステップのブロック記法だけで、YAML として正当な他の書き方には
 * 一致しない。一致しないものは未登録としても未固定としても数えられず、検査が「異常なし」を返す。
 * そこで YAML として読んだ `uses` を正とし、usesPattern が同じ場所から同じ値を読めて
 * いないものを挙げる。直し方が決まっているものには、それを添える。
 *
 * 除くのは、固定対象になりえないローカル参照と版を持たないリポジトリ参照、そして images-pin が
 * 固定する container image 参照。参照の場所か決められないものは、値によらず除かない。
 *
 * @param relative - workflow のリポジトリ相対パス
 * @param data - workflow の内容
 * @returns 対応記法の外にある `uses:` の位置。行の順
 */
export function unparsedUses(relative: string, data: string): string[] {
  const places = readUses(data)
    .unread.filter(({ misplaced, value }) => misplaced || value === undefined || isPinned(value))
    .map(({ line, misplaced, advice }) => {
      const place = `${relative}:${line}`;
      const fix = misplaced ? MISPLACED_USES : advice;

      return fix === undefined ? place : `${place}（${fix}）`;
    });

  return [...new Set(places)];
}

/**
 * この機構が固定する参照か。形を読めない値も、見逃さないよう固定する側に数える。
 *
 * @param value - `uses:` の値
 * @returns 固定するなら true
 */
function isPinned(value: string): boolean {
  if (value.startsWith(".") || isDockerRef(value)) return false;

  return value.includes("@") || !REPO_VALUE_PATTERN.test(value);
}

/**
 * 対応記法として解釈できたが、版に使えない文字を含む `uses:` の行番号を返す。
 *
 * @remarks
 * 解釈できない記法（{@link unparsedUses}）とは別の失敗である。こちらは記法としては読めて
 * おり、読めた版が信頼できないという話なので、直し方も別（記法を直すのではなく版を書き直す）。
 *
 * @param data - workflow の内容
 * @returns 版に使えない文字を含む `uses:` の行番号（1 始まり）
 */
export function unsupportedTagLines(data: string): number[] {
  const lines: number[] = [];
  for (const match of usesMatches(data)) {
    const [usesPath, ref, comment] = groupsAt(match, 2, 3, 4);
    const parsed = parseUses(usesPath, ref, comment);
    if (parsed === null || isSupportedTag(parsed.tag)) continue;
    lines.push(lineNumberAt(data, match.index));
  }
  return lines;
}
