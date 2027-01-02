import { describe, expect, it, vi } from "vitest";

import type { WindowMarks } from "./phases";
import {
  occupantOf,
  parseSent,
  type RecordedFinding,
  selectSendWindows,
  withSent,
} from "./sent-index";
import type { Summary } from "./summarize";

function windowOf(id: string, marks: Record<string, readonly number[]>): WindowMarks {
  return { id, marks };
}

/** 閉じていて、段の境界を 1 つ越えた窓。 */
function closedWindow(id: string): WindowMarks {
  return windowOf(id, { openedAt: [0], commitAt: [10], closedAt: [20] });
}

describe("selectSendWindows", () => {
  it("段階打刻がなくても閉じた担当窓を選ぶ", () => {
    const window = { ...windowOf("w1", { openedAt: [0], closedAt: [20] }), worker: {} };
    const measure = vi.fn(() => ({ observation: {} }));
    expect(selectSendWindows([window], { entries: [] }, measure).pending).toEqual([{ window }]);
    expect(measure).not.toHaveBeenCalled();
  });

  it("段階未打刻でも失敗または中断を観測した窓を選ぶ", () => {
    const marks = { openedAt: [0], closedAt: [20] };
    const staged = closedWindow("staged");
    const failed = windowOf("failed", marks);
    const interrupted = windowOf("interrupted", marks);
    const quiet = windowOf("quiet", marks);
    const partial = windowOf("partial", marks);
    const unknown = windowOf("unknown", marks);
    const sent = windowOf("sent", marks);
    const open = windowOf("open", { openedAt: [0], commitAt: [10] });
    const failure = { observation: { toolFailures: 1 } };
    const interruption = { observation: { toolFailures: 0, interrupts: 1 } };
    const measure = vi
      .fn<
        (window: WindowMarks) => { observation: { toolFailures?: number; interrupts?: number } }
      >()
      .mockReturnValueOnce(failure)
      .mockReturnValueOnce(interruption)
      .mockReturnValueOnce({ observation: { toolFailures: 0, interrupts: 0 } })
      .mockReturnValueOnce({ observation: { interrupts: 0 } })
      .mockReturnValueOnce({ observation: {} });

    expect(
      selectSendWindows(
        [staged, sent, failed, interrupted, quiet, partial, unknown, open],
        { entries: [{ windowId: sent.id, issue: 8, sentAt: 30 }] },
        measure,
      ),
    ).toEqual({
      pending: [
        { window: staged },
        { window: failed, measured: failure },
        { window: interrupted, measured: interruption },
      ],
      excluded: {
        sent: 1,
        open: 1,
        noStumble: 1,
        unmeasured: 2,
        missing: 0,
        invalid: 0,
        unreadable: 0,
      },
      unreadable: [partial, unknown],
    });
    expect(measure.mock.calls).toEqual([[failed], [interrupted], [quiet], [partial], [unknown]]);
  });

  it("試行印が残る閉じた未送出の窓は観測を読まずに選ぶ", () => {
    const marks = { openedAt: [0], closedAt: [20] };
    const attempted = windowOf("attempted", marks);
    const sent = windowOf("sent", marks);
    const open = windowOf("open", { openedAt: [0] });
    const measure = vi.fn(() => ({ observation: {} }));

    expect(
      selectSendWindows(
        [attempted, sent, open],
        { entries: [{ windowId: sent.id, issue: 8, sentAt: 30 }] },
        measure,
        () => true,
      ),
    ).toEqual({
      pending: [{ window: attempted }],
      excluded: {
        sent: 1,
        open: 1,
        noStumble: 0,
        unmeasured: 0,
        missing: 0,
        invalid: 0,
        unreadable: 0,
      },
      unreadable: [],
    });
    expect(measure).not.toHaveBeenCalled();
  });

  it("所見対象の窓は打刻だけで選ばず、読み取れない所見と既存試行を区別する", () => {
    const ready = windowOf("ready", { openedAt: [0], closedAt: [20] });
    const staged = closedWindow("ready-staged");
    const missing = closedWindow("missing");
    const invalid = closedWindow("invalid");
    const unreadable = closedWindow("unreadable");
    const attempted = closedWindow("attempted");
    const summary: Summary = {
      kinds: ["tooling"],
      sections: { 根拠: "復元が失敗した。", 改善案: "失敗した段階を表示する。" },
      dropped: [],
    };
    const measured = { observation: { toolFailures: 1 } };
    const byId: Record<string, RecordedFinding<typeof measured>> = {
      ready: { kind: "ready", summary, measured },
      "ready-staged": { kind: "ready", summary, measured },
      missing: { kind: "missing" },
      invalid: { kind: "invalid" },
      unreadable: { kind: "unreadable" },
    };
    const recorded = vi.fn((window: WindowMarks) => byId[window.id]);
    const measure = vi.fn(() => measured);
    const result = selectSendWindows(
      [ready, staged, missing, invalid, unreadable, attempted],
      { entries: [] },
      measure,
      (window) => window === attempted,
      recorded,
    );

    expect(result.pending).toEqual([
      { window: ready, finding: summary, measured },
      { window: staged, finding: summary, measured },
      { window: attempted },
    ]);
    expect(result.unreadable).toEqual([unreadable]);
    expect(result.excluded).toMatchObject({ missing: 1, invalid: 1, unreadable: 1 });
    expect(recorded).not.toHaveBeenCalledWith(attempted);
    expect(measure).not.toHaveBeenCalled();
  });
});

