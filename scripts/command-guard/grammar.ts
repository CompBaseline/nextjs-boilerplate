// コマンド行をシェルの文法として読み、判定に要るものだけを取り出す。読むのは `unbash` で、bash の文法である。
//
// 塞ぐ対象は知らない。照合は [judge.ts](judge.ts) が持つ。

import { type Command, forEachChild, type HereDoc, parse, type SyntaxNode } from "unbash";

/**
 * 受け取った本体を、文として読むか書くだけのコマンド。
 *
 * @remarks
 * 別のコマンドを呼べるものは足さない。足せば、その呼び先へ渡る本体を判定から外してしまう。
 * フックを動かしうるものは、`MAY_RUN_HOOKS` にも足す。
 */
const HANDLES_TEXT: ReadonlySet<string> = new Set([
  "cat",
  "tee",
  "head",
  "tail",
  "grep",
  "wc",
  "cut",
  "tr",
  "nl",
  "cmp",
  "echo",
  "pwd",
  "ls",
  "mkdir",
  "true",
  "false",
  ":",
  "sleep",
  "date",
]);

/** 本体を文として扱うが、フックを動かしうるコマンド。ファイルへ書く行では、本体を抜かない。 */
const MAY_RUN_HOOKS: ReadonlySet<string> = new Set([
  "git commit",
  "git add",
  "git status",
  "git rev-parse",
  "gh pr create",
  "gh pr comment",
  "gh pr edit",
  "gh pr view",
  "gh issue create",
  "gh issue comment",
  "gh issue edit",
  "gh issue view",
]);

/** bash と zsh が同じ語として読む、引用した区切り語。 */
const PLAIN_DELIMITER = /^(?:'[^'\n]+'|"[\w.-]+"|\\[\w.-]+)$/;

