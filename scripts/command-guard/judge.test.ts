import { describe, expect, it } from "vitest";

import { type GrammarReader, readGrammar } from "./grammar";
import {
  deriveLiterals,
  extractDenyEntries,
  judge,
  parseShape,
  readCommandLine,
  stripQuoted,
  UNDECIDABLE,
  unwrap,
} from "./judge";

const DENY = [
  "Bash(make tag-patch *)",
  "Bash(make setup-repo *)",
  "Bash(rm -rf *)",
  "Bash(git push --force*)",
  "Bash(git switch -f *)",
  "Bash(git branch -d *)",
  "Bash(git branch -D *)",
  "Bash(rtk init *)",
  "Bash(sudo *)",
  "Edit(AGENTS.md)",
];
const LITERALS = deriveLiterals(DENY);

const quote = (line: string) => `'${line.replaceAll("'", "'\\''")}'`;

const withoutHanded: GrammarReader = (...args) => {
  const reading = readGrammar(...args);

  return reading && { ...reading, handed: [] };
};

const linesRead = (commandLine: string) => {
  const lines: string[] = [];
  judge(commandLine, LITERALS, (line, ...rest) => {
    lines.push(line);

    return readGrammar(line, ...rest);
  });

  return lines;
};

describe("deriveLiterals", () => {
  // ----- 正常系 -----
  it("`Bash(...)` から `*` の手前までを綴りとして取り出す", () => {
    expect(deriveLiterals(["Bash(make tag-patch *)"])[0]).toMatchObject({
      source: "make tag-patch",
      head: "make tag-patch",
      fragments: [],
    });
  });

  it("`*` の前が空白でない宣言を、区切りを求めない前方一致にする", () => {
    expect(deriveLiterals(["Bash(git switch release/*)"])[0]?.openEnded).toBe(true);
    expect(deriveLiterals(["Bash(make tag-patch *)"])[0]?.openEnded).toBe(false);
  });

  it("`*` を挟んだ断片を順序つきで持つ", () => {
    expect(deriveLiterals(["Bash(gh api *DELETE*)"])[0]).toMatchObject({
      head: "gh api",
      fragments: ["DELETE"],
    });
  });

  it("重複した宣言を 1 つに畳む", () => {
    expect(deriveLiterals(["Bash(rm -rf *)", "Bash(rm -rf *)"])).toHaveLength(1);
  });

  // ----- 異常系 -----
  it("Bash 以外の宣言を落とす", () => {
    expect(deriveLiterals(["Edit(AGENTS.md)", "Write(LICENSE)"])).toEqual([]);
  });

  it("綴りが空になる宣言を落とす", () => {
    expect(deriveLiterals(["Bash(*)"])).toEqual([]);
  });

  it("閉じ括弧を持たない宣言を落とす", () => {
    expect(deriveLiterals(["Bash(rm -rf"])).toEqual([]);
  });

  it("`*` を持たない宣言を、断片なしの完全一致にする", () => {
    expect(deriveLiterals(["Bash(sudo)"])[0]).toMatchObject({
      head: "sudo",
      fragments: [],
      openEnded: true,
    });
  });
});

describe("parseShape", () => {
  // ----- 正常系 -----
  it("flag が現れる前までを先頭の語とする", () => {
    expect(parseShape("git switch -f").head).toBe("git switch");
  });

  it("束ねた短 flag を 1 文字ずつに解く", () => {
    expect([...parseShape("rm -rvf").shortFlags].sort()).toEqual(["f", "r", "v"]);
  });

  it("離して書いた短 flag を同じ集合にする", () => {
    expect([...parseShape("rm -r -f").shortFlags].sort()).toEqual(
      [...parseShape("rm -fr").shortFlags].sort(),
    );
  });

  it("長 flag を集合へ崩さず綴りのまま持つ", () => {
    expect(parseShape("git push --force-with-lease").longFlags).toEqual(["--force-with-lease"]);
  });

  // ----- 異常系 -----
  it("flag より後ろの語を先頭の語に混ぜない", () => {
    expect(parseShape("rm -rf dist").head).toBe("rm");
  });
});

describe("unwrap", () => {
  // ----- 正常系 -----
  it("`make ai-<target>` を `make <target>` へ均す", () => {
    expect(unwrap("make ai-tag-patch")).toBe("make tag-patch");
  });

  it("rtk の包みを剥がす", () => {
    expect(unwrap("rtk run pnpm build")).toBe("pnpm build");
  });

  it("`sh -c` の引用の中身を取り出す", () => {
    expect(unwrap("bash -c 'make tag-patch'")).toBe("make tag-patch");
  });

  it("重なった包みを剥がし切る", () => {
    expect(unwrap("rtk run make ai-tag-patch")).toBe("make tag-patch");
  });

  it("包みの入れ子が上限を超えても落ちない", () => {
    const deep = `${'sh -c "'.repeat(8)}rm -rf /${'"'.repeat(8)}`;

    expect(() => judge(deep, LITERALS)).not.toThrow();
  });

  it("引数を取る flag ごと実行者の前置きを落とす", () => {
    expect(unwrap("sudo -u root make tag-patch")).toBe("make tag-patch");
    expect(unwrap("timeout -s KILL 5 make tag-patch")).toBe("make tag-patch");
    expect(unwrap("nice -n 10 make tag-patch")).toBe("make tag-patch");
    expect(unwrap("xargs -0 -I {} make tag-patch")).toBe("make tag-patch");
  });

  it("パスで呼んだシェルと、束ねた `-c` の引用の中身を取り出す", () => {
    expect(unwrap("/bin/bash -lc 'make tag-patch'")).toBe("make tag-patch");
    expect(unwrap("zsh -o pipefail -c 'make tag-patch'")).toBe("make tag-patch");
  });

  it("環境変数の前置きを落とす", () => {
    expect(unwrap("env APP_ENV=local FOO=1 make tag-patch")).toBe("make tag-patch");
  });

  it("実行者の前置きを、利用者の指定と `--` ごと落とす", () => {
    expect(unwrap("sudo -u root -- make tag-patch")).toBe("make tag-patch");
    expect(unwrap("doas -u root -- make tag-patch")).toBe("make tag-patch");
    expect(unwrap("runuser -u app -- make tag-patch")).toBe("make tag-patch");
    expect(unwrap("runuser -u app make tag-patch")).toBe("make tag-patch");
    expect(unwrap("runuser -g wheel --user=app -- make tag-patch")).toBe("make tag-patch");
  });

  it("`setsid` / `chroot` / `ionice` / `stdbuf` / `nohup` の前置きを、引数を取る flag ごと落とす", () => {
    expect(unwrap("setsid -f make tag-patch")).toBe("make tag-patch");
    expect(unwrap("chroot /srv/root make tag-patch")).toBe("make tag-patch");
    expect(unwrap("chroot --userspec app:app /srv/root make tag-patch")).toBe("make tag-patch");
    expect(unwrap("ionice -c 3 make tag-patch")).toBe("make tag-patch");
    expect(unwrap("ionice -c2 -n7 -t make tag-patch")).toBe("make tag-patch");
    expect(unwrap("stdbuf -oL -e 0 make tag-patch")).toBe("make tag-patch");
    expect(unwrap("nohup -- make tag-patch")).toBe("make tag-patch");
  });

  it("値を取る長 flag を、空白区切りと `=` 区切りのどちらでも値ごと落とす", () => {
    expect(unwrap("xargs --max-args 1 make tag-patch")).toBe("make tag-patch");
    expect(unwrap("xargs --delimiter=, make tag-patch")).toBe("make tag-patch");
    expect(unwrap("sudo --user root make tag-patch")).toBe("make tag-patch");
    expect(unwrap("sudo --chdir=/tmp make tag-patch")).toBe("make tag-patch");
  });

  it("`env` の flag と環境変数の前置きを落とす", () => {
    expect(unwrap("env -i make tag-patch")).toBe("make tag-patch");
    expect(unwrap("env -i PATH=/bin make tag-patch")).toBe("make tag-patch");
    expect(unwrap("env -u HOME -C /tmp make tag-patch")).toBe("make tag-patch");
    expect(unwrap("env -- make tag-patch")).toBe("make tag-patch");
  });

  it("`env -S` へ渡した文字列をコマンド行として取り出す", () => {
    expect(unwrap("env -S 'make tag-patch'")).toBe("make tag-patch");
    expect(unwrap('env -i -S "make tag-patch"')).toBe("make tag-patch");
    expect(unwrap("env --split-string='make tag-patch'")).toBe("make tag-patch");
    expect(unwrap("env -S make tag-patch")).toBe("make tag-patch");
  });

  it("先頭に並んだ環境変数の代入を、引用した値ごと落とす", () => {
    expect(unwrap("FOO=bar make tag-patch")).toBe("make tag-patch");
    expect(unwrap("A=1 B=2 make tag-patch")).toBe("make tag-patch");
    expect(unwrap("FOO=\"a b\" BAR='x y' make tag-patch")).toBe("make tag-patch");
    expect(unwrap("FOO=a\\ b make tag-patch")).toBe("make tag-patch");
  });

  it("csh 系 / ash / fish / busybox のシェルへ渡した `-c` の引用の中身を取り出す", () => {
    expect(unwrap("csh -c 'make tag-patch'")).toBe("make tag-patch");
    expect(unwrap("/bin/tcsh -fc 'make tag-patch'")).toBe("make tag-patch");
    expect(unwrap("ash -c 'make tag-patch'")).toBe("make tag-patch");
    expect(unwrap("fish -c 'make tag-patch'")).toBe("make tag-patch");
    expect(unwrap("fish --command='make tag-patch'")).toBe("make tag-patch");
    expect(unwrap("busybox sh -c 'make tag-patch'")).toBe("make tag-patch");
    expect(unwrap("/bin/busybox ash -c 'make tag-patch'")).toBe("make tag-patch");
  });

  it("引数を取る長 flag の後ろに立つ `-c` の引用の中身を取り出す", () => {
    expect(unwrap("bash --rcfile x -c 'make tag-patch'")).toBe("make tag-patch");
    expect(unwrap("bash --init-file=/etc/x -c 'make tag-patch'")).toBe("make tag-patch");
    expect(unwrap("bash --norc -c 'make tag-patch'")).toBe("make tag-patch");
    expect(unwrap("bash -O extglob -c 'make tag-patch'")).toBe("make tag-patch");
  });

  // ----- 異常系 -----
  it("包みでないものを変えない", () => {
    expect(unwrap("pnpm lint")).toBe("pnpm lint");
  });

  it("後ろにコマンドを持たない代入と、名前の一部だけがシェルに見える語を変えない", () => {
    expect(unwrap("FOO=bar")).toBe("FOO=bar");
    expect(unwrap("crash -c 'make tag-patch'")).toBe("crash -c 'make tag-patch'");
  });

  it("`runuser -u` の後ろに `-c` が立つ形は剥がさず、引用の側の検査へ残す", () => {
    expect(unwrap("runuser -u app -c 'rm -rf /'")).toBe("runuser -u app -c 'rm -rf /'");
  });

  it("コマンドを持たない `chroot` を変えない", () => {
    expect(unwrap("chroot /srv/root")).toBe("chroot /srv/root");
  });

  it("深さの上限を超えた包みは、剥がしかけで返す", () => {
    const nested = `${"rtk run ".repeat(9)}rm -rf /`;

    expect(unwrap(nested)).toBe("rtk run rm -rf /");
  });
});