describe("parseSent", () => {
  it("同じ計測専用 Issue への別々の担当窓を索引に残す", () => {
    const published = { windowId: "w1", issue: 7, workerObservation: true, sentAt: 100 };
    const next = { ...published, windowId: "w2" };
    const result = parseSent({ entries: [published, next] });
    expect(result.entries).toEqual([published, next]);
    expect(occupantOf(result, { issue: 7 })).toBeUndefined();
    expect(
      occupantOf(parseSent({ entries: [{ ...next, workerObservation: undefined }] }), {
        issue: 7,
        workerObservation: true,
      }),
    ).toBeUndefined();
    expect(() => parseSent({ entries: [{ ...next, workerObservation: false }] })).toThrow();
  });

  // ----- 正常系 -----
  it("項目を読む", () => {
    const index = parseSent({ entries: [{ windowId: "w1", issue: 7, sentAt: 100 }] });

    expect(index.entries).toEqual([{ windowId: "w1", issue: 7, sentAt: 100 }]);
  });

  it("宛先を小文字で読み、宛先が違えば同じ番号を並べて読む", () => {
    const entries = [
      { repository: "Example/A", windowId: "w1", issue: 7, sentAt: 1 },
      { repository: "example/b", windowId: "w2", issue: 7, sentAt: 2 },
      { windowId: "w3", issue: 8, sentAt: 3 },
    ];

    expect(parseSent({ entries }).entries).toEqual([
      { ...entries[0], repository: "example/a" },
      ...entries.slice(1),
    ]);
  });

  it("時刻が無い項目を 0 で読む", () => {
    expect(parseSent({ entries: [{ windowId: "w1", issue: 7 }] }).entries).toEqual([
      { windowId: "w1", issue: 7, sentAt: 0 },
    ]);
  });

  // ----- 異常系 -----
  it.each([undefined, "壊れている", { entries: "配列ではない" }])("読めない索引を拒む", (raw) => {
    expect(() => parseSent(raw)).toThrow(SyntaxError);
  });

  it.each([
    { entries: [null] },
    { entries: [{ windowId: "", issue: 3 }] },
    { entries: [{ windowId: "w1" }] },
    { entries: [{ windowId: "w1", issue: 0 }] },
    { entries: [{ windowId: "w1", issue: 1, sentAt: "1" }] },
    { entries: [{ repository: 1, windowId: "w1", issue: 1 }] },
    { entries: [{ repository: "", windowId: "w1", issue: 1 }] },
    { entries: [{ repository: "example", windowId: "w1", issue: 1 }] },
    { entries: [{ repository: "example/a.git", windowId: "w1", issue: 1 }] },
    { entries: [{ repository: "https://github.com/example/a", windowId: "w1", issue: 1 }] },
    {
      entries: [
        { repository: "example/a", windowId: "w1", issue: 1 },
        { repository: "Example/A", windowId: "w2", issue: 1 },
      ],
    },
    {
      entries: [
        { windowId: "w1", issue: 1 },
        { repository: "example/a", windowId: "w2", issue: 1 },
      ],
    },
    {
      entries: [
        { repository: "example/a", windowId: "w1", issue: 1 },
        { windowId: "w2", issue: 1 },
      ],
    },
    {
      entries: [
        { repository: "example/a", windowId: "w1", issue: 1 },
        { repository: "example/b", windowId: "w1", issue: 2 },
      ],
    },
    { entries: [{ windowId: "w1", issue: 1, sentAt: -1 }] },
    { entries: [{ windowId: "w1", issue: 1, sentAt: 0.5 }] },
    {
      entries: [
        { windowId: "w1", issue: 1 },
        { windowId: "w1", issue: 2 },
      ],
    },
    {
      entries: [
        { windowId: "w1", issue: 1 },
        { windowId: "w2", issue: 1 },
      ],
    },
  ])("不正または重複した項目を含む索引を拒む", (raw) => {
    expect(() => parseSent(raw)).toThrow(SyntaxError);
  });
});

