/**
 * 外から来る値が make の変数として recipe 行へ展開されていないかを見る。
 *
 * @remarks
 * `$(VAR)` はシェルへ渡る前にテキスト置換されるため、`"` や `;` を含む値でクォートが破れ、任意の
 * コマンドが走ります。規約は `docs/rules.md#generated`が持ちます。
 *
 * **「外から来る」は Makefile の形からは決まりません。** `?=` で既定を持つ変数が、外から渡される
 * のか内側の定数なのかは呼び出し元を辿らないと分かりません。ここが見るのは、形から決まる 2 つ
 * だけです —— **木のどこにも代入が無い変数**と、**`export` した変数**。後者は、シェルの変数として
 * 読ませると宣言した値です。どちらも、別の変数の定義を 1 段挟んだ展開まで追います。
 *
 * したがってこの検査は、`?=` だけを持つ変数の展開を見逃します。そこは人のレビューが拾います。
 */

/** make 自身の関数と自動変数。値の出所がリポジトリの外ではない。 */
const BUILTIN: ReadonlySet<string> = new Set([
  "MAKE",
  "MAKEFLAGS",
  "MAKECMDGOALS",
  "CURDIR",
  "SHELL",
  ".DEFAULT_GOAL",
]);

/**
 * 変数への代入。ターゲットを名指した代入（`e2e: FLAG := 1`）も含む。
 *
 * @remarks
 * `?=` も代入として数えます —— 中核の判定は「代入が 1 つも無い」である。
 */