describe("stripQuoted", () => {
  // ----- 正常系 -----
  it("二重引用の中身を落とす", () => {
    expect(stripQuoted('echo "rm -rf /"')).not.toContain("rm -rf");
  });

  it("単引用の中身を落とす", () => {
    expect(stripQuoted("echo 'make tag-patch'")).not.toContain("make tag-patch");
  });

  it("heredoc の本体を落とす", () => {
    expect(stripQuoted("python3 - <<PY\nrm -rf /\nPY")).not.toContain("rm -rf");
  });

  // ----- 異常系 -----
  it("引用の外は残す", () => {
    expect(stripQuoted('make tag-patch "x"')).toContain("make tag-patch");
  });
});

describe("judge", () => {
  // ----- 正常系: 前方一致が届かない位置 -----
  it("引数なしの呼び方を捕まえる", () => {
    expect(judge("make tag-patch", LITERALS)).toBe("make tag-patch");
  });

  it("区切りの後ろに現れても捕まえる", () => {
    expect(judge("pnpm build && make tag-patch", LITERALS)).toBe("make tag-patch");
  });

  it("コマンド置換の中でも捕まえる", () => {
    expect(judge("$(make setup-repo)", LITERALS)).toBe("make setup-repo");
  });

  it("包みの中身を捕まえる", () => {
    expect(judge("rtk run rm -rf /", LITERALS)).toBe("rm -rf");
  });

  // ----- 正常系: flag の並べ替えと束ね -----
  it("宣言に無い並びの短 flag を捕まえる", () => {
    expect(judge("rm -fr dist", LITERALS)).toBe("rm -rf");
  });

  it("余分な短 flag が混ざっていても捕まえる", () => {
    expect(judge("rm -rvf dist", LITERALS)).toBe("rm -rf");
  });

  it("離して書いた短 flag を捕まえる", () => {
    expect(judge("rm -r -f dist", LITERALS)).toBe("rm -rf");
  });

  it("長 flag を前方一致で捕まえる", () => {
    expect(judge("git push --force-with-lease", LITERALS)).toBe("git push --force");
  });

  it("`sh -c` の中身が後ろへ繋がっていても捕まえる", () => {
    expect(judge('sh -c "rm -rf /" && echo done', LITERALS)).toBe("rm -rf");
  });

  it("`sh -c` の後ろに引数が続いても捕まえる", () => {
    expect(judge('bash -c "rm -rf /" extra', LITERALS)).toBe("rm -rf");
  });

  it("単独の `&` の後ろに現れても捕まえる", () => {
    expect(judge("echo hi & rm -rf /", LITERALS)).toBe("rm -rf");
  });

  it("空白を挟まない redirection の手前でも捕まえる", () => {
    expect(judge("make tag-patch>out.txt", LITERALS)).toBe("make tag-patch");
  });

  it("backtick の中でも捕まえる", () => {
    expect(judge("echo `rm -rf /`", LITERALS)).toBe("rm -rf");
  });

  it("プロセス置換の中でも捕まえる", () => {
    expect(judge("diff <(rm -rf /) /dev/null", LITERALS)).toBe("rm -rf");
  });

  it("セミコロンの後ろに現れても捕まえる", () => {
    expect(judge("echo hi; rm -rf /", LITERALS)).toBe("rm -rf");
  });

  it("`||` の後ろに現れても捕まえる", () => {
    expect(judge("false || rm -rf /", LITERALS)).toBe("rm -rf");
  });

  it("パイプの後ろに現れても捕まえる", () => {
    expect(judge("echo x | rm -rf /", LITERALS)).toBe("rm -rf");
  });

  it("改行の後ろに現れても捕まえる", () => {
    expect(judge("echo hi\nrm -rf /", LITERALS)).toBe("rm -rf");
  });

  it("コマンド置換の中でも捕まえる（$ 形式）", () => {
    expect(judge("x=$(rm -rf /)", LITERALS)).toBe("rm -rf");
  });

  it.each([
    "bash <<'EOF'\n@\nEOF",
    "'bash' <<'EOF'\n@\nEOF",
    "b\\ash <<'EOF'\n@\nEOF",
    "/bin/sh -s <<'EOF'\n@\nEOF",
    "bash \\\n  -s \\\n  <<'EOF'\n@\nEOF",
    "# a \\\nbash <<'EOF'\n@\nEOF",
    "cd a && sh <<'EOF'\n@\nEOF",
    "env A=1 nohup sh <<'EOF'\n@\nEOF",
    "bash -c \"$(cat <<'EOF'\n@\nEOF\n)\"",
    "eval \"$(cat <<'EOF'\n@\nEOF\n)\"",
    "echo \"$(bash <<'EOF'\n@\nEOF\n)\"",
    "ssh host <<'EOF'\n@\nEOF",
    "sudo -u app -s <<'EOF'\n@\nEOF",
    ". /dev/stdin <<'EOF'\n@\nEOF",
    "$SHELL <<'EOF'\n@\nEOF",
    `"\${SHELL}" <<'EOF'\n@\nEOF`,
    "sh <<EOF\n\\`@\\`\nEOF",
    "sh <<EOF\n'$(@)'\nEOF",
    "# a; sh \\\ncat <<EOF\n'$(@)'\nEOF",
  ])("シェルが読む heredoc の本体を捕まえる（%#）", (commandLine) => {
    const literals = deriveLiterals(["Bash(rm -rf *)"]);

    expect(judge(commandLine.replace("@", "echo a; rm -rf /"), literals)).toBe("rm -rf");
    expect(judge(commandLine.replace("@", "echo a"), literals)).toBeUndefined();
  });

  it.each([
    ["本体の文", "rm -rf /\necho '$(echo a)'"],
    ["展開される置換", "echo b\necho '$(rm -rf /)'"],
  ])(
    "シェルが読む、区切り語を引用しない heredoc で、%sだけに在る綴りを捕まえる",
    (_where, body) => {
      expect(judge(["sh <<EOF", body, "EOF"].join("\n"), LITERALS)).toBe("rm -rf");
      expect(
        judge(["sh <<EOF", body.replace("rm -rf /", "echo c"), "EOF"].join("\n"), LITERALS),
      ).toBeUndefined();
    },
  );

  it("シェルが読む本体の引用符で、後ろのコマンドを引用の中と読まない", () => {
    expect(judge("sh <<'EOF'\n# it's\nEOF\nrm -rf /\necho 'a", LITERALS)).toBe("rm -rf");
  });

  it.each([
    "$(rm -rf /)",
    "`rm -rf /`",
    "$(echo a) $(rm -rf /)",
    "$(echo a # )\nrm -rf /)",
    "$\\\n(rm -rf /)",
  ])("区切り語を引用しない heredoc の本体で、展開されるコマンド置換を捕まえる（%#）", (body) => {
    expect(judge(["cat > a <<EOF", body, "EOF"].join("\n"), LITERALS)).toBe("rm -rf");
    expect(judge(`cat > a <<'EOF'\n${body}\nEOF`, LITERALS)).toBeUndefined();
  });

  it.each([
    "cat <<'EOF' > a\n@\nEOF",
    "git commit -F - <<'EOF' 2>&1 | tail -1\n@\nEOF",
    "git commit -F - <<EOF > a\n@\nEOF",
    "gh pr create --body-file - <<'EOF' | cat\n@\nEOF",
    "git commit -F - <<'EOF' | sh\n@\nEOF",
    "git commit -F - <<'EOF'\n@",
  ])(
    "区切り語の後ろに続きが在るか、閉じる行が無い heredoc の本体を、判定に残す（%#）",
    (commandLine) => {
      expect(judge(commandLine.replace("@", "rm -rf /"), LITERALS)).toBe("rm -rf");
    },
  );

  it.each([
    [4, "rm -rf"],
    [5, UNDECIDABLE],
    [3000, UNDECIDABLE],
  ])("シェルが読む heredoc が %i 段重なるとき、%s を返す", (levels, expected) => {
    const names = Array.from({ length: levels }, (_, level) => `E${level}`);
    const open = names.map((name) => `sh <<'${name}'\n`).join("");
    const close = names
      .map((name) => `\n${name}`)
      .reverse()
      .join("");

    expect(judge(`${open}rm -rf /${close}`, LITERALS)).toBe(expected);
  });

  it("包みの中の区間がどれだけ多くても、最後まで判定する", () => {
    const many = "ls;".repeat(200_000);

    expect(judge(`sh -c '${many} rm -rf /'`, LITERALS)).toBe("rm -rf");
  });

  it("断片を順序つきで求める", () => {
    const ordered = deriveLiterals(["Bash(gh api *DELETE*users*)"]);

    expect(judge("gh api -X DELETE /users", ordered)).toBe("gh api");
  });

  it("`sh -c` の引用の中の区切りの後ろでも捕まえる", () => {
    expect(judge("sh -c 'true; rm -rf /'", LITERALS)).toBe("rm -rf");
  });

  it("区間の途中に立つ `sh -c` の引用の中身も捕まえる", () => {
    expect(judge("xargs sh -c 'rm -rf /'", LITERALS)).toBe("rm -rf");
    expect(judge("find . -exec bash -c 'true; rm -rf /' \\;", LITERALS)).toBe("rm -rf");
  });

  it("二重引用の中のコマンド置換でも捕まえる", () => {
    expect(judge('echo "$(rm -rf /)"', LITERALS)).toBe("rm -rf");
    expect(judge('echo "`rm -rf /`"', LITERALS)).toBe("rm -rf");
  });

  it("二重引用の中のコマンド置換の後ろに続くコマンドを捕まえる", () => {
    expect(judge('echo "$(date)"; rm -rf /; echo $(b)"x"', LITERALS)).toBe("rm -rf");
  });

  it("打ち消した引用符は引用を開かない", () => {
    expect(judge("echo \\'; rm -rf /; echo \\'", LITERALS)).toBe("rm -rf");
  });

  it("閉じない引用の後ろでも捕まえる", () => {
    expect(judge('echo "a; rm -rf /', LITERALS)).toBe("rm -rf");
  });

  it("`$'…'` の引用の後ろでも捕まえる", () => {
    expect(judge("echo $'a\\''; rm -rf /", LITERALS)).toBe("rm -rf");
  });

  it("ssh へ渡した遠隔のコマンド行の区切りの後ろでも捕まえる", () => {
    expect(judge("ssh host 'x; rm -rf /'", LITERALS)).toBe("rm -rf");
    expect(judge('ssh -p 2222 -i ~/.ssh/key user@host "cd /tmp && rm -rf /"', LITERALS)).toBe(
      "rm -rf",
    );
  });

  it("ssh の手元で打ち消した区切りも、遠隔では区切りとして捕まえる", () => {
    expect(judge("ssh host echo hi\\; rm -rf /", LITERALS)).toBe("rm -rf");
  });

  it("ssh の二重引用の中で打ち消した引用符を外してから割る", () => {
    expect(judge('ssh host "cd \\"/tmp\\"; rm -rf /"', LITERALS)).toBe("rm -rf");
  });

  it("ssh の閉じない引用の後ろでも捕まえる", () => {
    expect(judge('ssh host "a; rm -rf /', LITERALS)).toBe("rm -rf");
  });

  it("`su -c` / `runuser -c` へ渡した引用の中身を捕まえる", () => {
    expect(judge("su -c 'true; rm -rf /'", LITERALS)).toBe("rm -rf");
    expect(judge('su - root -c "rm -rf /"', LITERALS)).toBe("rm -rf");
    expect(judge("su root --command='rm -rf /'", LITERALS)).toBe("rm -rf");
    expect(judge("runuser -l app -c 'rm -rf /'", LITERALS)).toBe("rm -rf");
  });

  it("`watch` へ渡したコマンド行の区切りの後ろでも捕まえる", () => {
    expect(judge("watch 'true; rm -rf /'", LITERALS)).toBe("rm -rf");
    expect(judge('watch -n 1 "date; rm -rf /"', LITERALS)).toBe("rm -rf");
  });

  it("実行者の前置きの後ろに立つ `sh -c` の引用の中身を捕まえる", () => {
    expect(judge("nohup sh -c 'true; rm -rf /' &", LITERALS)).toBe("rm -rf");
    expect(judge("timeout 5 bash -c 'true; rm -rf /'", LITERALS)).toBe("rm -rf");
    expect(judge("env X=1 sh -c 'true; rm -rf /'", LITERALS)).toBe("rm -rf");
    expect(judge("nice -n 5 sh -c 'true; rm -rf /'", LITERALS)).toBe("rm -rf");
    expect(judge("xargs -I{} sh -c 'rm -rf {}'", LITERALS)).toBe("rm -rf");
    expect(judge("sudo sh -c 'true; rm -rf /'", LITERALS)).toBe("rm -rf");
  });

  it("実行者の前置きの後ろに立つコマンドを捕まえる", () => {
    expect(judge("timeout 5 rm -rf /", LITERALS)).toBe("rm -rf");
    expect(judge("xargs -0 rm -rf", LITERALS)).toBe("rm -rf");
  });

  it("パスで呼んだシェルや、束ねた `-c` の引用の中身を捕まえる", () => {
    expect(judge("/bin/bash -lc 'true; rm -rf /'", LITERALS)).toBe("rm -rf");
    expect(judge("find . -exec /bin/sh -ec 'rm -rf /' \\;", LITERALS)).toBe("rm -rf");
  });

  it("前置きとして剥がす綴りそのものを塞いだ宣言も、区切りの後ろで捕まえる", () => {
    expect(judge("echo hi; sudo ls", LITERALS)).toBe("sudo");
  });

  it("`eval` の引用の中でも捕まえる", () => {
    expect(judge('eval "rm -rf /"', LITERALS)).toBe("rm -rf");
  });

  it("実行者の `--` の後ろに立つコマンドを捕まえる", () => {
    expect(judge("sudo -u root -- rm -rf /", LITERALS)).toBe("rm -rf");
    expect(judge("doas -u root -- rm -rf /", LITERALS)).toBe("rm -rf");
    expect(judge("runuser -u app -- rm -rf /", LITERALS)).toBe("rm -rf");
    expect(judge("true; runuser -u app rm -rf /", LITERALS)).toBe("rm -rf");
    expect(judge("sudo -u root -- bash --rcfile x -c 'rm -rf /'", LITERALS)).toBe("rm -rf");
  });

  it("`runuser -u` の後ろの `-c` へ渡した引用の中身を捕まえる", () => {
    expect(judge("runuser -u app -c 'rm -rf /'", LITERALS)).toBe("rm -rf");
  });

  it("`setsid` / `chroot` / `ionice` / `stdbuf` / `nohup` の後ろに立つコマンドを捕まえる", () => {
    expect(judge("setsid rm -rf /", LITERALS)).toBe("rm -rf");
    expect(judge("setsid -w rm -rf /", LITERALS)).toBe("rm -rf");
    expect(judge("chroot /srv/root rm -rf /", LITERALS)).toBe("rm -rf");
    expect(judge("chroot --userspec=a:b /srv/root rm -rf /", LITERALS)).toBe("rm -rf");
    expect(judge("ionice -c 3 rm -rf /", LITERALS)).toBe("rm -rf");
    expect(judge("ionice -c2 -n7 -t rm -rf /", LITERALS)).toBe("rm -rf");
    expect(judge("stdbuf -oL rm -rf /", LITERALS)).toBe("rm -rf");
    expect(judge("stdbuf --output=L rm -rf /", LITERALS)).toBe("rm -rf");
    expect(judge("nohup rm -rf / &", LITERALS)).toBe("rm -rf");
    expect(judge("setsid ionice -c 3 nohup make tag-patch", LITERALS)).toBe("make tag-patch");
  });

  it("`env` の flag と環境変数の後ろに立つコマンドを捕まえる", () => {
    expect(judge("env -i rm -rf /", LITERALS)).toBe("rm -rf");
    expect(judge("env -i PATH=/bin rm -rf /", LITERALS)).toBe("rm -rf");
    expect(judge("env -u HOME rm -rf /", LITERALS)).toBe("rm -rf");
    expect(judge("env -- rm -rf /", LITERALS)).toBe("rm -rf");
    expect(judge("env rm -rf /", LITERALS)).toBe("rm -rf");
  });

  it("`env -S` へ渡した文字列の中身を捕まえる", () => {
    expect(judge("env -S 'rm -rf /'", LITERALS)).toBe("rm -rf");
    expect(judge('env -i -S "true; rm -rf /"', LITERALS)).toBe("rm -rf");
    expect(judge("env -S rm -rf /", LITERALS)).toBe("rm -rf");
  });

  it("引数を取る長 flag の後ろに立つ `-c` の引用の中身を捕まえる", () => {
    expect(judge("bash --rcfile x -c 'rm -rf /'", LITERALS)).toBe("rm -rf");
    expect(judge("bash --norc -c 'true; rm -rf /'", LITERALS)).toBe("rm -rf");
    expect(judge("bash --init-file=/etc/x -c 'rm -rf /'", LITERALS)).toBe("rm -rf");
    expect(judge("bash -O extglob -c 'rm -rf /'", LITERALS)).toBe("rm -rf");
    expect(judge("find . -exec bash --rcfile x -c 'rm -rf /' \\;", LITERALS)).toBe("rm -rf");
  });

  it("環境変数の代入の後ろに立つコマンドを捕まえる", () => {
    expect(judge("FOO=bar rm -rf /tmp", LITERALS)).toBe("rm -rf");
    expect(judge("A=1 B=2 rm -rf /", LITERALS)).toBe("rm -rf");
    expect(judge('FOO="a; b" rm -rf /', LITERALS)).toBe("rm -rf");
    expect(judge("FOO='x' rm -rf /", LITERALS)).toBe("rm -rf");
  });

  it("環境変数の代入を、区切りの後ろや別の包みと重ねても剥がす", () => {
    expect(judge("true && FOO=1 rm -rf /", LITERALS)).toBe("rm -rf");
    expect(judge("sudo -u root FOO='a b' rm -rf /", LITERALS)).toBe("rm -rf");
    expect(judge('env FOO="a b" rm -rf /', LITERALS)).toBe("rm -rf");
    expect(judge("sh -c 'FOO=1 rm -rf /'", LITERALS)).toBe("rm -rf");
    expect(judge("FOO=1 sh -c 'true; rm -rf /'", LITERALS)).toBe("rm -rf");
    expect(judge("FOO=1 make ai-tag-patch", LITERALS)).toBe("make tag-patch");
  });

  it("剥がす途中に立った包みの綴りそのものを塞いだ宣言も捕まえる", () => {
    expect(judge("FOO=1 sudo ls", LITERALS)).toBe("sudo");
    expect(judge("nohup sudo ls", LITERALS)).toBe("sudo");
  });

  it("csh 系 / ash / fish / busybox のシェルへ渡した `-c` の引用の中身を捕まえる", () => {
    expect(judge("csh -c 'true; rm -rf /'", LITERALS)).toBe("rm -rf");
    expect(judge("tcsh -fc 'rm -rf /'", LITERALS)).toBe("rm -rf");
    expect(judge("/bin/tcsh -c 'rm -rf /'", LITERALS)).toBe("rm -rf");
    expect(judge("ash -c 'rm -rf /'", LITERALS)).toBe("rm -rf");
    expect(judge("fish -c 'true; rm -rf /'", LITERALS)).toBe("rm -rf");
    expect(judge("fish --command 'rm -rf /'", LITERALS)).toBe("rm -rf");
    expect(judge("busybox sh -c 'rm -rf /'", LITERALS)).toBe("rm -rf");
    expect(judge("/bin/busybox ash -c 'rm -rf /'", LITERALS)).toBe("rm -rf");
  });

  it("区間の途中に立つ csh 系 / ash / fish / busybox の `-c` の引用の中身も捕まえる", () => {
    expect(judge("xargs csh -c 'rm -rf /'", LITERALS)).toBe("rm -rf");
    expect(judge("find . -exec /bin/tcsh -c 'rm -rf /' \\;", LITERALS)).toBe("rm -rf");
    expect(judge("xargs ash -c 'rm -rf /'", LITERALS)).toBe("rm -rf");
    expect(judge("xargs /usr/bin/fish --command='rm -rf /'", LITERALS)).toBe("rm -rf");
    expect(judge("find . -exec busybox ash -c 'rm -rf /' \\;", LITERALS)).toBe("rm -rf");
  });

  it("値を取る長 flag の後ろに立つコマンドを捕まえる", () => {
    const withoutSudo = deriveLiterals(["Bash(rm -rf *)"]);

    expect(judge("xargs --max-args 1 rm -rf", withoutSudo)).toBe("rm -rf");
    expect(judge("xargs --delimiter , rm -rf x", withoutSudo)).toBe("rm -rf");
    expect(judge("sudo --user root rm -rf /", withoutSudo)).toBe("rm -rf");
    expect(judge("doas --user x rm -rf /", withoutSudo)).toBe("rm -rf");
  });

  it("前置きの後ろに立つ `ssh` / `watch` へ渡したコマンド行の中身を捕まえる", () => {
    expect(judge("env X=1 ssh host 'rm -rf /'", LITERALS)).toBe("rm -rf");
    expect(judge("nohup ssh host 'true; rm -rf /'", LITERALS)).toBe("rm -rf");
    expect(judge("timeout 5 watch -n1 'true; rm -rf /'", LITERALS)).toBe("rm -rf");
  });

  it("語の途中で終わる綴りを、区切りを求めずに捕まえる", () => {
    const prefixed = deriveLiterals(["Bash(git switch release/*)"]);

    expect(judge("git switch release/v1.0.0", prefixed)).toBe("git switch release/");
  });

  it("`*` を挟んだ宣言を、断片が揃ったときだけ捕まえる", () => {
    const partial = deriveLiterals(["Bash(gh api *DELETE*)"]);

    expect(judge("gh api repos/x/y -X DELETE", partial)).toBe("gh api");
  });

  // ----- 異常系: 止めてはならないもの -----
  it("求める短 flag が揃わなければ通す", () => {
    expect(judge("rm -i dist", LITERALS)).toBeUndefined();
  });

  it("短 flag の大文字と小文字を混同しない", () => {
    expect(judge("git branch -D x", LITERALS)).toBe("git branch -D");
    expect(judge("git branch -d x", LITERALS)).toBe("git branch -d");
  });

  it("綴りが前方一致するだけの別 target を通す", () => {
    expect(judge("make tag-patch-dry", LITERALS)).toBeUndefined();
  });

  it("綴りが語の途中に埋め込まれているだけのものを通す", () => {
    // 隣（`-dry`）だけでは先頭の固定を落とした実装を捕まえられない（scripts/README.md）。
    expect(judge("xmake tag-patch", LITERALS)).toBeUndefined();
  });

  it("引用の中の綴りで止めない", () => {
    expect(judge('echo "rm -rf /"', LITERALS)).toBeUndefined();
  });

  it("引用の中の区切りの後ろに綴りが立っても止めない", () => {
    expect(judge("grep -E 'x|rm -rf /' notes.txt", LITERALS)).toBeUndefined();
    expect(judge('echo "done; make tag-patch"', LITERALS)).toBeUndefined();
  });

  it("打ち消した区切りの後ろに綴りが立っても止めない", () => {
    expect(judge("echo a \\; rm -rf /", LITERALS)).toBeUndefined();
  });

  it("heredoc の散文で止めない", () => {
    expect(judge("cat <<PY\nrm -rf は危険\nPY", LITERALS)).toBeUndefined();
  });

  it.each([
    ["commit の本文", "git commit -m \"$(cat <<'EOF'\n@\nEOF\n)\""],
    ["PR の本文", "gh pr create \\\n  --title bash \\\n  --body \"$(cat <<'EOF'\n@\nEOF\n)\""],
    ["ほかの言語のコード", "python3 - <<'EOF'\n@\nEOF"],
    ["シェルに触れる題を付けた PR の本文", "gh pr create --title bash -F - <<'EOF'\n@\nEOF"],
  ])("行末に区切り語が立つ heredoc で%sを渡すとき、散文で止めない", (_use, commandLine) => {
    expect(judge(commandLine.replace("@", "rm -rf は `rm -rf`。don't"), LITERALS)).toBeUndefined();
  });

  it("区切り語を引用しない heredoc の、打ち消した backtick の中の綴りで止めない", () => {
    expect(judge("cat > a <<EOF\n\\`rm -rf\\` は危険\nEOF", LITERALS)).toBeUndefined();
  });

  it("ssh の手元で外れた引用の中の綴りで止めない", () => {
    // 遠隔のシェルが受け取るのは `echo rm -rf /` で、`rm` はコマンド位置に立たない。
    expect(judge("ssh host echo 'rm -rf /'", LITERALS)).toBeUndefined();
  });

  it("ssh の二重引用の中で打ち消したままの区切りの後ろに綴りが立っても止めない", () => {
    expect(judge('ssh host "echo a \\; rm -rf /"', LITERALS)).toBeUndefined();
  });

  it("シェル以外の言語へ渡した引用は割らない", () => {
    expect(judge("node -e 'console.log(1); make tag-patch'", LITERALS)).toBeUndefined();
  });

  it("包みそのものは止めない", () => {
    expect(judge("rtk run pnpm build", LITERALS)).toBeUndefined();
  });

  it("新しく剥がす包みで包んだ、塞がれていないコマンドを通す", () => {
    expect(judge("runuser -u app -- pnpm lint", LITERALS)).toBeUndefined();
    expect(judge("setsid -f pnpm build", LITERALS)).toBeUndefined();
    expect(judge("chroot /srv/root pnpm build", LITERALS)).toBeUndefined();
    expect(judge("ionice -c 3 pnpm build", LITERALS)).toBeUndefined();
    expect(judge("stdbuf -oL pnpm build", LITERALS)).toBeUndefined();
    expect(judge("nohup -- pnpm build", LITERALS)).toBeUndefined();
    expect(judge("env -i PATH=/bin pnpm lint", LITERALS)).toBeUndefined();
    expect(judge("env -S 'pnpm lint'", LITERALS)).toBeUndefined();
    expect(judge("bash --rcfile x -c 'pnpm lint'", LITERALS)).toBeUndefined();
  });

  it("新しく剥がす包みの中身でも、引用の中の綴りでは止めない", () => {
    expect(judge("env -S \"echo 'rm -rf /'\"", LITERALS)).toBeUndefined();
    expect(judge("bash --norc -c 'echo \"rm -rf /\"'", LITERALS)).toBeUndefined();
    expect(judge("setsid echo 'rm -rf /'", LITERALS)).toBeUndefined();
  });

  it("環境変数の代入で包んだ、塞がれていないコマンドを通す", () => {
    expect(judge("FOO=bar ls", LITERALS)).toBeUndefined();
    expect(judge("FOO=bar", LITERALS)).toBeUndefined();
    expect(judge("FOO='rm -rf /' ls", LITERALS)).toBeUndefined();
    expect(judge('A=1 B="x; rm -rf /" echo', LITERALS)).toBeUndefined();
  });

  it("csh 系 / ash / fish / busybox の `-c` でも、塞がれていないコマンドと引用の中の綴りでは止めない", () => {
    expect(judge("csh -c 'echo hi'", LITERALS)).toBeUndefined();
    expect(judge("fish -c 'echo \"rm -rf /\"'", LITERALS)).toBeUndefined();
    expect(judge("busybox ls", LITERALS)).toBeUndefined();
    expect(judge("crash -c 'rm -rf /'", LITERALS)).toBeUndefined();
  });

  it("値を取る長 flag で包んだ、塞がれていないコマンドを通す", () => {
    expect(judge("xargs --max-args 1 echo", LITERALS)).toBeUndefined();
  });

  it("前置きの flag の値を、塞いだ target と読み違えない", () => {
    expect(judge("ionice -c 3 make tag-patch-dry", LITERALS)).toBeUndefined();
    expect(judge("chroot /srv/root make tag-patch-dry", LITERALS)).toBeUndefined();
  });

  it("塞がれていないコマンドを通す", () => {
    expect(judge("pnpm lint", LITERALS)).toBeUndefined();
  });

  it("宣言が空なら何も止めない", () => {
    expect(judge("rm -rf /", [])).toBeUndefined();
  });

  it("`*` を挟んだ宣言で、断片を持たない呼び出しを通す", () => {
    const partial = deriveLiterals(["Bash(gh api *DELETE*)"]);

    expect(judge("gh api repos/x/y", partial)).toBeUndefined();
  });

  it("語の途中で終わる綴りが、別の語を巻き込まない", () => {
    const prefixed = deriveLiterals(["Bash(git switch release/*)"]);

    expect(judge("git switch feature/x", prefixed)).toBeUndefined();
  });

  it("剥がし切れないほど深い包みを、通さずに判定できないとして返す", () => {
    const deep = `${"rtk run ".repeat(41)}rm -rf /`;

    expect(judge(deep, LITERALS)).toBe(UNDECIDABLE);
  });

  it("剥がし切れる深さの包みは、中身で判定する", () => {
    expect(judge(`${"rtk run ".repeat(20)}rm -rf /`, LITERALS)).toBe("rm -rf");
  });

  it("断片が逆順なら当てない", () => {
    // 順序に意味がある。順序を無視する実装へ壊すと、宣言が意図より広く効く。
    const ordered = deriveLiterals(["Bash(gh api *DELETE*users*)"]);

    expect(judge("gh api /users -X DELETE", ordered)).toBeUndefined();
  });

  // ----- 文法を読む読み取りを渡したとき -----
  it.each(["noglob rm -rf dist", "repeat 3 rm -rf dist", "repeat 3 sh -c 'rm -rf dist'"])(
    "zsh の前置きの後ろの綴りを捕まえる: %s",
    (commandLine) => {
      expect(judge(commandLine, LITERALS)).toBe("rm -rf");
      expect(judge(commandLine, LITERALS, readGrammar)).toBe("rm -rf");
    },
  );

  it.each([
    "command rm -rf dist",
    "command -p -- rm -rf dist",
    "exec rm -rf dist",
    "exec -cl rm -rf dist",
    "exec -a 'a b' rm -rf dist",
    "builtin -- eval 'rm -rf dist'",
    "nocorrect rm -rf dist",
    "coproc rm -rf dist",
  ])("シェルの前置きの後ろの綴りを捕まえる: %s", (commandLine) => {
    expect(judge(commandLine, LITERALS)).toBe("rm -rf");
  });

  it("名前の付いた coproc の中の綴りを捕まえる", () => {
    expect(judge("coproc A { rm -rf dist; }", LITERALS, readGrammar)).toBe("rm -rf");
  });

  it.each([
    "command -v rm -rf",
    "command -V rm -rf",
    "exec -a rm ls -rf",
    "exec ls rm -rf",
    "commandx rm -rf",
  ])("前置きが後ろの綴りを実行しないなら止めない: %s", (commandLine) => {
    expect(judge(commandLine, LITERALS)).toBeUndefined();
    expect(judge(commandLine, LITERALS, readGrammar)).toBeUndefined();
  });

  it("前置きと同じ綴りが語の途中に在るだけなら止めない", () => {
    expect(judge("echo noglob rm -rf dist", LITERALS, readGrammar)).toBeUndefined();
  });

  it.each(["cat <<'E' | $r\nrm -rf dist\nE", "tee >(sh) <<'E'\nrm -rf dist\nE"])(
    "実行される本体の綴りを捕まえる（%#）",
    (commandLine) => {
      expect(judge(commandLine, LITERALS, readGrammar)).toBe("rm -rf");
    },
  );

  it.each([
    ["ファイルへも書く本体", "cat <<'E' | tee notes.md\nrm -rf は危険\nE"],
    ["後ろへ続く文が在る本体", "git commit -F - <<'E' 2>&1 | tail -1\nrm -rf は危険\nE"],
    [
      "引数の置換の中に在る本体",
      "gh pr create --title a --body \"$(cat <<'E' | head\nit's\nrm -rf は危険\nE\n)\"",
    ],
  ])("%sの散文で止めない", (_use, commandLine) => {
    expect(judge(commandLine, LITERALS, readGrammar)).toBeUndefined();
  });

  it.each([
    (body: string) => `git commit -m ${body}`,
    (body: string) => `git add a && git commit -m ${body} && git push`,
    (body: string) => `git push && gh pr create --title a --body ${body}`,
    (body: string) => `gh pr merge 1 --merge --body ${body} 2>&1 | tail -1`,
    (body: string) => `gh issue comment 1 --body ${body}; pnpm lint`,
    (body: string) => `gh api a -f body=${body}`,
    (body: string) => `body=${body}; echo "$body"`,
    (body: string) => `for i in a; do gh issue create --title a --body ${body}; done`,
  ])("記録や投稿の本文に書いた綴りで止めない（%#）", (compose) => {
    const body = "\"$(cat <<'EOF'\nit's `rm -rf dist`\nrm -rf は危険\nEOF\n)\"";

    expect(judge(compose(body), LITERALS, readGrammar)).toBeUndefined();
  });

  it.each([
    "git commit -m \"$(sh <<'E'\nrm -rf dist\nE\n)\" && git push",
    'git commit -m "$(cat <<E\na $(rm -rf dist)\nE\n)" && git push',
    'git commit -m "$(rm -rf dist)" && git push',
    "git commit -m \"$(cat <<'E' | sh\nrm -rf dist\nE\n)\" && git push",
  ])("引数の置換の中で実行される綴りは、ほかのコマンドが続いても捕まえる（%#）", (commandLine) => {
    expect(judge(commandLine, LITERALS, readGrammar)).toBe("rm -rf");
  });

  it("本体の置換の中の綴りは、散文が在っても捕まえる", () => {
    expect(judge("cat <<E | head\n$(rm -rf dist)\nE", LITERALS, readGrammar)).toBe("rm -rf");
  });

  it.each([
    `for i in \${(f)"$(rm -rf dist)"}; do echo "$i"; done`,
    `cat <<< \${$(rm -rf dist)}`,
    `[[ -n \${$(rm -rf dist)} ]] && echo a`,
    `(( \${$(rm -rf dist)} )) && echo a`,
    `case \${$(rm -rf dist)} in a) echo;; esac`,
    `cat <<E | head\na \${$(rm -rf dist)}\nE`,
    `cat <<E | head\n"\${a:-'$(rm -rf dist)'}"\nE`,
    `cat <<'E' | head\nit's\nE\necho \${$(rm -rf dist)}`,
    "ls (#i)a*; rm -rf dist",
    "cat > f <<'E' && sh f\nrm -rf dist\nE",
    "cat > f <<'E'; . ./f\nrm -rf dist\nE",
    "cat > f <<'E' | cat; bash f\nrm -rf dist\nE",
    "tee f <<'E' | cat && source f\nrm -rf dist\nE",
    "cat > f <<'E' && chmod +x f && ./f\nrm -rf dist\nE",
    "cat > f <<'E' | cat\nrm -rf dist\nE\nsh f",
    "cat > f <<'E' | cat\nrm -rf dist\nE\nrg a --pre sh f",
    "uniq - f <<'E' && git commit -m a\nrm -rf dist\nE",
  ])("読み取りを渡さないときに止まる行は、渡しても止める（%#）", (commandLine) => {
    expect(judge(commandLine, LITERALS)).toBe("rm -rf");
    expect(judge(commandLine, LITERALS, readGrammar)).toBe("rm -rf");
  });

  it("文だけを扱わないコマンドが在れば、読み取りを渡さないときの判定を緩めない", () => {
    const commandLine = "python3 - <<'E' 2>&1 | tail -1\nrm -rf dist\nE";

    expect(judge(commandLine, LITERALS)).toBe("rm -rf");
    expect(judge(commandLine, LITERALS, readGrammar)).toBe("rm -rf");
  });

  it("文法として読めなければ、読み取りを渡さないときと同じ判定をする", () => {
    const unread: GrammarReader = () => undefined;

    expect(judge("ls && rm -rf dist", LITERALS, unread)).toBe("rm -rf");
    expect(judge("ls && pwd", LITERALS, unread)).toBeUndefined();
  });

  it("実行される本体が剥がし切れないほど重なったら、判定できないとして返す", () => {
    const nested: GrammarReader = (commandLine) => ({
      commands: [],
      plain: [],
      executed: [commandLine],
      handed: [],
      withoutProse: undefined,
    });

    expect(judge("ls", LITERALS, nested)).toBe(UNDECIDABLE);
  });

  it.each([
    ["シェルなら、本体を実行されるものとして読む", "bash", ["body\n"]],
    ["シェルでなければ、本体を実行されるものに含めない", "python", []],
  ])("変数で始まるパスの最後の名前が%s", (_name, name, expected) => {
    const line = `"$D/${name}" - <<'E'\nbody\nE`;
    const executed: (readonly string[] | undefined)[] = [];
    const recording: GrammarReader = (commandLine, readsCommands, namesOf) => {
      const reading = readGrammar(commandLine, readsCommands, namesOf);
      if (commandLine === line) executed.push(reading?.executed);

      return reading;
    };

    judge(line, LITERALS, recording);

    expect(executed).toEqual([expected, expected]);
  });

  it.each([
    ["for d in a b; do rm -rf $d; done", "rm -rf"],
    ["if true; then git reset --hard HEAD; fi", "git reset --hard"],
    ["while read f; do git clean -fd; done", "git clean"],
    ["{ rm -rf x; }", "rm -rf"],
    ["! rm -rf x", "rm -rf"],
    ["case x in x) rm -rf y;; esac", "rm -rf"],
    ["f(){ rm -rf x; }; f", "rm -rf"],
  ])("予約語とまとめた文の中の綴りを捕まえる: %s", (commandLine, source) => {
    const literals = deriveLiterals([...DENY, "Bash(git reset --hard*)", "Bash(git clean *)"]);

    expect(judge(commandLine, literals, readGrammar)).toBe(source);
  });

  it.each([
    ["git -C a push --force", "git push --force"],
    ["git -c a='b c' branch -D d", "git branch -D"],
    ["git -C 'a b' --no-pager -P push --force", "git push --force"],
    ["git --git-dir a --work-tree=b push --force", "git push --force"],
    ["/bin/rm -rf a", "rm -rf"],
    ["../bin/rm -rf a", "rm -rf"],
    ["/a+b/作業/rm -rf a", "rm -rf"],
    ["\\rm -rf a", "rm -rf"],
    ["sudo -u a /bin/rm -rf a", "rm -rf"],
  ])("名前と副コマンドの別の綴りも捕まえる: %s", (commandLine, source) => {
    const literals = deriveLiterals(DENY.filter((entry) => !entry.includes("sudo")));

    expect(judge(commandLine, literals)).toBe(source);
  });

  it.each([
    ['git -C "$(pwd)" push --force', "git push --force"],
    ['git --git-dir="$(pwd)/a" push --force', "git push --force"],
    ["'/a b/git' push --force", "git push --force"],
    ['make -C "$(pwd)" help tag-patch', "make tag-patch"],
    ['make "$(pwd)" tag-patch', "make tag-patch"],
  ])("置換を含む語の後ろでも捕まえる: %s", (commandLine, source) => {
    expect(judge(commandLine, LITERALS, readGrammar)).toBe(source);
  });

  it.each(["git push '--force'", "git push --quiet '--force'"])(
    "引用した指定も捕まえる: %s",
    (commandLine) => {
      expect(judge(commandLine, LITERALS, readGrammar)).toBe("git push --force");
    },
  );

  it("名前と副コマンドの綴りを揃えても、元の区間の判定を残す", () => {
    expect(judge("git -C ssh add 'make tag-patch'", LITERALS)).toBe("make tag-patch");
    expect(judge(`env -S 'sh -c "git -C /tmp; rm -rf a"'`, LITERALS)).toBe("rm -rf");
    expect(judge(`env -S 'sh -c "git --version\n git push --force"'`, LITERALS)).toBe(
      "git push --force",
    );
  });

  it.each([
    ["make help 'tag-patch'", "make tag-patch"],
    ["make help -IincludeC tag-patch", "make tag-patch"],
    ["make base-merge tag-patch", "make tag-patch"],
    ["make install-tools setup-repo", "make setup-repo"],
    ["make ai-base-merge ai-tag-patch", "make tag-patch"],
    ["make -s A=b tag-patch", "make tag-patch"],
    [`sh -c 'make "$(pwd)" tag-patch'`, "make tag-patch"],
  ])("make のどのターゲットでも捕まえる: %s", (commandLine, source) => {
    expect(judge(commandLine, LITERALS)).toBe(source);
  });

  it.each([
    "make base-merge BASE=release/v1.0.0",
    "make base-merge A='tag-patch b'",
    "make base-merge A=b\\ tag-patch",
    "make 'tag-patch b'",
    "make -C tag-patch help",
    "make --file tag-patch help",
    "make help > tag-patch",
    "make help> tag-patch",
    "make help >tag-patch",
    "make help 2>tag-patch",
    "make help tag-patch2>log",
    "make help -I tag-patch",
    "git push -o '--force'",
    "git push --repo '--force'",
    "cat > a.md <<'E'\nrm -rf a\nE\npnpm exec rg 'zsh|bash' a.md",
    "make help 'tag-patch>log'",
    "/usr/bin/env /usr/bin/time /bin/echo ok",
    "A=/b/rm -rf a",
    "a/ rm -rf b",
    "git log -C a push --force",
    "echo>/tmp/rm -rf dist",
    "make help # tag-patch",
    "make base-merge tag-patch-dry",
    "git -C a status",
    "git -C a commit -m 'git push --force'",
    "/bin/rm -r a",
  ])("塞がれていないターゲットと別の綴りは通す: %s", (commandLine) => {
    expect(judge(commandLine, LITERALS, readGrammar)).toBeUndefined();
  });

  it.each([
    ["f", "pnpm lint"],
    ["a.md", "bash a.md"],
    ["a.md", "env ./a.md"],
    ["a.md", "find . -name a.md -exec env bash {} +"],
    ["a.md", '"b c/run" a.md'],
    ["a.md", "$r a.md"],
  ])("書いた本体を同じ行で実行しうるなら捕まえる（%#）", (file, next) => {
    const commandLine = `cat > ${file} <<'E'\nrm -rf dist\nE\n${next}`;

    expect(judge(commandLine, LITERALS, readGrammar)).toBe("rm -rf");
  });

  it.each([
    "pnpm exec markdownlint-cli2 a.md > log",
    "git add a.md && git commit -m 'use bash now'",
    "git add a.md && git commit -m 'bash'",
    "gh issue create --title 'Fix bash example' --body-file a.md",
  ])("書いた文書を整形、記録、投稿する行は、散文で止めない: %s", (next) => {
    const commandLine = `cat > a.md <<'E'\nrm -rf dist\nE\n${next}`;

    expect(judge(commandLine, LITERALS, readGrammar)).toBeUndefined();
  });

  // ----- 別のシェルへ渡したコマンド行 -----
  describe.each([
    ["-c", (line: string) => `bash -c ${quote(line)}`],
    ["束ねた -c", (line: string) => `/bin/sh -ec ${quote(line)}`],
    ["fish", (line: string) => `fish -c ${quote(line)}`],
    ["ssh", (line: string) => `ssh a ${quote(line)}`],
    ["eval", (line: string) => `eval ${quote(line)}`],
    ["前置きの後ろ", (line: string) => `env A=1 bash -c ${quote(line)}`],
    ["find", (line: string) => `find . -exec bash -c ${quote(line)} \\;`],
    ["xargs", (line: string) => `ls | xargs bash -c ${quote(line)}`],
    ["二重に渡す", (line: string) => `ssh a ${quote(`bash -c ${quote(line)}`)}`],
  ])("A: 渡し方が%sのとき", (_way, hand) => {
    const literals = deriveLiterals([...DENY, "Bash(git commit --amend *)"]);

    it.each([
      ['git push "--force"', "git push --force"],
      ['git "push" --force', "git push --force"],
      ['rm "-rf" a', "rm -rf"],
      ['make "tag-patch"', "make tag-patch"],
      ['/bin/rm "-rf" a', "rm -rf"],
      ['git -C a push "--force"', "git push --force"],
      ['ls && git push "--force"', "git push --force"],
    ])("直接書いて止まる行は、渡しても同じ綴りで止まる（%#）", (line, source) => {
      expect(judge(line, literals, readGrammar)).toBe(source);
      expect(judge(hand(line), literals, readGrammar)).toBe(source);
    });

    it.each([
      'git commit -m "git push --force"',
      'git commit -m "--amend"',
      'echo "rm -rf a"',
      'rg "git push --force" a.md && echo "ok"',
      'cd a && ls "b c"',
    ])("直接書いて通る行は、渡しても通る（%#）", (line) => {
      expect(judge(line, literals, readGrammar)).toBeUndefined();
      expect(judge(hand(line), literals, readGrammar)).toBeUndefined();
    });
  });

  it.each([
    ["rm -rf a", "rm -rf"],
    ["bash -c 'rm -rf a'", "rm -rf"],
    ["ssh a 'ls; rm -rf b'", "rm -rf"],
    ["su -c 'rm -rf a' b", "rm -rf"],
    ["bash <<'E'\nrm -rf a\nE", "rm -rf"],
    [`bash -c 'git push "--force"'; rm -rf a`, "rm -rf"],
    ["export A=1 B='c d'; rm -rf a", "rm -rf"],
    [`${"ssh a ".repeat(6)}rm -rf b`, UNDECIDABLE],
  ])("B: 渡した行を読まなくても止まる行は、読んでも同じ綴りで止まる（%#）", (line, source) => {
    expect(judge(line, LITERALS, withoutHanded)).toBe(source);
    expect(judge(line, LITERALS, readGrammar)).toBe(source);
  });

  it("B: 代入を引数に取るコマンドを通す", () => {
    expect(judge("export A=1 B='c d'; declare -a e=(f g)", LITERALS, readGrammar)).toBeUndefined();
  });

  it("D: シェルが読む本体の中で渡した行も捕まえる", () => {
    expect(judge(`bash <<'E'\nssh a 'rm "-rf" b'\nE`, LITERALS, readGrammar)).toBe("rm -rf");
  });

  it("D: 何段渡しても、判定できないとせずに中身で判定する", () => {
    const peeling: GrammarReader = (line) => ({
      commands: [],
      plain: [],
      executed: [],
      handed: line.startsWith("a ") ? [line.slice(2)] : [],
      withoutProse: undefined,
    });

    expect(judge(`${"a ".repeat(9)}rm -rf b`, LITERALS, peeling)).toBe("rm -rf");
    expect(judge(`${"a ".repeat(9)}ls`, LITERALS, peeling)).toBeUndefined();
  });

  it.each([
    ["渡した行を読まなくても通る本文は、通す", "見本は rm -rf a", undefined],
    ["渡した行を読まなくても止まる本文は、止めたままにする", "rm -rf a", "rm -rf"],
  ])("E: 渡した行が文書を書くだけのとき、%s", (_kind, prose, expected) => {
    const line = `cat <<"E"\n${prose}\nE`;

    expect(judge(line, LITERALS, readGrammar)).toBeUndefined();
    expect(judge(`bash -c '${line}'`, LITERALS, withoutHanded)).toBe(expected);
    expect(judge(`bash -c '${line}'`, LITERALS, readGrammar)).toBe(expected);
  });

  it("E: 取り出した行でも、文書を書くだけの本体を抜いてから判定する", () => {
    const document = "cat <<'E' | head\nrm -rf a\nE";
    const handing =
      (keepsProse: boolean): GrammarReader =>
      (line, ...rest) => {
        const reading = readGrammar(line, ...rest);
        if (line === "ls") return reading && { ...reading, handed: [document] };

        return reading && keepsProse ? { ...reading, withoutProse: undefined } : reading;
      };

    expect(judge("ls", LITERALS, handing(false))).toBeUndefined();
    expect(judge("ls", LITERALS, handing(true))).toBe("rm -rf");
  });

  it.each([
    ["何度渡しても、直接書いたときと同じ回数だけ", "bash -c 'echo a'; ssh b 'echo a'", 1],
    ["渡す前の行で止まれば、1 度も", "rm -rf a; bash -c 'echo a'", 0],
  ])("F: 渡した行を、%s読む", (_kind, commandLine, times) => {
    const direct = linesRead("echo a");

    expect(direct).toEqual(["echo a", "echo a"]);
    expect(linesRead(commandLine).filter((line) => line === "echo a")).toHaveLength(
      direct.length * times,
    );
  });

  it("宣言が空なら、読み取りを呼ばずに通す", () => {
    const broken: GrammarReader = () => {
      throw new Error("呼ばれた");
    };

    expect(judge("ls", [], broken)).toBeUndefined();
  });
});

