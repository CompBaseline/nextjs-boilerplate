// 宣言を SSOT にした bullfrog の書き換え。apply と check は同じ判定関数を
// 共用し、「検査は通るのに適用結果が違う」乖離が構造的に起きないようにする（actions-pin と同形）。
// ここが持つのは workflow の走査と step の差し替えで、step に書く入力は bullfrog-step.ts が持つ。
import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import { basename, extname, join } from "node:path";
import { listWorkflowFiles } from "../lib/workflow-files.js";
import { policyBlock, type StepPolicy } from "./bullfrog-step.js";
import { allowedIps, type Declaration, domainsFor, isAudited, sudoFor } from "./declaration.js";
import { readStepJobs } from "./step-jobs.js";

const FILE_MODE = 0o644;

/** 走査する範囲。bullfrog が立つのは job の冒頭だけなので composite action は含まない。 */
export const WORKFLOW_DIR = ".github/workflows";

const BULLFROG = /^(\s*)uses: bullfrogsec\/bullfrog@/;

const MENTION = "bullfrogsec/bullfrog";

const COMMENT = /^\s*#/;

const JOBS = /^jobs:\s*(#.*)?$/;

const JOB = /^ {2}([A-Za-z0-9_-]+):\s*(#.*)?$/;

/** job のキーが立つ深さにある行。 */
const JOB_LEVEL = /^ {2}[^\s#]/;

const STEPS = /^ {4}steps:\s*(#.*)?$/;

export type RewriteResult = {
  readonly out: string;
  /** 想定した形をしていなかった行番号（1 始まり）。 */
  readonly malformed: number[];
  /** bullfrog の step を持っていた job の名前。 */
  readonly jobs: string[];
  /** `steps:` を持つのに bullfrog の step を持たない job の名前。 */
  readonly missing: string[];
  /** `steps:` を持つと読めた job の名前。 */
  readonly read: string[];
  /** 方針を書き込めた bullfrog の行番号（1 始まり）。 */
  readonly guardLines: number[];
};

/**
 * 1 ファイルの bullfrog を宣言どおりに書き換える。
 *
 * @param data - workflow ファイルの中身
 * @param policyOf - job の名前から、その step に書く方針を返す
 * @returns 書き換えた中身、書き換えられなかった行、bullfrog の step を持つ job と持たない job、読めた job、bullfrog の行
 *
 * @remarks
 * 想定する形は次の 3 行で始まる step です。**この形から外れていたら書き換えず、行番号を
 * 返します** —— 部分的に合う塊へ機械的に当てると、別の step を巻き込みかねません。
 * `bullfrogsec/bullfrog` を含むのに `uses:` で始まらない行（`- uses:` と 1 行に詰めた形など）も
 * 同じ扱いです。コメント行は名前を含んでも数えません。`with:` の中身はこの関数が丸ごと持ち、手で足した入力は次の apply で消えます。
 *
 * ```yaml
 * uses: bullfrogsec/bullfrog@<sha> # <tag>
 * with:
 *   egress-policy: <audit|block>
 * ```
 *
 * job のキーとして読めない行（引用符で囲んだ名前など）も形の外で、その job の step は
 * 書き換えません。どの job の方針を書くべきかが決まらないためです。
 *
 * `steps:` を持つ job に bullfrog が 1 つも無ければ `missing` に挙げます。再利用 workflow を
 * `uses:` で呼ぶ job は `steps:` を持たないので対象外です。
 */
export function rewriteStep(data: string, policyOf: (job: string) => StepPolicy): RewriteResult {
  const lines = data.split("\n");
  const out: string[] = [];
  const malformed: number[] = [];
  const jobs: string[] = [];
  const guardLines: number[] = [];
  const scope = jobScope();
  // 書き換えた塊の末尾。ここまでは読み飛ばす。
  let consumed = -1;

  for (const [at, line] of lines.entries()) {
    if (at <= consumed) continue;

    if (!scope.advance(line)) malformed.push(at + 1);

    if (!line.includes(MENTION) || COMMENT.test(line)) {
      out.push(line);
      continue;
    }

    scope.guard();

    if (scope.isLost()) {
      out.push(line);
      continue;
    }

    const indent = indentOf(line);

    if (!BULLFROG.test(line) || !isExpectedShape(lines, at, indent)) {
      malformed.push(at + 1);
      out.push(line);
      continue;
    }

    const job = scope.current() ?? "";
    jobs.push(job);
    guardLines.push(at + 1);
    out.push(line, ...policyBlock(indent, policyOf(job)));
    consumed = endOfStep(lines, at, indent);
  }

  return { out: out.join("\n"), malformed, jobs, guardLines, ...scope.finish() };
}

/**
 * 行を順に読み、いまどの job の中にいるかと、bullfrog を持たない job を追う。
 *
 * @returns 1 行ずつ進め、job のキーがあるはずの行を読めなければ `false` を返す `advance`、いまの job に bullfrog があったと記す `guard`、
 * いまの job の名前を返す `current`、名前を読めない job の中にいるかを返す `isLost`、最後の job を閉じて bullfrog を持たない job と `steps:` を持つ job を返す `finish`
 */
function jobScope() {
  const missing: string[] = [];
  const read: string[] = [];
  let inJobs = false;
  let job: string | null = null;
  let hasSteps = false;
  let guarded = false;
  let lost = false;

  /** いまの job を閉じる。`steps:` を持つのに bullfrog が無かったなら `missing` に記す。 */
  const close = (): void => {
    if (job !== null && hasSteps) {
      read.push(job);
      if (!guarded) missing.push(job);
    }
    job = null;
    hasSteps = false;
    guarded = false;
    lost = false;
  };

  return {
    advance(line: string): boolean {
      if (JOBS.test(line)) {
        inJobs = true;
      } else if (/^[^\s#]/.test(line)) {
        close();
        inJobs = false;
      }

      const atJob = inJobs && JOB_LEVEL.test(line);
      const key = atJob ? JOB.exec(line)?.[1] : undefined;

      if (atJob) {
        close();
        job = key ?? null;
        lost = key === undefined;
      }

      if (job !== null && STEPS.test(line)) hasSteps = true;

      return !atJob || key !== undefined;
    },
    guard(): void {
      guarded = true;
    },
    current(): string | null {
      return job;
    },
    isLost(): boolean {
      return lost;
    },
    finish(): { missing: string[]; read: string[] } {
      close();
      return { missing, read };
    },
  };
}

/**
 * 行頭の字下げを取り出す。
 *
 * @param line - 1 行
 * @returns 行頭の空白
 */
function indentOf(line: string): string {
  return line.slice(0, line.length - line.trimStart().length);
}

/**
 * 書き換えてよい形か。`with:` と `egress-policy:` がこの順で続くことだけを見る。
 *
 * @param lines - ファイルの全行
 * @param at - `uses:` の行の位置
 * @param indent - その字下げ
 * @returns 想定した形なら `true`
 */
function isExpectedShape(lines: readonly string[], at: number, indent: string): boolean {
  return (
    lines[at + 1] === `${indent}with:` &&
    (lines[at + 2]?.startsWith(`${indent}  egress-policy:`) ?? false)
  );
}

/**
 * 読み飛ばす末尾。`with:` の下で、それより深く字下げされた行が続く限り。
 *
 * @param lines - ファイルの全行
 * @param at - `uses:` の行の位置
 * @param indent - その字下げ
 * @returns step の最後の行の位置
 */
function endOfStep(lines: readonly string[], at: number, indent: string): number {
  let last = at + 1;

  while (lines[last + 1]?.startsWith(`${indent}  `)) last += 1;

  return last;
}

/** 宣言どおりに書き直したファイル 1 件。 */
export type EgressChange = {
  /** リポジトリ相対のパス。 */
  readonly file: string;
  /** 書き直した中身。 */
  readonly content: string;
};

export type EgressReport = {
  /** 宣言どおりに固定されていないファイルと、固定した中身。 */
  readonly changes: EgressChange[];
  /** 想定した形の外にあった位置（`<相対パス>:<行番号>`）。 */
  readonly malformed: string[];
  /** 監査のまま残した workflow の名前。 */
  readonly audited: string[];
  /** bullfrog の step を持っていた job（`<workflow>/<job>`）。 */
  readonly jobs: string[];
  /** `steps:` を持つのに bullfrog の step を持たない job（`<workflow>/<job>`）。 */
  readonly missing: string[];
  /** bullfrog が最初に無いか、動かずに済む・失敗しても進む形の job（`<workflow>/<job>`）。 */
  readonly exposed: string[];
};

/**
 * `.github/workflows` の定義ファイル名（拡張子を除く）を並べる。
 *
 * @param root - リポジトリの根
 * @returns 定義の名前。名前順
 */
export function workflowNames(root: string): string[] {
  return listWorkflowFiles(root)
    .map(nameOf)
    .sort((a, b) => a.localeCompare(b));
}

/**
 * 定義のパスから、宣言が使う名前を取り出す。
 *
 * @param file - 定義のパス
 * @returns 拡張子を除いたファイル名
 */
function nameOf(file: string): string {
  return basename(file, extname(file));
}

/**
 * 全 workflow を宣言と突き合わせる。書き換えはしない。
 *
 * @param root - リポジトリの根
 * @param declaration - 許可する宛先の宣言
 * @returns 走査の結果
 * @throws workflow を YAML として読めないとき
 */
export function runEgress(root: string, declaration: Declaration): EgressReport {
  const reports = listWorkflowFiles(root).map((file) => inspectWorkflow(root, declaration, file));

  return {
    changes: reports.flatMap(({ changes }) => changes),
    malformed: reports.flatMap(({ malformed }) => malformed),
    audited: reports.flatMap(({ audited }) => audited),
    jobs: reports.flatMap(({ jobs }) => jobs),
    missing: reports.flatMap(({ missing }) => missing),
    exposed: reports.flatMap(({ exposed }) => exposed),
  };
}

/**
 * 1 つの workflow を宣言と突き合わせる。
 *
 * @param root - リポジトリの根
 * @param declaration - 許可する宛先の宣言
 * @param file - workflow のリポジトリ相対パス
 * @returns その workflow の結果
 * @throws YAML として読めないとき
 */
function inspectWorkflow(root: string, declaration: Declaration, file: string): EgressReport {
  const name = nameOf(file);
  const data = readFileSync(join(root, file), "utf8");
  const ips = allowedIps(declaration);
  const result = rewriteStep(data, (job) => ({
    domains: domainsFor(declaration, name, job),
    ips,
    sudo: sudoFor(declaration, name, job),
  }));
  const stepJobs = readStepJobs(file, data);
  const unread = stepJobs.filter((job) => !result.read.includes(job.name));
  const malformed = new Set([...result.malformed, ...unread.map(({ line }) => line)]);
  const guardLines: readonly (number | undefined)[] = result.guardLines;
  const exposed = stepJobs.filter(
    ({ name: job, guardLine }) => !result.missing.includes(job) && !guardLines.includes(guardLine),
  );

  return {
    changes: result.out === data ? [] : [{ file, content: result.out }],
    malformed: [...malformed].map((at) => `${file}:${at}`),
    audited: isAudited(declaration, name) ? [name] : [],
    jobs: result.jobs.map((job) => `${name}/${job}`),
    missing: result.missing.map((job) => `${name}/${job}`),
    exposed: exposed.map((job) => `${name}/${job.name}`),
  };
}

/**
 * 宣言どおりに書き直した中身を、ファイルへ書く。
 *
 * @param root - リポジトリの根
 * @param changes - 書き直したファイル
 * @returns 書いたファイルのリポジトリ相対パス
 * @throws 書けないとき
 */
export function applyEgress(root: string, changes: readonly EgressChange[]): string[] {
  return changes.map(({ file, content }) => {
    const target = join(root, file);

    writeFileSync(target, content);
    // `mode` は作るときにしか効かない。既にあるファイルの権限は書いた後で揃える。
    chmodSync(target, FILE_MODE);

    return file;
  });
}
