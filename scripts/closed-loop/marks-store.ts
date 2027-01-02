// 打刻から窓を組み立てる判定。実物の読み方は [marks-reader.ts](marks-reader.ts) が持ち、ここは
// 受け取った読み手だけを使う。報告([index.ts](index.ts))と送出([send/index.ts](send/index.ts))の
// 両方が同じ窓を見るために、この組み立てを 1 箇所に置く。

import { MARK_ORDER, type WindowMarks } from "./phases.js";

type TranscriptSource = {
  readonly sessionId: string;
  readonly transcriptPath: string;
  readonly root: string;
};

export type ClosedLoopWindow = WindowMarks & {
  readonly codex?: TranscriptSource;
  readonly claude?: TranscriptSource;
  readonly worker?: { readonly note: string | null; readonly pr: number | null };
};

/** 打刻の読み手。実物の fs か、試験の作り物か。 */
export type MarksReader = {
  /** その作業ツリーに在る窓の id。置き場が無ければ空。在るのに開けなければ例外を投げる */
  listWindowIds(root: string): readonly string[];
  /** 打刻ファイルの中身。無ければ null。在るのに読めないか、窓ごと消えていれば例外を投げる */
  readMark(root: string, id: string, name: string): string | null;
};

/**
 * `git worktree list --porcelain -z` の出力から作業ツリーのパスを取り出す。
 *
 * @remarks
 * git が属性を追加しても読めるように、`worktree ` で始まる項目から空でないパスだけを取り出します。
 * パスは空白や改行も含みうるので、削らずに返します。
 *
 * @param stdout - `git worktree list --porcelain -z` の出力
 * @returns 作業ツリーのパス
 */
export function toWorktreePaths(stdout: string): readonly string[] {
  const prefix = "worktree ";

  return stdout
    .split("\0")
    .filter((item) => item.startsWith(prefix))
    .map((item) => item.slice(prefix.length))
    .filter((path) => path !== "");
}

/**
 * 打刻ファイルの中身を epoch の並びにする。読めない行は落とす。
 *
 * @param raw - 打刻ファイルの中身
 * @returns 整数として読めた行の値
 */
export function toEpochs(raw: string): readonly number[] {
  return raw
    .split("\n")
    .map((line) => Number.parseInt(line.trim(), 10))
    .filter((value) => Number.isFinite(value));
}

/**
 * 窓全体と対象別の打刻を読む。
 *
 * @param root - 作業ツリーのルート
 * @param id - 窓の ID
 * @param reader - 打刻の読み手
 * @returns 窓全体の打刻と、対象ごとにまとめた打刻
 * @throws 打刻を読めないとき
 */
function readPhaseMarks(root: string, id: string, reader: MarksReader) {
  const marks: Record<string, readonly number[]> = {};
  const phaseTargets = new Map<string, Record<string, number[]>>();

  for (const name of MARK_ORDER) {
    const raw = reader.readMark(root, id, name);
    if (raw === null) continue;

    const epochs = toEpochs(raw);
    if (epochs.length > 0) {
      marks[name] = epochs;
    }

    for (const line of raw.split("\n")) {
      const epochAndTarget = /^(\d+) ((?:issue|pr):[1-9]\d{0,9})$/.exec(line.trim());
      const epoch = epochAndTarget?.[1];
      const target = epochAndTarget?.[2];
      if (epoch === undefined || target === undefined) continue;

      const targetMarks = phaseTargets.get(target) ?? {};
      const targetEpochs = targetMarks[name] ?? [];
      targetEpochs.push(Number(epoch));
      targetMarks[name] = targetEpochs;
      phaseTargets.set(target, targetMarks);
    }
  }

  return { marks, phaseTargets };
}