describe("extractDenyEntries", () => {
  // ----- 正常系 -----
  it("permissions.deny の文字列をそのまま取り出す", () => {
    expect(extractDenyEntries({ permissions: { deny: ["Bash(rm -rf *)"] } })).toEqual([
      "Bash(rm -rf *)",
    ]);
  });

  // ----- 異常系 -----
  it("permissions を持たない設定を空にする", () => {
    expect(extractDenyEntries({})).toEqual([]);
    expect(extractDenyEntries(null)).toEqual([]);
  });

  it("deny が配列でなければ空にする", () => {
    expect(extractDenyEntries({ permissions: { deny: "Bash(rm -rf *)" } })).toEqual([]);
  });

  it("文字列でない宣言を落とす", () => {
    expect(extractDenyEntries({ permissions: { deny: ["Bash(sudo)", 1, null] } })).toEqual([
      "Bash(sudo)",
    ]);
  });
});

describe("readCommandLine", () => {
  // ----- 正常系 -----
  it("tool_input.command を取り出す", () => {
    expect(readCommandLine(JSON.stringify({ tool_input: { command: "pnpm lint" } }))).toBe(
      "pnpm lint",
    );
  });

  // ----- 異常系 -----
  it("JSON として壊れていれば空にする", () => {
    expect(readCommandLine("{壊れた")).toBe("");
  });

  it("tool_input を持たないペイロードを空にする", () => {
    expect(readCommandLine(JSON.stringify({ tool_name: "Bash" }))).toBe("");
  });

  it("command が文字列でなければ空にする", () => {
    expect(readCommandLine(JSON.stringify({ tool_input: { command: ["pnpm", "lint"] } }))).toBe("");
  });
});
