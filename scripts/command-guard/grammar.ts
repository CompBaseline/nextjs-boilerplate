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

/**
 * シェル以外の言語と文書の拡張子。設定のファイルは含まない。
 *
 * @remarks
 * 書いたものをシェルが読みうる行では、この拡張子でも本体をコマンド行として読む。
 */
const NOT_SHELL: ReadonlySet<string> = new Set([
  ".md",
  ".mdx",
  ".txt",
  ".ts",
  ".tsx",
  ".cts",
  ".ctsx",
  ".mts",
  ".mtsx",
  ".js",
  ".jsx",
  ".cjs",
  ".cjsx",
  ".mjs",
  ".mjsx",
  ".py",
  ".go",
  ".rs",
  ".rb",
  ".php",
  ".java",
  ".kt",
  ".swift",
  ".cs",
  ".c",
  ".cc",
  ".cpp",
  ".h",
  ".hh",
  ".hpp",
  ".sql",
  ".css",
  ".scss",
  ".html",
  ".svg",
  ".diff",
  ".patch",
  ".jq",
]);

/** 後ろの語を、コマンドとして実行する指定。 */
const EXEC_OPTION = /^-(?:exec|ok)(?:dir)?$/;

/** 次の語を、文や検索の型として取る指定。 */
const TAKES_TEXT =
  /^(?:-[A-Za-z]*[bemotF]|--(?:body|message|notes|push-option|regexp|repo|title))$/;

/** 引用しなくても、そのまま 1 語として読める語。 */
const BARE_WORD = /^[\w./:=@%+,~-]+$/;

/** 副コマンドの後ろの語を、コマンドとして実行する道具。 */
const LAUNCHER = /^(?:pnpm|npm|yarn|bun|mise|uv|poetry|docker|podman)$/;

/** 道具の引数のうち、後ろの語をコマンドとして実行させる語。 */
const LAUNCHES = /^(?:exec|run|--)$/;

/** 渡したものをコマンド行として読む、または実行するコマンドの名前。 */
const SHELL_NAME = /^(?:.*\/)?(?:(?:ba|da|k|mk|z|a|hu|c|tc)?sh|fish|source|eval|xargs)$/;

/** パスで呼んでも、入れてある実行ファイルとみなす綴り。同じ行で書いたファイルかどうかは確かめない。 */
const INSTALLED_COMMAND = /^[/$].*\/(?:python3|node)$|(?:^|\/)node_modules\/\.bin\/[\w.-]+$/;

/** 1 つのコマンドの、指定の書き方。 */
type OptionRule = {
  /** 値を取る指定。短い指定は文字だけ、長い指定は `--` から書く。 */
  readonly valued: ReadonlySet<string>;
  /** 短い指定の値を、続けて書けるか。書けなければ、後ろの文字も束ねた指定として読む。 */
  readonly attached: boolean;
};

/** 読み取った指定。値を取らないか、値が無ければ `value` は `undefined`。 */
type Option = { readonly flag: string; readonly value: string | undefined };

/** 短い指定の値を、必ず次の語から取るシェル（`-oc pipefail`）。 */
const BUNDLED_SHELL: OptionRule = {
  valued: new Set(["o", "O", "--rcfile", "--init-file"]),
  attached: false,
};

const ZSH: OptionRule = { valued: new Set(["o", "--emulate"]), attached: true };

const KSH: OptionRule = { valued: new Set(["o", "R"]), attached: true };

const FISH: OptionRule = {
  valued: new Set([
    ..."cCdopf",
    "--command",
    "--init-command",
    "--debug",
    "--debug-output",
    "--profile",
    "--profile-startup",
    "--features",
  ]),
  attached: true,
};

/** `fish` の、値をコマンド行として実行する指定。 */
const FISH_RUNS: ReadonlySet<string> = new Set(["-c", "-C", "--command", "--init-command"]);

const SSH: OptionRule = { valued: new Set("BDEFIJLOPQRSWbceilmopw"), attached: true };

/** コマンドの名前の後ろの語から、渡したコマンド行を取り出す関数。 */
type HandOver = (words: readonly string[]) => readonly string[];

/** 引数をコマンド行として読むコマンドの名前と、その行の取り出し方。 */
const HANDS_OVER: ReadonlyMap<string, HandOver> = new Map<string, HandOver>([
  ...["sh", "bash", "dash", "ash", "hush", "csh", "tcsh"].map((name): [string, HandOver] => [
    name,
    (words) => givenToShell(words, BUNDLED_SHELL),
  ]),
  ["zsh", (words) => givenToShell(words, ZSH)],
  ["mksh", (words) => givenToShell(words, ZSH)],
  ["ksh", (words) => givenToShell(words, KSH)],
  ["fish", givenToFish],
  ["ssh", givenToSsh],
  ["eval", givenToEval],
]);

