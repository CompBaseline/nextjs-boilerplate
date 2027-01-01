import { describe, expect, it } from "vitest";

import {
  completedView,
  PARALLEL_VIEW,
  PREVIOUS_REF,
  sentView,
  UNRECORDED_VIEW,
} from "@/components/recorded-submission.fixture";
import type { SubmissionStop } from "@/model/submission-record";

import { type NoticeSource, noticeContentOf, type SubmissionWords } from "./notice-content";

const HISTORY = { href: "/history", label: "履歴を見る" };
const WORDS: SubmissionWords = {
  noun: "送金",
  whereToCheck: "履歴で確かめてください。",
  history: HISTORY,
  historyDelay: "まだ出ないことがあります。",
  contentChanged: "内容が変わりました。",
  contentTooLong: "内容が長すぎます。",
  outdated: {
    title: "別の画面で成立しています",
    body: "送っていません。",
    proceed: "それでも送る",
  },
  receiptLinkOf: (receipt) => ({ href: `/receipts/${receipt}`, label: "控えを見る" }),
  otherTarget: {
    title: "別の人への送金が残っています。",
    linkOf: (target) => ({ href: `/to/${target}`, label: "その人の画面を開く" }),
  },
};
const BARE: SubmissionWords = {
  noun: "送金",
  whereToCheck: "履歴で確かめてください。",
  contentTooLong: "内容が長すぎます。",
};
const UNSENT = "今回の送金は送っていません。";
const RELOAD = { kind: "reload", label: "読み込み直す" };
const RESTART = { kind: "end", label: "確かめたので、新しく始める", refs: [PREVIOUS_REF] };
const LINK = { kind: "link", ...HISTORY };
const ROWS = [{ term: "金額", detail: "10" }];
const TERMS = { title: "前の送金の条件", rows: ROWS };

const contentOf = (source: Partial<NoticeSource>, words = WORDS) =>
  noticeContentOf(
    {
      view: UNRECORDED_VIEW,
      stop: null,
      isNewSend: false,
      isPersonChanged: false,
      failure: null,
      proceeding: "new",
      terms: null,
      target: null,
      ...source,
    },
    words,
  );

