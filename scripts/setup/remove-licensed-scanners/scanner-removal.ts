// 撤去の純ロジック。ファイル入出力と git は入口([index.ts](index.ts))が持つ。
//
// pin の孤児判定は宣言ではなく「撤去後に残る本文が参照しているか」を数える。宣言で持つと、同じ
// action を別の workflow が使い始めた日に宣言だけが古くなる —— `github/codeql-action` が実際に
// その形で、CodeQL を撤去しても他の複数の workflow が `upload-sarif` で使い続ける。
//
// 文書の書き換えは**完全一致に限り、一致しなければ投げる**（理由は [scanner-manifest.ts](scanner-manifest.ts)）。

import type { ScannerDomain } from "./scanner-manifest.js";

/** 宣言した本文が現物に無いことを表す。 */
export class MissingDeclarationError extends Error {
  /**
   * 見つからなかった宣言を文言に載せて作る。
   *
   * @param file - 宣言の対象ファイル
   * @param kind - 宣言の種類（塊・語句・見出し）
   * @param needle - 見つからなかった本文
   */
  constructor(file: string, kind: string, needle: string) {
    super(`${file}: 宣言した${kind}が見つかりません（文書が動いた可能性があります）: ${needle}`);
    this.name = "MissingDeclarationError";
  }
}

/** 宣言した見出しが Markdown の見出しの形をしていないことを表す。 */
export class MalformedHeadingError extends Error {
  /**
   * 見出しの形でない宣言を文言に載せて作る。
   *
   * @param file - 宣言の対象ファイル
   * @param heading - 見出しとして宣言された行
   */
  constructor(file: string, heading: string) {
    super(`${file}: 宣言した見出しが Markdown の見出しではありません: ${heading}`);
    this.name = "MalformedHeadingError";
  }
}

/**
 * 完全一致した最初の 1 箇所を、置換後の語句へ差し替える。
 *
 * @param content - 書き換える本文
 * @param needle - 差し替える語句
 * @param replacement - 置換後の語句
 * @param file - 本文のファイル（エラーの文言に使う）
 * @param kind - 宣言の種類（エラーの文言に使う）
 * @returns 差し替えた本文
 * @throws MissingDeclarationError 一致が無いとき。
 */
export function replaceExact(
  content: string,
  needle: string,
  replacement: string,
  file: string,
  kind: string,
): string {
  const at = content.indexOf(needle);

  if (at === -1) throw new MissingDeclarationError(file, kind, needle.trim().slice(0, 80));

  return content.slice(0, at) + replacement + content.slice(at + needle.length);
}

/**
 * 見出しと本文を、次の同レベル以上の見出しの直前まで落とす。
 *
 * @remarks
 * 見出しの手前の空行は残します。直前の要素との区切りであって消える節の持ち物ではなく、巻き込むと
 * 隣り合う 2 節を続けて消したときに区切りが尽きて markdownlint の MD022 を割ります。
 *
 * 見出しの形をしていない文字列は、本文に同じ行があっても受け付けません。level が決まらないまま
 * 続けると、どの見出しも境界と見なされず、宣言した行から本文の終端までを黙って落とします。
 *
 * @param content - 書き換える本文
 * @param heading - 落とす節の見出し行
 * @param file - 本文のファイル（エラーの文言に使う）
 * @returns 節を落とした本文
 * @throws MalformedHeadingError 宣言が見出しの形をしていないとき。
 * @throws MissingDeclarationError 見出しが無いとき。
 */
