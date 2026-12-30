import { redirect } from "next/navigation";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createAppError } from "@/errors/app-error";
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
type Desk = ReturnType<typeof createHeldDesk<void, string>>;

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
  const tab = {
    pair: "a",
    isReadable: true,
    isWritable: true,
    isRemovable: true,
    onRead: (): void => undefined,
  };
  const sealed = new Map<string, HeldOpening>();
  const seal = vi.fn<HeldPorts["seal"]>(({ key, content }) => {
    const value = createHeldValue(0, `${person}/${key}`);
    sealed.set(value.seal, { kind: "opened", key, content });

    return Promise.resolve({ key: heldKey, value });
  });
  const open = vi.fn<HeldPorts["open"]>(() => Promise.resolve({ kind: "withheld" }));
  const ports: HeldPorts = {
    readPair: () => tab.pair,
    readItem: (key) => {
      tab.onRead();

      return tab.isReadable ? { kind: "read", value: items.get(key) ?? null } : { kind: "failed" };
    },
    writeItem: (key, value) => {
      if (!tab.isWritable) return false;
      items.set(key, value);

      return true;
    },
    removeItem: (key, expected) => {
      if (!tab.isRemovable) return false;
      if (items.get(key) === expected) items.delete(key);

      return true;
    },
    seal,
    open,
  };

  function show({ keepsCompleted }: { readonly keepsCompleted?: boolean } = {}) {
    const views: HeldView<void, string>[] = [];
    const desk = createHeldDesk<void, string>({
      subject: { operation: "plain", target: null, person },
      heldKey,
      conflict: "in-progress",
      ports,
      ...(keepsCompleted === undefined ? {} : { keepsCompleted }),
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
    /** 封をした時のキーと内容で開ける。 */
    openAsSealed: () =>
      open.mockImplementation(({ value }) =>
        Promise.resolve(sealed.get(value.seal) ?? { kind: "withheld" }),
      ),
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

  it("成立した後も中身を残すよう頼むと、欄を空にせずに成立を出し、離れると空にする", async () => {
    const unit = openTab();
    const { desk, view } = unit.show({ keepsCompleted: true });
    await desk.appear();

    await desk.send(CONTENT, view().revision, replying(SUCCESS));

    expect(unit.stored()).toBeNull();
    expect(view()).toMatchObject({ phase: "clear", state: { status: "success" }, fill: null });

    desk.leave();

    expect(view()).toMatchObject({
      phase: "resting",
      state: { status: "idle" },
      fill: { content: null },
    });
  });

  it("同じ控えを使う form が 2 つあり、同時に送っても、封を頼むのは 1 つだけ", async () => {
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

  it("封を待つあいだにもう一度押しても、送るのも成立を受けるのも、受け付けた押下の方にする", async () => {
    const unit = openTab();
    const sealing = deferred<Awaited<ReturnType<HeldPorts["seal"]>>>();
    unit.seal.mockReturnValueOnce(sealing.promise);
    const { desk, press } = unit.show();
    const accepted = { deliver: replying(SUCCESS), onCompleted: vi.fn() };
    const ignored = { deliver: replying(SUCCESS), onCompleted: vi.fn() };

    const sending = desk.send(CONTENT, 0, accepted.deliver, accepted);
    await desk.send(CONTENT, press(), ignored.deliver, ignored);
    sealing.settle({ key: unit.heldKey, value: createHeldValue(0, `${unit.heldKey}/seal`) });
    await sending;

    expect(accepted.deliver).toHaveBeenCalledOnce();
    expect(accepted.onCompleted).toHaveBeenCalledOnce();
    expect(ignored.deliver).not.toHaveBeenCalled();
    expect(ignored.onCompleted).not.toHaveBeenCalled();
  });

  it("封を待つあいだに印が続けて替わっても、替わった回数だけ頼み直し、最後の封で 1 回だけ送る", async () => {
    const unit = openTab();
    const late = [
      deferred<Awaited<ReturnType<HeldPorts["seal"]>>>(),
      deferred<Awaited<ReturnType<HeldPorts["seal"]>>>(),
    ] as const;
    unit.seal.mockReturnValueOnce(late[0].promise).mockReturnValueOnce(late[1].promise);
    const { desk, view } = unit.show();
    const deliver = replying(SUCCESS);

    const sending = desk.send(CONTENT, 0, deliver);
    unit.tab.pair = "b";
    const second = desk.changePair();
    unit.tab.pair = "a";
    const third = desk.changePair();
    await desk.changePair();
    late[0].settle({ key: unit.heldKey, value: createHeldValue(0, "late-0") });
    late[1].settle({ key: unit.heldKey, value: createHeldValue(0, "late-1") });
    await Promise.all([sending, second, third]);

    expect(unit.seal).toHaveBeenCalledTimes(3);
    expect(unit.seal.mock.lastCall?.[0].content).toEqual(CONTENT);
    expect(deliver).toHaveBeenCalledTimes(1);
    expect(deliver.mock.calls[0]?.[0].key).toBe(unit.seal.mock.lastCall?.[0].key);
    expect(["late-0", "late-1"]).not.toContain(deliver.mock.calls[0]?.[0].seal);
    expect(view()).toMatchObject({ phase: "clear", state: SUCCESS });
  });

  it("封を頼み直したら、前の頼みを打ち切り、押した form は、頼み直した側の画面遷移の合図を受ける", async () => {
    const unit = openTab();
    unit.seal.mockReturnValueOnce(deferred<Awaited<ReturnType<HeldPorts["seal"]>>>().promise);
    const { desk } = unit.show();

    const sending = desk.send(CONTENT, 0, () => Promise.resolve().then(() => redirect("/done")));
    unit.tab.pair = "b";
    await Promise.all([
      expect(sending).rejects.toMatchObject({ digest: expect.stringContaining("NEXT_REDIRECT") }),
      expect(desk.changePair()).resolves.toBeUndefined(),
    ]);

    expect(unit.seal.mock.calls[0]?.[1].aborted).toBe(true);
  });

  it("封を頼み直しているあいだは、前の頼みの答えが先に届いても、押した form を待たせる", async () => {
    const unit = openTab();
    const first = deferred<Awaited<ReturnType<HeldPorts["seal"]>>>();
    const second = deferred<Awaited<ReturnType<HeldPorts["seal"]>>>();
    unit.seal.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const { desk } = unit.show();
    const onCompleted = vi.fn();
    const onSettled = vi.fn();

    const sending = desk.send(CONTENT, 0, replying(SUCCESS), { onCompleted }).then(onSettled);
    unit.tab.pair = "b";
    await desk.changePair();
    first.settle({ key: unit.heldKey, value: createHeldValue(0, "late") });
    await first.promise;
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(onSettled).not.toHaveBeenCalled();

    second.settle({ key: unit.heldKey, value: createHeldValue(0, "latest") });
    await sending;

    expect(onCompleted).toHaveBeenCalledTimes(1);
  });

  it("封を待つのをやめた後の押下は、前の頼みの答えを待たずに、自分の送信の終わりまで待つ", async () => {
    const unit = openTab();
    const first = deferred<Awaited<ReturnType<HeldPorts["seal"]>>>();
    unit.seal.mockReturnValueOnce(first.promise);
    const { desk, view, press } = unit.show();
    const ignored = replying(SUCCESS);
    const abandoned = desk.send(CONTENT, 0, ignored);
    unit.putEarlier();
    unit.tab.pair = "b";
    await desk.changePair();
    await abandoned;
    expect(unit.seal.mock.calls[0]?.[1].aborted).toBe(true);
    unit.clear();
    await desk.recheck(press());
    const deliver = replying(SUCCESS);

    await desk.send(CONTENT, press(), deliver);

    expect(deliver).toHaveBeenCalledTimes(1);
    expect(view()).toMatchObject({ phase: "clear", state: SUCCESS });

    const shown = view();
    first.settle({ key: unit.heldKey, value: createHeldValue(0, "late") });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(ignored).not.toHaveBeenCalled();
    expect(view()).toBe(shown);
  });

  it.each([
    { result: "届いた", isAnswered: true },
    { result: "失敗した", isAnswered: false },
  ])(
    "前の頼みが$resultのと同時に印が替わっても、押した form だけが、頼み直した側の画面遷移の合図を受ける",
    async ({ isAnswered }) => {
      const unit = openTab();
      const first = Promise.withResolvers<Awaited<ReturnType<HeldPorts["seal"]>>>();
      unit.seal.mockReturnValueOnce(first.promise);
      const { desk } = unit.show();
      const deliver = vi.fn(() => Promise.resolve().then(() => redirect("/done")));

      const sending = desk.send(CONTENT, 0, deliver);
      if (isAnswered) first.resolve({ key: unit.heldKey, value: createHeldValue(0, "late") });
      else first.reject(new Error("届きません"));
      unit.tab.pair = "b";
      await Promise.all([
        expect(sending).rejects.toMatchObject({ digest: expect.stringContaining("NEXT_REDIRECT") }),
        expect(desk.changePair()).resolves.toBeUndefined(),
      ]);

      expect(unit.seal).toHaveBeenCalledTimes(2);
      expect(deliver).toHaveBeenCalledTimes(1);
    },
  );

  it("取りやめた頼みが後から失敗しても捨て、次の押下の画面遷移の合図は、次に押した form が受ける", async () => {
    const unit = openTab();
    const first = Promise.withResolvers<Awaited<ReturnType<HeldPorts["seal"]>>>();
    const second = Promise.withResolvers<Awaited<ReturnType<HeldPorts["seal"]>>>();
    unit.seal.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const { desk, press } = unit.show();
    const ignored = replying(SUCCESS);
    const abandoned = desk.send(CONTENT, 0, ignored);
    unit.putEarlier();
    unit.tab.pair = "b";
    await desk.changePair();
    unit.clear();
    await desk.recheck(press());
    const deliver = vi.fn(() => Promise.resolve().then(() => redirect("/done")));

    const sending = desk.send(CONTENT, press(), deliver);
    unit.tab.pair = "a";
    first.reject(new Error("届きません"));
    second.resolve({ key: unit.heldKey, value: createHeldValue(0, "late") });

    await Promise.all([
      expect(abandoned).resolves.toBeUndefined(),
      expect(sending).rejects.toMatchObject({ digest: expect.stringContaining("NEXT_REDIRECT") }),
    ]);

    expect(ignored).not.toHaveBeenCalled();
    expect(unit.seal).toHaveBeenCalledTimes(3);
    expect(deliver).toHaveBeenCalledTimes(1);
  });

  it("次の封を待つあいだに、知らせ終えた成立がもう一度届き、控えを消せなければ、成立でなく、送っていないと伝える", async () => {
    const unit = openTab();
    const { desk, view, press } = unit.show();
    const late = deferred<Reply>();
    const earlier = vi.fn<HeldDeliver<void, string>>(() => late.promise);
    const first = desk.send(CONTENT, 0, earlier);
    await vi.waitFor(() => expect(earlier).toHaveBeenCalled());
    const kept = unit.stored() ?? "";
    desk.leave();
    unit.open.mockResolvedValueOnce({ kind: "settled" });
    await desk.appear();
    expect(view().phase).toBe("clear");
    const sealing = deferred<Awaited<ReturnType<HeldPorts["seal"]>>>();
    unit.seal.mockReturnValueOnce(sealing.promise);
    const deliver = replying(SUCCESS);

    const second = desk.send(CONTENT, press(), deliver);
    unit.put(kept);
    unit.tab.isRemovable = false;
    late.settle(SUCCESS);
    await first;

    expect(view()).toMatchObject({
      phase: "unverifiable",
      state: { status: "error", formError: expect.stringContaining("控えを置けなかった") },
    });

    sealing.settle({ key: unit.heldKey, value: createHeldValue(0, "late") });
    await second;

    expect(deliver).not.toHaveBeenCalled();
  });

  it("封を待つあいだに別の人へ替わったら、送らずに、人が変わったと伝え、欄は変えない", async () => {
    const unit = openTab();
    const first = deferred<Awaited<ReturnType<HeldPorts["seal"]>>>();
    unit.seal
      .mockReturnValueOnce(first.promise)
      .mockRejectedValueOnce(createAppError(ErrorKind.VIEWER_CHANGED));
    const { desk, view } = unit.show();
    const deliver = replying(SUCCESS);

    const sending = desk.send(CONTENT, 0, deliver);
    unit.tab.pair = "b";
    first.settle({ key: unit.heldKey, value: createHeldValue(0, "late") });
    await sending;

    expect(unit.seal).toHaveBeenCalledTimes(2);
    expect(deliver).not.toHaveBeenCalled();
    expect(unit.stored()).toBeNull();
    expect(view()).toMatchObject({
      phase: "clear",
      fill: null,
      state: { status: "error", kind: ErrorKind.VIEWER_CHANGED },
    });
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
    expect(view()).toMatchObject({
      phase: "unverifiable",
      fill: { content: null },
      state: { status: "idle" },
    });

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

    expect(deliver).toHaveBeenCalledTimes(2);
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
    ["権限の不足", failedActionState<void>({ kind: ErrorKind.PERMISSION_DENIED })],
    ["処理中の競合", failedActionState<void>({ kind: ErrorKind.CONFLICT })],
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

    expect(deliver).toHaveBeenCalledTimes(2);
    const [first, second] = deliver.mock.calls.map(([delivery]) => delivery.key);
    expect(second).not.toBe(first);
  });

  it("やり直すと決めても、控えを消せなければ、中身を捨てて確かめられないとする", async () => {
    const unit = openTab();
    const { desk, view, press } = unit.show();
    await desk.send(CONTENT, 0, replying(UNAVAILABLE));
    unit.tab.isRemovable = false;

    await desk.revise(press());

    expect(unit.stored()).not.toBeNull();
    expect(view()).toMatchObject({ phase: "unverifiable", fill: { content: null } });
  });

  // ----- 成立した控えを消せないとき -----
  it("成立を 1 回だけ伝え、開き直しても、開けず、送らず、知らせ直さない", async () => {
    const unit = openTab();
    unit.tab.isRemovable = false;
    const { desk, view } = unit.show();
    const deliver = replying(SUCCESS);

    await desk.send(CONTENT, 0, deliver);

    expect(unit.stored()).not.toBeNull();
    expect(view()).toMatchObject({ state: SUCCESS, fill: { content: null } });

    unit.tab.isRemovable = true;
    desk.leave();
    await desk.appear();

    expect(view()).toMatchObject({ phase: "clear", earlierCompletions: 0 });
    expect(unit.stored()).toBeNull();
    expect(unit.open).not.toHaveBeenCalled();
    expect(deliver).toHaveBeenCalledOnce();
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

    expect(deliver.mock.calls).toEqual([
      [{ key: EARLIER_KEY, seal: expect.stringMatching(/\/earlier$/) }],
    ]);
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

  it("読めない形の控えを消せなければ、確かめられないとする", async () => {
    const unit = openTab();
    unit.put("broken");
    unit.tab.isRemovable = false;
    const { desk, view } = unit.show();

    await desk.appear();

    expect(view().phase).toBe("unverifiable");
  });

  it("読めない形の控えを消す直前に、保存の仕組みが読めなくなったら、控えを残し、確かめられないとする", async () => {
    const unit = openTab();
    unit.put("broken");
    let reads = 0;
    unit.tab.onRead = () => {
      reads += 1;
      if (reads === 2) unit.tab.isReadable = false;
    };
    const { desk, view } = unit.show();

    await desk.appear();

    expect(reads).toBe(3);
    expect(unit.stored()).toBe("broken");
    expect(view().phase).toBe("unverifiable");
  });

  it("描き直す前のボタンで確かめ直しても、開けず、送っていないという知らせを残す", async () => {
    const unit = openTab();
    unit.tab.isWritable = false;
    const { desk, view, press } = unit.show();
    await desk.send(CONTENT, 0, replying());
    const shown = view();
    expect(shown).toMatchObject({ phase: "unverifiable", state: { status: "error" } });
    unit.putEarlier();

    await desk.recheck(press() - 1);

    expect(unit.open).not.toHaveBeenCalled();
    expect(view()).toEqual(shown);
  });

  it("開けてもらう前に控えが無くなったら、開けてもらわずに、送れる状態にする", async () => {
    const unit = openTab();
    unit.putEarlier();
    let reads = 0;
    unit.tab.onRead = () => {
      reads += 1;
      if (reads === 2) unit.clear();
    };
    const { desk, view } = unit.show();

    await desk.appear();

    expect(unit.open).not.toHaveBeenCalled();
    expect(view()).toMatchObject({ phase: "clear", fill: null, earlierCompletions: 0 });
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

  describe.each([
    { route: "確かめ直した", returns: false },
    { route: "離れて戻った", returns: true },
  ])("壊れた控えを消せないまま、$routeとき", ({ returns }) => {
    it.each([
      { result: "消せるようになっても", isRemovable: true, phase: "clear" },
      { result: "まだ消せなくても", isRemovable: false, phase: "unverifiable" },
    ])("印が替わったら、控えを$result、欄を空にする", async ({ isRemovable, phase }) => {
      const unit = openTab();
      const { desk, view, press } = unit.show();
      await desk.appear();
      unit.put("{");
      unit.tab.isRemovable = false;
      await desk.send(CONTENT, press(), replying(SUCCESS));
      if (returns) {
        desk.leave();
        await desk.appear();
      } else {
        await desk.recheck(press());
      }
      expect(view()).toMatchObject({ phase: "unverifiable", fill: null });

      unit.tab.isRemovable = isRemovable;
      unit.tab.pair = "b";
      await desk.changePair();

      expect(view()).toMatchObject({ phase, fill: { content: null } });
    });
  });

  it.each([
    { situation: "控えが無い", stored: null, isReadable: true, phase: "clear" },
    {
      situation: "後の版の控えがある",
      stored: JSON.stringify({ v: 2, at: 0 }),
      isReadable: true,
      phase: "unverifiable",
    },
    {
      situation: "控えを読めない",
      stored: JSON.stringify(createHeldValue(0, "unreadable")),
      isReadable: false,
      phase: "unverifiable",
    },
  ])(
    "控えを置けずに確かめられないまま、印が替わったら、$situationときも、控えを残し、欄を空にする",
    async ({ stored, isReadable, phase }) => {
      const unit = openTab();
      unit.tab.isWritable = false;
      const { desk, view } = unit.show();
      await desk.send(CONTENT, 0, replying(SUCCESS));
      expect(view()).toMatchObject({ phase: "unverifiable", fill: null });
      if (stored !== null) unit.put(stored);
      unit.tab.isReadable = isReadable;

      unit.tab.pair = "b";
      await desk.changePair();

      expect(view()).toMatchObject({ phase, fill: { content: null } });
      expect(unit.stored()).toBe(stored);
    },
  );

  it("控えが開かずに確かめられないまま、印が替わったら、欄を空にしてから開け、開いた内容を戻す", async () => {
    const unit = openTab();
    unit.putEarlier();
    const stored = unit.stored();
    const opening = deferred<HeldOpening>();
    unit.open.mockResolvedValueOnce({ kind: "withheld" }).mockReturnValueOnce(opening.promise);
    const { desk, view } = unit.show();
    await desk.appear();
    expect(view()).toMatchObject({ phase: "unverifiable", fill: null });

    unit.tab.pair = "b";
    const changing = desk.changePair();

    expect(view()).toMatchObject({ phase: "checking", fill: { content: null } });

    opening.settle(OPENED);
    await changing;

    expect(view()).toMatchObject({ phase: "restored", fill: { content: EARLIER } });
    expect(unit.stored()).toBe(stored);
  });

  it("印が替わった直後に続けて 2 回押しても、1 回の送信として送る", async () => {
    const unit = openTab();
    const { desk, view, press } = unit.show();
    await desk.appear();
    const deliver = replying(SUCCESS);
    const revision = press();

    unit.tab.pair = "b";
    await Promise.all([
      desk.send(CONTENT, revision, deliver),
      desk.send(CONTENT, revision, deliver),
    ]);

    expect(unit.seal).toHaveBeenCalledTimes(1);
    expect(deliver).toHaveBeenCalledTimes(1);
    expect(view()).toMatchObject({ phase: "clear", state: SUCCESS });
  });

  describe.each([
    { situation: "印が同じまま", pair: "a" },
    { situation: "印が替わった直後に", pair: "b" },
  ])("$situation押したとき", ({ pair }) => {
    it("壊れた控えを片付けてから、1 回で送る", async () => {
      const unit = openTab();
      const { desk, view, press } = unit.show();
      await desk.appear();
      unit.put("{");
      const deliver = replying(SUCCESS);

      unit.tab.pair = pair;
      await desk.send(CONTENT, press(), deliver);

      expect(deliver).toHaveBeenCalledTimes(1);
      expect(view()).toMatchObject({ phase: "clear", state: SUCCESS });
      expect(unit.stored()).toBeNull();
    });

    it("壊れた控えを消せなければ、送らず、欄を空にせず、直ればまた送れる", async () => {
      const unit = openTab();
      const { desk, view, press } = unit.show();
      await desk.appear();
      unit.put("{");
      unit.tab.isRemovable = false;
      const deliver = replying(SUCCESS);

      unit.tab.pair = pair;
      await desk.send(CONTENT, press(), deliver);

      expect(unit.seal).not.toHaveBeenCalled();
      expect(deliver).not.toHaveBeenCalled();
      expect(view()).toMatchObject({
        phase: "unverifiable",
        fill: null,
        state: { status: "error", formError: expect.stringContaining("控えを置けなかった") },
      });

      await desk.recheck(press());

      expect(view()).toMatchObject({ phase: "unverifiable", fill: null });

      unit.tab.isRemovable = true;
      await desk.recheck(press());
      await desk.send(CONTENT, press(), deliver);

      expect(deliver).toHaveBeenCalledTimes(1);
      expect(view()).toMatchObject({ phase: "clear", state: SUCCESS });
    });

    it("知らせ終えた控えを消せない間は送らずに知らせ、消せるようになれば、押した内容を 1 回で送る", async () => {
      const unit = openTab();
      const { desk, view, press } = unit.show();
      await desk.appear();
      unit.tab.isRemovable = false;
      const deliver = replying(SUCCESS, SUCCESS);
      await desk.send(CONTENT, press(), deliver);
      expect(view()).toMatchObject({ phase: "uncleared", state: SUCCESS });
      const next: HeldContent = [["body", "次の本文"]];
      const { fill } = view();

      unit.tab.pair = pair;
      await desk.send(next, press(), deliver);

      expect(deliver).toHaveBeenCalledTimes(1);
      expect(view()).toMatchObject({
        phase: "unverifiable",
        state: { status: "error", formError: expect.stringContaining("控えを置けなかった") },
      });

      await desk.recheck(press());
      expect(view().phase).toBe("uncleared");
      expect(view().fill).toBe(fill);

      unit.tab.isRemovable = true;
      await desk.send(next, press(), deliver);

      expect(deliver).toHaveBeenCalledTimes(2);
      expect(unit.seal.mock.lastCall?.[0].content).toEqual(next);
      expect(view().phase).toBe("clear");
    });
  });

  it("印が替わった直後の押下でも、画面を開いた人と違うと断られたら、送らず理由を出す", async () => {
    const unit = openTab();
    const { desk, view, press } = unit.show();
    await desk.appear();
    unit.seal.mockRejectedValueOnce(createAppError(ErrorKind.VIEWER_CHANGED));
    const deliver = replying(SUCCESS);

    unit.tab.pair = "b";
    await desk.send(CONTENT, press(), deliver);

    expect(deliver).not.toHaveBeenCalled();
    expect(unit.stored()).toBeNull();
    expect(view()).toMatchObject({
      phase: "clear",
      state: { status: "error", kind: ErrorKind.VIEWER_CHANGED },
    });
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

  it("離れた後に成立したら、控えを残し、戻ったときに知らせ、控えを消す", async () => {
    const unit = openTab();
    const answer = deferred<Reply>();
    const onCompleted = vi.fn();
    const { desk, view } = unit.show();
    const sending = desk.send(CONTENT, 0, () => answer.promise, { onCompleted });
    await vi.waitFor(() => expect(view().phase).toBe("sending"));

    desk.leave();
    answer.settle(SUCCESS);
    await sending;

    expect(onCompleted).not.toHaveBeenCalled();
    expect(unit.stored()).not.toBeNull();

    unit.open.mockResolvedValueOnce(OPENED);
    await desk.appear();

    expect(view()).toMatchObject({
      phase: "clear",
      fill: { content: null },
      earlierCompletions: 1,
    });
    expect(onCompleted).not.toHaveBeenCalled();
    expect(unit.stored()).toBeNull();
  });

  it("離れた後に成立しても、本人だと確かめられなければ、知らせず、控えを残す", async () => {
    const unit = openTab();
    const answer = deferred<Reply>();
    const { desk, view } = unit.show();
    const sending = desk.send(CONTENT, 0, () => answer.promise);
    await vi.waitFor(() => expect(view().phase).toBe("sending"));
    desk.leave();
    answer.settle(SUCCESS);
    await sending;

    await desk.appear();

    expect(view()).toMatchObject({ phase: "unverifiable", earlierCompletions: 0 });
    expect(unit.stored()).not.toBeNull();
  });

  it.each([
    ["画面を離れたら", (_unit: ReturnType<typeof openTab>, desk: Desk) => desk.leave()],
    [
      "ログインの印の組が替わったら",
      (unit: ReturnType<typeof openTab>, desk: Desk) => {
        unit.tab.pair = "b";

        return desk.changePair();
      },
    ],
  ])("知らせた前の成立は、%s消す", async (_name, happen) => {
    const unit = openTab();
    unit.putEarlier();
    unit.open.mockResolvedValueOnce({ kind: "settled" });
    const { desk, view } = unit.show();
    await desk.appear();
    expect(view().earlierCompletions).toBe(1);

    await happen(unit, desk);

    expect(view().earlierCompletions).toBe(0);
  });

  // ----- 前の答えを待つあいだに離れて戻ったとき -----
  /** 答えを待つあいだに離れ、戻ろうとしているところ。 */
  async function leaveWhileWaiting() {
    const unit = openTab();
    unit.openAsSealed();
    const answer = deferred<Reply>();
    const shown = unit.show();
    const onCompleted = vi.fn();
    const sending = shown.desk.send(CONTENT, 0, () => answer.promise, { onCompleted });
    await vi.waitFor(() => expect(shown.view().phase).toBe("sending"));
    shown.desk.leave();
    const succeed = async () => {
      answer.settle(SUCCESS);
      await sending;
    };

    return { ...shown, unit, onCompleted, succeed };
  }

  it("戻した画面に前の送信の成立が届いたら、前の成立として知らせ、欄を空にし、控えを消す", async () => {
    const { desk, onCompleted, succeed, unit, view } = await leaveWhileWaiting();
    await desk.appear();
    expect(view()).toMatchObject({ phase: "restored", fill: { content: CONTENT } });

    await succeed();

    expect(view()).toMatchObject({
      phase: "clear",
      state: { status: "idle" },
      fill: { content: null },
      earlierCompletions: 1,
    });
    expect(onCompleted).not.toHaveBeenCalled();
    expect(unit.stored()).toBeNull();
  });

  it("別の送信を戻した画面に前の成立が届いたら、戻した内容と控えを残し、知らせるだけにする", async () => {
    const { desk, onCompleted, succeed, unit, view } = await leaveWhileWaiting();
    unit.putEarlier();
    const kept = unit.stored();
    unit.open.mockResolvedValue(OPENED);
    await desk.appear();

    await succeed();

    expect(view()).toMatchObject({
      phase: "restored",
      fill: { content: EARLIER },
      earlierCompletions: 1,
    });
    expect(onCompleted).not.toHaveBeenCalled();
    expect(unit.stored()).toBe(kept);
  });

  // ----- 前の答えを待つあいだに送り直したとき -----
  /** 答えを待つあいだに離れて戻り、同じ画面から送り直したところ。 */
  async function resendWhileWaiting() {
    const unit = openTab();
    unit.openAsSealed();
    const earlier = deferred<Reply>();
    const shown = unit.show();
    const { desk, view, press } = shown;
    const first = vi.fn<HeldDeliver<void, string>>(() => earlier.promise);
    const sending = desk.send(CONTENT, 0, first);
    await vi.waitFor(() => expect(first).toHaveBeenCalledOnce());
    desk.leave();
    await desk.appear();
    const again = replying(SUCCESS);
    const onCompleted = vi.fn();
    const resending = desk.send(CONTENT, press(), again, { onCompleted });
    const settle = async (reply: Reply) => {
      earlier.settle(reply);
      await Promise.all([sending, resending]);
    };

    return { ...shown, unit, view, first, again, onCompleted, settle };
  }

  it("送信中と伝え、前の答えが届くまで送らない", async () => {
    const { again, settle, view } = await resendWhileWaiting();

    expect(view()).toMatchObject({ phase: "sending", outcomeOpen: true });
    expect(again).not.toHaveBeenCalled();

    await settle(UNAVAILABLE);
  });

  it("前の送信が成立したら、送らずに成立として扱う", async () => {
    const { again, onCompleted, settle, unit, view } = await resendWhileWaiting();

    await settle(SUCCESS);

    expect(again).not.toHaveBeenCalled();
    expect(onCompleted).toHaveBeenCalledOnce();
    expect(view()).toMatchObject({
      phase: "clear",
      state: SUCCESS,
      fill: { content: null },
      earlierCompletions: 0,
    });
    expect(unit.stored()).toBeNull();
  });

  it.each([
    ["結果が分からなければ", UNAVAILABLE],
    ["断られても、控えを残したまま", UNCLASSIFIED],
  ])("前の送信の%s、同じ封で送る", async (_name, reply) => {
    const { again, first, settle, unit, view } = await resendWhileWaiting();
    const kept: (string | null)[] = [];
    again.mockReset().mockImplementation(() => {
      kept.push(unit.stored());

      return Promise.resolve(SUCCESS);
    });

    await settle(reply);

    expect(again).toHaveBeenCalledOnce();
    expect(again.mock.calls[0]?.[0]).toStrictEqual(first.mock.calls[0]?.[0]);
    expect(kept).toEqual([expect.stringContaining('"round":2')]);
    expect(view()).toMatchObject({ phase: "clear", state: SUCCESS });
  });

  it("待つあいだにまた離れたら、送らない", async () => {
    const { again, desk, settle, unit } = await resendWhileWaiting();

    desk.leave();
    await settle(UNAVAILABLE);

    expect(again).not.toHaveBeenCalled();
    expect(unit.stored()).not.toBeNull();
  });

  it("同じ控えを使うもう 1 つの form が送り直しを待つあいだに、送った form が成立を出したら、送らず、知らせ直さない", async () => {
    const unit = openTab();
    unit.openAsSealed();
    const earlier = deferred<Reply>();
    const first = unit.show();
    const sending = first.desk.send(CONTENT, 0, () => earlier.promise);
    await vi.waitFor(() => expect(first.view().phase).toBe("sending"));
    const second = unit.show();
    await second.desk.appear();
    const again = replying(SUCCESS);
    const resending = second.desk.send(CONTENT, second.press(), again);

    earlier.settle(SUCCESS);
    await Promise.all([sending, resending]);

    expect(again).not.toHaveBeenCalled();
    expect(first.view().state).toEqual(SUCCESS);
    expect(second.view()).toMatchObject({
      phase: "clear",
      fill: { content: null },
      earlierCompletions: 0,
    });
    expect(unit.stored()).toBeNull();
  });

  it("開け直して知らせた成立は、送り直しの答えが後から成立で届いても、知らせ直さない", async () => {
    const unit = openTab();
    const { desk, press, view } = unit.show();
    await desk.send(CONTENT, 0, replying(UNAVAILABLE));
    const answer = deferred<Reply>();
    const again = vi.fn<HeldDeliver<void, string>>(() => answer.promise);
    const onCompleted = vi.fn();
    const resending = desk.send(CONTENT, press(), again, { onCompleted });
    await vi.waitFor(() => expect(again).toHaveBeenCalledOnce());
    desk.leave();
    unit.open.mockResolvedValueOnce({ kind: "settled" });
    await desk.appear();
    expect(view()).toMatchObject({ phase: "clear", earlierCompletions: 1 });

    answer.settle(SUCCESS);
    await resending;

    expect(view()).toMatchObject({ phase: "clear", earlierCompletions: 1 });
    expect(onCompleted).not.toHaveBeenCalled();
    expect(unit.stored()).toBeNull();
  });

  // ----- いま送っても捨てるとき -----
  it("ほかの送信を扱っているあいだと、描き直す前のボタンでは、捨てると答える", async () => {
    const { desk, press } = openTab().show();
    await desk.appear();
    const drawn = press();
    expect(desk.ignoresSend(drawn)).toBe(false);
    const answer = deferred<Reply>();

    const sending = desk.send(CONTENT, drawn, () => answer.promise);
    expect(desk.ignoresSend(press())).toBe(true);
    answer.settle(UNAVAILABLE);
    await sending;

    expect(desk.ignoresSend(drawn)).toBe(true);
    expect(desk.ignoresSend(press())).toBe(false);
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