describe("noticeContentOf", () => {
  // ----- 正常系 -----
  it.each([
    ["何も記録していなければ", UNRECORDED_VIEW],
    ["案内を出さない状態なら", null],
  ])("%s、案内を出さない", (_, view) => {
    expect(contentOf({ view })).toBeNull();
  });

  it("前の操作の成立を、控えの画面とともに伝える", () => {
    expect(contentOf({ view: completedView("R-1") })).toEqual({
      tone: "default",
      title: "前の送金は成立しています。",
      lines: [],
      actions: [{ kind: "link", href: "/receipts/R-1", label: "控えを見る" }],
      terms: null,
      completedRef: PREVIOUS_REF,
    });
  });

  it.each([
    ["控えの番号が無ければ", completedView(null), WORDS],
    ["控えの画面が無ければ", completedView("R-1"), BARE],
  ])("前の操作の成立で、%s、控えへの導線を出さない", (_, view, words) => {
    expect(contentOf({ view }, words)).toMatchObject({ actions: [], completedRef: PREVIOUS_REF });
  });

  it("結果の分からない操作は、確かめる操作と終わらせる操作を出す", () => {
    expect(contentOf({ view: sentView() })).toEqual({
      tone: "warning",
      title: "前の送金の結果を確認できていません。",
      lines: [
        "確かめると、前の送金が成立していなかった場合は、ここで成立します。",
        "まだ出ないことがあります。",
      ],
      actions: [{ kind: "confirm", label: "前の送金の結果を確かめる", ref: PREVIOUS_REF }, RESTART],
      terms: null,
      completedRef: null,
    });
  });

  it("送り直せる時間を過ぎたら、確かめる操作を出さず、確かめる先を示す", () => {
    expect(contentOf({ view: sentView({ expired: true }) })).toEqual({
      tone: "warning",
      title: "前の送金の結果を確認できていません。",
      lines: [
        "時間がたったため、ここからは確かめられません。",
        "履歴で確かめてください。",
        "まだ出ないことがあります。",
      ],
      actions: [LINK, RESTART],
      terms: null,
      completedRef: null,
    });
  });

  it("確かめる先の画面が無ければ、文だけで示す", () => {
    expect(contentOf({ view: sentView({ expired: true }) }, BARE)).toMatchObject({
      lines: ["時間がたったため、ここからは確かめられません。", "履歴で確かめてください。"],
      actions: [RESTART],
    });
  });

  it("別の相手への操作が残っていれば、その相手の画面へ導く", () => {
    expect(contentOf({ view: sentView({ target: "b" }), target: "a" })).toEqual({
      tone: "warning",
      title: "別の人への送金が残っています。",
      lines: [],
      actions: [{ kind: "link", href: "/to/b", label: "その人の画面を開く" }, RESTART],
      terms: null,
      completedRef: null,
    });
  });

  it.each([
    ["同じ相手なら", sentView({ target: "a" }), WORDS],
    ["相手ごとの文が無ければ", sentView({ target: "b" }), BARE],
  ])("相手の決まった操作が残っていても、%s、確かめる操作を出す", (_, view, words) => {
    expect(contentOf({ view, target: "a" }, words)?.actions[0]).toMatchObject({ kind: "confirm" });
  });

  it("2 つの操作が並んでいれば、両方をまとめて終わらせる操作を出す", () => {
    expect(contentOf({ view: PARALLEL_VIEW })).toMatchObject({
      title: "2 つの画面から送金を送ろうとして、どちらの結果も確認できていません。",
      lines: [
        "ここからは確かめられません。",
        "履歴で確かめてください。",
        "まだ出ないことがあります。",
      ],
      actions: [LINK, { kind: "end", refs: [PREVIOUS_REF, "ref-another"] }],
    });
  });

  it.each<[string, Partial<NoticeSource>]>([
    ["結果の分からない操作", { view: sentView() }],
    ["送り直せる時間を過ぎた操作", { view: sentView({ expired: true }) }],
    ["新しい送信を止めた、前の操作", { view: sentView(), stop: "unsettled", isNewSend: true }],
    ["確かめて失敗した操作", { view: sentView(), failure: "混み合っています。" }],
  ])("%sには、送った内容を見出しと一緒に添える", (_, source) => {
    expect(contentOf({ ...source, terms: ROWS })?.terms).toEqual(TERMS);
  });

  it("古い画面として止めた送り直しには、続ける操作と一緒に、送った内容を添える", () => {
    expect(
      contentOf({ view: sentView(), stop: "outdated", proceeding: "resend", terms: ROWS }),
    ).toMatchObject({
      title: "別の画面で成立しています",
      terms: TERMS,
      actions: [{ kind: "dismiss" }, LINK, { kind: "proceed" }],
    });
  });

  it("古い画面として止めた新しい送信には、前の操作の内容を添えない", () => {
    expect(contentOf({ stop: "outdated", isNewSend: true, terms: ROWS })?.terms).toBeNull();
  });

  // ----- 異常系 -----
  it("送った内容を読めなければ、そのことを伝え、確かめる操作を出さない", () => {
    expect(contentOf({ view: sentView(), terms: "unreadable" })).toMatchObject({
      title: "前の送金の結果を確認できていません。",
      lines: [
        "前の送金の条件を読めませんでした。",
        "履歴で確かめてください。",
        "まだ出ないことがあります。",
      ],
      terms: null,
      actions: [LINK, RESTART],
    });
  });

  it("送った内容を読めず、送り直せる時間も過ぎていれば、両方を伝える", () => {
    expect(
      contentOf({ view: sentView({ expired: true }), terms: "unreadable" })?.lines.slice(0, 2),
    ).toEqual([
      "前の送金の条件を読めませんでした。",
      "時間がたったため、ここからは確かめられません。",
    ]);
  });

  it("古い画面として止めた送信を続けられなくなったら、いまの記録の案内に替える", () => {
    expect(
      contentOf({ view: sentView({ expired: true }), stop: "outdated", proceeding: null }),
    ).toMatchObject({
      title: "前の送金の結果を確認できていません。",
      actions: [LINK, RESTART],
    });
  });

  it("ログインしている人が変わったら、残っている操作を見せずに、読み込み直しへ導く", () => {
    expect(contentOf({ view: sentView(), isPersonChanged: true })).toEqual({
      tone: "warning",
      title: "ログインしている人が変わりました。",
      lines: ["画面を読み込み直してください。"],
      actions: [RELOAD],
      terms: null,
      completedRef: null,
    });
  });

  it.each<SubmissionStop>(["unsettled", "expired", "content-changed", "outdated", "collided"])(
    "%s で止めた後にログインしている人が変わったら、止めた理由も操作も見せずに、読み込み直しへ導く",
    (stop) => {
      expect(contentOf({ stop, isNewSend: true, isPersonChanged: true })).toEqual({
        tone: "warning",
        title: "ログインしている人が変わりました。",
        lines: ["画面を読み込み直してください。"],
        actions: [RELOAD],
        terms: null,
        completedRef: null,
      });
    },
  );

  it.each<[SubmissionStop, string, string]>([
    [
      "person-changed",
      "ログインしている人が変わったため、送っていません。",
      "画面を読み込み直してください。",
    ],
    [
      "person-unidentified",
      "ログインしている人を確かめられないため、送っていません。",
      "ログインし直してください。",
    ],
  ])(
    "%s で止めたら、人が変わったと分かった後も、送っていないことと次にすることを伝える",
    (stop, title, next) => {
      expect(contentOf({ stop, isPersonChanged: true })).toMatchObject({ title, lines: [next] });
    },
  );

  it("確かめる操作が失敗したら、その文言を足す", () => {
    expect(contentOf({ view: sentView(), failure: "混み合っています。" })?.lines.at(-1)).toBe(
      "混み合っています。",
    );
  });

  it("残っている操作が無くても、失敗の文言は出す", () => {
    expect(contentOf({ failure: "混み合っています。" })).toMatchObject({
      title: "混み合っています。",
      lines: [],
      actions: [],
    });
  });

  it.each<[SubmissionStop, string, readonly string[], readonly object[]]>([
    [
      "person-changed",
      "ログインしている人が変わったため、送っていません。",
      ["画面を読み込み直してください。"],
      [RELOAD],
    ],
    [
      "person-unidentified",
      "ログインしている人を確かめられないため、送っていません。",
      ["ログインし直してください。"],
      [],
    ],
    [
      "record-missing",
      `送信の記録を確かめられないため、${UNSENT}`,
      ["画面を読み込み直して、もう一度お試しください。"],
      [RELOAD],
    ],
    ["already-completed", "前の送金は、別の画面で成立しています。", [UNSENT], []],
    [
      "already-ended",
      "前の送金は、別の画面で終わらせています。",
      [UNSENT, "もう一度押すと、新しく送ります。"],
      [],
    ],
    [
      "outdated",
      "別の画面で成立しています",
      ["送っていません。"],
      [{ kind: "dismiss", label: "やめる" }, LINK, { kind: "proceed", label: "それでも送る" }],
    ],
    [
      "collided",
      "ほかの画面と同時に送ろうとしたため、送っていません。",
      ["もう一度お試しください。"],
      [],
    ],
    [
      "collided-with-completed",
      "別の画面で送金が成立しています。",
      [UNSENT, "もう一度押すと、もう 1 件の送金になります。"],
      [],
    ],
    ["content-too-long", "内容が長すぎます。", ["入力を確かめてください。"], []],
    [
      "no-room",
      "結果を確認できていない操作が多いため、送れません。",
      ["先に、前の操作の結果を確かめてください。"],
      [],
    ],
  ])("%s で止めたら、残っている操作より、止めた理由を伝える", (stop, title, lines, actions) => {
    expect(contentOf({ view: sentView(), stop, isNewSend: true })).toEqual({
      tone: "warning",
      title,
      lines,
      actions,
      terms: null,
      completedRef: null,
    });
  });

  it("別の画面で成立していて止めたら、その成立を見せたことになる", () => {
    expect(contentOf({ view: completedView(), stop: "already-completed" })?.completedRef).toBe(
      PREVIOUS_REF,
    );
  });

  it("続けて送る文が無ければ、別の画面で成立していて止めた理由は出さない", () => {
    expect(contentOf({ stop: "outdated" }, BARE)).toBeNull();
  });

  it("前の操作が残っていて新しい送信を止めたら、今回は送っていないと足す", () => {
    expect(contentOf({ view: sentView(), stop: "unsettled", isNewSend: true })?.lines.at(-1)).toBe(
      UNSENT,
    );
  });

  it("確かめる送り直しを止めたときは、今回は送っていないと足さない", () => {
    expect(contentOf({ view: sentView(), stop: "unsettled" })?.lines).not.toContain(UNSENT);
  });

  it("内容が変わって止めたら、確かめる操作を出さずに、その理由と確かめる先を示す", () => {
    expect(contentOf({ view: sentView(), stop: "content-changed" })).toMatchObject({
      lines: ["内容が変わりました。", "履歴で確かめてください。", "まだ出ないことがあります。"],
      actions: [LINK, RESTART],
    });
  });

  it("内容が変わった文が無ければ、結果の分からない操作として伝える", () => {
    expect(contentOf({ view: sentView(), stop: "content-changed" }, BARE)?.actions).toEqual([
      expect.objectContaining({ kind: "confirm" }),
      RESTART,
    ]);
  });
});
