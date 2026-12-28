/**
 * 検査が落ちたときに立てる issue の本文。
 *
 * @remarks
 * 落ちた検査は、PR の外で落ちれば issue になります（`.github/workflows/README.md`）。本文の形は
 * どの検査でも同じで、**証拠 → 実行の URL → 次にやることの案内**の順に並べます。
 *
 * **描き方を呼ぶ側に選ばせません。** 証拠がこのリポジトリの書いたものか、道具が吐いたものかで
 * 描き方が変わり、判断を各ワークフローが持つと、道具の出力を markdown として描かせる面が
 * 1 つ混ざったことに誰も気付けません。ここが受け取るのは**出どころ**で、描き方はここが
 * 決めます。
 */

/** 本文へ載せる証拠。 */
export type IssueEvidence =
  /**
   * 道具が吐いたもの。表明の文言・違反の一覧・ログの末尾など。
   *
   * @remarks
   * 4 文字の字下げで描きます。markdown は字下げをコードブロックとして描くのでフェンスが要らず、
   * このリポジトリが書いていない文字列が記法として読まれることもありません。
   */
  | { readonly kind: "tool-output"; readonly text: string }
  /**
   * このリポジトリが組んだもの。画面ごとの表など。
   *
   * @remarks
   * そのまま描きます。表であることや見出しであることに意味があるので、字下げして殺しません。
   *
   * **道具の文言が素のまま入っていないことは、ここが機械で確かめます**（{@link assertFenced}）。
   * 呼ぶ側の申告に委ねると、フェンスの掛け忘れは型検査にも lint にも現れず、`--kind authored` を
   * 選んだ面が 1 つ増えた日に黙って素通りします。囲めない値を渡すなら `tool-output` です。
   */
  | { readonly kind: "authored"; readonly text: string }
  /**
   * モデルが書いた散文。読解の節、統合が立てた関心など。
   *
   * @remarks
   * **散文のまま描きます。**字下げで殺すと、後段がこの本文を節として読み戻せなくなり
   * （週次は公開済みの issue から `## <節>` を拾い直す）、`#12` のような参照も死にます。
   * 道具の出力と違って、この散文は**読まれること自体が用途**です。
   *
   * 代わりに、公開の面で**取り消せないもの**だけを潰します —— mention と、他スレッドを指す
   * リンクと短縮形です。どれも上流へ通知や逆参照を残し、本文を後から直しても取り消せません。
   * 効かせる記法は {@link drawModelProse} が決めます。
   */
  | { readonly kind: "model-prose"; readonly text: string };

/** {@link composeIssueBody} が受け取るもの。 */
export type IssueBodyInput = {
  /** 証拠の前に置く 1 行。表そのものが語る面では省きます。 */
  readonly heading?: string;
  /** 何が起きたかを示すもの。 */
  readonly evidence: IssueEvidence;
  /** 落ちた実行の URL。実行を指さない面では省きます。 */
  readonly runUrl?: string;
  /** 次にやることの案内。 */
  readonly note: string;
};

/** 道具の出力へ掛ける字下げ。 */
const TOOL_OUTPUT_INDENT = "    ";

/** GitHub を指す URL の頭。`//` か `www.` が前に付くものだけを指す。 */
const GITHUB_ORIGIN = String.raw`(?:(?:https?:|(?<![a-z\d/:]))//(?:www\.)?|(?<![\w./-])www\.)github\.com`;
/** 他のスレッドを指す生のリンク。素で置くと、上流へ取り消せない逆参照が残る。 */
const THREAD_URL = new RegExp(
  String.raw`${GITHUB_ORIGIN}/([\w.-]+/[\w.-]+/(?:issues|pull|discussions)/\d+)`,
  "gi",
);

/** URL を綴る文字。文字参照の始まりになる `&` は含めない。 */
const URL_CHAR = String.raw`(?:[\w!#$%'*+,./:;=?@~{}|^-]|&(?!#?\w+;))`;
/** URL の中の括弧。対のときだけ含め、丸括弧は 2 段まで認める。 */
const URL_PARENS = String.raw`\((?:${URL_CHAR}|\(${URL_CHAR}*\))*\)|\[${URL_CHAR}*\]`;
/** 文の区切りになる記号では終わらない URL。 */
const URL_SOURCE = String.raw`(?:https?:\/\/|www\.)(?:${URL_CHAR}|${URL_PARENS})*(?:[A-Za-z\d#$%+/=@{}^-]|&(?!#?\w+;)|${URL_PARENS})`;

