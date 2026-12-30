#!/usr/bin/env node
// 塞いだコマンドが、宣言の前方一致では届かない位置に現れたときに止める入口。
//
// 判定は [judge.ts](judge.ts) が持つ。ここが担うのは標準入力の受け取りと終了コードだけである。
//
// **`tsx` を経由しない。** Bash の呼び出しごとに走るため。呼び出し側は `node scripts/command-guard` で
// 綴る（理由は [README](../README.md)）。
//
// **判定できないときは通す。** `node_modules` が無い・設定が読めない・ペイロードが壊れている、の
// いずれも「塞ぐ対象が分からない」であって「塞ぐ対象が無い」ではない。ここで止めると、環境が整う前の
// あらゆる Bash が止まる。前方一致の宣言は `permissions.deny` 側が引き続き効いているので、素通しには
// ならない。
import fs from "node:fs";
import path from "node:path";

import type { GrammarReader } from "./grammar.ts";
import {
  deriveLiterals,
  extractDenyEntries,
  judge,
  readCommandLine,
  UNDECIDABLE,
} from "./judge.ts";
import { settle } from "./limit.ts";

/** 1 回の判定に掛けてよい時間。普段は数ミリ秒で終わる。機械が混んでも、終わる判定は打ち切らない長さにする。 */
const LIMIT_MS = 2_000;

/** Claude Code がフックへ渡すリポジトリルート。直に呼ばれたときは cwd へ落ちる。 */
const PROJECT_DIR_ENV = "CLAUDE_PROJECT_DIR";

const SETTINGS = path.join(
  process.env[PROJECT_DIR_ENV] ?? process.cwd(),
  ".claude",
  "settings.json",
);

/**
 * 設定を読む。読めなければ空にして通す。形の絞り込みは [judge.ts](judge.ts) が持つ。
 *
 * @returns `permissions.deny` の宣言。読めなければ空
 */
function readDenyEntries(): readonly string[] {
  try {
    return extractDenyEntries(JSON.parse(fs.readFileSync(SETTINGS, "utf8")));
  } catch {
    return [];
  }
}

/**
 * 塞いだ綴りに当たった呼び出しを、理由を添えて止める。
 *
 * @param literal - 当たった綴り
 */
function refuse(literal: string): never {
  process.stderr.write(
    literal === UNDECIDABLE
      ? "このコマンド行は、塞いだ操作を含むかを判定できないため、ここで止めました。\n" +
          "短く分けて実行し直すか、必要なら利用者へ渡してください。\n"
      : `${literal} は permissions.deny が塞いでいる操作です。宣言の前方一致が届かない位置に現れたため、ここで止めました。\n` +
          "別のインタプリタや包みへ迂回させず、必要なら利用者へ渡してください。\n",
  );
  process.exit(2);
}

/**
 * 文法の読み取りを用意する。依存が入っていなければ、無しで判定する。
 *
 * @returns 文法の読み取り。読み込めなければ `undefined`
 */
async function loadReader(): Promise<GrammarReader | undefined> {
  try {
    return (await import("./grammar.ts")).readGrammar;
  } catch {
    return undefined;
  }
}

/**
 * コマンド行を、時間の上限の中で判定する。
 *
 * @param commandLine - コマンド行
 * @param read - 文法の読み取り
 * @returns 止める理由の綴り。通すなら `undefined`
 */
function decide(commandLine: string, read: GrammarReader | undefined): string | undefined {
  return settle<string | undefined>(
    LIMIT_MS,
    () => judge(commandLine, literals, read),
    UNDECIDABLE,
  );
}

const [, , mode, ...rest] = process.argv;
const literals = deriveLiterals(readDenyEntries());

if (mode === "--list") {
  for (const literal of literals) process.stdout.write(`${literal.source}\n`);
} else if (mode === "--hook") {
  const read = literals.length === 0 ? undefined : await loadReader();
  let raw = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (chunk) => {
    raw += chunk;
  });
  process.stdin.on("end", () => {
    const commandLine = readCommandLine(raw);
    if (!commandLine) process.exit(0);

    const hit = decide(commandLine, read);
    if (hit) refuse(hit);
    process.exit(0);
  });
} else if (rest.length > 0 || mode) {
  const hit = decide([mode, ...rest].join(" "), await loadReader());
  process.stdout.write(hit ? `拒否: ${hit}\n` : "通過\n");
  if (hit === UNDECIDABLE) process.exit(2);
  process.exit(hit ? 1 : 0);
} else {
  process.stderr.write(
    "使い方: node scripts/command-guard <command>... | --hook | --list\n" +
      "塞ぐ対象は .claude/settings.json の permissions.deny が持つ。ここは持たない。\n",
  );
  process.exit(2);
}
