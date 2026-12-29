import { redirect } from "next/navigation";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ErrorKind } from "@/errors/error-kind";
import { failedActionState, succeededActionState } from "@/model/action-state";
import type { HeldReply } from "@/model/held-submission/held-form";
import { createHeldValue, type HeldContent } from "@/model/held-submission/held-value";

import {
  createHeldDesk,
  type HeldDeliver,
  type HeldOpening,
  type HeldPorts,
  type HeldView,
} from "./held-desk";

vi.mock("@/model/held-submission/operations", () => ({
  heldOperationRule: () => ({ sender: "member", hasTarget: false }),
}));

type Reply = HeldReply<void>;

const CONTENT: HeldContent = [["body", "届いていますか"]];
const EARLIER: HeldContent = [["body", "前に送った文"]];
const EARLIER_KEY = "00000000-0000-4000-8000-000000000001";
const OPENED: HeldOpening = { kind: "opened", key: EARLIER_KEY, content: EARLIER };

const SUCCESS: Reply = succeededActionState(undefined);
const UNAVAILABLE: Reply = failedActionState({
  formError: "いま使えません",
  kind: ErrorKind.UNAVAILABLE,
});
const UNCLASSIFIED: Reply = failedActionState({ formError: "送れない内容です" });

let units = 0;

/** 1 つのタブで開いた、1 つの単位。印と記録はタブで共有されるので、単位を毎回新しくする。 */
function openTab() {
  units += 1;
  const person = String(units).padStart(22, "p");
  const heldKey = `held-submission:${person}:plain`;
  const items = new Map<string, string>();
  const tab = { pair: "a", isReadable: true, isWritable: true };
  const seal = vi.fn<HeldPorts["seal"]>(({ key }) =>
    Promise.resolve({ key: heldKey, value: createHeldValue(0, `${person}/${key}`) }),
  );
  const open = vi.fn<HeldPorts["open"]>(() => Promise.resolve({ kind: "withheld" }));
  const ports: HeldPorts = {
    readPair: () => tab.pair,
    readItem: (key) =>
      tab.isReadable ? { kind: "read", value: items.get(key) ?? null } : { kind: "failed" },
    writeItem: (key, value) => {
      if (!tab.isWritable) return false;
      items.set(key, value);

      return true;
    },
    removeItem: (key, expected) => {
      if (items.get(key) === expected) items.delete(key);

      return true;
    },
    seal,
    open,
  };

  function show() {
    const views: HeldView<void, string>[] = [];
    const desk = createHeldDesk<void, string>({
      subject: { operation: "plain", target: null, person },
      heldKey,
      conflict: "in-progress",
      ports,
      onChange: (next) => views.push(next),
    });
    const view = (): HeldView<void, string> => {
      const last = views.at(-1);
      if (last === undefined) throw new Error("画面がまだ何も知らされていない");

      return last;
    };

    return { desk, view, press: () => view().revision };
  }

  return {
    tab,
    seal,
    open,
    show,
    heldKey,
    stored: () => items.get(heldKey) ?? null,
    put: (text: string) => items.set(heldKey, text),
    putEarlier: () => items.set(heldKey, JSON.stringify(createHeldValue(0, `${person}/earlier`))),
    clear: () => items.delete(heldKey),
  };
}

function replying(...replies: readonly Reply[]) {
  const deliver = vi.fn<HeldDeliver<void, string>>();
  for (const reply of replies) deliver.mockResolvedValueOnce(reply);

  return deliver;
}

/** 答えを、試験の側で好きな時に返す。 */
function deferred<T>() {
  let settle: (value: T) => void = () => undefined;
  const promise = new Promise<T>((resolve) => {
    settle = resolve;
  });

  return { promise, settle };
}