/** 1 つの URL だけの文字列。山括弧で囲んだ形も含む。 */
const URL_ONLY = new RegExp(`^(?:<(${URL_SOURCE})>|(${URL_SOURCE}))$`, "i");

/**
 * 参照を探す単位になる、1 続きの語。URL か、参照を綴れる文字の並び。
 *
 * @remarks
 * 参照の前後に何が続くかを場合分けしないために、綴れる文字が続くかぎりを 1 語とします。
 * 英数字に続かない URL だけは、別の語にします。
 */
const WORD = new RegExp(
  String.raw`(<${URL_SOURCE}>|${URL_SOURCE}|(?:(?!(?<![A-Za-z\d])${URL_SOURCE})(?:\\[!-_a-~]|[\w@./#-]))+)`,
  "gi",
);

/** mention か、他のスレッドを指す短縮形（`owner/repo#12`・`name#12`）を含む語。名前の無い `#12` は含まない。 */
const REFERENCE = /(?<![A-Za-z\d])@[A-Za-z\d]|[A-Za-z\d][\\_]*#\d|\/[\w.\\-]+#\d/;

/** 行の中を左から読む単位。打ち消した記号、バッククォートの連なり、残りの文字。 */
const INLINE = /\\[!-~]|`+|[^\\`]+|\\/y;

/** 行の頭に重ねて置ける記法。字下げ、引用、箇条書き。 */
const BLOCK_PREFIX = /^[ \t]*(?:(?:>|(?:[-*+]|\d{1,9}[.)])[ \t])[ \t]*)*/;

/** 行の頭の記法の後に置けるチェック欄。 */
const TASK_BOX = /^\[[ xX]\][ \t]+/;

/** 残すと決めた記法のほかに、記法として読まれうる記号。`\*` と `\_` と `\\` は打ち消し済みとして読む。 */
const UNKEPT_MARKUP = /\\[\\*_]|[\\`<[\]|~$&]|:(?=\/\/|$)|(?<=www)\./gi;

/** 文字として書いた、行の頭の記号。 */
const WRITTEN_PREFIX = /^(?:\\[#>+]|\d{1,9}\\[.)])/;

/** 字下げの無いコードフェンスの始まりになりうる、行の頭の連なり。 */
const FENCE_RUN = /^(?:`{3,}|~{3,})/;

/**
 * 描いた部分をつなぐ。
 *
 * @remarks
 * 隣り合うコードスパンは、囲みが 1 つにつながると別の対になるので、空白で離します。
 *
 * @param parts - 描いた部分。コードスパンは、それだけで 1 つの部分にする
 * @returns つないだ文
 */
function joinDrawn(parts: readonly string[]): string {
  return parts
    .filter((part) => part !== "")
    .map((part, at, all) =>
      part.startsWith("`") && all[at - 1]?.startsWith("`") ? ` ${part}` : part,
    )
    .join("");
}

/**
 * 参照を含む語をコードスパンへ入れ、残りを渡された描き方で描く。
 *
 * @param text - コードスパンを含まない散文
 * @param plain - 参照を含まない部分の描き方
 * @returns 描いた部分。つなぐのは {@link joinDrawn}
 */
function drawReferenceParts(text: string, plain: (part: string) => string): string[] {
  return text
    .replace(THREAD_URL, "https://redirect.github.com/$1")
    .split(WORD)
    .map((part, at) => (at % 2 === 1 && REFERENCE.test(part) ? `\`${part}\`` : plain(part)));
}

/**
 * 他スレッドへの生のリンクを `redirect.github.com` へ寄せ、参照を含む語をコードスパンへ入れる。
 *
 * @remarks
 * `redirect.github.com` は `github.com` の subdomain で、同じ先へ 301 します。読み手には届き、
 * GitHub は autolink しないので逆参照が残りません。
 *
 * コードスパンが途切れないよう、`plain` は残りの文の記法を打ち消して返します。
 *
 * @param text - このリポジトリが書いていない散文。コードスパンを含まない部分
 * @param plain - 参照を含まない部分の描き方。URL は 1 つずつ渡す
 * @returns 通知も逆参照も起こさない形
 */
export function drawReferences(text: string, plain: (part: string) => string): string {
  return joinDrawn(drawReferenceParts(text, plain));
}

