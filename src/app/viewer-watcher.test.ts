// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PersonalViews, ViewerAnswer, ViewerQuestion, ViewerReply } from "@/model/viewer";

import { TURN_LIMIT_MS, TURN_RETRY_MS } from "./viewer-turns";
import { ViewerWatcher } from "./viewer-watcher";

type Sent = {
  readonly question: ViewerQuestion;
  readonly signal: AbortSignal;
  readonly answer: (answer: ViewerAnswer, validForMs?: number) => Promise<void>;
};

const cookies = vi.hoisted(() => ({ pair: "x", readCount: 0 }));
const sent = vi.hoisted<{ current: Sent[] }>(() => ({ current: [] }));

vi.mock("@/capabilities/use-viewer-pair", () => ({
  readViewerPair: () => {
    cookies.readCount += 1;

    return cookies.pair;
  },
}));
vi.mock("@/adapters/client/http/viewer-check", () => ({
  checkViewer: (question: ViewerQuestion, signal: AbortSignal) =>
    new Promise<ViewerReply>((resolve) => {
      sent.current.push({
        question,
        signal,
        answer: async (answer, validForMs) => {
          resolve({ answer, validForMs });
          await settle();
        },
      });
    }),
}));

const PERSON: ViewerQuestion = { viewer: "a", viewedAs: "person", attempt: null };
const ADMIN: ViewerQuestion = { ...PERSON, viewedAs: "admin" };

/** cookie の変化を知らせないブラウザーで、組を読み直す間隔。 */
const COOKIE_REREAD_MS = 2000;

/** 決まった通信と答えを流しきる。 */
const settle = () => vi.advanceTimersByTimeAsync(0);

const stops: (() => void)[] = [];

/** 見張りを始め、区画を置く手段と、最後に届いた見え方を持つ。見せてよい区画は、遅らせなければその場で見せる。 */
function watch({ isListening = true, isSlow = false } = {}) {
  const views: PersonalViews["views"][] = [];
  const reasons: string[][] = [];
  const watcher = new ViewerWatcher((next) => {
    views.push(next.views);
    reasons.push([...next.reasons]);
    if (isSlow) return;
    for (const [id, { kind }] of next.views) {
      if (kind === "ready") queueMicrotask(() => watcher.reveal(id));
    }
  });
  if (isListening) stops.push(watcher.listen());

  return {
    watcher,
    views,
    reasons: () => reasons.at(-1),
    view: (id: string) => views.at(-1)?.get(id)?.kind ?? "shown",
    place: async (id: string, question = PERSON, pair = cookies.pair) => {
      const element = document.body.appendChild(document.createElement("div"));
      watcher.arrive(id, { question, pair, origin: null }, element);
      await settle();

      return element;
    },
  };
}

/** 区画の照会の行方を、届いた順にためる聞き手。 */
function hear() {
  const heard: string[] = [];

  return {
    heard,
    hearing: {
      onAsked: (id: number) => void heard.push(`asked ${id}`),
      onConfirmed: (id: number) => void heard.push(`confirmed ${id}`),
      onDropped: (id: number) => void heard.push(`dropped ${id}`),
    },
  };
}

/** 画面が前にあるかを替えて知らせる。 */
function turnPage(state: DocumentVisibilityState): void {
  vi.spyOn(document, "visibilityState", "get").mockReturnValue(state);
  document.dispatchEvent(new Event("visibilitychange"));
}

beforeEach(() => {
  vi.useFakeTimers();
  cookies.pair = "x";
  sent.current = [];
});

