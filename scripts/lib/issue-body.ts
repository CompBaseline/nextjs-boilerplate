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
   * 見た目が崩れるだけの記法は潰しません。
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

/** 他のスレッドを指す生のリンク。素で置くと、上流へ取り消せない逆参照が残る。 */
const THREAD_URL =
  /(?:https?:\/\/(?:www\.)?|(?<![\w./-])www\.)github\.com\/([\w.-]+\/[\w.-]+\/(?:issues|pull|discussions)\/\d+)/gi;

/**
 * 参照を探す単位になる、1 続きの語。URL か、参照を綴れる文字の並び。
 *
 * @remarks
 * 参照の前後に何が続くかを場合分けしないために、綴れる文字が続くかぎりを 1 語とします。
 */
const WORD = /((?:https?:\/\/|www\.)[!#-'*-;=?-Z\\^_a-~]+|(?:\\[!-_a-~]|[\w@./#-])+)/gi;

/** GitHub が自動でリンクする URL の始まり。 */
const URL_HEAD = /^(?:https?:\/\/|www\.)/i;

/** 後に続くバッククォートを取り込む末尾。別のコードスパンか、空白の無いまま続く URL。 */
const ABSORBING_TAIL = /`$|(?:https?:\/\/|www\.)\S*$/i;

/** mention か、他のスレッドを指す短縮形（`owner/repo#12`・`name#12`）を含む語。名前の無い `#12` は含まない。 */
const REFERENCE = /(?<![A-Za-z\d])@[A-Za-z\d]|\w\\*#\d|\/[\w.\\-]+#\d/;

/** 行の中で閉じるコードスパン。 */
const CODE_SPAN = /(?<!\\)((`+)(?!`).*?[^`]\2(?!`))/;

/** 参照を囲みの外へ出しうる記法。打ち消し済みの記号は、もう一度は打ち消さない。 */
const LOOSE_MARKUP = /\\[!-~]|`|~{3,}|[<&]/g;

/** 字下げの無いコードフェンスの始まり。 */
const FENCE_OPEN = /^(?:(`{3,})[^`]*|(~{3,}).*)$/;

/**
 * 他スレッドへの生のリンクを `redirect.github.com` へ寄せ、参照を含む語をコードスパンへ入れる。
 *
 * @remarks
 * `redirect.github.com` は `github.com` の subdomain で、同じ先へ 301 します。読み手には届き、
 * GitHub は autolink しないので逆参照が残りません。
 *
 * コードスパンが途切れないよう、`plain` は残りの文のバッククォートを打ち消して返します。
 *
 * @param text - このリポジトリが書いていない散文。コードスパンを含まない部分
 * @param plain - 参照を含まない部分の描き方
 * @returns 通知も逆参照も起こさない形
 */
export function drawReferences(text: string, plain: (part: string) => string): string {
  return text
    .replace(THREAD_URL, "https://redirect.github.com/$1")
    .split(WORD)
    .map((part, at) => (at % 2 === 1 && REFERENCE.test(part) ? `\`${part}\`` : plain(part)))
    .join("");
}

/**
 * 散文の 1 行を描く。
 *
 * @param line - コードフェンスの外の行
 * @returns 行の中だけでコードスパンが閉じ、参照がその外に残らない形
 */
function drawProseLine(line: string): string {
  const literal = (part: string) =>
    URL_HEAD.test(part)
      ? part
      : part.replace(LOOSE_MARKUP, (mark) =>
          mark.startsWith("\\") ? mark : mark.replace(/./g, "\\$&"),
        );

  let before = "";

  return line
    .split(CODE_SPAN)
    .filter((_, at) => at % 3 !== 2)
    .map((part, at) => {
      const drawn = at % 2 === 1 ? part : drawReferences(part, literal);
      const gap = drawn.startsWith("`") && ABSORBING_TAIL.test(before) ? " " : "";
      before = drawn;

      return `${gap}${drawn}`;
    })
    .join("");
}

/**
 * このリポジトリが書いていない散文から、公開の面で取り消せないものだけを外す。
 *
 * @remarks
 * mention と、`owner/repo#12` のような短縮形は、必ずコードスパンへ入れます。名前は読めるまま
 * 残ります。他スレッドへの生のリンクは `redirect.github.com` へ寄せます（{@link drawReferences}）。
 *
 * コードスパンとコードフェンスの外側を取り違えないよう、閉じていないものは閉じるか打ち消し、
 * HTML も文字として描かせます。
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

    const [, backticks, tildes] = FENCE_OPEN.exec(line) ?? [];
    fence = backticks ?? tildes ?? "";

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