/**
 * すべての作業ツリーの窓を、古い順に並べる。
 *
 * @remarks
 * 窓の id は `w<epoch>-<接尾辞>` なので、名前で並べると開いた順になります。作業ツリーを
 * 跨いでも同じ規則で並ぶので、どの窓がどの作業ツリーのものかは並びに影響しません。
 *
 * 読むのは `MARK_ORDER` に在る名前だけです。知らない名前を拾うと、打ち間違いが打刻として
 * 集計に混ざります —— 名前の集合が閉じているのは刻む側と同じ理由です。
 *
 * @param roots - 作業ツリーのルート
 * @param reader - 打刻の読み手
 * @returns 窓 id の順に並べた窓の打刻
 */
export function collectWindows(
  roots: readonly string[],
  reader: MarksReader,
): readonly ClosedLoopWindow[] {
  return roots
    .flatMap((root) =>
      reader.listWindowIds(root).map((id) => {
        const { marks, phaseTargets } = readPhaseMarks(root, id, reader);

        const workerRoot = reader.readMark(root, id, "worker-root")?.trimEnd();
        const worker =
          workerRoot === undefined
            ? undefined
            : {
                note: reader.readMark(root, id, "worker-note"),
                pr: toEpochs(reader.readMark(root, id, "worker-pr") ?? "")[0] ?? null,
              };
        const window = {
          id,
          marks,
          ...(phaseTargets.size === 0 ? {} : { phaseTargets: Object.fromEntries(phaseTargets) }),
          ...(worker === undefined ? {} : { worker }),
        };
        const codex = reader.readMark(root, id, "codex");
        const client = codex === null ? "claude" : "codex";
        const source = codex ?? reader.readMark(root, id, client);
        if (source === null) return window;

        const newline = source.indexOf("\n");
        const sessionId = newline < 0 ? source : source.slice(0, newline);
        const transcriptPath = newline < 0 ? "" : source.slice(newline + 1).trimEnd();
        return { ...window, [client]: { sessionId, transcriptPath, root: workerRoot ?? root } };
      }),
    )
    .sort((a, b) => a.id.localeCompare(b.id));
}

/** 打刻から組み立てた窓と、組み立てられなかった分。 */
export type ReadableWindows = {
  /** 打刻を読めた窓。古い順。 */
  readonly windows: readonly ClosedLoopWindow[];
  /** 打刻を読めない窓の ID。 */
  readonly broken: readonly string[];
  /** 打刻の置き場を開けず、窓があるかも分からない作業ツリーの数。 */
  readonly unlisted: number;
};

/**
 * 作業ツリーの窓を集め、読めない窓と、読めない置き場を分ける。
 *
 * @param roots - 作業ツリーのルート
 * @param reader - 打刻の読み手
 * @returns 打刻を読めた窓、読めない窓の ID、置き場を読めない作業ツリーの数
 */
export function readableWindows(roots: readonly string[], reader: MarksReader): ReadableWindows {
  const broken = new Set<string>();
  const windows: ClosedLoopWindow[] = [];
  let unlisted = 0;

  for (const root of roots) {
    const ids = attempt(() => reader.listWindowIds(root));
    if (ids === undefined) unlisted += 1;

    for (const id of ids ?? []) {
      const read = attempt(() => collectWindows([root], { ...reader, listWindowIds: () => [id] }));
      if (read === undefined) broken.add(id);

      windows.push(...(read ?? []));
    }
  }

  return {
    windows: windows.filter(({ id }) => !broken.has(id)).sort((a, b) => a.id.localeCompare(b.id)),
    broken: [...broken],
    unlisted,
  };
}

/**
 * 読み取りの失敗を、値が無いことに替える。
 *
 * @param read - 読み取り
 * @returns 読めた値。失敗したら undefined
 */
function attempt<T>(read: () => T): T | undefined {
  try {
    return read();
  } catch {
    return undefined;
  }
}

/**
 * 打刻の置き場を読めない作業ツリーがあることを伝える文。場所は出さない。
 *
 * @param unlisted - 置き場を読めない作業ツリーの数
 * @returns 数と、確かめる所
 */
export function unlistedNotice(unlisted: number): string {
  return `打刻の置き場を読めない作業ツリー: ${unlisted} つ（tmp/closed-loop/marks がフォルダとして開けるか確かめてください）`;
}
