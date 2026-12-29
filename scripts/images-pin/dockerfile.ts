// Dockerfile を 1 行ずつ読み、参照を見落としうる書き方の行を挙げる。
//
// Docker の読み方を真似て「ここに参照は無い」と決めると、真似の違いがそのまま見落としになる。ここでは
// 通す形だけを決め、当たらない行は全部落とす。通す形は dockerfileProblems の説明が持つ。
import { groupAt, groupsAt } from "../lib/regex-groups.js";

/**
 * 行を通さない理由。
 *
 * - `escape`: 行の続きに使う文字を変える宣言に見える
 * - `syntax`: 読み手のイメージを選ぶ宣言に見えるが、1 行目の、固定できる形でない。または、1 行目が、宣言の
 *   ほかの書き方か、次の行を宣言にする書き方で始まる
 * - `text`: コメントのほかに、ASCII でない文字か制御文字がある
 * - `continuation`: 行末の `\` の前に空白が無いか、後ろに空白がある。またはファイルの終わりまで続く
 * - `name`: 知っている命令で始まっていない
 * - `from`: `FROM` が、固定できる参照か段を 1 行で指していない
 * - `stage`: 段の名前が重なるか、`scratch` である
 * - `flag`: 命令の直後のフラグが、決めた文字だけで書かれていない
 * - `argument`: 最初の引数が 1 行目に無いか、決めた文字で始まっていない
 * - `source`: `from` が、前に宣言した段を指していない
 * - `heredoc`: `<<` が、読める形で書かれていない
 * - `unterminated`: heredoc の終わりの行が無い
 * - `nested`: 続きの行か heredoc の本文が、命令の名前で始まる
 * - `expansion`: 変数の展開で `<<` ができうる
 */
export type Problem =
  | "escape"
  | "syntax"
  | "text"
  | "continuation"
  | "name"
  | "from"
  | "stage"
  | "flag"
  | "argument"
  | "source"
  | "heredoc"
  | "unterminated"
  | "nested"
  | "expansion";

/** 通さない行。 */
export type LineProblem = {
  /** 行番号（1 始まり）。 */
  readonly line: number;
  readonly problem: Problem;
};

/** 命令 1 つを読んだ結果。 */
type Reading = {
  /** 命令の最後の行の位置（0 始まり）。heredoc の本文を含む。 */
  readonly end: number;
  readonly problems: readonly LineProblem[];
};

const COMMENT = /^[ \t]*#/;

const BLANK = /^[ \t]*$/;

const ESCAPE_DIRECTIVE = /^[ \t]*#\s*escape\s*=/i;

const SYNTAX_DIRECTIVE = /^[ \t]*#\s*syntax\s*=/i;