export function removeSection(content: string, heading: string, file: string): string {
  const level = /^(#+)\s/.exec(heading)?.[1]?.length;

  if (level === undefined) throw new MalformedHeadingError(file, heading);

  const lines = content.split("\n");
  const start = lines.indexOf(heading);

  if (start === -1) throw new MissingDeclarationError(file, "見出し", heading);

  let end = lines.length;

  for (let i = start + 1; i < lines.length; i += 1) {
    const match = /^(#+)\s/.exec(lines[i] as string);

    if (match !== null && (match[1] as string).length <= level) {
      end = i;
      break;
    }
  }

  return [...lines.slice(0, start), ...lines.slice(end)].join("\n");
}

/**
 * pin のキーから `owner/repo` を取り出す。
 *
 * @remarks
 * `uses:` はサブパス付き（`github/codeql-action/upload-sarif`）でも書けるため、参照の有無は版を
 * 外した `owner/repo` で数えます。
 *
 * @param key - pin のキー（`owner/repo@version` の形）
 * @returns 版を外したキー
 */
export function repoOf(key: string): string {
  const at = key.lastIndexOf("@");

  return at === -1 ? key : key.slice(0, at);
}

/**
 * 撤去後に残る本文のどれかが、その action を参照しているか。
 *
 * @param action - pin のキー
 * @param survivingContents - 撤去後に残る workflow の本文
 * @returns 参照していれば真
 */
export function isPinReferenced(action: string, survivingContents: readonly string[]): boolean {
  const repo = repoOf(action);

  return survivingContents.some((content) => content.includes(`uses: ${repo}`));
}

/**
 * その製品が撤去されずに残っているか。
 *
 * @param domain - 製品の宣言
 * @param content - 目印のファイルの本文。ファイルが無ければ `null`
 * @returns 残っていれば真
 */
export function isPresent(domain: ScannerDomain, content: string | null): boolean {
  return content?.includes(domain.presenceText ?? "") ?? false;
}

/**
 * 1 つのファイルに向けた宣言（塊・語句・節）をすべて当てる。
 *
 * @param domain - 撤去する製品の宣言
 * @param file - 本文のファイル
 * @param content - 書き換える前の本文
 * @returns 書き換えた本文。そのファイルに宣言が無ければ元のまま
 * @throws MissingDeclarationError 宣言した本文が現物に無いとき。
 * @throws MalformedHeadingError 宣言した見出しが見出しの形でないとき。
 */
export function applyDeclarations(domain: ScannerDomain, file: string, content: string): string {
  let result = content;

  for (const { block } of domain.docBlocks.filter((entry) => entry.file === file)) {
    result = replaceExact(result, block, "", file, "塊");
  }

  for (const entry of domain.docFragments.filter((candidate) => candidate.file === file)) {
    result = replaceExact(result, entry.fragment, entry.replacement, file, "語句");
  }

  for (const { heading } of domain.docSections.filter((entry) => entry.file === file)) {
    result = removeSection(result, heading, file);
  }

  return result;
}

/**
 * 宣言が書き換えるファイルを、重複なく並べる。
 *
 * @param domain - 撤去する製品の宣言
 * @returns リポジトリ相対のパス
 */
export function declaredFiles(domain: ScannerDomain): readonly string[] {
  return [
    ...new Set(
      [...domain.docBlocks, ...domain.docFragments, ...domain.docSections].map(({ file }) => file),
    ),
  ];
}

/** 撤去で書き換えうる、製品の宣言の外にあるファイルの置き場。 */
export type SharedPaths = {
  /** action の pin のファイル。 */
  pinLock: string;
  /** 宛先の宣言。 */
  egress: string;
  /** workflow のディレクトリ。 */
  workflows: string;
};

/**
 * 1 製品分の撤去が触りうるパスを、重複なく並べる。
 *
 * @remarks
 * workflow はディレクトリごと含めます。宛先の絞り直しがどのファイルを書き換えるかは、書くまで
 * 決まらないためです。
 *
 * @param domain - 撤去する製品の宣言
 * @param shared - 製品の宣言の外にあるファイルの置き場
 * @returns リポジトリ相対のパス
 */
export function touchedPaths(domain: ScannerDomain, shared: SharedPaths): readonly string[] {
  return [
    ...new Set([
      ...domain.paths,
      ...declaredFiles(domain),
      shared.pinLock,
      shared.egress,
      shared.workflows,
    ]),
  ];
}

/**
 * 撤去が消すか書き換えうるものを、重複なく並べる。workflow は、走査が見る定義だけにする。
 *
 * @remarks
 * {@link touchedPaths} と違い、workflow のディレクトリを含めません。中の控えなど、触らないファイルを
 * 理由に止めないためです。
 *
 * @param domains - 撤去する製品の宣言
 * @param shared - 製品の宣言の外にあるファイルの置き場
 * @param workflowFiles - workflow の定義のパス
 * @returns リポジトリ相対のパス
 */
export function rewritablePaths(
  domains: readonly ScannerDomain[],
  shared: SharedPaths,
  workflowFiles: readonly string[],
): readonly string[] {
  const touched = domains.flatMap((domain) => touchedPaths(domain, shared));

  return [
    ...new Set([...touched.filter((target) => target !== shared.workflows), ...workflowFiles]),
  ];
}

/**
 * 目印の無い製品について、撤去されずに残っている宣言を並べる。
 *
 * @remarks
 * pin は見ません。ほかの workflow が同じ action を使い続けるので、撤去した後にも残ります。
 *
 * @param domain - 製品の宣言
 * @param read - リポジトリ相対のパスから本文を読む。ファイルが無ければ `null`、ディレクトリなら空文字
 * @param egressKeys - 宛先の宣言に在る workflow のキー
 * @returns 残っている宣言の説明。撤去済みなら空
 */
export function leftoverDeclarations(
  domain: ScannerDomain,
  read: (relativePath: string) => string | null,
  egressKeys: readonly string[],
): readonly string[] {
  const has = (file: string, text: string): boolean => read(file)?.includes(text) ?? false;

  return [
    ...domain.paths.filter((target) => read(target) !== null),
    ...domain.egressWorkflows
      .filter((name) => egressKeys.includes(name))
      .map((name) => `宛先の宣言 ${name}`),
    ...new Set([
      ...domain.docBlocks.filter(({ file, block }) => has(file, block)).map(({ file }) => file),
      ...domain.docFragments
        .filter(({ file, fragment }) => has(file, fragment))
        .map(({ file }) => file),
      ...domain.docSections
        .filter(({ file, heading }) => read(file)?.split("\n").includes(heading) ?? false)
        .map(({ file }) => file),
    ]),
  ];
}

/**
 * まだ撤去していない製品と、撤去済みの製品に分ける。
 *
 * @param domains - 製品の宣言
 * @param read - リポジトリ相対のパスから本文を読む。ファイルが無ければ `null`、ディレクトリなら空文字
 * @param egressKeys - 宛先の宣言に在る workflow のキー
 * @returns 撤去する製品と、撤去済みの製品
 * @throws 目印だけが無く、ほかの宣言が残っている製品があるとき
 */
export function partitionDomains(
  domains: readonly ScannerDomain[],
  read: (relativePath: string) => string | null,
  egressKeys: readonly string[],
): { remaining: readonly ScannerDomain[]; removed: readonly ScannerDomain[] } {
  const remaining = domains.filter((domain) => isPresent(domain, read(domain.presenceMarker)));
  const removed = domains.filter((domain) => !remaining.includes(domain));

  for (const domain of removed) {
    const leftovers = leftoverDeclarations(domain, read, egressKeys);

    if (leftovers.length > 0) {
      throw new Error(
        `${domain.label}: 目印（${domain.presenceMarker}）はありませんが、次が残っています。撤去の途中の状態です: ${leftovers.join(" / ")}`,
      );
    }
  }

  return { remaining, removed };
}

/**
 * `git ls-files -v` の出力から、手元の変更を git に見せない設定のファイルを選ぶ。
 *
 * @param listing - `git ls-files -v -z` の出力
 * @returns リポジトリ相対のパス
 */
export function hiddenChanges(listing: string): readonly string[] {
  return listing
    .split("\0")
    .filter((entry) => /^[a-zS] /.test(entry))
    .map((entry) => entry.slice(2));
}

/**
 * 書き換えを始める前に止める理由を並べる。
 *
 * @param state - 作業ツリーの状態
 * @param state.changes - `git status --porcelain` の出力
 * @param state.ignored - 消すか書き換える場所に在る、git が無視しているファイル
 * @param state.hidden - 消すか書き換えるファイルのうち、手元の変更を git に見せない設定のもの
 * @param state.unreadable - 書き換えるファイルのうち、無いか、読めないか、シンボリックリンクのもの
 * @returns 止める理由。無ければ空
 */
export function blockers(state: {
  changes: string;
  ignored: readonly string[];
  hidden: readonly string[];
  unreadable: readonly string[];
}): readonly string[] {
  const reasons: string[] = [];

  if (state.changes.trim() !== "") {
    reasons.push(
      `作業ツリーに未コミットの変更があります。先に commit してください:\n${state.changes.trimEnd()}`,
    );
  }
  if (state.ignored.length > 0) {
    reasons.push(
      `消すか書き換える場所に、git が無視しているファイルがあります。元へ戻せないので、先に移してください: ${state.ignored.join(" / ")}`,
    );
  }
  if (state.hidden.length > 0) {
    reasons.push(
      `手元の変更を git が見ない設定（assume-unchanged か skip-worktree）のファイルがあります。先に外してください: ${state.hidden.join(" / ")}`,
    );
  }
  if (state.unreadable.length > 0) {
    reasons.push(
      `書き換えるファイルが無いか、読めないか、シンボリックリンクです: ${state.unreadable.join(" / ")}`,
    );
  }

  return reasons;
}

/** 文書 1 件に残った製品名。 */
export type Mention = {
  file: string;
  line: number;
  text: string;
};

/**
 * 撤去した製品の名前が残っている行を拾う。
 *
 * @remarks
 * **書き換えずに報告します。**宣言で落とす塊・語句・節は {@link replaceExact} と
 * {@link removeSection} が始末済みで、ここが拾うのはそこに宣言の無い言及です。撤去後も真であり
 * 続ける記述（他の検査が使い続ける pin への言及など）が含まれるため、落とす判断は読み手が持ちます。
 *
 * @param file - 本文のファイル
 * @param content - 本文
 * @param patterns - 拾う製品名
 * @returns 製品名を含む行
 */
export function findMentions(
  file: string,
  content: string,
  patterns: readonly string[],
): readonly Mention[] {
  return content
    .split("\n")
    .map((text, index) => ({ file, line: index + 1, text }))
    .filter(({ text }) => patterns.some((pattern) => text.includes(pattern)));
}
