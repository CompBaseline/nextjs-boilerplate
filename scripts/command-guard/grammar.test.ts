import { describe, expect, it } from "vitest";

import { readGrammar } from "./grammar";

const isShell = (line: string) => /^(?:sh|\.|\$r)(?= |$)/.test(line);
const read = (commandLine: string) => readGrammar(commandLine, isShell);

describe("readGrammar", () => {
  // ----- 正常系: コマンド -----
  it("コマンドを、リダイレクトを除いた綴りで取り出す", () => {
    expect(read("A=1 cat a > b 2>&1; ls -l | wc")?.commands).toEqual(["A=1 cat a", "ls -l", "wc"]);
  });

  it("置換の中のコマンドも取り出す", () => {
    expect(read('echo "$(date)" `pwd` <(ls)')?.commands).toEqual([
      'echo "$(date)" `pwd` <(ls)',
      "date",
      "pwd",
      "ls",
    ]);
  });

  it("計算の中の置換と、重ねたバッククォートの中のコマンドも取り出す", () => {
    expect(read("echo $(( $(date) ))")?.commands).toEqual(["echo $(( $(date) ))", "date"]);
    expect(read("echo `echo \\`date\\``")?.commands).toContain("date");
  });

  it("引用しない本体の中の置換だけを、コマンドとして取り出す", () => {
    expect(read("cat <<E\nwords $(date) words\nE")?.commands).toEqual(["cat", "date"]);
  });

  it("行を継いだ綴りを、1 つのコマンドとして取り出す", () => {
    expect(read("cat \\\n  a")?.commands).toEqual(["cat a"]);
  });

  it("コマンドの無い代入とリダイレクトを読む", () => {
    expect(read("A=1")?.commands).toEqual(["A=1"]);
    expect(read("> a")?.commands).toEqual([]);
  });

  // ----- 正常系: 実行される本体 -----
  it.each([
    ["受け手がシェル", "sh <<'E'\nbody\nE"],
    ["管の先がシェル", "cat <<'E' | cat | sh\nbody\nE"],
    ["まとめた文の先がシェル", "{ cat <<'E'\nbody\nE\n} | sh"],
    ["まとめた文の中がシェル", "{ sh; } <<'E'\nbody\nE"],
    ["置換の先がシェル", "cat > >(sh) <<'E'\nbody\nE"],
    ["置換の中身を読むのがシェル", "sh < <(\ncat <<'E'\nbody\nE\n)"],
    ["引用した名前で出力の先をシェルへ移した", "\"exec\" > >(sh); cat <<'E'\nbody\nE"],
    ["前の文が出力の先をシェルへ移した", "exec > >(sh); cat <<'E'\nbody\nE"],
    ["出力の先がシェルの関数", "f() { cat; } > >(sh); f <<'E'\nbody\nE"],
  ])("%sなら、本体を実行されるものとして返す", (_receiver, commandLine) => {
    expect(read(commandLine)?.executed).toEqual(["body\n"]);
  });

  it("別の文の置換の先がシェルでも、本体を実行されるものに含めない", () => {
    expect(read("cat <<'E'\nbody\nE\necho a > >(sh)")?.executed).toEqual([]);
  });

  it("ヒアストリングの中身を、実行されるものとして返す", () => {
    expect(read("sh <<< 'body'")?.executed).toEqual(["body"]);
  });

  it("引用しない本体の打ち消しと継続を外して返す", () => {
    expect(read("sh <<E\na\\\nb \\$c \\d\nE")?.executed).toEqual(["ab $c \\d\n"]);
    expect(read("sh <<E\na\\\\\nb\nE")?.executed).toEqual(["a\\\nb\n"]);
  });

  it("行頭のタブを落とす区切り語なら、本体のタブを落として返す", () => {
    expect(read("sh <<-'E'\n\t\tbody\n\tE")?.executed).toEqual(["body\n"]);
  });

  // ----- 正常系: 本体を抜いた綴り -----
  it("文を扱うコマンドだけなら、引用した区切り語の本体だけを抜いて返す", () => {
    expect(read("cat <<'E' 2>&1 | head -5\nbody\nE\necho a")?.withoutProse).toBe(
      "cat   2>&1 | head -5\n \necho a",
    );
  });

  it("置換の中の本体も、続けて書いた本体も抜く", () => {
    expect(read("git commit -m \"$(cat <<'E'\nbody\nE\n)\"")?.withoutProse).toBe(
      'git commit -m "$(cat  \n \n)"',
    );
    expect(read("cat <<'E' - <<'F'\nbody\nE\nwords\nF")?.withoutProse).toBe("cat   -  \n \n ");
  });

  it.each([
    ["引用しない区切り語の本体", "cat <<E | head\nbody\nE"],
    ["引用しない区切り語と引用した区切り語の本体", "cat <<F <<'E'\nbody\nF\nwords\nE"],
    ["打ち消したバッククォートの中の本体", "echo `echo \\`cat <<'E'\nbody\nE\n\\``"],
    ["終わりの無い本体", "cat <<'E' | head\nbody"],
    ["シェルで読み方が変わる区切り語の本体", 'cat <<$"E" | head\nbody\nE'],
  ])("%sが在れば、どの本体も抜かない", (_body, commandLine) => {
    expect(read(commandLine)).toMatchObject({ withoutProse: undefined });
  });

  it.each([
    "git commit -F - <<'E' 2>&1 | tail -1\nbody\nE",
    "gh pr create -F - <<'E'\nbody\nE",
    `gh pr edit 1 -F - <<'E' && gh pr view "\${n}"\nbody\nE`,
    "cat > f <<'E'\nbody\nE",
    'cat <<"E" | head\nbody\nE',
    "cat <<'E F' | head\nbody\nE F",
    "cat <<\\E | head\nbody\nE",
  ])("本体を文として扱う行からは、本体を抜く: %s", (commandLine) => {
    expect(read(commandLine)?.withoutProse).not.toContain("body");
  });

  it.each([
    ["cat <<'E' | tee f\nbody\nE", "cat   | tee f\n "],
    ["tee -a f <<'E'\nbody\nE", "tee -a f  \n "],
  ])("引数のファイルへ書く行からは、本体だけを抜く: %s", (commandLine, expected) => {
    expect(read(commandLine)?.withoutProse).toBe(expected);
  });

  it.each([
    ["cat <<'E' | git commit -F -\nbody\nE", "cat   | git commit -F -\n "],
    ["git commit -q -F \"-\" <<'E'\nbody\nE", 'git commit -q -F "-"  \n '],
    ["git commit --file - <<'E' && git status\nbody\nE", "git commit --file -   && git status\n "],
    [
      "git add a && git commit --file=- <<'E' 2>&1 | tail -1\nbody\nE",
      "git add a && git commit --file=-   2>&1 | tail -1\n ",
    ],
  ])("本文を標準入力から読む記録からは、本体だけを抜く: %s", (commandLine, expected) => {
    expect(read(commandLine)?.withoutProse).toBe(expected);
  });

  it.each([
    ["python3", "python3 - <<'E'\nbody\nE"],
    ["node", "node - <<'E'\nbody\nE"],
    ["tsx", "tsx - <<'E'\nbody\nE"],
    ["シェル", "sh <<'E'\nbody\nE"],
    ["知らないコマンド", "cat <<'E' | unknown\nbody\nE"],
    ["名前が決まらないコマンド", "cat <<'E' | $r\nbody\nE"],
    ["名前の前半だけが同じコマンド", "catx <<'E'\nbody\nE"],
    ["検索", "rg a"],
    ["書式で動きが変わる出力", "printf '%s' a"],
    ["出力先を指定できる履歴の表示", "git log -1"],
    ["出力先を指定できる記録の表示", "git show"],
    ["移動", "cd a"],
    ["本体を直に付けた git", "git status <<'E'\nbody\nE"],
    ["管の先頭で本体を直に付けた git", "git status <<'E' | head -1\nbody\nE"],
    ["管の先の git", "cat <<'E' | git status\nbody\nE"],
    ["管の先の引数に在る git", "cat <<'E' | echo $(git status)\nbody\nE"],
    ["本文を標準入力から読まない記録", "git commit -m '-F -' <<'E'\nbody\nE"],
    ["本文の出所の指定が別の指定の値に在る記録", "git commit -m --file=- <<'E'\nbody\nE"],
    ["本文の出所の指定がパスの記録", "git commit -- --file=- <<'E'\nbody\nE"],
    ["本文をファイルから読む記録", "git commit --file f <<'E'\nbody\nE"],
    ["2 つ目の引数へ書くコマンド", "uniq - f"],
    ["波括弧の無い添字", "echo $a['b']"],
    ["印の付いた添字", "echo $+a['b']"],
    ["行を継いだ添字", "echo $a\\\n['b']"],
    ["代入の付いたコマンド", "A=1 cat a"],
    ["代入だけの文", "A=1; cat a"],
    ["関数の定義", "f() { cat a; }"],
    ["プロセス置換", "cat <(ls)"],
    ["繰り返し", "for i in a; do cat a; done"],
    ["条件", "[[ a ]] && cat a"],
    ["算術", "(( 1 )) && cat a"],
    ["算術の置換", "echo $((1))"],
    ["値を読み直す展開", `echo "\${x@P}"`],
    ["添字の付いた展開", `echo "\${x[1]}"`],
    ["ファイルへ書いてから記録する文", "cat > f <<'E'\nbody\nE\ngit commit -m a"],
    ["引数のファイルへ書いてから記録する文", "cat <<'E' | tee f\nbody\nE\ngit commit -m a"],
    ["引数のファイルへ書いた出力を渡す記録", "cat <<'E' | tee f | git commit -F -\nbody\nE"],
  ])("%sが在れば、本体を抜いた綴りを返さない", (_kind, commandLine) => {
    expect(read(commandLine)).toMatchObject({ withoutProse: undefined });
  });

  // ----- 異常系 -----
  it.each([
    "echo 'a",
    "echo $(ls",
    "if true; then",
    'for i (a b) print "$i"',
    "echo =(ls)",
    "if [[ -n a ]] { ls }",
    "foreach i (a b); ls; end",
    "{ ls } always { pwd }",
  ])("文法として読めない綴りなら undefined を返す: %s", (commandLine) => {
    expect(read(commandLine)).toBeUndefined();
  });

  it.each([
    ["ls &! pwd", ["ls", "pwd"]],
    ["ls *(.); pwd", ["ls *(.)", "pwd"]],
  ])("bash に無い綴りでも、後ろのコマンドを落とさない: %s", (commandLine, commands) => {
    expect(read(commandLine)?.commands).toEqual(commands);
  });
});