/**
 * 参照を含まない部分を、強調と URL だけが効く形で描く。
 *
 * @remarks
 * URL は山括弧で囲みます。どこまでが URL かを、後に続く文字に左右されずに決めるためです。
 *
 * @param part - 参照もコードスパンも含まない部分
 * @returns 描いた文
 */
function drawKeptInline(part: string): string {
  const [, bracketed, bare] = URL_ONLY.exec(part) ?? [];
  const url = bracketed ?? bare;
  if (url !== undefined) {
    const target = /^www/i.test(url) ? `https://${url}` : url;

    return `<${target}>`;
  }

  return part.replace(UNKEPT_MARKUP, (mark) => (/^\\./.test(mark) ? mark : `\\${mark}`));
}

/**
 * 行の中を、コードスパンと、それ以外とに分ける。
 *
 * @remarks
 * コードスパンは、同じ長さのバッククォートの連なりで閉じます。連なりの位置を先に数えておき、行を
 * 1 度だけ読みます。閉じる相手を連なりごとに行の終わりまで探すと、行が長いほど遅くなるためです。
 *
 * @param inline - 行の頭の記法を除いた行
 * @returns 左からの並び。対の無いバッククォートは、コードスパンの外に入る
 */
function splitCodeSpans(inline: string): { readonly text: string; readonly code: boolean }[] {
  const closings = new Map<number, number[]>();
  for (const { 0: run, index } of [...inline.matchAll(/`+/g)].reverse()) {
    const same = closings.get(run.length);
    if (same === undefined) closings.set(run.length, [index]);
    else same.push(index);
  }

  const pieces: { text: string; code: boolean }[] = [];
  for (let found = INLINE.exec(inline); found !== null; found = INLINE.exec(inline)) {
    const [token] = found;
    const after = INLINE.lastIndex;
    const same = token.startsWith("`") ? (closings.get(token.length) ?? []) : [];
    while ((same.at(-1) ?? after) < after) same.pop();

    const closing = same.at(-1);
    const end = closing === undefined ? after : closing + token.length;
    pieces.push({ text: inline.slice(found.index, end), code: closing !== undefined });
    INLINE.lastIndex = end;
  }

  return pieces;
}

/**
 * 散文の 1 行を描く。
 *
 * @param line - コードフェンスの外の行
 * @returns 残すと決めた記法だけが効き、参照がコードスパンの外に残らない形
 */
function drawProseLine(line: string): string {
  const inline = line.replace(BLOCK_PREFIX, "").replace(TASK_BOX, "");
  const prefix = line.slice(0, line.length - inline.length);
  const parts: string[] = [];
  let prose = "";
  const flush = () => {
    const written = prose.replace(/\\([!-/:-@[-`{-~])/g, (pair, mark: string) =>
      /[\\*_]/.test(mark) ? pair : mark,
    );
    for (const part of drawReferenceParts(written, drawKeptInline)) parts.push(part);
    prose = "";
  };

  for (const { text, code } of splitCodeSpans(inline)) {
    if (!code) {
      prose += text;
      continue;
    }
    flush();
    parts.push(text);
  }
  flush();

  // 下線の見出し、表の区切り、文字として書いた行の頭の記号を、記法にさせない。
  const leading = WRITTEN_PREFIX.test(inline) ? /^\d{0,9}(?=[#>+.)])/ : /^(?=[-=])/;

  return prefix + joinDrawn(parts).replace(leading, "$&\\");
}

/**
 * 行が始めるコードフェンスの連なり。
 *
 * @param line - コードフェンスの外の行
 * @returns 連なり。始めない行なら空
 */
function openingFence(line: string): string {
  const run = FENCE_RUN.exec(line)?.[0] ?? "";

  // バッククォートで始めるフェンスは、同じ行の後ろにバッククォートを置けない。
  return run.startsWith("`") && line.includes("`", run.length) ? "" : run;
}

/**
 * このリポジトリが書いていない散文から、公開の面で取り消せないものだけを外す。
 *
 * @remarks
 * mention と、`owner/repo#12` のような短縮形は、必ずコードスパンへ入れます。名前は読めるまま
 * 残ります。他スレッドへの生のリンクは `redirect.github.com` へ寄せます（{@link drawReferences}）。
 *
 * 効かせる記法は、見出し、箇条書き、引用、強調、1 行の中のコード、字下げの無いコードフェンス、
 * そのまま書いた URL だけです。ほかは文字として見せ、どこがコードの中かを、GitHub の読み方と
 * 同じに決めます。
 *
 * **同じリポジトリを指す `#12` は触りません。**それは読み手に辿らせるための参照で、
 * このリポジトリの中に閉じています。
 *
 * @param text - このリポジトリが書いていない散文
 * @returns 公開の面へ載せてよい形
 */
export function drawModelProse(text: string): string {
  let fence = "";
  const lines = text.split(/\r\n?|\n/).map((line) => {
    if (fence !== "") {
      const closing = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line)?.[1];
      if (closing?.startsWith(fence)) fence = "";

      return line;
    }

    fence = openingFence(line);

    return fence === "" ? drawProseLine(line) : line;
  });

  return [...lines, ...(fence === "" ? [] : [fence])].join("\n");
}

/**
 * 道具が吐いた文字列を、行の中に置ける 1 つのコードスパンにする。
 *
 * @remarks
 * 箇条書きや見出しの 1 行へ道具の文言を埋める面のための口です。コードスパンの中は記法として
 * 読まれないので、mention の通知も偽の見出し・偽のリンクも起きません。改行と空白の連なりは
 * 1 つの空白へ潰します —— 残すと行から溢れ、次の項目や見出しに見えます。フェンスは中身の最も長い
 * バッククォートの連なりより 1 つ長く取ります。固定長だと中身のバッククォートでスパンが閉じます。
 *
 * @param text - このリポジトリが書いていない文字列
 * @returns コードスパン。空なら `(空)` を囲んだもの
 */
export function drawToolOutputInline(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim() || "(空)";
  const longest = Math.max(0, ...[...flat.matchAll(/`+/g)].map((run) => run[0].length));
  const fence = "`".repeat(longest + 1);
  const pad = flat.startsWith("`") || flat.endsWith("`") ? " " : "";

  return `${fence}${pad}${flat}${pad}${fence}`;
}

/**
 * `authored` が本当に安全な形かを確かめる。
 *
 * @remarks
 * 見るのは**閉じ損なったフェンスが無いか**の 1 点です。開いたフェンスが閉じられないまま終わると、
 * そこから先は道具の文言が生の markdown として描かれます。ここが弾けば、`authored` は
 * 「呼ぶ側がそう言った」ではなく「この口を通った」という意味になります。
 *
 * @param text - `authored` として渡された本文
 * @throws 閉じていないコードフェンスがあるとき
 */
function assertFenced(text: string): void {
  let open: string | undefined;

  for (const line of text.split("\n")) {
    const fence = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence === undefined) continue;

    if (open === undefined) {
      open = fence;
      continue;
    }

    // CommonMark: 閉じられるのは、同じ記号で開いたものと同じ長さ以上のフェンスだけ。
    // 数の偶奇だけを見ると、`````` で開いて ``` が 2 本並んだだけの壊れた本文も通る。
    if (fence.startsWith(open.charAt(0)) && fence.length >= open.length) open = undefined;
  }

  if (open !== undefined) {
    throw new Error(
      "authored の本文に閉じていないコードフェンスがあります。道具の文言は中身より長いフェンスで囲むか、tool-output で渡してください。",
    );
  }
}

/**
 * 出どころごとの描き方。呼ぶ側は出どころを渡すだけで、選び方はここが持つ。
 *
 * @param evidence - 本文へ載せる証拠
 * @returns 出どころに応じて描いた markdown
 * @throws `authored` に閉じていないコードフェンスがあるとき（{@link assertFenced}）
 */
function drawEvidence(evidence: IssueEvidence): string {
  switch (evidence.kind) {
    case "tool-output":
      return evidence.text
        .split("\n")
        .map((line) => `${TOOL_OUTPUT_INDENT}${line}`)
        .join("\n");
    case "model-prose":
      return drawModelProse(evidence.text);
    default:
      assertFenced(evidence.text);
      return evidence.text;
  }
}

/**
 * issue の本文を組み立てる。
 *
 * @param input - 見出し・証拠・実行の URL・案内
 * @returns markdown の本文
 */
export function composeIssueBody(input: IssueBodyInput): string {
  const blocks: string[] = [];

  if (input.heading !== undefined) {
    blocks.push(input.heading);
  }

  blocks.push(drawEvidence(input.evidence));

  if (input.runUrl !== undefined) {
    blocks.push(`実行: ${input.runUrl}`);
  }

  blocks.push(input.note);

  return `${blocks.join("\n\n")}\n`;
}