/** 宣言のほかの書き方か、次の行を宣言にする書き方の、1 行目の始まり。 */
const UNREADABLE_START = /^(?:\uFEFF|[ \t]*(?:\/\/|\{|#!))/;

/** タブと、印字できる ASCII のほかの文字。 */
const UNSUPPORTED_TEXT = /[^\t -~]/;

const CONTINUED = /\\[ \t]*$/;

/** 続きと読んでよい行末。空白の後の `\` で終わる。 */
const PLAIN_CONTINUATION = /[ \t]\\$/;

/** 参照を取るか、後ろの行を本文にする命令。`_` や `-` が続けば別の語。 */
const INSTRUCTION_LIKE = /^[ \t]*(?:FROM|COPY|ADD|RUN|ONBUILD)(?![\w-])/i;

const FROM_INSTRUCTION = /^[ \t]*FROM(?![\w-])/i;

const SOURCE_INSTRUCTION = /^[ \t]*(?:COPY|ADD|RUN)(?=[ \t])/i;

/** イメージを取る書き方が無い命令。 */
const OTHER_INSTRUCTION =
  /^[ \t]*(?:ARG|CMD|ENTRYPOINT|ENV|EXPOSE|HEALTHCHECK|LABEL|SHELL|STOPSIGNAL|USER|VOLUME|WORKDIR)[ \t]+[^ \t]/i;

/** `FROM` の直後に置ける、platform の指定。後ろの空白を含む。 */
const PLATFORM = /--platform=[\w./${}-]+[ \t]+/;

/** `FROM` が指すものに使える文字。通すかは {@link fromProblem} が決める。 */
const REFERENCE = /[\w./:@-]+/;

/** `FROM` の後ろに置ける、段の名前の宣言。前の空白を含まない。 */
const STAGE = /as[ \t]+[a-z][\w.-]*/;

const LINE_END = /\r?(?:\n|$)/;

/** 段の名前と取り違えない、tag のある参照。 */
const TAGGED = /^(?:[\w.-]+(?::\d+)?\/)*[\w.-]+:[\w.-]+(?:@sha256:[0-9a-f]{64})?$/i;

const STAGE_NAME = /[ \t]as[ \t]+(\S+)/i;

/** 中身を持たない土台。`FROM` だけが指せて、固定するものも無い。 */
const SCRATCH = "scratch";

/** 命令の直後に並ぶフラグ 1 つ。 */
const FLAG = /^[ \t]+(--[a-z][a-z-]*(?:=[\w./:@,=+${}*~-]+)?)(?=[ \t]|$)/;

const UNREAD_FLAG = /^[ \t]+--/;

/** 最初の引数の始まり。フラグか、フラグに読まれうるものを含まない。 */
const ARGUMENT = /^[ \t]+(?:[^\s\-#<"'\\]|<<)/;

const FROM_FLAG = /^--from=(.+)$/;

const MOUNT_FLAG = /^--mount=(.+)$/;

const FROM_OPTION = /^from=(.+)$/i;

const HEREDOC = "<<";

/**
 * 読める heredoc の開始。`-` が付けば、終わりの行の先頭のタブを外す。
 *
 * 前に引用符・`\`・`$` があると、`<<` が語の始まりだと言い切れないので一致しない。
 */
const HEREDOC_OPENING = /^[^"'\\$]*[ \t]<<(?:(-?)(\w+)|'(\w+)')(?:[ \t]|$)/;

/** `${名前}` のほかの展開。 */
const COMPLEX_EXPANSION = /\$\{(?![A-Za-z_]\w*\})/;

/**
 * Dockerfile の `FROM [--platform=...] <ref> [AS <stage>]` 行を捕まえるパターンを作る。
 *
 * @remarks
 * 固定の書き換えと、`FROM` を通すかの判定が共用します。片方だけが読める行を作らないためです。`m` を
 * 使わず `\n` だけを行の境にするのも、判定と揃えるためです。`m` は U+2028 や単独の CR も境に数えます。
 * 行末では、`\n` か入力の終わりの直前にある CR を 1 つだけ許します。
 *
 * @returns 接頭辞・参照・接尾辞の 3 群を持つ、`g` 付きのパターン
 */
export function dockerfileFromPattern(): RegExp {
  const prefix = String.raw`FROM[ \t]+(?:${PLATFORM.source})?`;
  const suffix = String.raw`(?:[ \t]+${STAGE.source})?[ \t]*`;

  return new RegExp(
    String.raw`(?<![^\n])(${prefix})(${REFERENCE.source})(${suffix})(?=${LINE_END.source})`,
    "gi",
  );
}

/**
 * Dockerfile の先頭の `# syntax=<ref>` を捕まえるパターンを作る。
 *
 * @remarks
 * 固定の書き換えと、宣言を通すかの判定が共用します。1 行目のほかには一致しません。
 *
 * @returns 接頭辞・参照・空の接尾辞の 3 群を持つ、`g` 付きのパターン
 */
export function dockerfileSyntaxPattern(): RegExp {
  return new RegExp(`^(# syntax=)(${REFERENCE.source})()(?=${LINE_END.source})`, "g");
}

/**
 * Dockerfile の行のうち、外部イメージの参照を見落としうるものを挙げる。
 *
 * @remarks
 * 1 件でもあれば、呼び出し元はその Dockerfile を失敗にします。後ろの行の読み方がずれても、結果は
 * 変わりません。
 *
 * 通すのは次の形だけです。
 *
 * - 読み手のイメージの宣言は、1 行目の `# syntax=<image>:<tag>` だけ。ほかの行の、宣言に見える
 *   コメントも落とす。1 行目は、`//`・`{`・`#!`・BOM で始めない
 * - コメントのほかは、タブと、印字できる ASCII だけ。行の続きは、空白の後の `\` で終わる形だけ
 * - `FROM` は、固定できる参照か `scratch` か前に宣言した段を、1 行で指す
 * - `COPY`・`ADD`・`RUN` は、フラグと最初の引数が 1 行目にある。`from` は前に宣言した段を指す
 * - heredoc は、`<<EOF`・`<<-EOF`・`<<'EOF'` のどれか 1 つを、1 行目に置く
 * - ほかの命令は、イメージを取る書き方が無いと分かっているもの
 *
 * 「ここに参照は無い」と決めているのは次の 7 か所です。増やすときは、読み違えても見落とさない理由を
 * 添えてください。
 *
 * 1. 宣言に見えないコメントと空行: 本文の外なら Docker も捨て、本文の中なら命令ではない
 * 2. 続きの行と heredoc の本文: 命令の名前で始まる行を落とす。名前を行の途中で分ける形も落ちている
 * 3. ほかの命令: イメージを取る書き方が無い
 * 4. 最初の引数より後ろ: Docker がフラグを読むのは、最初の引数の前まで
 * 5. `from` を持たないフラグ: 決めた文字だけなので、中に別のフラグは現れない
 * 6. `FROM scratch`: Docker の特別な名前
 * 7. 前に宣言した段: 通した `FROM` だけが段を足す。heredoc の開始に気付かず本文の `FROM` を数える
 *    ことは、読める形でない `<<` と続きを落とすことで防ぐ
 *
 * @param data - Dockerfile の内容
 * @returns 通さない行。1 行に 1 件で、行の順
 */
export function dockerfileProblems(data: string): LineProblem[] {
  const lines = data.split("\n").map((line) => line.replace(/\r$/, ""));
  const stages: string[] = [];
  const problems = lines.flatMap((line, index) =>
    at(index, directiveProblem(line, index) ?? textProblem(line)),
  );

  let next = 0;

  while (next < lines.length) {
    if (isSkipped(lineAt(lines, next))) {
      next += 1;
      continue;
    }

    const reading = readInstruction(lines, next, stages);

    problems.push(...reading.problems);
    next = reading.end + 1;
  }

  const first = new Map(problems.toReversed().map((problem) => [problem.line, problem]));

  return [...first.values()].sort((a, b) => a.line - b.line);
}

/**
 * 理由に行番号を付ける。
 *
 * @param index - 行の位置（0 始まり）
 * @param problem - 通さない理由。無ければ `null`
 * @returns 理由があれば 1 件、無ければ空
 */
function at(index: number, problem: Problem | null): LineProblem[] {
  return problem === null ? [] : [{ line: index + 1, problem }];
}

/**
 * 行を取り出す。
 *
 * @param lines - Dockerfile の全行
 * @param index - 行の位置（0 始まり）
 * @returns 行。範囲の外なら空文字
 */
function lineAt(lines: readonly string[], index: number): string {
  return lines.slice(index, index + 1).join("");
}

/**
 * 命令にならない行か。
 *
 * @param line - 行
 * @returns コメントか空行なら true
 */
function isSkipped(line: string): boolean {
  return COMMENT.test(line) || BLANK.test(line);
}

/**
 * 行が、読み方かイメージを変える宣言に見えるかを確かめる。
 *
 * @param line - 行
 * @param index - 行の位置（0 始まり）
 * @returns 通さない理由。無ければ `null`
 */
function directiveProblem(line: string, index: number): Problem | null {
  if (index === 0 && UNREADABLE_START.test(line)) return "syntax";
  if (ESCAPE_DIRECTIVE.test(line)) return "escape";
  if (!SYNTAX_DIRECTIVE.test(line)) return null;

  // 行の切り出しで外し切れない CR を、パターンが行末として許さないようにする。
  const isReadable = index === 0 && !UNSUPPORTED_TEXT.test(line);
  const [match] = isReadable ? line.matchAll(dockerfileSyntaxPattern()) : [];

  return match !== undefined && TAGGED.test(groupAt(match, 2)) ? null : "syntax";
}

/**
 * 置かれた場所に関わらず落とす書き方が、コメントでない行にあるかを見る。
 *
 * @param line - 行
 * @returns 通さない理由。無ければ `null`
 */
function textProblem(line: string): Problem | null {
  if (COMMENT.test(line)) return null;
  if (UNSUPPORTED_TEXT.test(line)) return "text";

  return CONTINUED.test(line) && !PLAIN_CONTINUATION.test(line) ? "continuation" : null;
}

/**
 * 命令 1 つを、続きの行か heredoc の本文まで読む。
 *
 * @param lines - Dockerfile の全行
 * @param start - 命令の始まる行の位置（0 始まり）
 * @param stages - 前に宣言した段。`FROM` を読むと足す
 * @returns 読んだ結果
 */
function readInstruction(lines: readonly string[], start: number, stages: string[]): Reading {
  const line = lineAt(lines, start);

  if (FROM_INSTRUCTION.test(line))
    return { end: start, problems: at(start, readFrom(line, stages)) };

  const isSource = SOURCE_INSTRUCTION.test(line);

  if (!isSource && !OTHER_INSTRUCTION.test(line))
    return { end: start, problems: at(start, "name") };

  const opensHeredoc = isSource && line.includes(HEREDOC);
  const rest = opensHeredoc ? readHeredoc(lines, start) : readContinuation(lines, start);
  const written = lines.slice(start, opensHeredoc ? start + 1 : rest.end + 1);
  // いま作っている段は、まだ指せない。
  const head = isSource ? sourceProblem(line, stages.slice(0, -1)) : otherProblem(line);

  return {
    end: rest.end,
    problems: [
      ...at(start, head),
      ...rest.problems,
      ...at(start, expansionProblem(written.filter((each) => !isSkipped(each)))),
    ],
  };
}

/**
 * `FROM` を確かめ、宣言された段を足す。
 *
 * @remarks
 * 段は、参照を確かめた後に足します。自分自身の名前を指す `FROM` は、外部のイメージを取るためです。
 * 通さない `FROM` の名前は足しません。段があることだけは、いま作っている段を見分けるために残します。
 *
 * @param line - `FROM` の行
 * @param stages - 前に宣言した段。名前の無いものは空文字
 * @returns 通さない理由。無ければ `null`
 */
function readFrom(line: string, stages: string[]): Problem | null {
  // 行の切り出しで外し切れない CR を、パターンが行末として許さないようにする。
  const match = UNSUPPORTED_TEXT.test(line) ? null : dockerfileFromPattern().exec(line);
  const [reference, suffix] = match === null ? ["", ""] : groupsAt(match, 2, 3);
  const stage = STAGE_NAME.exec(suffix)?.[1]?.toLowerCase() ?? "";
  const problem = fromProblem(reference, stage, stages);

  stages.push(problem === null ? stage : "");

  return problem;
}

/**
 * `FROM` の参照と段の名前を確かめる。
 *
 * @param reference - 参照。`FROM` を読めなければ空文字
 * @param stage - 宣言する段の名前。小文字。無ければ空文字
 * @param stages - 前に宣言した段
 * @returns 通さない理由。無ければ `null`
 */
function fromProblem(reference: string, stage: string, stages: readonly string[]): Problem | null {
  if (reference === "") return "from";

  const isKnown =
    TAGGED.test(reference) || reference === SCRATCH || stages.includes(reference.toLowerCase());

  if (!isKnown) return "from";

  return stage !== "" && [SCRATCH, ...stages].includes(stage) ? "stage" : null;
}

/**
 * イメージを取る書き方が無い命令の 1 行目を確かめる。
 *
 * @param line - 命令の 1 行目
 * @returns 通さない理由。無ければ `null`
 */
function otherProblem(line: string): Problem | null {
  return line.includes(HEREDOC) ? "heredoc" : null;
}

/**
 * `COPY`・`ADD`・`RUN` の 1 行目の、フラグと最初の引数を確かめる。
 *
 * @param line - 命令の 1 行目
 * @param stages - `from` が指してよい段
 * @returns 通さない理由。無ければ `null`
 */
function sourceProblem(line: string, stages: readonly string[]): Problem | null {
  let rest = line.replace(SOURCE_INSTRUCTION, "");
  const sources: string[] = [];

  for (let flag = FLAG.exec(rest); flag !== null; flag = FLAG.exec(rest)) {
    sources.push(...sourcesOf(groupAt(flag, 1)));
    rest = rest.slice(flag[0].length);
  }

  if (UNREAD_FLAG.test(rest)) return "flag";
  if (!ARGUMENT.test(rest)) return "argument";

  return sources.every((name) => stages.includes(name.toLowerCase())) ? null : "source";
}

/**
 * フラグ 1 つが名指す、取り込み元を取り出す。
 *
 * @param flag - フラグ
 * @returns 名指された先
 */
function sourcesOf(flag: string): string[] {
  const direct = FROM_FLAG.exec(flag)?.slice(1) ?? [];
  const mounted = (MOUNT_FLAG.exec(flag)?.slice(1) ?? [])
    .flatMap((options) => options.split(","))
    .flatMap((option) => FROM_OPTION.exec(option)?.slice(1) ?? []);

  return [...direct, ...mounted];
}

/**
 * 続きの行を、命令の終わりまで読む。
 *
 * @param lines - Dockerfile の全行
 * @param start - 命令の始まる行の位置（0 始まり）
 * @returns 読んだ結果。1 行目の問題は含まない
 */
function readContinuation(lines: readonly string[], start: number): Reading {
  if (!CONTINUED.test(lineAt(lines, start))) return { end: start, problems: [] };

  const problems: LineProblem[] = [];

  for (let index = start + 1; index < lines.length; index += 1) {
    const line = lineAt(lines, index);

    if (isSkipped(line)) continue;

    problems.push(...at(index, nestedProblem(line)));

    if (!CONTINUED.test(line)) return { end: index, problems };
  }

  return { end: lines.length, problems: [...problems, ...at(start, "continuation")] };
}

/**
 * 続きの行に、置けないものがあるかを見る。
 *
 * @param line - 続きの行
 * @returns 通さない理由。無ければ `null`
 */
function nestedProblem(line: string): Problem | null {
  if (INSTRUCTION_LIKE.test(line)) return "nested";

  return line.includes(HEREDOC) ? "heredoc" : null;
}

/**
 * heredoc を、終わりの行まで読む。
 *
 * @param lines - Dockerfile の全行
 * @param start - heredoc を開く行の位置（0 始まり）
 * @returns 読んだ結果。開始を読めなければ開く行だけを、終わりの行が無ければ残り全部を読んだことにする
 */
function readHeredoc(lines: readonly string[], start: number): Reading {
  const opening = heredocOpening(lineAt(lines, start));

  if (opening === null) return { end: start, problems: at(start, "heredoc") };

  const problems: LineProblem[] = [];

  for (let index = start + 1; index < lines.length; index += 1) {
    const line = lineAt(lines, index);

    if ((opening.indented ? line.replace(/^\t+/, "") : line) === opening.name) {
      return { end: index, problems };
    }

    problems.push(...at(index, INSTRUCTION_LIKE.test(line) ? "nested" : null));
  }

  return { end: lines.length, problems: at(start, "unterminated") };
}

/**
 * heredoc の開始を読む。
 *
 * @param line - heredoc を開く行
 * @returns 終わりの行の名前と、先頭のタブを外すか。読める形でなければ `null`
 */
function heredocOpening(line: string): { name: string; indented: boolean } | null {
  const match = HEREDOC_OPENING.exec(line);

  if (match === null || line.split(HEREDOC).length > 2 || CONTINUED.test(line)) return null;

  const [dash, bare, quoted] = groupsAt(match, 1, 2, 3);

  return { name: bare + quoted, indented: dash !== "" };
}

/**
 * 変数の展開で `<<` ができうる書き方かを見る。
 *
 * @param written - 命令の行。コメントと heredoc の本文を含まない
 * @returns 通さない理由。無ければ `null`
 */
function expansionProblem(written: readonly string[]): Problem | null {
  const text = written.join("\n");

  if (!text.includes("<")) return null;

  const isJoined = text.split(/\s+/).some((word) => word.includes("<") && word.includes("$"));

  return isJoined || COMPLEX_EXPANSION.test(text) ? "expansion" : null;
}