const ASSIGNMENT = /^(?:[^\s#:=][^#:=]*:)?[ \t]*(?:export[ \t]+)?([A-Za-z_]\w*)[ \t]*[:?+!]?=/;

/**
 * `export` の行。値を同じ行で決める形と、名前だけを並べる形がある。
 *
 * @remarks
 * ターゲットを名指した `export` も、木の全体での `export` として数えます。
 */
const EXPORT = /^(?:[^\s#:=][^#:=]*:)?[ \t]*export[ \t]+([^:?+!=]+)/;

/** コメントの始まりを決める字句。`\#`、`\\`、`$$` は組で読む。 */
const COMMENT_TOKEN = /\\[\\#]|\$[$({]|[(){}#]/g;

/** 開く字句と、それを閉じる括弧。 */
const CLOSING: ReadonlyMap<string, string> = new Map([
  ["$(", ")"],
  ["${", "}"],
  ["(", ")"],
  ["{", "}"],
]);

/**
 * 引数を取らない変数の展開。`$(NAME)` と `${NAME}` の両方。
 *
 * @remarks
 * 関数呼び出し（空白や `,` を含む）は当たりません。`$$` にも当てて読み飛ばすのは、`$$(cmd)` と
 * `$${NAME}` が make の展開ではなく**シェルの書き方**だからです。
 */
const EXPANSION = /\$(?:\$|\(([A-Za-z_]\w*)\)|\{([A-Za-z_]\w*)\})/g;

/**
 * リテラルだけで絞る `filter`。ここに渡った値は候補のどれかか空にしかならない。
 *
 * @remarks
 * `%` を含む型は先頭一致以降が素通りするので、有界化と見なしません。
 */
const BOUNDED_FILTER = /\$\(filter [^%,()]*,(?:[^()]|\$\([^()]*\))*\)/g;

/** `if` の条件。空かどうかだけを見るので、値は展開の結果に残らない。 */
const IF_CONDITION = /\$\(if (?:[^(),]|\$\((?:[^()]|\$\([^()]*\))*\))*,/g;

/** `define` の開始と終了。本体は recipe ではない。 */
const DEFINE_START = /^[ \t]*define[ \t]/;
const DEFINE_END = /^[ \t]*endef[ \t]*$/;

/** 木の全体から読んだ、変数の宣言。 */
export interface Declarations {
  /** 代入を持つ名前。 */
  readonly assigned: ReadonlySet<string>;
  /** `export` した名前。 */
  readonly exported: ReadonlySet<string>;
  /** 名前ごとの、定義の右辺に残る展開。 */
  readonly expanded: ReadonlyMap<string, readonly string[]>;
}

/** 見つかった 1 件。 */
export interface BareExpansion {
  /** リポジトリ相対のパス。 */
  readonly file: string;
  /** 1 始まりの行。 */
  readonly line: number;
  /** 展開されている変数の名前。 */
  readonly variable: string;
}

/**
 * 行の終わりのコメントを除く。`\#` と、関数呼び出しの中の `#` は文字として残す。
 *
 * @remarks
 * make は、展開を開いた括弧と同じ種類の括弧だけを数えます。`$(` の中の `}` は文字です。
 *
 * 括弧を読み切れない行はコメントを残します。残せば余分に報告し、消せば違反を見逃すためです。
 *
 * @param line - 見る行。
 * @returns コメントを除いた行。
 */
function withoutComment(line: string): string {
  const awaited: string[] = [];

  for (const { 0: token, index } of line.matchAll(COMMENT_TOKEN)) {
    const innermost = awaited.at(-1);
    const closing = CLOSING.get(token);

    if (token === "#" && innermost === undefined) return line.slice(0, index);
    if (token === innermost) awaited.pop();
    else if (closing !== undefined && (token.startsWith("$") || closing === innermost)) {
      awaited.push(closing);
    }
  }

  return line;
}

/**
 * 値がそのまま残る変数の展開だけを取り出す。
 *
 * @param text - 見る文字列。
 * @returns 展開されている名前。同じ名前も出た回数だけ返す。
 */
function expansionsIn(text: string): string[] {
  const kept = text.replace(BOUNDED_FILTER, "").replace(IF_CONDITION, "$(if ,");

  return [...kept.matchAll(EXPANSION)]
    .flatMap(([, parenthesized, braced]) => [parenthesized, braced])
    .filter((name) => name !== undefined);
}

/**
 * 木の全体から、変数の代入、`export`、定義の右辺の展開を集める。
 *
 * @param sources - ファイルの中身（順不同）。
 * @returns 集めた宣言。
 */
export function readDeclarations(sources: readonly string[]): Declarations {
  const assigned = new Set<string>();
  const exported = new Set<string>();
  const expanded = new Map<string, readonly string[]>();

  for (const source of sources) {
    for (const written of source.replaceAll("\\\n", " ").split("\n")) {
      const line = withoutComment(written);
      const name = ASSIGNMENT.exec(line)?.[1];

      if (name !== undefined) {
        const value = line.slice(line.indexOf("=") + 1);

        assigned.add(name);
        expanded.set(name, [...(expanded.get(name) ?? []), ...expansionsIn(value)]);
      }

      for (const exportedName of EXPORT.exec(line)?.[1]?.trim().split(/\s+/) ?? []) {
        exported.add(exportedName);
      }
    }
  }

  return { assigned, exported, expanded };
}

/**
 * ファイル 1 つから、外から来る値の展開を集める。
 *
 * @param file - リポジトリ相対のパス。
 * @param source - そのファイルの中身。
 * @param declarations - 木の全体の宣言（{@link readDeclarations}）。
 * @returns 見つかった箇所。無ければ空。
 */
export function findBareExpansions(
  file: string,
  source: string,
  declarations: Declarations,
): BareExpansion[] {
  const { assigned, exported, expanded } = declarations;
  const found: BareExpansion[] = [];
  let inDefine = false;

  /**
   * 外から来る値か。
   *
   * @param name - 変数の名前。
   * @returns 代入が無いか、`export` していれば true。
   */
  const isExternal = (name: string): boolean =>
    !BUILTIN.has(name) && (exported.has(name) || !assigned.has(name));

  source.split("\n").forEach((line, index) => {
    if (DEFINE_START.test(line)) inDefine = true;
    else if (DEFINE_END.test(line)) inDefine = false;
    else if (!inDefine && line.startsWith("\t")) {
      for (const name of expansionsIn(line)) {
        const reached = isExternal(name) ? [name] : (expanded.get(name) ?? []).filter(isExternal);

        for (const variable of reached) found.push({ file, line: index + 1, variable });
      }
    }
  });

  return found;
}

/**
 * 見つかった箇所を、そのまま読める 1 つの文字列へ組む。
 *
 * @param found - {@link findBareExpansions} が集めた箇所。
 * @returns 1 行 1 件の報告。
 */
export function formatBareExpansions(found: readonly BareExpansion[]): string {
  return found
    .map(({ file, line, variable }) => `${file}:${line} — ${variable} を export で渡す`)
    .join("\n");
}