/** 波括弧の無い添字。zsh は中を算術式として読む。 */
const SUBSCRIPT = /\$[^\s"'`\\()/{}$]*\[/;

/** 本体を抜いてよい行に在ってよい節の種類。ここに無い種類が 1 つでも在れば、本体を抜かない。 */
const TEXT_ONLY_SYNTAX: ReadonlySet<SyntaxNode["type"]> = new Set([
  "Script",
  "Statement",
  "AndOr",
  "Pipeline",
  "Command",
  "Word",
  "Literal",
  "Glob",
  "SingleQuoted",
  "DoubleQuoted",
  "SimpleExpansion",
  "CommandExpansion",
  "Redirect",
  "FileDescriptor",
  "HereDoc",
  "HereDocDelimiter",
  "HereDocBody",
]);

/** コマンド行を読んだ結果。 */
type Reading = {
  /** 実行されるコマンドの綴り。置換の中も含み、リダイレクトは含まない。 */
  readonly commands: readonly string[];
  /** コマンド行として実行されうる本体。 */
  readonly executed: readonly string[];
  /** 引用した区切り語の本体を抜いた綴り。本体を文として扱うコマンドだけの行でなければ `undefined`。 */
  readonly withoutProse: string | undefined;
};

/** コマンド行を読むもの。文法として読めなければ `undefined` を返す。 */
export type GrammarReader = (
  commandLine: string,
  readsCommands: (line: string) => boolean,
) => Reading | undefined;

/** 節と、その位置が指す元の綴り。置換の中は、元のコマンド行と別の綴りを指すことがある。 */
type Located = {
  readonly node: SyntaxNode;
  readonly source: string;
};

/** コマンド 1 つと、その綴り。 */
type Placed = {
  readonly node: Command;
  /** 代入も含む綴り。 */
  readonly spelled: string;
  /** 名前から後ろだけの綴り。 */
  readonly words: string;
};

/**
 * 直下の節を、位置が指す綴りと一緒に返す。
 *
 * @param located - 親の節
 * @returns 直下の節
 */
function childrenOf({ node, source }: Located): readonly Located[] {
  const own = node.type === "Script" ? (node.source ?? source) : source;
  const children: Located[] = [];
  forEachChild(node, (child) => {
    children.push({ node: child, source: own });
  });

  return children;
}

/**
 * 節と、その下の全部の節を、現れる順に返す。
 *
 * @param located - 起点の節
 * @returns 起点を先頭にした並び
 */
function flatten(located: Located): readonly Located[] {
  return [located, ...childrenOf(located).flatMap(flatten)];
}

/**
 * 読み取り器が読み切れなかった節か。
 *
 * @param node - 調べる節
 * @returns 誤りを持つか、置換の中を読めていなければ true
 */
function isUnread(node: SyntaxNode): boolean {
  switch (node.type) {
    case "Script":
      return "errors" in node && (node.errors?.length ?? 0) > 0;
    case "CommandExpansion":
    case "ProcessSubstitution":
    case "ArithmeticCommandExpansion":
      return node.script === undefined;
    default:
      return false;
  }
}

/**
 * リダイレクトか。
 *
 * @param node - 調べる節
 * @returns リダイレクト、ヒアストリング、heredoc なら true
 */
function isRedirection(node: SyntaxNode): boolean {
  return node.type === "Redirect" || node.type === "HereString" || node.type === "HereDoc";
}

/**
 * 節を、元の綴りのまま空白で繋ぐ。リダイレクトは除く。
 *
 * @param nodes - 繋ぐ節
 * @param source - 位置が指す綴り
 * @returns 繋いだ綴り
 */
function spell(nodes: readonly SyntaxNode[], source: string): string {
  return nodes
    .filter((node) => !isRedirection(node))
    .map((node) => source.slice(node.pos, node.end).replace(/^(?:\\\n)+/, ""))
    .join(" ");
}

/**
 * 引用符と打ち消しと行の継続を取り除く。
 *
 * @param word - 語
 * @returns 取り除いた綴り
 */
function dequote(word: string): string {
  return word.replace(/\\\n|["'\\]/g, "");
}

/**
 * 節が持つリダイレクトを返す。
 *
 * @param node - 調べる節
 * @returns リダイレクト。持たない種類の節なら空
 */
function redirectsOf(node: SyntaxNode): Command["redirects"] {
  return node.type === "Command" || node.type === "Redirected" ? node.redirects : [];
}

/**
 * コマンドの綴りを取り出す。
 *
 * @param node - コマンド
 * @param source - 位置が指す綴り
 * @returns コマンドとその綴り
 */
function place(node: Command, source: string): Placed {
  const named = node.name === undefined ? [] : [node.name];

  return {
    node,
    spelled: spell([...node.prefix, ...named, ...node.suffix], source),
    words: spell([...named, ...node.suffix], source),
  };
}

/**
 * 節の中のコマンドを、置換の中も含めて返す。
 *
 * @param located - 起点の節
 * @returns 現れる順のコマンド
 */
function commandsIn(located: Located): readonly Placed[] {
  return flatten(located).flatMap(({ node, source }) =>
    node.type === "Command" ? [place(node, source)] : [],
  );
}

/**
 * 節が自分のリダイレクトでファイルへ書くかを返す。
 *
 * @param located - 調べる節
 * @returns ファイルへ書くなら true。`/dev/null` と記述子は数えない
 */
function writesFile({ node, source }: Located): boolean {
  return redirectsOf(node).some((redirect) => {
    if (redirect.type !== "Redirect" || !redirect.operator.includes(">") || !redirect.target) {
      return false;
    }
    const name = source.slice(redirect.target.pos, redirect.target.end);

    return name !== "/dev/null" && !(redirect.operator === ">&" && /^(?:\d+|-)$/.test(name));
  });
}

/**
 * シェルが読む形の本体を返す。
 *
 * @param heredoc - heredoc
 * @returns 本体。区切り語を引用していなければ、継続と打ち消しを外したもの
 */
function executedText({ operator, delimiter, body }: HereDoc): string {
  const text = operator === "<<-" ? body.text.replace(/^\t+/gm, "") : body.text;

  return delimiter?.quoted
    ? text
    : text.replace(/\\([\n$`\\])/g, (_all, escaped: string) => escaped.trim());
}

/**
 * 節の中の、シェルが標準入力から読みうる本体を集める。
 *
 * @param located - 起点の節
 * @param isShell - 節の中に、標準入力をコマンド行として読むものが在るかを答える関数
 * @param piped - 起点の出力をシェルが読むなら true
 * @returns 本体の並び
 */
function executedIn(
  located: Located,
  isShell: (located: Located) => boolean,
  piped: boolean,
): readonly string[] {
  const { node, source } = located;

  if (node.type === "Pipeline") {
    const members = node.commands.map((command) => ({ node: command, source }));
    const lastShell = members.map(isShell).lastIndexOf(true);

    return members.flatMap((member, at) => executedIn(member, isShell, piped || at < lastShell));
  }

  const own = redirectsOf(node).flatMap((redirect) => {
    if (redirect.type === "HereDoc") return [executedText(redirect)];
    return redirect.type === "HereString" && redirect.target ? [redirect.target.value] : [];
  });

  return [
    ...(own.length > 0 && (piped || isShell(located)) ? own : []),
    ...childrenOf(located).flatMap((child) =>
      executedIn(
        child,
        isShell,
        piped ||
          (child.node.type === "Redirect" && child.node.operator === "<" && isShell(located)),
      ),
    ),
  ];
}

/**
 * フックを動かしうるコマンドか。
 *
 * @param placed - 調べるコマンド
 * @returns 一覧に在れば true
 */
function mayRunHooks({ words }: Placed): boolean {
  const parts = words.split(" ");

  return [2, 3].some((length) => MAY_RUN_HOOKS.has(parts.slice(0, length).join(" ")));
}

/**
 * 本体を文として扱うだけのコマンドか。
 *
 * @param placed - 調べるコマンド
 * @returns 一覧に在れば true
 */
function handlesText(placed: Placed): boolean {
  return HANDLES_TEXT.has(placed.words.split(" ").slice(0, 1).join("")) || mayRunHooks(placed);
}

/**
 * 標準入力から本文を読む `git commit` か。
 *
 * @param placed - 調べるコマンド
 * @returns 最初の指定（`-q` は飛ばす）が、本文の出所を標準入力にするものなら true
 */
function readsMessage({ node, words }: Placed): boolean {
  const args = node.args.map(({ text }) => dequote(text));
  const [option, value] = args.slice(args[1] === "-q" ? 2 : 1);

  return (
    words.startsWith("git commit ") &&
    (option === "--file=-" || ((option === "-F" || option === "--file") && value === "-"))
  );
}

/**
 * 標準入力から本体を受け取りうるコマンドを集める。
 *
 * @remarks
 * git のフックには、呼び出し元の標準入力を受け継ぐものが在る（`core.fsmonitor`）。
 *
 * @param nodes - 行の全部の節
 * @returns heredoc を直に付けたコマンドと、管の 2 つ目から後ろのコマンド
 */
function bodyReceivers(nodes: readonly Located[]): ReadonlySet<SyntaxNode> {
  return new Set(
    nodes.flatMap(({ node, source }) => {
      if (node.type === "Pipeline") {
        return node.commands
          .slice(1)
          .flatMap((command) => commandsIn({ node: command, source }).map((placed) => placed.node));
      }

      return redirectsOf(node).some(({ type }) => type === "HereDoc") ? [node] : [];
    }),
  );
}

/**
 * 本体を文として扱うコマンドだけの行か。
 *
 * @param nodes - 行の全部の節
 * @param commands - 行の全部のコマンド
 * @returns 本体を文として扱うコマンドと、許した構文だけなら true
 */
function readsOnlyText(nodes: readonly Located[], commands: readonly Placed[]): boolean {
  const known = nodes.every(
    ({ node }) =>
      TEXT_ONLY_SYNTAX.has(node.type) ||
      (node.type === "ParameterExpansion" && /^\$\{\w+\}$/.test(node.text)),
  );
  const receivers = bodyReceivers(nodes);
  const plain = commands.every(
    (placed) =>
      handlesText(placed) &&
      !placed.node.prefix.some((part) => part.type === "Assignment") &&
      (!placed.words.startsWith("git ") || !receivers.has(placed.node) || readsMessage(placed)),
  );

  const writes = nodes.some(writesFile) || commands.some(({ words }) => /^tee(?: |$)/.test(words));

  return known && plain && !(writes && commands.some(mayRunHooks));
}

/**
 * 引用した区切り語の本体を、開きと一緒に抜く。
 *
 * @param nodes - 行の全部の節
 * @param commandLine - コマンド行
 * @returns 抜いた綴り。抜けない本体か、添字が残る行なら `undefined`
 */
function removeProse(nodes: readonly Located[], commandLine: string): string | undefined {
  const heredocs = nodes.flatMap(({ node, source }) =>
    node.type === "HereDoc" ? [{ ...node, here: source === commandLine }] : [],
  );
  const spans = heredocs
    .flatMap(({ here, pos, delimiter, body, closing }) =>
      here && delimiter && PLAIN_DELIMITER.test(delimiter.text) && closing
        ? [
            { start: pos, end: delimiter.end },
            { start: body.pos, end: closing.end },
          ]
        : [],
    )
    .toSorted((a, b) => a.start - b.start);
  if (spans.length < heredocs.length * 2) return undefined;

  const starts = [0, ...spans.map(({ end }) => end)];

  const rest = starts.map((start, at) => commandLine.slice(start, spans[at]?.start)).join(" ");

  return SUBSCRIPT.test(rest.replaceAll("\\\n", "")) ? undefined : rest;
}

/**
 * コマンド行を文法として読む。
 *
 * @param commandLine - コマンド行
 * @param readsCommands - 標準入力か引数をコマンド行として読む綴りかを答える関数
 * @returns 読んだ結果。文法として読めなければ `undefined`
 * @throws 読み取り器が投げた例外。時間も読み取り器しだいなので、[limit.ts](limit.ts) の中で呼ぶ
 */
export function readGrammar(
  commandLine: string,
  readsCommands: (line: string) => boolean,
): Reading | undefined {
  const root: Located = { node: parse(commandLine), source: commandLine };
  const nodes = flatten(root);
  if (nodes.some(({ node }) => isUnread(node))) return undefined;

  const isShell = (located: Located): boolean =>
    commandsIn(located).some(({ spelled }) => readsCommands(spelled));
  const feedsShell = (within: readonly Located[]): boolean =>
    within.some(
      (located) =>
        located.node.type === "ProcessSubstitution" &&
        located.node.operator === ">" &&
        isShell(located),
    );
  const commands = commandsIn(root);
  const outlives =
    nodes.some(({ node }) => node.type === "Function") ||
    commands.some(({ spelled }) => spelled.split(" ").some((word) => dequote(word) === "exec"));

  return {
    commands: commands.map(({ spelled }) => spelled).filter((spelled) => spelled !== ""),
    executed: childrenOf(root).flatMap((statement) =>
      executedIn(statement, isShell, feedsShell(outlives ? nodes : flatten(statement))),
    ),
    withoutProse: readsOnlyText(nodes, commands) ? removeProse(nodes, commandLine) : undefined,
  };
}