/** コマンド行を読んだ結果。 */
type Reading = {
  /** 実行されるコマンドの綴り。置換の中も含み、リダイレクトは含まない。 */
  readonly commands: readonly string[];
  /** 引用符を外した語を並べた綴り。空白や展開を含む語は `_` に置き換える。 */
  readonly plain: readonly string[];
  /** コマンド行として実行されうる本体。 */
  readonly executed: readonly string[];
  /** 引数から取り出したコマンド行の候補。引用は 1 層外し、展開は元の綴りのまま残す。 */
  readonly handed: readonly string[];
  /** 引用した区切り語の本体を抜いた綴り。本体を文として扱うコマンドだけの行でなければ `undefined`。 */
  readonly withoutProse: string | undefined;
};

/** コマンド行を読むもの。文法として読めなければ `undefined` を返す。 */
export type GrammarReader = (
  commandLine: string,
  readsCommands: (line: string) => boolean,
  namesOf: (line: string) => readonly string[],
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
 * コマンドの名前を、引用符とパスを外して返す。
 *
 * @param node - コマンド
 * @returns 名前。代入かリダイレクトだけの文なら空
 */
function bareName({ name }: Command): string {
  const text = dequote(name?.text ?? "");

  return text.slice(text.lastIndexOf("/") + 1);
}

/**
 * 文を取る指定の値として置かれた語か。
 *
 * @param words - 引用符を外した引数の並び
 * @param at - 調べる語の位置
 * @returns 直前の語が文を取る指定なら true
 */
function isTextValue(words: readonly string[], at: number): boolean {
  return words.slice(Math.max(0, at - 1), at).some((before) => TAKES_TEXT.test(before));
}

/**
 * コマンドの語を、引用符を外して並べる。
 *
 * @remarks
 * 文を取る指定の直後に在る `-` 始まりの語は、指定の値なので `_` にする（`-m '--all'`）。
 *
 * @param placed - コマンド
 * @returns 並べた綴り。名前が無ければ空の並び
 */
function plainWords({ node }: Placed): readonly string[] {
  if (node.name === undefined) return [];

  const words = node.args.map(({ text }) => dequote(text));
  const args = words.map((word, at) => {
    if (BARE_WORD.test(word) && !(word.startsWith("-") && isTextValue(words, at))) return word;

    return `${/^--[\w-]+=/.exec(word)?.join("") ?? ""}_`;
  });
  const name = bareName(node);

  return [[/^[\w.:@%+,~-]+$/.test(name) ? name : "_", ...args].join(" ")];
}

/**
 * 指定 1 語を、束ねた指定ごとに分ける。
 *
 * @param word - `-` か `+` で始まる語
 * @param rule - 指定の書き方
 * @returns 指定の並び。`takesNext` は、次の語を値に取ること
 */
function splitOption(
  word: string,
  { valued, attached }: OptionRule,
): readonly (Option & { readonly takesNext: boolean })[] {
  if (word.startsWith("--")) {
    const at = word.indexOf("=");

    return at < 0
      ? [{ flag: word, value: undefined, takesNext: valued.has(word) }]
      : [{ flag: word.slice(0, at), value: word.slice(at + 1), takesNext: false }];
  }

  const sign = word.slice(0, 1);
  const letters = [...word.slice(1)];
  const at = attached ? letters.findIndex((letter) => valued.has(letter)) : -1;
  const value = letters.slice(at + 1).join("");

  return letters.slice(0, at < 0 ? undefined : at + 1).map((letter, index) => {
    const joined = index === at && value !== "";

    return {
      flag: sign + letter,
      value: joined ? value : undefined,
      takesNext: !joined && valued.has(letter),
    };
  });
}

/**
 * 語の並びの先頭に立つ指定を読む。
 *
 * @param words - 引用を外した語の並び
 * @param rule - 指定の書き方
 * @returns 指定と、残りの語。`ended` は、`--` か `-` で指定が終わったこと
 */
function readOptions(
  words: readonly string[],
  rule: OptionRule,
): {
  readonly options: readonly Option[];
  readonly rest: readonly string[];
  readonly ended: boolean;
} {
  const options: Option[] = [];
  const rest = [...words];

  for (let word = rest.shift(); word !== undefined; word = rest.shift()) {
    if (word === "--" || word === "-") return { options, rest, ended: true };
    if (!/^[-+]/.test(word)) return { options, rest: [word, ...rest], ended: false };

    for (const { flag, value, takesNext } of splitOption(word, rule)) {
      options.push({ flag, value: takesNext ? rest.shift() : value });
    }
  }

  return { options, rest, ended: false };
}

/**
 * シェルの `-c` へ渡したコマンド行を返す。
 *
 * @param words - シェルの名前の後ろの語
 * @param rule - 指定の書き方
 * @returns 指定の後ろの最初の語。`-c` が無ければ空
 */
function givenToShell(words: readonly string[], rule: OptionRule): readonly string[] {
  const { options, rest } = readOptions(words, rule);

  return options.some(({ flag }) => flag === "-c") ? rest.slice(0, 1) : [];
}

/**
 * `fish` の指定へ渡したコマンド行を返す。
 *
 * @param words - `fish` の後ろの語
 * @returns コマンド行の並び
 */
function givenToFish(words: readonly string[]): readonly string[] {
  return readOptions(words, FISH).options.flatMap(({ flag, value }) =>
    FISH_RUNS.has(flag) && value !== undefined ? [value] : [],
  );
}

/**
 * `ssh` の相手側へ渡したコマンド行を返す。
 *
 * @param words - `ssh` の後ろの語
 * @returns ホストの後ろの語を繋いだ 1 行。ホストの前に `--` が無ければ、続く指定は除く
 */
function givenToSsh(words: readonly string[]): readonly string[] {
  const { rest, ended } = readOptions(words, SSH);
  const after = rest.slice(1);

  return [(ended ? after : readOptions(after, SSH).rest).join(" ")];
}

/**
 * `eval` へ渡したコマンド行を返す。
 *
 * @param words - `eval` の後ろの語
 * @returns 語を繋いだ 1 行
 */
function givenToEval(words: readonly string[]): readonly string[] {
  return [words.slice(words[0] === "--" ? 1 : 0).join(" ")];
}

/**
 * コマンドの語から、引数で渡したコマンド行の候補を取り出す。
 *
 * @remarks
 * 候補が実際に実行されるかは確かめない。
 *
 * @param node - コマンド
 * @returns コマンド行の並び。空の行は含まない
 */
function handedBy({ name, args }: Command): readonly string[] {
  const words = [...(name === undefined ? [] : [name]), ...args].map((word) =>
    word.type === "Word" ? word.value : word.text,
  );

  return words
    .flatMap(
      (word, at) =>
        HANDS_OVER.get(word.replace(/^(?![A-Za-z_]\w*=)[\s\S]*\//, ""))?.(words.slice(at + 1)) ??
        [],
    )
    .filter((line) => line.trim() !== "");
}

/**
 * `tee` の引数のうち、書くファイルの名前を返す。
 *
 * @param node - コマンド
 * @returns 引用符を外した名前。`tee` でなければ空
 */
function teeFiles(node: Command): readonly string[] {
  if (bareName(node) !== "tee") return [];

  const args = node.args.map(({ text }) => dequote(text));
  const end = args.indexOf("--");
  const options = end < 0 ? args : args.slice(0, end);

  return [
    ...options.filter((arg) => !arg.startsWith("-")),
    ...(end < 0 ? [] : args.slice(end + 1)),
  ];
}

/** 出力の書き先。`document` は、シェルとして読まない拡張子のファイルだけへ書くこと。 */
type Sink = "none" | "document" | "file";

/**
 * 書き先を 1 つにまとめる。
 *
 * @param sinks - まとめる書き先
 * @returns 最も広く判定するもの
 */
function widest(sinks: readonly Sink[]): Sink {
  if (sinks.includes("file")) return "file";

  return sinks.includes("document") ? "document" : "none";
}

/**
 * ファイルの名前から、書き先を決める。
 *
 * @param name - 引用符を外した名前
 * @returns 書き先。`/dev/null` と置換の先は `none`
 */
function sinkOfName(name: string): Sink {
  if (name === "/dev/null" || name.startsWith(">(")) return "none";

  return NOT_SHELL.has(name.slice(name.lastIndexOf("."))) ? "document" : "file";
}

/** 記述子の番号と書き先。 */
type Sinks = ReadonlyMap<number, Sink>;

/**
 * リダイレクトを順に当てて、記述子ごとの書き先を返す。
 *
 * @remarks
 * zsh は同じ記述子への複数のリダイレクトの全部へ書くので、後のもので置き換えずに合わせる。
 *
 * @param located - 調べる節
 * @param opened - 行の `exec` が開いた記述子の書き先
 * @returns 節が移した記述子の書き先
 */
function redirectedSinks({ node, source }: Located, opened: Sinks): Sinks {
  const sinks = new Map<number, Sink>();
  for (const redirect of redirectsOf(node)) {
    if (redirect.type !== "Redirect" || !redirect.operator.includes(">") || !redirect.target) {
      continue;
    }
    const { descriptor, operator, target } = redirect;
    const name = dequote(source.slice(target.pos, target.end));
    const from = descriptor?.type === "FileDescriptor" ? descriptor.value : 1;
    const to =
      operator === ">&" && /^(?:\d+|-)$/.test(name)
        ? (sinks.get(Number(name)) ?? opened.get(Number(name)))
        : sinkOfName(name);
    sinks.set(from, widest([sinks.get(from) ?? "none", to ?? "none"]));
  }

  return sinks;
}

/**
 * 節が標準出力を書く先を、`tee` の引数も含めて返す。
 *
 * @param located - 調べる節
 * @param opened - 行の `exec` が開いた記述子の書き先
 * @returns 書き先
 */
function sinkOf(located: Located, opened: Sinks): Sink {
  const teed = located.node.type === "Command" ? teeFiles(located.node) : [];

  return widest([redirectedSinks(located, opened).get(1) ?? "none", ...teed.map(sinkOfName)]);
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
 * 本体を文として扱うだけで、フックも動かさないコマンドか。名前の無い文も含む。
 *
 * @param placed - 調べるコマンド
 * @returns 名前が無いか、一覧に在れば true
 */
function onlyHandlesText({ words }: Placed): boolean {
  return words === "" || HANDLES_TEXT.has(words.split(" ").slice(0, 1).join(""));
}

/**
 * 引数の中で、別のコマンドとして実行される部分を取り出す。
 *
 * @param node - コマンド
 * @returns 実行される部分の綴り。引用しないと 1 語にならない文字は `_` に置き換える
 */
function launchedBy(node: Command): readonly string[] {
  const args = node.args.map(({ text }) => dequote(text));
  const isLauncher = LAUNCHER.test(bareName(node));
  const starts = args.flatMap((word, at) =>
    EXEC_OPTION.test(word) || (isLauncher && LAUNCHES.test(word)) ? [at + 1] : [],
  );

  return starts.map((start, at) => {
    const words = args.slice(start, starts[at + 1]);

    return words
      .slice(words.findIndex((word) => !word.startsWith("-")))
      .map((word) => word.replace(/[^\w./:=@%+,~$-]+/g, "_"))
      .join(" ");
  });
}

/**
 * 渡したものか、パスで指したファイルを、コマンド行として実行しうるコマンドか。
 *
 * @param placed - 調べるコマンド
 * @param readsCommands - コマンド行として読む綴りかを答える関数
 * @param namesOf - 包みを剥がしながら、先頭に立つ名前を返す関数
 * @returns 実行しうるなら true
 */
function mayRunFile(
  placed: Placed,
  readsCommands: (line: string) => boolean,
  namesOf: (line: string) => readonly string[],
): boolean {
  const { node, spelled, words } = placed;
  const launched = launchedBy(node);

  return (
    SHELL_NAME.test(bareName(node)) ||
    [spelled, ...launched].some(readsCommands) ||
    [words, ...launched]
      .flatMap(namesOf)
      .some((name) => name === "xargs" || (name.includes("/") && !INSTALLED_COMMAND.test(name)))
  );
}

/**
 * 受け取った本体を、そのまま標準出力へ流しうるコマンドか。
 *
 * @param node - コマンド
 * @returns 名前が無いか、文を扱う一覧に在れば true
 */
function passesText(node: Command): boolean {
  const name = bareName(node);

  return name === "" || HANDLES_TEXT.has(name);
}

/** 節ごとの書き先。 */
type Traced = {
  readonly located: Located;
  /** 節が自分で書く先。 */
  readonly own: Sink;
  /** 節と、その下の全部の節の書き先を合わせたもの。 */
  readonly within: Sink;
  readonly children: readonly Traced[];
};

/**
 * 節ごとの書き先を、下から 1 度だけ集める。
 *
 * @param located - 起点の節
 * @param opened - 行の `exec` が開いた記述子の書き先
 * @returns 書き先を添えた木
 */
function trace(located: Located, opened: Sinks): Traced {
  const children = childrenOf(located).map((child) => trace(child, opened));
  const own = sinkOf(located, opened);

  return { located, own, within: widest([own, ...children.map(({ within }) => within)]), children };
}

/** ファイルへ書かれる本体と、その書き先。 */
type Written = { readonly body: string; readonly sink: Sink };

/**
 * 節の中の、ファイルへ書かれる本体を集める。
 *
 * @remarks
 * 外側の書き先を内側へ渡す。文を扱わないコマンドの引数の中へは渡さない。
 *
 * @param traced - 起点の節
 * @param outer - 外側の節の出力の書き先
 * @returns 文を扱うコマンドが受け取り、ファイルへ書かれる本体
 */
function writtenIn({ located, own, within, children }: Traced, outer: Sink): readonly Written[] {
  const { node } = located;
  const bodies = redirectsOf(node).flatMap((redirect) =>
    redirect.type === "HereDoc" ? [executedText(redirect)] : [],
  );
  const sink = widest([outer, node.type === "Pipeline" || bodies.length > 0 ? within : own]);
  const receives =
    bodies.length > 0 &&
    sink !== "none" &&
    (node.type === "Command"
      ? passesText(node)
      : commandsIn(located).some((placed) => passesText(placed.node)));
  const inner = node.type === "Command" && !passesText(node) ? "none" : sink;

  return [
    ...(receives ? bodies.map((body) => ({ body, sink })) : []),
    ...children.flatMap((child) => writtenIn(child, inner)),
  ];
}

/**
 * コマンドを伴わない `exec` が開いた、記述子ごとの書き先を集める。
 *
 * @param nodes - 行の全部の節
 * @returns 書き先。同じ記述子を何度も開いていれば合わせる
 */
function openedByExec(nodes: readonly Located[]): Sinks {
  const opened = new Map<number, Sink>();
  for (const located of nodes) {
    const { node } = located;
    if (node.type !== "Command" || bareName(node) !== "exec" || node.args.length > 0) continue;

    for (const [descriptor, sink] of redirectedSinks(located, opened)) {
      opened.set(descriptor, widest([opened.get(descriptor) ?? "none", sink]));
    }
  }

  return opened;
}

/**
 * 節の位置によらず、行の出力が書かれうる先を返す。
 *
 * @param nodes - 行の全部の節
 * @param opened - 行の `exec` が開いた記述子の書き先
 * @returns `exec` が移した標準出力の書き先。関数の定義が在れば、行の全部の書き先も合わせる
 */
function lineSink(nodes: readonly Located[], opened: Sinks): Sink {
  const defines = nodes.some(({ node }) => node.type === "Function");

  return widest([
    opened.get(1) ?? "none",
    ...(defines ? nodes.map((located) => sinkOf(located, opened)) : []),
  ]);
}

/**
 * ファイルへ書かれる本体のうち、同じ行のほかのコマンドが実行しうるものを返す。
 *
 * @remarks
 * ファイルの名前は追わない。写しや変数を経ても、判定が変わらないようにするため。
 *
 * @param root - 行の全体
 * @param commands - 行の全部のコマンド
 * @param readsCommands - コマンド行として読む綴りかを答える関数
 * @param namesOf - 包みを剥がしながら、先頭に立つ名前を返す関数
 * @returns 本体の並び
 */
function writtenThenRun(
  root: Located,
  commands: readonly Placed[],
  readsCommands: (line: string) => boolean,
  namesOf: (line: string) => readonly string[],
): readonly string[] {
  const nodes = flatten(root);
  if (!nodes.some(({ node }) => node.type === "HereDoc") || commands.every(onlyHandlesText)) {
    return [];
  }

  const runsFile = commands.some((placed) => mayRunFile(placed, readsCommands, namesOf));

  const opened = openedByExec(nodes);

  return writtenIn(trace(root, opened), lineSink(nodes, opened))
    .filter(({ sink }) => runsFile || sink === "file")
    .map(({ body }) => body);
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
 * @param namesOf - 包みを剥がしながら、先頭に立つ名前を返す関数
 * @returns 読んだ結果。文法として読めなければ `undefined`
 * @throws 読み取り器が投げた例外。時間も読み取り器しだいなので、[limit.ts](limit.ts) の中で呼ぶ
 */
export function readGrammar(
  commandLine: string,
  readsCommands: (line: string) => boolean,
  namesOf: (line: string) => readonly string[],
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
    plain: commands.flatMap(plainWords),
    executed: [
      ...new Set([
        ...childrenOf(root).flatMap((statement) =>
          executedIn(statement, isShell, feedsShell(outlives ? nodes : flatten(statement))),
        ),
        ...writtenThenRun(root, commands, readsCommands, namesOf),
      ]),
    ],
    handed: commands.flatMap(({ node }) => handedBy(node)),
    withoutProse: readsOnlyText(nodes, commands) ? removeProse(nodes, commandLine) : undefined,
  };
}
