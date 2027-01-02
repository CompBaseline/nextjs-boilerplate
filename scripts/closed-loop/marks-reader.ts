// 実物の fs から打刻を読む。報告([index.ts](index.ts))と送出([send/index.ts](send/index.ts))が、
// 同じ窓を「読めない」と判定するために、読み方を 1 箇所に置く。
import fs from "node:fs";
import path from "node:path";

import { isWindowId } from "./delivery.js";
import { FEEDBACK_NOTE_BYTES } from "./feedback-note.js";
import { type MarksReader, toEpochs } from "./marks-store.js";
import { MARK_ORDER } from "./phases.js";
import { hasEntry, readRegularFile } from "./regular-file.js";

/** 打刻の置き場（作業ツリーのルート相対）。 */
const MARKS_DIR = "tmp/closed-loop/marks";

/** 時刻を書く打刻の名前。 */
const MARK_NAMES: ReadonlySet<string> = new Set(MARK_ORDER);

/**
 * 打刻の置き場を探す。
 *
 * @param root - 作業ツリーのルート
 * @returns 置き場のパス。途中のどこかに何も置かれていなければ undefined
 * @throws 作業ツリーのルートか、置かれているものを、フォルダとして開けないとき
 */
function findMarksDir(root: string): string | undefined {
  let dir = root;
  if (!fs.statSync(dir).isDirectory()) throw new TypeError("作業ツリーがフォルダではない");

  for (const name of MARKS_DIR.split("/")) {
    dir = path.join(dir, name);
    if (!hasEntry(dir)) return undefined;
    if (!fs.statSync(dir).isDirectory()) throw new TypeError("打刻の置き場がフォルダではない");
  }

  return dir;
}

/** 打刻を実物から読む読み手。ふつうのファイルでない打刻と、時刻を 1 つも読めない打刻は失敗とする。 */
export const marksReader: MarksReader = {
  listWindowIds: (root) => {
    const dir = findMarksDir(root);

    return dir === undefined
      ? []
      : fs
          .readdirSync(dir, { withFileTypes: true })
          .filter((entry) => isWindowId(entry.name))
          .map((entry) => entry.name);
  },
  readMark: (root, id, name) => {
    const window = path.join(root, MARKS_DIR, id);
    if (!fs.lstatSync(window).isDirectory()) throw new TypeError("窓がフォルダではない");

    const file = path.join(window, name);
    if (!hasEntry(file)) return null;

    const raw = readRegularFile(file, name === "feedbackNote" ? FEEDBACK_NOTE_BYTES : undefined);
    if (MARK_NAMES.has(name) && toEpochs(raw).length === 0) {
      throw new TypeError("打刻に時刻がない");
    }

    return raw;
  },
};
