// ロックファイルを SSOT にした image 参照の固定。apply と check は同じ判定関数を dryRun で
// 共用し、「検査は通るのに適用結果が違う」乖離が構造的に起きないようにする。
import fs from "node:fs";
import path from "node:path";
import { groupsAt } from "../lib/regex-groups.js";
import { rewriteMatches } from "../lib/yaml-references.js";
import {
  type ImageRef,
  type PinTarget,
  parseRef,
  refKey,
  unparsedReferences,
} from "./image-reference.js";

const FILE_MODE = 0o644;

type RewriteResult = {
  /** 固定を当てた後の内容。 */
  out: string;
  /** ロックファイルに無い参照キー。 */
  missing: string[];
  /** 実際に参照されたキー。ロックファイル側の孤児判定に使う。 */
  referenced: string[];
};

/** 読んだファイル 1 つの内容。複数のリンクが同じファイルを指しても 1 つに畳む。 */
type FileContent = {
  /** 読んだときの内容。 */
  readonly before: string;
  /** 固定を当てた後の内容。 */
  readonly after: string;
  /** このファイルが置かれているパス（リポジトリ相対）。 */
  readonly places: readonly string[];
};

export type PinReport = {
  /** ロックファイルに未登録の参照キー（`image:tag` 形式。ファイルパスではない）。 */
  missing: string[];
  /** ロックファイル通りに固定されていないファイル（リポジトリ相対パス）。dryRun のときだけ埋まる。 */
  drifted: string[];
  /** 書き換えたファイル（リポジトリ相対パス）。dryRun のときと中断時は空。 */
  updated: string[];
  /** ロックファイルにあるがどこからも参照されないキー。 */
  orphans: string[];
  /** 対応記法の外にあり解釈できなかった参照の位置（`<相対パス>:<行番号>`）。行ごとの直し方があれば後ろに続く。 */
  unparsed: string[];
};

/**
 * ロックファイルを元に、参照を `image:tag@sha256:...` へ固定した内容を返す。
 *
 * @param data - 対象ファイルの内容
 * @param target - 対象ファイルと、その読み方
 * @param lock - 参照キーから digest への対応
 * @returns 書き換えた内容と、未登録・参照済みのキー
 */
export function rewritePins(
  data: string,
  target: PinTarget,
  lock: Map<string, string>,
): RewriteResult {
  const missing: string[] = [];
  const referenced: string[] = [];
  const out = rewriteMatches(data, target.read(data).matches, (match) => {
    const line = match[0];
    const [prefix, reference, suffix] = groupsAt(match, 1, 2, 3);
    const image = parseRef(reference);
    if (!image) return line;
    const key = refKey(image);
    referenced.push(key);
    const digest = lock.get(key);
    if (digest === undefined) {
      missing.push(key);

      return line;
    }

    return `${prefix}${pinned(image, digest)}${suffix}`;
  });

  return { out, missing, referenced };
}

/**
 * dryRun=false なら各ファイルを固定し、true なら書き換えずに差分を報告する。
 *
 * @remarks
 * 全ファイルを読み切って可否を確定させてから書き込みます。ファイル単位で逐次書くと、後続
 * ファイルで未登録が見つかって中断したときに、先行ファイルだけ書き換わった作業ツリーが
 * 残ります（コマンドは失敗したのに変更は入っている状態になる）。
 *
 * @param root - リポジトリのルート
 * @param targets - 固定対象のファイル群
 * @param lock - 参照キーから digest への対応
 * @param dryRun - 真なら書き換えずに差分だけを報告する
 * @returns 未登録・未固定・書き換え・孤児・解釈不能の各一覧
 */
export function applyPins(
  root: string,
  targets: PinTarget[],
  lock: Map<string, string>,
  dryRun: boolean,
): PinReport {
  const missing = new Set<string>();
  const referenced = new Set<string>();
  const unparsed: string[] = [];
  const contents = new Map<string, FileContent>();

  for (const target of targets) {
    const { before, after: data, places } = contentOf(contents, target.source);
    const relative = path.relative(root, target.file);
    unparsed.push(...unparsedPlaces(relative, data, target));

    const result = rewritePins(data, target, lock);
    for (const key of result.missing) missing.add(key);
    for (const key of result.referenced) referenced.add(key);
    contents.set(target.source, { before, after: result.out, places: [...places, relative] });
  }

  const orphans = [...lock.keys()].filter((key) => !referenced.has(key)).sort();
  const blocked = missing.size > 0 || orphans.length > 0 || unparsed.length > 0;

  const pending = [...contents].filter(([, { before, after }]) => before !== after);
  const changed = pending.flatMap(([, { places }]) => places).sort();
  const writes = !dryRun && !blocked;

  if (writes) {
    for (const [source, { after }] of pending) {
      fs.writeFileSync(source, after, { mode: FILE_MODE });
    }
  }

  return {
    missing: [...missing].sort(),
    drifted: dryRun ? changed : [],
    updated: writes ? changed : [],
    orphans,
    unparsed: unparsed.toSorted(),
  };
}

/**
 * ファイルの内容を返す。読んだことのあるファイルなら、そこまでの固定を当てた内容を返す。
 *
 * @param contents - 読んだファイルの内容
 * @param source - ファイルのパス
 * @returns ファイルの内容
 */
function contentOf(contents: ReadonlyMap<string, FileContent>, source: string): FileContent {
  const known = contents.get(source);
  if (known !== undefined) return known;

  const data = fs.readFileSync(source, "utf8");

  return { before: data, after: data, places: [] };
}

/**
 * 参照へ digest を付けた綴りを組む。
 *
 * @param image - 固定する参照
 * @param digest - 付ける digest
 * @returns `image:tag@digest` の綴り
 */
function pinned(image: ImageRef, digest: string): string {
  return `${refKey(image)}@${digest}`;
}

/**
 * 固定できない参照の位置に、行ごとの直し方を添える。
 *
 * @param relative - 対象ファイルのリポジトリ相対パス
 * @param data - 対象ファイルの内容
 * @param target - 対象ファイルと、その読み方
 * @returns 位置と直し方。行の順
 */
function unparsedPlaces(relative: string, data: string, target: PinTarget): string[] {
  return unparsedReferences(data, target).map(({ line, advice }) =>
    advice === undefined ? `${relative}:${line}` : `${relative}:${line}（${advice}）`,
  );
}
