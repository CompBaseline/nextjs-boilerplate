// 実物の fs から打刻を読む。報告([index.ts](index.ts))と送出([send/index.ts](send/index.ts))が、
// 同じ窓を「読めない」と判定するために、読み方を 1 箇所に置く。
import fs from "node:fs";
import path from "node:path";

import { type MarksReader, toEpochs } from "./marks-store.js";
import { MARK_ORDER } from "./phases.js";
import { hasEntry, readRegularFile } from "./regular-file.js";

/** 打刻の置き場（作業ツリーのルート相対）。 */
const MARKS_DIR = "tmp/closed-loop/marks";

/** 時刻を書く打刻の名前。 */
const MARK_NAMES: ReadonlySet<string> = new Set(MARK_ORDER);

/** 打刻を実物から読む読み手。ふつうのファイルでない打刻と、時刻を 1 つも読めない打刻は失敗とする。 */
export const marksReader: MarksReader = {
  listWindowIds: (root) => {
    const dir = path.join(root, MARKS_DIR);

    return fs.existsSync(dir)
      ? fs
          .readdirSync(dir, { withFileTypes: true })
          .filter((entry) => entry.isDirectory())
          .map((entry) => entry.name)
      : [];
  },
  readMark: (root, id, name) => {
    const file = path.join(root, MARKS_DIR, id, name);
    if (!hasEntry(file)) return null;

    const raw = readRegularFile(file);
    if (MARK_NAMES.has(name) && toEpochs(raw).length === 0) {
      throw new TypeError("打刻に時刻がない");
    }

    return raw;
  },
};