afterEach(() => {
  for (const stop of stops.splice(0)) stop();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("ViewerWatcher", () => {
  // ----- 訊くとき -----
  it("同じ時に現れた区画の、同じ問いは 1 度の通信で訊く", async () => {
    const { watcher } = watch();
    for (const [id, question] of [
      ["r1", PERSON],
      ["r2", PERSON],
      ["r3", ADMIN],
    ] as const) {
      watcher.arrive(id, { question, pair: "x", origin: null }, document.body);
    }
    await settle();

    expect(sent.current.map(({ question }) => question)).toEqual([PERSON, ADMIN]);
  });

  it("窓が選ばれたとき、画面が前に出たとき、残されたページへ戻ったときに訊く", async () => {
    const { place } = watch();
    await place("r");

    window.dispatchEvent(new Event("focus"));
    await settle();
    turnPage("hidden");
    turnPage("visible");
    await settle();
    window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
    await settle();

    expect(sent.current).toHaveLength(4);
  });

  it("人か、登録の試行が違えば、別の通信で訊き、答えも分ける", async () => {
    const first: ViewerQuestion = { viewer: "a", viewedAs: "registration", attempt: "1" };
    const second: ViewerQuestion = { ...first, attempt: "2" };
    const other: ViewerQuestion = { ...first, viewer: "b" };
    const { watcher, view } = watch();
    for (const [id, question] of [
      ["r1", first],
      ["r2", second],
      ["r3", other],
    ] as const) {
      watcher.arrive(id, { question, pair: "w", origin: null }, document.body);
    }
    await settle();
    expect(sent.current.map(({ question }) => question)).toEqual([first, second, other]);

    await sent.current[0]?.answer("same");
    await sent.current[1]?.answer("lapsed");

    expect(["r1", "r2", "r3"].map(view)).toEqual(["shown", "discarded", "hidden"]);
  });

  it("画面を移ったと知らされたら、残っている区画の分を訊く", async () => {
    const { watcher, place } = watch();
    await place("r");
    watcher.move();
    await settle();

    expect(sent.current).toHaveLength(2);
  });

  it("初めてページを開いた知らせでは訊かない", async () => {
    const { place } = watch();
    await place("r");

    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: false }));
    await settle();

    expect(sent.current).toHaveLength(1);
  });

  it("裏で開いた画面は、前に出るまで訊かない", async () => {
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    const { place } = watch();
    await place("r");
    expect(sent.current).toHaveLength(0);

    turnPage("visible");
    await settle();

    expect(sent.current).toHaveLength(1);
  });

  it("送る前にやめた照会は、送らない", async () => {
    const { watcher } = watch();
    watcher.arrive("r", { question: PERSON, pair: "x", origin: null }, document.body);
    turnPage("hidden");
    await settle();

    expect(sent.current).toHaveLength(0);
  });

  // ----- 見え方を配るとき -----
  it("cookie の変化の知らせで見えなくし、同じ人なら戻す", async () => {
    const cookieStore = new EventTarget();
    vi.stubGlobal("cookieStore", cookieStore);
    const { place, view } = watch();
    await place("r");

    cookies.pair = "y";
    cookieStore.dispatchEvent(new Event("change"));
    expect(view("r")).toBe("hidden");
    expect(sent.current[0]?.signal.aborted).toBe(true);
    await settle();
    await sent.current[1]?.answer("same");

    expect(view("r")).toBe("shown");
  });

  it("cookie の変化を知らせないブラウザーでは、一定の間隔で組を読み直し、替わっていれば見えなくする", async () => {
    const { place, view } = watch();
    await place("r");
    await sent.current[0]?.answer("same");
    await vi.advanceTimersByTimeAsync(COOKIE_REREAD_MS);
    expect(sent.current).toHaveLength(1);
    expect(view("r")).toBe("shown");

    cookies.pair = "y";
    await vi.advanceTimersByTimeAsync(COOKIE_REREAD_MS - 1);
    expect(view("r")).toBe("shown");
    await vi.advanceTimersByTimeAsync(1);

    expect(view("r")).toBe("hidden");
    expect(sent.current).toHaveLength(2);
  });

  it("cookie の変化を知らせるブラウザーでは、時間が過ぎても読み直さない", async () => {
    vi.stubGlobal("cookieStore", new EventTarget());
    const { place, view } = watch();
    await place("r");
    await sent.current[0]?.answer("same");

    cookies.pair = "y";
    await vi.advanceTimersByTimeAsync(COOKIE_REREAD_MS * 2);

    expect(view("r")).toBe("shown");
  });

  it("組の読み直しは、画面が裏にある間は止め、前に出たら続ける", async () => {
    const { place, view } = watch();
    await place("r");
    await sent.current[0]?.answer("same");
    turnPage("hidden");
    cookies.pair = "y";
    await vi.advanceTimersByTimeAsync(COOKIE_REREAD_MS * 2);
    expect(view("r")).toBe("shown");

    turnPage("visible");
    await settle();
    await sent.current[1]?.answer("same");
    expect(view("r")).toBe("shown");
    cookies.pair = "z";
    await vi.advanceTimersByTimeAsync(COOKIE_REREAD_MS);

    expect(view("r")).toBe("hidden");
  });

  it.each([
    {
      title: "前に出たまま、ページが戻る",
      comeBack: () =>
        void window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })),
    },
    {
      title: "裏に回り、前に出てからページが戻る",
      comeBack: () => {
        turnPage("hidden");
        turnPage("visible");
        window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
      },
    },
    {
      title: "裏に回り、ページが戻ってから前に出る",
      comeBack: () => {
        turnPage("hidden");
        window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
        turnPage("visible");
      },
    },
  ])(
    "組の読み直しは、ページを離れたら止め、残されたページへ戻ったら、同じ間隔で続ける: $title",
    async ({ comeBack }) => {
      const { place } = watch();
      /** 照会に答え終えてから 1 つの間隔が過ぎるまでに、組を読んだ回数。 */
      const readsPerInterval = async () => {
        for (const { answer } of sent.current) await answer("same");
        const before = cookies.readCount;
        await vi.advanceTimersByTimeAsync(COOKIE_REREAD_MS);

        return cookies.readCount - before;
      };
      await place("r");
      const usual = await readsPerInterval();
      expect(usual).toBeGreaterThan(0);

      window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));
      await settle();
      const readCount = cookies.readCount;
      await vi.advanceTimersByTimeAsync(COOKIE_REREAD_MS * 2);
      expect(cookies.readCount).toBe(readCount);

      comeBack();
      await settle();

      expect(await readsPerInterval()).toBe(usual);
    },
  );

  it("確かめている間に組がもう一度替わったら、前の答えが後から届いても戻さず、新しい答えに従う", async () => {
    const { place, view } = watch();
    await place("r");
    cookies.pair = "y";
    window.dispatchEvent(new Event("focus"));
    await settle();
    cookies.pair = "z";
    window.dispatchEvent(new Event("focus"));
    await settle();

    await sent.current[1]?.answer("same");
    expect(view("r")).toBe("hidden");
    await sent.current[2]?.answer("changed");

    expect(view("r")).toBe("discarded");
  });

  it("見えているかを訊かれたら、知らせより先に組を読み、替わっていればその場で見えなくする", async () => {
    const { place, view, watcher } = watch();
    await place("r");
    await sent.current[0]?.answer("same");
    expect(watcher.isShown("r")).toBe(true);

    cookies.pair = "y";

    expect(watcher.isShown("r")).toBe(false);
    expect(view("r")).toBe("hidden");
  });

  it("知らない区画は、見えていると答える", () => {
    expect(watch({ isListening: false }).watcher.isShown("r")).toBe(true);
    expect(watch().watcher.isShown("r")).toBe(true);
  });

  it("違う組で描いた区画は、置いたその場で見えなくする", () => {
    const { watcher, view } = watch({ isListening: false });
    watcher.arrive("r", { question: PERSON, pair: "w", origin: null }, document.body);

    expect(view("r")).toBe("hidden");
  });

  it("違う人なら、捨てた理由を配る", async () => {
    const { place, views } = watch();
    await place("r");
    await sent.current[0]?.answer("changed");

    expect(views.at(-1)?.get("r")).toEqual({ kind: "discarded", reason: "changed" });
  });

  it("捨てた理由は、訊いた分の答えがそろってから配る", async () => {
    const { watcher, reasons } = watch();
    watcher.arrive("r1", { question: PERSON, pair: "x", origin: null }, document.body);
    watcher.arrive("r2", { question: ADMIN, pair: "x", origin: null }, document.body);
    await settle();

    await sent.current[1]?.answer("lapsed");
    expect(reasons()).toEqual([]);
    await sent.current[0]?.answer("same");

    expect(reasons()).toEqual(["lapsed"]);
  });

  it("画面から外れた区画の理由は配らない", async () => {
    const { watcher, place, view, reasons } = watch();
    await place("r");
    await sent.current[0]?.answer("changed");
    expect(reasons()).toEqual(["changed"]);

    watcher.leave("r");

    expect(view("r")).toBe("discarded");
    expect(reasons()).toEqual([]);
  });

  it("見えている区画が増えても、同じ人だと分かっても、減っても、配らない", async () => {
    const { watcher, place, views } = watch();
    await place("r1");
    await sent.current[0]?.answer("same");
    const gone = await place("r2");
    watcher.leave("r2");
    gone.remove();
    await settle();

    expect(views).toEqual([]);
  });

  it("見え方が変わらなければ、配り直さない", async () => {
    const { place, views } = watch();
    await place("r", PERSON, "w");
    const count = views.length;

    window.dispatchEvent(new Event("focus"));
    await settle();

    expect(views).toHaveLength(count);
  });

  it("まとめて訊いた分が失敗したら、間を置いて 1 度だけ訊き直す", async () => {
    const { watcher } = watch();
    for (const id of ["r1", "r2"]) {
      watcher.arrive(id, { question: PERSON, pair: "x", origin: null }, document.body);
    }
    await settle();
    await sent.current[0]?.answer("failed");

    await vi.advanceTimersByTimeAsync(TURN_RETRY_MS - 1);
    expect(sent.current).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);

    expect(sent.current).toHaveLength(2);
  });

  // ----- 見せるとき -----
  it("答えが届いても、見せるまでは、確かめ終えただけで、見えてはいないと答える", async () => {
    const { place, view, watcher } = watch({ isSlow: true });
    await place("r", PERSON, "w");
    expect(watcher.isConfirmed("r")).toBe(false);
    await sent.current[0]?.answer("same");
    expect(view("r")).toBe("ready");
    expect([watcher.isConfirmed("r"), watcher.isShown("r")]).toEqual([true, false]);

    expect(watcher.reveal("r")).toBe(true);

    expect(view("r")).toBe("shown");
    expect([watcher.isConfirmed("r"), watcher.isShown("r")]).toEqual([true, true]);
  });

  it("使える間を過ぎてから見せようとしたら断り、訊き直す", async () => {
    const { place, view, watcher } = watch({ isSlow: true });
    await place("r", PERSON, "w");
    await sent.current[0]?.answer("same", 100);
    vi.setSystemTime(Date.now() + 100);

    expect(watcher.reveal("r")).toBe(false);
    expect(view("r")).toBe("hidden");
    await settle();
    expect(sent.current).toHaveLength(2);
  });

  it("見せている区画を見せようとしても、訊き直さない", async () => {
    const { place, watcher } = watch();
    await place("r", PERSON, "w");
    await sent.current[0]?.answer("same", 100);
    vi.setSystemTime(Date.now() + TURN_LIMIT_MS);

    expect(watcher.reveal("r")).toBe(true);
    await settle();
    expect(sent.current).toHaveLength(1);
  });

  it("知らない区画は、見せてよく、確かめ終えていると答える", () => {
    const { watcher } = watch();

    expect([watcher.reveal("r"), watcher.isConfirmed("r")]).toEqual([true, true]);
  });

  // ----- 時間が過ぎたとき -----
  it("見えないまま時間が過ぎたら捨て、通信もやめる", async () => {
    const { place, views } = watch();
    await place("r", PERSON, "w");

    await vi.advanceTimersByTimeAsync(TURN_LIMIT_MS);

    expect(views.at(-1)?.get("r")).toEqual({ kind: "discarded", reason: "unconfirmed" });
    expect(sent.current[0]?.signal.aborted).toBe(true);
  });

  it.each([
    { title: "止まらない時計", clockOf: () => Date },
    { title: "壁の時計", clockOf: () => performance },
  ])("片方の時計が止まっていても、$title の進みで数える", async ({ clockOf }) => {
    const stopped = clockOf();
    vi.spyOn(stopped, "now").mockReturnValue(0);
    const { place, view } = watch();
    await place("r", PERSON, "w");

    await vi.advanceTimersByTimeAsync(TURN_LIMIT_MS);

    expect([Date.now(), performance.now()].filter((now) => now === 0)).toHaveLength(1);
    expect(view("r")).toBe("discarded");
  });

  it.each([
    { title: "止まらない時計だけが進んだ", clockOf: () => performance },
    { title: "壁の時計だけが進んだ", clockOf: () => Date },
  ])("$title 間に使える間を過ぎた答えでは、戻さずに訊き直す", async ({ clockOf }) => {
    const clock = clockOf();
    const { place, view } = watch();
    await place("r", PERSON, "w");
    const later = clock.now() + 2000;
    vi.spyOn(clock, "now").mockReturnValue(later);
    await sent.current[0]?.answer("same", 1500);
    expect(view("r")).toBe("hidden");

    await vi.advanceTimersByTimeAsync(TURN_RETRY_MS);
    expect(sent.current).toHaveLength(2);
    await sent.current[1]?.answer("same", 1500);

    expect(view("r")).toBe("shown");
  });

  it("どの区画にも囲まれていない所で断られても、出ている区画を見えなくして訊き、後から現れた区画は隠さない", async () => {
    const { watcher, place, view } = watch();
    await place("r");
    await sent.current[0]?.answer("same");
    const hearing = watcher.hear("outside", {
      onAsked: vi.fn(),
      onConfirmed: vi.fn(),
      onDropped: vi.fn(),
    });

    hearing.refuse();
    hearing.stop();
    expect(view("r")).toBe("hidden");
    await settle();
    expect(sent.current).toHaveLength(2);
    await place("notice");
    expect(view("notice")).toBe("shown");

    for (const { answer } of sent.current.slice(1)) await answer("same");
    expect(view("r")).toBe("shown");
  });

  // ----- 区画が外れたとき -----
  it("画面から外れても残っている区画は覚え、無くなった区画は忘れる", async () => {
    const { watcher, place, views } = watch();
    const kept = await place("kept", PERSON, "w");
    const gone = await place("gone", PERSON, "w");
    watcher.leave("kept");
    watcher.leave("gone");
    gone.remove();
    await settle();
    expect([...(views.at(-1)?.keys() ?? [])]).toEqual(["kept"]);

    kept.remove();
    window.dispatchEvent(new Event("focus"));
    await settle();

    expect(views.at(-1)?.size).toBe(0);
  });

  it("要素が文書から外れていても、画面から外れた知らせが届くまでは、区画を忘れない", async () => {
    const { watcher, place } = watch();
    const element = await place("r");
    element.remove();
    window.dispatchEvent(new Event("focus"));
    await settle();

    cookies.pair = "y";
    expect(watcher.isShown("r")).toBe(false);

    watcher.leave("r");
    await settle();
    expect(watcher.isShown("r")).toBe(true);
  });

  it.each([
    { title: "画面に出ていた", isBehind: false },
    { title: "裏に残っていた", isBehind: true },
  ])(
    "$title区画が無くなるのと同じ描画で現れた写しは、元の見え方を引き継ぐ",
    async ({ isBehind }) => {
      const { watcher, place, view, views } = watch();
      const origin = await place("r", PERSON, "w");
      watcher.leave("r");
      if (isBehind) await settle();
      origin.remove();

      watcher.arrive("new", { question: PERSON, pair: "x", origin: null }, document.body);
      watcher.reveal("new");
      watcher.arrive("copy", { question: PERSON, pair: "x", origin: "r" }, document.body);
      expect([view("new"), view("copy")]).toEqual(["shown", "hidden"]);
      await settle();

      expect([...(views.at(-1)?.keys() ?? [])]).toEqual(["copy"]);

      cookies.pair = "y";
      window.dispatchEvent(new Event("focus"));
      expect(view("new")).toBe("hidden");
    },
  );

  it.each([
    { title: "時刻の読み直し", interrupt: (look: () => void) => look() },
    {
      title: "フォーカスの知らせ",
      interrupt: () => void window.dispatchEvent(new Event("focus")),
    },
  ])(
    "元が無くなってから写しが現れるまでに$titleが挟まっても、元の見え方を引き継ぐ",
    async ({ interrupt }) => {
      const { watcher, place, view } = watch();
      const origin = await place("r");
      watcher.leave("r");
      await settle();
      const { look } = watcher.hear("r", hear().hearing);
      origin.remove();
      interrupt(look);

      watcher.arrive("copy", { question: PERSON, pair: "x", origin: "r" }, document.body);

      expect(view("copy")).toBe("shown");

      cookies.pair = "y";
      window.dispatchEvent(new Event("focus"));
      expect(view("copy")).toBe("hidden");
    },
  );

  it("元の期限が過ぎた後に、元が無くなって現れた写しは、次の答えまで見せない", async () => {
    const { watcher, place, view } = watch({ isSlow: true });
    const origin = await place("r");
    cookies.pair = "y";
    window.dispatchEvent(new Event("focus"));
    await settle();
    await sent.current[1]?.answer("same", 100);
    expect(view("r")).toBe("ready");
    watcher.leave("r");
    await vi.advanceTimersByTimeAsync(100);
    const { look } = watcher.hear("r", hear().hearing);
    origin.remove();
    look();

    watcher.arrive("copy", { question: PERSON, pair: "y", origin: "r" }, document.body);
    expect(watcher.reveal("copy")).toBe(false);
    await settle();
    await sent.current.at(-1)?.answer("same");

    expect(watcher.reveal("copy")).toBe(true);
  });

  it("入れ替わりに無くなった区画の問いは、訊かない", async () => {
    const { watcher, place } = watch();
    const old = await place("old", ADMIN);
    await sent.current[0]?.answer("same");
    watcher.leave("old");
    old.remove();

    await place("new");

    expect(sent.current.slice(1).map(({ question }) => question)).toEqual([PERSON]);
  });

  it("無くなった区画の送った照会は打ち切らず、まだ送っていない分だけをやめる", async () => {
    const { watcher, place, view } = watch();
    const old = await place("old", ADMIN);
    await place("r");
    const before = sent.current.length;
    watcher.leave("old");
    old.remove();
    watcher.move();
    await settle();

    expect(sent.current.slice(before).map(({ question }) => question)).toEqual([PERSON]);
    expect(sent.current[0]?.signal.aborted).toBe(false);
    await sent.current[0]?.answer("changed");

    expect(view("r")).toBe("discarded");
  });

  it("区画を 1 つも置く前に外れた知らせが届いても、何も配らない", async () => {
    const { watcher, views } = watch({ isListening: false });
    watcher.leave("unknown");
    await settle();

    expect(views).toEqual([]);
  });

  // ----- 区画の照会を聞くとき -----
  it("訊いたことと、本人のままだったことを、同じ番号で知らせる", async () => {
    const { watcher, place } = watch();
    await place("r");
    await sent.current[0]?.answer("same");
    const { hearing, heard } = hear();
    watcher.hear("r", hearing).ask();
    await settle();
    await sent.current[1]?.answer("same");

    expect(sent.current).toHaveLength(2);
    expect(heard).toEqual(["asked 2", "confirmed 2"]);
  });

  it("捨てた区画には、後から訊いた分に本人だと答えが届いても、確かめられなかったと知らせる", async () => {
    const { watcher, place, view } = watch();
    await place("r");
    const { hearing, heard } = hear();
    watcher.hear("r", hearing).ask();
    await settle();
    await sent.current[0]?.answer("changed");
    await sent.current[1]?.answer("same");

    expect(heard).toEqual(["asked 2", "dropped 1", "dropped 2"]);
    expect(view("r")).toBe("discarded");
  });

  it("断られたことを伝える口は、その場で見えなくして訊き、前から待っていた照会に本人だと答えが届いても、確かめられなかったと知らせる", async () => {
    const { watcher, place, view } = watch();
    await place("r");
    const { hearing, heard } = hear();
    watcher.hear("r", hearing).refuse();
    expect(view("r")).toBe("hidden");
    expect(watcher.isShown("r")).toBe(false);
    await settle();
    await sent.current[0]?.answer("same");
    expect(heard).toEqual(["asked 2", "dropped 1"]);
    expect(view("r")).toBe("hidden");
    await sent.current[1]?.answer("same");

    expect(heard).toEqual(["asked 2", "dropped 1", "confirmed 2"]);
    expect(view("r")).toBe("shown");
  });

  it("送る前に断られたら、断られた後の分と 1 つの通信にまとめ、後の分だけを確かめ終えたと知らせる", async () => {
    const { watcher, place, view } = watch();
    const placed = place("r");
    const { hearing, heard } = hear();
    watcher.hear("r", hearing).refuse();
    await placed;
    expect(sent.current).toHaveLength(1);
    await sent.current[0]?.answer("same");

    expect(heard).toEqual(["asked 2", "dropped 1", "confirmed 2"]);
    expect(view("r")).toBe("shown");
  });

  it("読み直す口は、印が替わっていなければ何もせず、替わっていればその場で見えなくする", async () => {
    const { watcher, place, view } = watch();
    await place("r");
    const { look } = watcher.hear("r", hear().hearing);
    look();
    await settle();
    expect(sent.current).toHaveLength(1);
    expect(view("r")).toBe("shown");

    cookies.pair = "y";
    look();

    expect(view("r")).toBe("hidden");
  });

  it("読み直す口は、待つ期限を過ぎた照会を、時計の知らせを待たずに終える", async () => {
    const { watcher, place } = watch();
    await place("r");
    const { hearing, heard } = hear();
    const { ask, look } = watcher.hear("r", hearing);
    ask();
    await settle();
    look();
    expect(heard).toEqual(["asked 2"]);

    vi.setSystemTime(Date.now() + TURN_LIMIT_MS);
    look();

    expect(heard).toEqual(["asked 2", "dropped 1", "dropped 2"]);
  });

  it("ほかのきっかけで訊いたことも知らせる", async () => {
    const { watcher, place } = watch();
    await place("r");
    await sent.current[0]?.answer("same");
    const { hearing, heard } = hear();
    watcher.hear("r", hearing);
    window.dispatchEvent(new Event("focus"));

    expect(heard).toEqual(["asked 2"]);
  });

  it.each<ViewerAnswer>(["failed", "changed", "lapsed", "signed-out"])(
    "答えが %s なら、確かめられなかったと知らせる",
    async (answer) => {
      const { watcher, place } = watch();
      await place("r");
      const { hearing, heard } = hear();
      watcher.hear("r", hearing);
      await sent.current[0]?.answer(answer);

      expect(heard).toEqual(["dropped 1"]);
    },
  );

  it("待つ時間か、使える間を過ぎて届いた答えは、本人だと言っていても、確かめられなかったと知らせる", async () => {
    const { watcher, place } = watch();
    await place("r");
    const { hearing, heard } = hear();
    watcher.hear("r", hearing);
    await sent.current[0]?.answer("same", 0);
    expect(heard).toEqual(["dropped 1"]);

    window.dispatchEvent(new Event("focus"));
    await settle();
    const later = Date.now() + TURN_LIMIT_MS;
    vi.spyOn(Date, "now").mockReturnValue(later);
    await sent.current[1]?.answer("same");

    expect(heard).toEqual(["dropped 1", "asked 2", "dropped 2"]);
  });

  it("組が替わってやめた照会は、確かめられなかったと知らせ、訊き直したことを続けて知らせる", async () => {
    const { watcher, place } = watch();
    await place("r");
    const { hearing, heard } = hear();
    const { ask } = watcher.hear("r", hearing);
    cookies.pair = "y";
    ask();
    await settle();
    expect(heard).toEqual(["dropped 1", "asked 2"]);

    await sent.current[1]?.answer("same");

    expect(heard).toEqual(["dropped 1", "asked 2", "confirmed 2"]);
  });

  it("別の問いの区画のことと、置いていない区画のことは知らせない", async () => {
    const { watcher, place } = watch();
    await place("r");
    await sent.current[0]?.answer("same");
    const { hearing, heard } = hear();
    const unknown = hear();
    watcher.hear("r", hearing);
    watcher.hear("unknown", unknown.hearing);
    await place("admin", ADMIN);

    expect(heard).toEqual(["asked 2"]);
    expect(unknown.heard).toEqual([]);
  });

  it("聞くのをやめたら、知らせない", async () => {
    const { watcher, place } = watch();
    await place("r");
    const { hearing, heard } = hear();
    watcher.hear("r", hearing).stop();
    await sent.current[0]?.answer("same");

    expect(heard).toEqual([]);
  });

  // ----- 答えを待たなくなったとき -----
  it.each([
    { title: "画面が裏に回ったら", leave: () => turnPage("hidden") },
    {
      title: "ページを離れたら",
      leave: () => void window.dispatchEvent(new Event("pagehide")),
    },
  ])("$title、送っている通信をやめる", async ({ leave }) => {
    const { place } = watch();
    await place("r");
    expect(sent.current[0]?.signal.aborted).toBe(false);

    leave();

    expect(sent.current[0]?.signal.aborted).toBe(true);
  });

  it("後から訊いた答えが先に決まったら、同じ問いの前の通信だけをやめる", async () => {
    const { watcher } = watch();
    watcher.arrive("r1", { question: PERSON, pair: "x", origin: null }, document.body);
    watcher.arrive("r2", { question: ADMIN, pair: "x", origin: null }, document.body);
    await settle();
    window.dispatchEvent(new Event("focus"));
    await settle();
    const [person, admin, laterPerson] = sent.current;
    expect(laterPerson?.question).toEqual(PERSON);

    await laterPerson?.answer("same");

    expect(person?.signal.aborted).toBe(true);
    expect(admin?.signal.aborted).toBe(false);
  });

  // ----- 見張りをやめたとき -----
  it("通信と時計を止め、知らせを受けない。もう一度始めれば続きから見張る", async () => {
    const { watcher, place, view } = watch({ isListening: false });
    const stop = watcher.listen();
    await place("r", PERSON, "w");
    stop();
    expect(sent.current[0]?.signal.aborted).toBe(true);

    window.dispatchEvent(new Event("focus"));
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(TURN_LIMIT_MS - 1);
    expect(sent.current).toHaveLength(1);
    expect(view("r")).toBe("hidden");

    await vi.advanceTimersByTimeAsync(1);
    expect(view("r")).toBe("hidden");
    stops.push(watcher.listen());

    expect(view("r")).toBe("discarded");
  });
});
