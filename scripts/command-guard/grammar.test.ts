import { describe, expect, it } from "vitest";

import { readGrammar } from "./grammar";

const isShell = (line: string) => /^(?:sh|\.|\$r)(?= |$)/.test(line);
const namesOf = (line: string) =>
  line
    .split(" ")
    .filter((name) => name !== "env")
    .slice(0, 1);
const read = (commandLine: string) => readGrammar(commandLine, isShell, namesOf);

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

  it("引用符を外した語を、リダイレクトを除いて並べる", () => {
    expect(read("A=1 'cat' \"a\" 'b c' \"$(date)\" > d")?.plain).toEqual(["cat a _ _", "date"]);
    expect(read("A=1")?.plain).toEqual([]);
    expect(read("a -m '--b' --c=\"$(date)\"")?.plain).toEqual(["a -m _ --c=_", "date"]);
    expect(read("a -q '--b' c")?.plain).toEqual(["a -q --b c"]);
    expect(read("'/a b/c' d; $r e")?.plain).toEqual(["c d", "_ e"]);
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

  it.each([
    "cat > f <<'E'\nbody\nE\nunknown",
    "cat <<'E' | tee -a f\nbody\nE\nunknown",
    "cat <<'E' | unknown > f\nbody\nE",
    "{ cat <<'E'\nbody\nE\n} > f; unknown",
    "> f <<'E'\nbody\nE\nunknown",
    "exec > f; cat <<'E'\nbody\nE",
    "cat 1> f <<'E'\nbody\nE\nunknown",
    "cat 2> f 1>&2 <<'E'\nbody\nE\nunknown",
    "exec 3> f; cat >&3 <<'E'\nbody\nE",
    "cat > \"$n\" <<'E'\nbody\nE\nunknown",
    "cat > a.md > f <<'E'\nbody\nE\nunknown",
    "cat > a.toml <<'E'\nbody\nE\nunknown",
    "cat > a.md <<'E'\nbody\nE\nsh a.md",
    "cat > a.md <<'E'\nbody\nE\nunknown -exec sh {} +",
    "cat > a.md <<'E'\nbody\nE\nxargs unknown",
    "cat > a.md <<'E'\nbody\nE\npnpm run xargs 'a b'",
    "cat > a.md <<'E'\nbody\nE\nunknown -exec echo {} + -exec sh {} +",
    "cat > a.md <<'E'\nbody\nE\npnpm -s exec sh a.md",
    "cat > a.md <<'E'\nbody\nE\npnpm exec /b/xargs a.md",
    "cat > a.md <<'E'\nbody\nE\nunknown -exec ./a.md {} +",
    "cat > a.md <<'E'\nbody\nE\nunknown -exec '/b c/d' {} +",
    "cat > a.md <<'E'\nbody\nE\nnpm exec --yes -- sh a.md",
    "cat <<'E' | tee f | sh\nbody\nE",
    "exec 3> a.md; cat >&3 <<'E'\nbody\nE\nsh a.md",
    "exec 2> f; cat >&2 <<'E'\nbody\nE",
    "exec 3> f 4>&3; cat >&4 <<'E'\nbody\nE",
    "cat > a.md <<'E'\nbody\nE\nb/a.md",
    "cat > a.md <<'E'\nbody\nE\n$r",
    "cat > a.md <<'E'\nbody\nE\nenv ./a.md",
    "cat > a.md <<'E'\nbody\nE\n./node",
    "/bin/cat > f <<'E'\nbody\nE\nunknown",
    "cat > \"$(unknown)/f\" <<'E'\nbody\nE",
    "tee -- -f <<'E'\nbody\nE\nunknown",
    "f() { cat <<'E'\nbody\nE\n}; f > g",
    "while read -r l; do echo \"$l\"; done > f <<'E'\nbody\nE",
    "while read -r l; do echo \"$l\" >> f; done <<'E'\nbody\nE",
    "echo \"$(cat <<'E'\nbody\nE\n)\" > f; unknown",
  ])("ファイルへ書く本体を、同じ行のコマンドが実行しうるなら返す（%#）", (commandLine) => {
    expect(read(commandLine)?.executed).toEqual(["body\n"]);
  });

  it.each([
    ["書くだけの行", "cat > f <<'E'\nbody\nE\nls"],
    ["ファイルへ書かない本体", "cat <<'E'\nbody\nE\nunknown > f"],
    ["出力を捨てる本体", "cat <<'E' | tee /dev/null\nbody\nE\nunknown"],
    ["文書へ書く本体", "cat > a.md <<'E'\nbody\nE\nunknown a.md"],
    ["引用した名前の文書へ書く本体", "cat > \"a b.md\" <<'E'\nbody\nE\nunknown"],
    ["シェル以外の言語のファイルへ書く本体", "cat > a.py <<'E'\nbody\nE\n/usr/bin/python3 a.py"],
    [
      "依存のコマンドで調べるファイルへ書く本体",
      "cat > a.ts <<'E'\nbody\nE\nnode_modules/.bin/biome check a.ts",
    ],
    ["指定だけを付けて出力を捨てる本体", "tee -a /dev/null <<'E'\nbody\nE\nunknown"],
    ["指定を付けて文書へ書く本体", "tee -a a.md <<'E'\nbody\nE\nunknown"],
    ["誤りの出力だけをファイルへ書く本体", "cat 2> f <<'E'\nbody\nE\nunknown"],
    ["文書を開いた記述子へ書く本体", "exec 3> a.md 2> f; cat >&3 <<'E'\nbody\nE\nunknown"],
    [
      "実行の指定と同じ語を値に取る行の、文書へ書く本体",
      "cat > a.md <<'E'\nbody\nE\nunknown -m run sh",
    ],
    [
      "実行の指定と同じ語を検索する行の、文書へ書く本体",
      "cat > a.md <<'E'\nbody\nE\nrg 'run' b/a.md",
    ],
    ["使わない記述子でファイルを開く行の本体", "exec 3> f; cat <<'E'\nbody\nE\nsh a"],
    [
      "検索の型にシェルの名前と区切りが在る行の、文書へ書く本体",
      "cat > a.md <<'E'\nbody\nE\npnpm exec rg 'zsh|bash' a.md",
    ],
    ["出力を閉じた本体", "cat >&- <<'E'\nbody\nE\nunknown"],
    ["シェルの名前を検索する行の、文書へ書く本体", "cat > a.md <<'E'\nbody\nE\nunknown bash a.md"],
    ["書いていない記述子へ出力を移す本体", "cat >&2 {n}> /dev/null <<'E'\nbody\nE\nunknown"],
    ["コマンドを伴う exec が出力を書く行の本体", "cat <<'E'\nbody\nE\nexec unknown > f"],
    [
      "題名がシェルの名前だけの記録をする行の、文書へ書く本体",
      "cat > a.md <<'E'\nbody\nE\ngit commit -m bash",
    ],
    [
      "別のコマンドの出力をファイルへ書く行の、文書へ書く本体",
      "cat > a.md <<'E'\nbody\nE\npnpm exec unknown a.md | tee f",
    ],
    [
      "引用した語の中にシェルの名前が在る行の、文書へ書く本体",
      "cat > a.md <<'E'\nbody\nE\nunknown -m 'use bash now'",
    ],
    ["置換を受け取るコマンドが出力を書く本体", "unknown -m \"$(cat <<'E'\nbody\nE\n)\" > f"],
    ["文を扱う一覧に無いコマンドが受け取る本体", "python3 - > f <<'E'\nbody\nE"],
  ])("%sは、実行されるものに含めない", (_kind, commandLine) => {
    expect(read(commandLine)?.executed).toEqual([]);
  });

  it.each(
    "md mdx txt ts tsx cts ctsx mts mtsx js jsx cjs cjsx mjs mjsx py go rs rb php java kt swift cs c cc cpp h hh hpp sql css scss html svg diff patch jq".split(
      " ",
    ),
  )("シェル以外の拡張子 %s のファイルへ書く本体は、実行されるものに含めない", (extension) => {
    expect(read(`cat > a.${extension} <<'E'\nbody\nE\nunknown`)?.executed).toEqual([]);
  });

  it.each([
    "a.sh",
    "a.bash",
    "a.zsh",
    "a.fish",
    "a.json",
    "a.yaml",
    "a.toml",
    "a.mdy",
    "a.xmd",
    "a.MD",
    "md",
    "a.md.sh",
    "a.md/b",
  ])("シェルが読みうるファイル %s へ書く本体は、実行されうるものとして返す", (name) => {
    expect(read(`cat > ${name} <<'E'\nbody\nE\nunknown`)?.executed).toEqual(["body\n"]);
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

  // ----- 正常系: 別のシェルへ渡したコマンド行 -----
  it.each([
    ["bash -c 'a b' c", ["a b"]],
    ["/bin/sh -ec a", ["a"]],
    ["bash -c -e a", ["a"]],
    ["bash -c -- -a", ["-a"]],
    ["bash -c - -a", ["-a"]],
    ["bash -o pipefail -c a", ["a"]],
    ["bash -oc pipefail a", ["a"]],
    ["bash +O extglob --rcfile b --norc -c a", ["a"]],
    ["zsh -opipefail -c a", ["a"]],
    ["zsh --emulate sh -c a", ["a", "a"]],
    ["zsh -Rc a", ["a"]],
    ["mksh -opipefail -c a", ["a"]],
    ["bash --init-file b -c a", ["a"]],
    ["bash -c a; ssh b a", ["a", "a"]],
    ["export A=b C='d e'; bash -c a", ["a"]],
    ["ksh -R b -c a", ["a"]],
    ["fish -c a -C'b c' --command=d --init-command e f", ["a", "b c", "d", "e"]],
    ["ssh -p 22 -vl b host 'a b' \"c\"", ["a b c"]],
    ["ssh host -t -p22 a b", ["a b"]],
    ["ssh -- host -t a", ["-t a"]],
    ["eval a 'b c'", ["a b c"]],
    ["eval -- a", ["a"]],
    ["env A=1 nohup bash -c a", ["a"]],
    ["busybox sh -c a", ["a"]],
    ["find . -exec bash -c 'a b' \\;", ["a b"]],
    ["xargs -n 1 bash -c 'a b'", ["a b"]],
    ['"$D/bash" -c a', ["a"]],
    ['echo "$(bash -c a)"; if true; then eval b; fi', ["a", "b"]],
    ['bash -c "a $(b) \\"c\\""', ['a $(b) "c"']],
  ])("C: 別のシェルへ渡したコマンド行を、引用を外して返す（%#）", (commandLine, expected) => {
    expect(read(commandLine)?.handed).toEqual(expected);
  });

  it.each(["sh", "bash", "dash", "ash", "hush", "csh", "tcsh", "zsh", "ksh", "mksh", "fish"])(
    "C: %s の -c へ渡したコマンド行を返す",
    (shell) => {
      expect(read(`${shell} -c 'a b' c`)?.handed).toEqual(["a b"]);
    },
  );

  it.each([
    ["-d", "-o", "-p", "-f"],
    ["--debug", "--debug-output", "--profile", "--profile-startup", "--features"],
  ])("C: fish の指定の値を、コマンド行と読まない（%#）", (...options) => {
    expect(options.map((option) => read(`fish ${option} b -c a`)?.handed)).toEqual(
      options.map(() => ["a"]),
    );
  });

  it("C: ssh の指定の値を、ホストと読まない", () => {
    const flags = [..."BDEFIJLOPQRSWbceilmopw"];

    expect(flags.map((flag) => read(`ssh -${flag} b host a`)?.handed)).toEqual(
      flags.map(() => ["a"]),
    );
  });

  it.each([
    "A=1",
    "export A=1 B='c d'",
    "export A=/b/eval c",
    "env A=/b/eval c",
    "bash",
    "bash -c",
    "bash -c ''",
    "bash -c '' a",
    "bash +c a",
    "bash - -c a",
    "bash a.sh -c b",
    "zsh -oc a",
    "fish -c",
    "fish a -c b",
    "ssh host",
    "ssh -o 'a b' host",
    "eval",
    "eval ''",
    "echo 'bash -c a'",
  ])("C: コマンド行を渡さない行では、何も返さない（%#）", (commandLine) => {
    expect(read(commandLine)?.handed).toEqual([]);
  });
});