describe("occupantOf", () => {
  const index = parseSent({
    entries: [
      { repository: "example/a", windowId: "w1", issue: 3 },
      { windowId: "w2", issue: 4 },
    ],
  });

  // ----- 正常系 -----
  it.each([
    ["宛先と番号が同じなら、その窓", "Example/A", 3, "w1"],
    ["宛先が違えば、無し", "example/b", 3, undefined],
    ["宛先の無い項目と番号が同じなら、その窓", "example/b", 4, "w2"],
    ["番号が違えば、無し", "example/a", 5, undefined],
  ])("%sと答える", (_, repository, issue, expected) => {
    expect(occupantOf(index, { repository, issue })).toBe(expected);
  });
});

describe("withSent", () => {
  // ----- 正常系 -----
  it("送出済みを足す", () => {
    const index = withSent(parseSent({ entries: [] }), { windowId: "w1", issue: 3, sentAt: 1 });

    expect(index.entries).toEqual([{ windowId: "w1", issue: 3, sentAt: 1 }]);
  });

  it("宛先が違えば、同じ番号の窓を足す", () => {
    const first = { repository: "example/a", windowId: "w1", issue: 3, sentAt: 1 };
    const second = { repository: "example/b", windowId: "w2", issue: 3, sentAt: 2 };

    expect(withSent({ entries: [first] }, second).entries).toEqual([first, second]);
  });

  it("同じ窓は置き換える", () => {
    const first = withSent(parseSent({ entries: [] }), { windowId: "w1", issue: 3, sentAt: 1 });
    const second = withSent(first, { windowId: "w1", issue: 4, sentAt: 2 });

    expect(second.entries).toEqual([{ windowId: "w1", issue: 4, sentAt: 2 }]);
  });

  // ----- 異常系 -----
  it.each([
    ["同じ宛先の", { repository: "Example/A" }],
    ["宛先の無い", {}],
  ])("別の窓が使う、%s同じ番号は登録しない", (_, destination) => {
    const existing = { entries: [{ ...destination, windowId: "w1", issue: 3, sentAt: 1 }] };
    const entry = { repository: "example/a", windowId: "w2", issue: 3, sentAt: 2 };

    expect(() => withSent(existing, entry)).toThrow(SyntaxError);
  });
});