describe("createHeldDesk", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  // ----- 何も預けていないとき -----
  it("控えが無ければ、そのまま送れる状態になる", async () => {
    const { desk, view } = openTab().show();

    await desk.appear();

    expect(view()).toMatchObject({ phase: "clear", outcomeOpen: false, fill: null });
  });

  it("もう現れている画面が現れても、読み直さない", async () => {
    const unit = openTab();
    unit.putEarlier();
    const { desk } = unit.show();

    await desk.appear();
    await desk.appear();

    expect(unit.open).toHaveBeenCalledTimes(1);
  });

  it("控えを置いてから送る", async () => {
    const unit = openTab();
    const { desk } = unit.show();
    const seen: (string | null)[] = [];

    await desk.send(CONTENT, 0, ({ seal }) => {
      seen.push(seal, unit.stored());

      return Promise.resolve(SUCCESS);
    });

    const [sent, stored] = seen;
    expect(JSON.parse(stored ?? "null")).toMatchObject({ round: 1, seal: sent });
  });

  it("現れる前に描かれたボタンでも、控えが無ければ送る", async () => {
    const { desk } = openTab().show();
    const deliver = replying(SUCCESS);

    await desk.send(CONTENT, 0, deliver);

    expect(deliver).toHaveBeenCalledTimes(1);
  });

  it("成立したら、控えを消し、欄を空にし、成立を出す", async () => {
    const unit = openTab();
    const { desk, view } = unit.show();
    const onAccepted = vi.fn();
    const onCompleted = vi.fn();

    await desk.send(CONTENT, 0, replying(SUCCESS), { onAccepted, onCompleted });

    expect(unit.stored()).toBeNull();
    expect(view()).toMatchObject({
      phase: "clear",
      state: { status: "success" },
      fill: { content: null },
      earlierCompletions: 0,
    });
    expect(onAccepted).toHaveBeenCalledTimes(1);
    expect(onCompleted).toHaveBeenCalledTimes(1);
  });

  it("同じ単位の 2 つの画面が同時に送っても、封を頼むのは 1 つだけ", async () => {
    const unit = openTab();
    const first = unit.show();
    const second = unit.show();
    await first.desk.appear();
    await second.desk.appear();
    const onAccepted = vi.fn();

    await Promise.all([
      first.desk.send(CONTENT, first.press(), replying(SUCCESS)),
      second.desk.send(CONTENT, second.press(), replying(SUCCESS), { onAccepted }),
    ]);

    expect(unit.seal).toHaveBeenCalledTimes(1);
    expect(onAccepted).not.toHaveBeenCalled();
  });

  it("描き直す前のボタンを押しても、送らない", async () => {
    const { desk, press } = openTab().show();
    await desk.appear();
    const stale = press();
    await desk.send(CONTENT, stale, replying(SUCCESS));
    const deliver = replying(SUCCESS);

    await desk.send(CONTENT, stale, deliver);

    expect(deliver).not.toHaveBeenCalled();
  });

  // ----- 送れなかったとき -----
  it.each([
    ["通信の失敗", new TypeError("failed to fetch")],
    ["時間切れ", new DOMException("timed out", "TimeoutError")],
  ])("封が%sで得られなければ、送らず、控えも置かない", async (_name, error) => {
    const unit = openTab();
    unit.seal.mockRejectedValueOnce(error);
    const { desk, view, press } = unit.show();
    const deliver = replying(SUCCESS);

    await desk.send(CONTENT, 0, deliver);

    expect(deliver).not.toHaveBeenCalled();
    expect(unit.stored()).toBeNull();
    expect(view()).toMatchObject({
      phase: "clear",
      state: { status: "error", kind: ErrorKind.UNAVAILABLE },
    });

    await desk.send(CONTENT, press(), deliver);

    expect(deliver).toHaveBeenCalledTimes(1);
  });

  it("封の保存キーが、この画面の物と違えば、人が替わったとして送らない", async () => {
    const unit = openTab();
    unit.seal.mockResolvedValueOnce({ key: "other", value: createHeldValue(0, "other") });
    const { desk, view } = unit.show();
    const deliver = replying(SUCCESS);

    await desk.send(CONTENT, 0, deliver);

    expect(deliver).not.toHaveBeenCalled();
    expect(view().state).toMatchObject({ status: "error", kind: ErrorKind.VIEWER_CHANGED });
  });

  it("初めての送信の控えを置けなければ送らず、欄は変えない。確かめ直すと送れる", async () => {
    const unit = openTab();
    unit.tab.isWritable = false;
    const { desk, view, press } = unit.show();
    const deliver = replying(SUCCESS);

    await desk.send(CONTENT, 0, deliver);

    expect(deliver).not.toHaveBeenCalled();
    expect(view()).toMatchObject({
      phase: "unverifiable",
      fill: null,
      state: { status: "error", formError: expect.stringContaining("控えを置けなかった") },
    });

    unit.tab.isWritable = true;
    await desk.recheck(press());

    expect(view()).toMatchObject({ phase: "clear", fill: null, state: { status: "idle" } });

    await desk.send(CONTENT, press(), deliver);

    expect(deliver).toHaveBeenCalledTimes(1);
  });

  it("送り直しの回を増やせなければ送らず、中身を捨てる。確かめ直すと控えから開く", async () => {
    const unit = openTab();
    const { desk, view, press } = unit.show();
    await desk.send(CONTENT, 0, replying(UNAVAILABLE));
    unit.tab.isWritable = false;
    const deliver = replying(SUCCESS);

    await desk.send(CONTENT, press(), deliver);

    expect(deliver).not.toHaveBeenCalled();
    expect(view()).toMatchObject({ phase: "unverifiable", fill: { content: null } });

    unit.open.mockResolvedValueOnce(OPENED);
    await desk.recheck(press());

    expect(view()).toMatchObject({ phase: "restored", fill: { content: EARLIER } });
  });

  it("保存の仕組みが読めなければ、送らない", async () => {
    const unit = openTab();
    unit.tab.isReadable = false;
    const { desk, view, press } = unit.show();
    await desk.appear();
    const deliver = replying(SUCCESS);

    await desk.send(CONTENT, press(), deliver);

    expect(view().phase).toBe("unverifiable");
    expect(deliver).not.toHaveBeenCalled();
  });

  it("期限を過ぎて送らなかったら、控えを消し、送っていないと伝える", async () => {
    const unit = openTab();
    const { desk, view } = unit.show();

    await desk.send(CONTENT, 0, replying({ status: "expired" }));

    expect(unit.stored()).toBeNull();
    expect(view()).toMatchObject({
      phase: "clear",
      state: { status: "error", formError: expect.stringContaining("時間がたった") },
    });
  });

  it("初めての送信を、送る前の検証が断ったら、控えを消し、次は新しいキーで送る", async () => {
    const unit = openTab();
    const { desk, view, press } = unit.show();
    const deliver = replying(UNCLASSIFIED, SUCCESS);

    await desk.send(CONTENT, 0, deliver);

    expect(unit.stored()).toBeNull();
    expect(view()).toMatchObject({ phase: "clear", outcomeOpen: false, state: UNCLASSIFIED });

    await desk.send(CONTENT, press(), deliver);

    const [first, second] = deliver.mock.calls.map(([delivery]) => delivery.key);
    expect(second).not.toBe(first);
  });

  // ----- 結果が分からないとき -----
  it("結果が分からなければ控えを残し、送り直しは最初のキー、内容、封で行う", async () => {
    const unit = openTab();
    const { desk, view, press } = unit.show();
    const deliver = replying(UNAVAILABLE, SUCCESS);

    await desk.send(CONTENT, 0, deliver);

    expect(unit.stored()).not.toBeNull();
    expect(view()).toMatchObject({ phase: "restored", outcomeOpen: true, state: UNAVAILABLE });

    await desk.send([["body", "書き換えた文"]], press(), deliver);

    const [first, second] = deliver.mock.calls.map(([delivery]) => delivery);
    expect(second).toStrictEqual(first);
    expect(unit.seal).toHaveBeenCalledTimes(1);
    expect(unit.stored()).toBeNull();
  });

  it("送り直しているあいだは回を増やし、結果が分からないままだと示す", async () => {
    const unit = openTab();
    const { desk, view, press } = unit.show();
    await desk.send(CONTENT, 0, replying(UNAVAILABLE));
    const answer = deferred<Reply>();

    const sending = desk.send(CONTENT, press(), () => answer.promise);

    expect(view()).toMatchObject({ phase: "sending", outcomeOpen: true });
    expect(JSON.parse(unit.stored() ?? "null")).toMatchObject({ round: 2 });

    answer.settle(SUCCESS);
    await sending;
  });

  it.each([
    ["送る前の検証", UNCLASSIFIED],
    ["権限の不足", failedActionState({ kind: ErrorKind.PERMISSION_DENIED })],
    ["処理中の競合", failedActionState({ kind: ErrorKind.CONFLICT })],
  ] as const)("送り直しを%sで断られても、控えを残す", async (_name, refusal) => {
    const unit = openTab();
    const { desk, view, press } = unit.show();
    await desk.send(CONTENT, 0, replying(UNAVAILABLE));

    await desk.send(CONTENT, press(), replying(refusal));

    expect(unit.stored()).not.toBeNull();
    expect(view()).toMatchObject({ phase: "restored", outcomeOpen: true, state: refusal });
  });

  it("送る口が例外を投げても、控えを残し、結果が分からないとする", async () => {
    const unit = openTab();
    const { desk, view } = unit.show();

    await desk.send(CONTENT, 0, () => Promise.reject(new TypeError("failed to fetch")));

    expect(unit.stored()).not.toBeNull();
    expect(view()).toMatchObject({
      phase: "restored",
      state: { status: "error", kind: ErrorKind.UNAVAILABLE },
    });
  });

  it("送る口が別の画面へ移そうとしたら、控えを残したまま、移る合図を渡す", async () => {
    const unit = openTab();
    const { desk } = unit.show();

    await expect(
      desk.send(CONTENT, 0, () => Promise.resolve().then(() => redirect("/login"))),
    ).rejects.toMatchObject({ digest: expect.stringContaining("NEXT_REDIRECT") });

    expect(unit.stored()).not.toBeNull();
  });

  it("やり直すと決めたら、控えを消し、欄は残し、次は新しいキーで送る", async () => {
    const unit = openTab();
    const { desk, view, press } = unit.show();
    const deliver = replying(UNAVAILABLE, SUCCESS);
    await desk.send(CONTENT, 0, deliver);
    const { fill } = view();

    await desk.revise(press());

    expect(unit.stored()).toBeNull();
    expect(view()).toMatchObject({ phase: "clear", state: { status: "idle" } });
    expect(view().fill).toBe(fill);

    await desk.send(CONTENT, press(), deliver);

    const [first, second] = deliver.mock.calls.map(([delivery]) => delivery.key);
    expect(second).not.toBe(first);
  });

  // ----- 前の控えが残っているとき -----
  it("開けた控えは欄に入れるだけで、押すまで送らない", async () => {
    const unit = openTab();
    unit.putEarlier();
    unit.open.mockResolvedValueOnce(OPENED);
    const { desk, view, press } = unit.show();

    await desk.appear();

    expect(view()).toMatchObject({
      phase: "restored",
      outcomeOpen: true,
      fill: { content: EARLIER },
      state: { status: "error", formError: expect.stringContaining("確かめられていません") },
    });

    const deliver = replying(SUCCESS);
    await desk.send(CONTENT, press(), deliver);

    expect(deliver.mock.calls).toMatchObject([[{ key: EARLIER_KEY, content: EARLIER }]]);
    expect(unit.stored()).toBeNull();
  });

  it("現れる前に描かれたボタンでは、控えがあれば何も送らない", async () => {
    const unit = openTab();
    unit.putEarlier();
    unit.open.mockResolvedValueOnce(OPENED);
    const { desk } = unit.show();
    const deliver = replying(SUCCESS);

    await desk.send(CONTENT, 0, deliver);

    expect(deliver).not.toHaveBeenCalled();
    expect(unit.seal).not.toHaveBeenCalled();
  });

  it("前の送信が成立していたら、控えを消し、成立を 1 回だけ知らせる", async () => {
    const unit = openTab();
    unit.putEarlier();
    unit.open.mockResolvedValueOnce({ kind: "settled" });
    const { desk, view } = unit.show();

    await desk.appear();

    expect(unit.stored()).toBeNull();
    expect(view()).toMatchObject({
      phase: "clear",
      earlierCompletions: 1,
      state: { status: "idle" },
    });
  });

  it("期限の過ぎた控えは、何も知らせずに消す", async () => {
    const unit = openTab();
    unit.putEarlier();
    unit.open.mockResolvedValueOnce({ kind: "expired" });
    const { desk, view } = unit.show();

    await desk.appear();

    expect(unit.stored()).toBeNull();
    expect(view()).toMatchObject({ phase: "clear", earlierCompletions: 0 });
  });

  it("読めない形の控えは消して、送れる状態になる", async () => {
    const unit = openTab();
    unit.put("{");
    const { desk, view } = unit.show();

    await desk.appear();

    expect(unit.stored()).toBeNull();
    expect(view().phase).toBe("clear");
  });

  it("後の版が置いた控えは残し、確かめられないとする", async () => {
    const unit = openTab();
    unit.put(JSON.stringify({ v: 2, at: 0 }));
    const { desk, view } = unit.show();

    await desk.appear();

    expect(unit.stored()).not.toBeNull();
    expect(view().phase).toBe("unverifiable");
  });

  it.each([
    ["開かない", () => Promise.resolve<HeldOpening>({ kind: "withheld" })],
    ["通信に失敗した", () => Promise.reject<HeldOpening>(new TypeError("failed to fetch"))],
  ])("控えが%sときは残し、確かめ直すと開ける", async (_name, answer) => {
    const unit = openTab();
    unit.putEarlier();
    unit.open.mockImplementationOnce(answer).mockResolvedValueOnce(OPENED);
    const { desk, view, press } = unit.show();

    await desk.appear();

    expect(view()).toMatchObject({ phase: "unverifiable", fill: null });
    expect(unit.stored()).not.toBeNull();

    await desk.recheck(press());

    expect(view()).toMatchObject({ phase: "restored", fill: { content: EARLIER } });
  });

  it("掃除がこの控えを消したら、戻した内容を捨てる。ほかの控えの知らせでは変わらない", async () => {
    const unit = openTab();
    unit.putEarlier();
    unit.open.mockResolvedValueOnce(OPENED);
    const { desk, view } = unit.show();
    await desk.appear();

    await desk.sweep("held-submission:other");

    expect(view().phase).toBe("restored");

    unit.clear();
    await desk.sweep(unit.heldKey);

    expect(view()).toMatchObject({ phase: "clear", fill: { content: null } });
  });

  // ----- 人が替わったとき -----
  it("開けているあいだに印が替わったら、届いた内容を使わずに確かめ直す", async () => {
    const unit = openTab();
    unit.putEarlier();
    const late = deferred<HeldOpening>();
    unit.open.mockReturnValueOnce(late.promise);
    const { desk, view } = unit.show();
    const appearing = desk.appear();

    unit.tab.pair = "b";
    await desk.changePair();
    late.settle(OPENED);
    await appearing;

    expect(unit.open).toHaveBeenCalledTimes(2);
    expect(view()).toMatchObject({ phase: "unverifiable", fill: null });
    expect(unit.stored()).not.toBeNull();
  });

  it("印が同じなら、確かめ直さない", async () => {
    const unit = openTab();
    unit.putEarlier();
    const { desk } = unit.show();
    await desk.appear();

    await desk.changePair();

    expect(unit.open).toHaveBeenCalledTimes(1);
  });

  // ----- 画面を離れたとき -----
  it("封を頼んでいるあいだに離れたら、頼みを打ち切り、送らず、順番を空ける", async () => {
    const unit = openTab();
    const late = deferred<Awaited<ReturnType<HeldPorts["seal"]>>>();
    unit.seal.mockReturnValueOnce(late.promise);
    const first = unit.show();
    const deliver = replying(SUCCESS);
    const sending = first.desk.send(CONTENT, 0, deliver);

    first.desk.leave();
    late.settle({ key: unit.heldKey, value: createHeldValue(0, "late") });
    await sending;

    expect(unit.seal.mock.calls[0]?.[1].aborted).toBe(true);
    expect(deliver).not.toHaveBeenCalled();
    expect(unit.stored()).toBeNull();

    const next = replying(SUCCESS);
    await unit.show().desk.send(CONTENT, 0, next);

    expect(next).toHaveBeenCalledTimes(1);
  });

  it("離れた後に成立したら、控えを残し、次に開いた画面が知らせてから消す", async () => {
    const unit = openTab();
    const answer = deferred<Reply>();
    const onCompleted = vi.fn();
    const first = unit.show();
    const sending = first.desk.send(CONTENT, 0, () => answer.promise, { onCompleted });
    await vi.waitFor(() => expect(first.view().phase).toBe("sending"));

    first.desk.leave();
    answer.settle(SUCCESS);
    await sending;

    expect(onCompleted).not.toHaveBeenCalled();
    expect(unit.stored()).not.toBeNull();

    const second = unit.show();
    await second.desk.appear();

    expect(second.view()).toMatchObject({ phase: "clear", earlierCompletions: 1 });
    expect(unit.stored()).toBeNull();
    expect(unit.open).not.toHaveBeenCalled();
  });

  it("離れると、戻した内容を画面から捨てる", async () => {
    const unit = openTab();
    unit.putEarlier();
    unit.open.mockResolvedValueOnce(OPENED);
    const { desk, view } = unit.show();
    await desk.appear();

    desk.leave();

    expect(view()).toMatchObject({ phase: "resting", fill: { content: null } });
    expect(unit.stored()).not.toBeNull();
  });

  // ----- 待つ長さ -----
  it("封は 5 秒、開けるのは 12 秒まで待つ", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    const unit = openTab();
    await unit.show().desk.send(CONTENT, 0, replying(UNAVAILABLE));

    await unit.show().desk.appear();

    expect(timeout.mock.calls).toStrictEqual([[5_000], [12_000]]);
  });
});
