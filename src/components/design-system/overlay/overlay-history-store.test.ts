// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from "vitest";

import {
  createOverlayHistoryStore,
  type OverlayHistoryStore,
  type Surface,
} from "./overlay-history-store";

type Entry = { readonly state: unknown; readonly url: string };

/** タブの履歴。`go` は頼まれた件数を溜めるだけで、`arrive` を呼ぶまで届かない。 */
type Tab = {
  readonly entries: () => readonly Entry[];
  readonly requested: () => readonly number[];
  /** 溜まっている先頭の `go` を届ける。 */
  readonly arrive: () => void;
  /** 溜まっている先頭の `go` を捨てる。 */
  readonly drop: () => void;
  /** 溜まっている先頭の `go` を、並びから外れた 1 件へ届ける。 */
  readonly arriveDetached: (entry: Entry | undefined) => void;
  /** 利用者が、履歴を件数だけ動かす。 */
  readonly press: (delta: number) => void;
};

function openTab(): Tab {
  const show = window.history.replaceState.bind(window.history);
  let entries: Entry[] = [
    { state: null, url: `${window.location.origin}/before` },
    { state: { router: "一覧" }, url: `${window.location.origin}/list` },
  ];
  let index = 1;
  let requested: { readonly delta: number; readonly from: number }[] = [];

  const land = (entry: Entry | undefined) => {
    show(entry?.state ?? null, "", entry?.url);
    window.dispatchEvent(new PopStateEvent("popstate"));
  };
  const entryOf = (state: unknown, url: string | URL | null | undefined): Entry => ({
    state,
    url: new URL(url ?? window.location.href, window.location.href).href,
  });
  const press = (delta: number) => {
    if (entries[index + delta] === undefined) return;

    index += delta;
    land(entries[index]);
  };

  show(entries[1]?.state, "", entries[1]?.url);
  vi.spyOn(window.history, "replaceState").mockImplementation((state, _title, url) => {
    const entry = entryOf(state, url);
    entries = entries.with(index, entry);
    show(entry.state, "", entry.url);
  });
  vi.spyOn(window.history, "pushState").mockImplementation((state, _title, url) => {
    const entry = entryOf(state, url);
    entries = [...entries.slice(0, index + 1), entry];
    index += 1;
    show(entry.state, "", entry.url);
  });
  vi.spyOn(window.history, "go").mockImplementation((delta = 0) => {
    requested = [...requested, { delta, from: index }];
  });
  vi.spyOn(History.prototype, "length", "get").mockImplementation(() => entries.length);

  return {
    entries: () => entries,
    requested: () => requested.map(({ delta }) => delta),
    arrive() {
      const [first, ...rest] = requested;
      requested = rest;
      press(first?.delta ?? 0);
    },
    drop() {
      requested = requested.slice(1);
    },
    arriveDetached(entry) {
      const [first, ...rest] = requested;
      requested = rest;
      index = (first?.from ?? index) + (first?.delta ?? 0);
      land(entry);
    },
    press,
  };
}

/** ルーターが画面を移す。名札は写さない。 */
function navigate(store: OverlayHistoryStore, kind: "push" | "replace", url: string) {
  window.history[kind === "push" ? "pushState" : "replaceState"]({ router: url }, "", url);
  store.sync(url.includes("?") ? url : `${url}?`);
}

function settled(): Promise<void> {
  return Promise.resolve();
}

type Watched = Surface & { readonly ask: Mock<() => void>; readonly dismiss: Mock<() => void> };

function closing(store: OverlayHistoryStore, depth = 0): Watched {
  const surface: Watched = {
    depth,
    ask: vi.fn(() => store.hide(surface)),
    dismiss: vi.fn(() => store.hide(surface)),
  };

  return surface;
}

function refusing(store: OverlayHistoryStore): Watched {
  const surface: Watched = {
    depth: 0,
    ask: vi.fn(() => store.answer(surface)),
    dismiss: vi.fn(() => store.hide(surface)),
  };

  return surface;
}

let tab: Tab;
const router = vi.fn();

/** 受け手を登録した store を作る。ルーターは、その後に登録する。 */
function start(): OverlayHistoryStore {
  const store = createOverlayHistoryStore();
  store.listen();
  window.addEventListener("popstate", router);

  return store;
}

/** 文書に登録した受け手を外す。store は自分では外さない。 */
function removeListeners() {
  for (const [type, listener, options] of vi.mocked(window.addEventListener).mock.calls) {
    window.removeEventListener(type, listener, options);
  }
}

beforeEach(() => {
  window.sessionStorage.clear();
  router.mockReset();
  vi.spyOn(window, "addEventListener");
  tab = openTab();
});

afterEach(() => {
  removeListeners();
  vi.restoreAllMocks();
});

describe("createOverlayHistoryStore", () => {
  // ----- 正常系 -----
  // ----- 開く -----
  it("面が開くと 1 件だけ積み、ルーターの持ち分を残したまま、手前と同じ組の名札を付ける", async () => {
    const store = start();

    store.show(closing(store));
    await settled();

    const url = `${window.location.origin}/list`;
    const { pair } = window.history.state.overlayHistory;
    expect(pair).toMatch(/./);
    expect(tab.entries().slice(1)).toEqual([
      { state: { router: "一覧", overlayHistory: { pair, step: 0 } }, url },
      { state: { router: "一覧", overlayHistory: { pair, step: 1 } }, url },
    ]);
  });

  it("重ねて開いても積むのは 1 件で、戻る操作は深いものから 1 つずつ閉じる", async () => {
    const store = start();
    const inner = closing(store, 1);
    const outer = closing(store, 0);

    store.show(inner);
    store.show(outer);
    await settled();
    expect(window.history.pushState).toHaveBeenCalledOnce();

    tab.press(-1);
    expect(inner.ask).toHaveBeenCalledOnce();
    expect(outer.ask).not.toHaveBeenCalled();

    await settled();
    tab.arrive();
    tab.press(-1);
    expect(outer.ask).toHaveBeenCalledOnce();
    expect(router).not.toHaveBeenCalled();
  });

  it("閉じた後にもう一度開いたら、積んだ 1 件を使い回す", async () => {
    const store = start();
    const surface = closing(store);

    store.show(surface);
    await settled();
    store.hide(surface);
    await settled();
    store.show(surface);
    await settled();

    expect(window.history.pushState).toHaveBeenCalledOnce();
    expect(tab.requested()).toEqual([]);
  });

  it("開くのと同じ描画で閉じた面のためには積まない", async () => {
    const store = start();
    const surface = closing(store);

    store.show(surface);
    store.hide(surface);
    await settled();

    expect(window.history.pushState).not.toHaveBeenCalled();
  });

  // ----- 戻る操作 -----
  it("戻る操作で閉じるとき、ルーターへは知らせず、画面を移らない", async () => {
    const store = start();
    const surface = closing(store);
    store.show(surface);
    await settled();

    tab.press(-1);
    await settled();

    expect(surface.ask).toHaveBeenCalledOnce();
    expect(router).not.toHaveBeenCalled();
    expect(tab.requested()).toEqual([]);
    expect(window.location.pathname).toBe("/list");
  });

  it("面を閉じた後の戻る操作は、残した 1 件を飛ばして前の画面へ戻る", async () => {
    const store = start();
    const surface = closing(store);
    store.show(surface);
    await settled();
    store.hide(surface);

    tab.press(-1);
    expect(tab.requested()).toEqual([-1]);
    expect(router).not.toHaveBeenCalled();

    tab.arrive();
    expect(window.location.pathname).toBe("/before");
    expect(router).toHaveBeenCalledOnce();
  });

  it("2 つの面を 1 つの操作で閉じてから、1 回戻ると前の画面へ着く", async () => {
    const store = start();
    const outer = closing(store, 0);
    const inner = closing(store, 1);
    store.show(outer);
    await settled();
    store.show(inner);
    await settled();
    store.hide(inner);
    store.hide(outer);
    await settled();

    tab.press(-1);
    await settled();
    tab.arrive();

    expect(window.location.pathname).toBe("/before");
    expect(router).toHaveBeenCalledOnce();
  });

  it("戻る操作で閉じた後に開き直したら、新しく積む", async () => {
    const store = start();
    const surface = closing(store);
    store.show(surface);
    await settled();
    tab.press(-1);
    await settled();

    store.show(surface);
    await settled();

    expect(window.history.pushState).toHaveBeenCalledTimes(2);
    expect(tab.entries()).toHaveLength(3);
  });

  it("進む操作で積んだ 1 件へ戻っても、画面を移らず、面も開かない", async () => {
    const store = start();
    const surface = closing(store);
    store.show(surface);
    await settled();
    tab.press(-1);
    await settled();

    tab.press(1);
    await settled();

    expect(router).not.toHaveBeenCalled();
    expect(tab.requested()).toEqual([]);
    expect(surface.ask).toHaveBeenCalledOnce();
  });

  it("面と関わりのない戻る操作は、ルーターへ渡す", () => {
    start();

    tab.press(-1);

    expect(router).toHaveBeenCalledOnce();
  });

  // ----- 断られたとき -----
  it("閉じるのを断られたら、積んだ 1 件へ進み直し、次の戻る操作でもう一度頼む", async () => {
    const store = start();
    const surface = refusing(store);
    store.show(surface);
    await settled();

    tab.press(-1);
    await settled();
    expect(tab.requested()).toEqual([1]);

    tab.arrive();
    await settled();
    tab.press(-1);

    expect(surface.ask).toHaveBeenCalledTimes(2);
    expect(window.history.pushState).toHaveBeenCalledOnce();
    expect(router).not.toHaveBeenCalled();
  });

  it("画面が替わらないうちに、離れた先から戻ってきたら、積み直して、次の戻る操作で頼む", async () => {
    const store = start();
    const surface = refusing(store);
    store.show(surface);
    await settled();

    tab.press(-2);
    await settled();
    expect(window.history.pushState).toHaveBeenCalledOnce();

    tab.press(1);
    await settled();
    expect(window.history.pushState).toHaveBeenCalledTimes(2);

    tab.press(-1);
    expect(surface.ask).toHaveBeenCalledOnce();
    expect(window.location.pathname).toBe("/list");
  });

  it("答えを待っていない面からの返事では、履歴を動かさない", async () => {
    const store = start();
    const surface = closing(store);
    store.show(surface);
    await settled();

    store.answer(surface);
    await settled();

    expect(tab.requested()).toEqual([]);
  });

  it("進み直すのを待つ間に同じ画面の URL が変わったら、進むのをやめて積み直す", async () => {
    const store = start();
    store.show(refusing(store));
    await settled();
    tab.press(-1);
    await settled();

    window.history.replaceState({ router: "一覧" }, "", "/list#top");
    store.sync("/list?");
    await settled();

    expect(window.history.pushState).toHaveBeenCalledTimes(2);
    expect(window.location.hash).toBe("#top");
  });

  it("閉じてよいかの答えを待つ間に同じ画面の URL が変わったら、断られても進まず、積み直す", async () => {
    const store = start();
    const surface: Watched = { depth: 0, ask: vi.fn(), dismiss: vi.fn() };
    store.show(surface);
    await settled();
    tab.press(-1);

    window.history.replaceState({ router: "一覧" }, "", "/list#top");
    store.sync("/list?");
    store.answer(surface);
    await settled();

    expect(tab.requested()).toEqual([]);
    expect(window.history.pushState).toHaveBeenCalledTimes(2);
    expect(window.location.hash).toBe("#top");
  });

  // ----- 画面が変わったとき -----
  it("画面が変わったら、開いている面をすべて、内側から閉じる", async () => {
    const store = start();
    const closed: string[] = [];
    const outer: Surface = { depth: 0, ask: vi.fn(), dismiss: () => closed.push("外側") };
    const inner: Surface = { depth: 1, ask: vi.fn(), dismiss: () => closed.push("内側") };
    store.show(outer);
    store.show(inner);
    await settled();

    navigate(store, "push", "/next");

    expect(closed).toEqual(["内側", "外側"]);
    expect(tab.requested()).toEqual([]);
  });

  it("検索条件だけが変わっても、画面が変わったものとして閉じる", async () => {
    const store = start();
    const surface = closing(store);
    store.show(surface);
    await settled();

    navigate(store, "replace", "/list?keyword=lamp");

    expect(surface.dismiss).toHaveBeenCalledOnce();
  });

  it("受け手を登録する前に画面を受け取っていれば、その画面から比べる", async () => {
    const store = createOverlayHistoryStore();
    const surface = closing(store);
    store.sync("/list#/group");
    store.listen();
    store.show(surface);
    await settled();

    store.sync("/list#/group");
    expect(surface.dismiss).not.toHaveBeenCalled();

    store.sync("/list#/other");
    expect(surface.dismiss).toHaveBeenCalledOnce();
  });

  it("手前の画面が置き換わった組は使い回さず、進む操作で着いてもルーターへ渡す", async () => {
    const store = start();
    const surface = closing(store);
    store.show(surface);
    await settled();
    tab.press(-1);
    await settled();
    navigate(store, "replace", "/next");

    tab.press(1);

    expect(router).toHaveBeenCalledOnce();
    expect(window.history.state).toEqual({ router: "一覧" });
  });

  it("手前の画面が置き換わった組を、読み込み直しても覚えている", async () => {
    const before = start();
    const surface = closing(before);
    before.show(surface);
    await settled();
    tab.press(-1);
    await settled();
    navigate(before, "replace", "/next");
    removeListeners();

    start();
    tab.press(1);

    expect(router).toHaveBeenCalledOnce();
    expect(window.history.state).toEqual({ router: "一覧" });
  });

  // ----- 進み直す間に画面が変わったとき -----
  /** 断られて進み直しを頼んだところで、画面を移す。積んだ 1 件を返す。 */
  async function navigateWhileAdvancing(store: OverlayHistoryStore, kind: "push" | "replace") {
    store.show(refusing(store));
    await settled();
    const pushed = tab.entries().at(-1);
    tab.press(-1);
    await settled();
    navigate(store, kind, "/next");

    return pushed;
  }

  it("置き換えで移った後に、外れた 1 件へ着いたら、進んだ分を戻す", async () => {
    const store = start();
    const pushed = await navigateWhileAdvancing(store, "replace");

    tab.arriveDetached(pushed);
    expect(tab.requested()).toEqual([-1]);
    tab.arrive();

    expect(window.location.pathname).toBe("/next");
    expect(tab.requested()).toEqual([]);
    expect(router).not.toHaveBeenCalled();
  });

  it("積んで移った後に、外れた 1 件へ着いたら、戻した先からもう 1 件進む", async () => {
    const store = start();
    const pushed = await navigateWhileAdvancing(store, "push");

    tab.arriveDetached(pushed);
    tab.arrive();
    expect(tab.requested()).toEqual([1]);
    tab.arrive();

    expect(window.location.pathname).toBe("/next");
    expect(tab.requested()).toEqual([]);
    expect(router).not.toHaveBeenCalled();
  });

  it("戻した先から進み直す間に利用者が進んで着いても、そこで終え、次の戻る操作はルーターへ渡す", async () => {
    const store = start();
    const pushed = await navigateWhileAdvancing(store, "push");

    tab.arriveDetached(pushed);
    tab.arrive();
    tab.press(1);
    tab.arrive();
    expect(window.location.pathname).toBe("/next");
    expect(tab.requested()).toEqual([]);
    expect(router).not.toHaveBeenCalled();

    tab.press(-1);
    expect(window.location.pathname).toBe("/list");
    expect(router).toHaveBeenCalledOnce();
  });

  it("戻している間の移動で別の画面へ着いたら、そこで終え、ルーターへ渡す", async () => {
    const store = start();
    const pushed = await navigateWhileAdvancing(store, "replace");

    tab.arriveDetached(pushed);
    tab.drop();
    tab.press(-2);

    expect(window.location.pathname).toBe("/before");
    expect(tab.requested()).toEqual([]);
    expect(router).toHaveBeenCalledOnce();

    const surface = closing(store);
    store.sync("/before?");
    store.show(surface);
    await settled();
    tab.press(-1);
    expect(surface.ask).toHaveBeenCalledOnce();
    expect(window.location.pathname).toBe("/before");
  });

  // ----- 名札が消えたとき -----
  it("同じ画面の取り直しで消えた名札を付け直し、戻る操作で閉じられる", async () => {
    const store = start();
    const surface = closing(store);
    store.show(surface);
    await settled();

    window.history.replaceState({ router: "取り直し" }, "");
    store.sync("/list?");
    expect(window.history.state).toMatchObject({
      router: "取り直し",
      overlayHistory: { step: 1 },
    });

    tab.press(-1);
    expect(surface.ask).toHaveBeenCalledOnce();
  });

  it("同じ画面の中で 1 件積まれたら、組の続きとして数え、戻る操作は 2 件とも飛ばす", async () => {
    const store = start();
    const surface = closing(store);
    store.show(surface);
    await settled();
    store.hide(surface);

    window.history.pushState({ router: "一覧" }, "", "/list#top");
    store.sync("/list?");
    expect(window.history.state).toMatchObject({ overlayHistory: { step: 2 } });

    tab.press(-1);
    tab.arrive();
    tab.arrive();
    expect(window.location.pathname).toBe("/before");
  });

  /** 別の画面から、積んだ 1 件へ戻ったところまで進める。戻った先は、まだ描かれていない。 */
  async function returnToPushed(): Promise<OverlayHistoryStore> {
    const store = start();
    const surface = closing(store);
    store.show(surface);
    await settled();
    store.hide(surface);
    store.rewrite(new URL("/list?limit=48", window.location.href));
    navigate(store, "push", "/next");
    tab.press(-1);

    return store;
  }

  it("戻った先の取り直しで消えた名札を付け直し、次の戻る操作は残した 1 件を飛ばす", async () => {
    const store = await returnToPushed();

    window.history.replaceState({ router: "取り直し" }, "");
    store.sync("/list?limit=48");
    expect(window.history.state).toMatchObject({ overlayHistory: { step: 1 } });
    tab.press(-1);
    tab.arrive();

    expect(window.location.pathname).toBe("/before");
  });

  it("戻った先が描かれる前に別の画面へ置き換わったら、名札を付け直さない", async () => {
    const store = await returnToPushed();

    navigate(store, "replace", "/items");

    expect(window.history.state).toEqual({ router: "/items" });
  });

  it("進んだ先が描かれる前に同じ URL で 1 件積まれたら、名札を付け直さない", async () => {
    const store = start();
    const surface = closing(store);
    store.show(surface);
    await settled();
    store.hide(surface);
    tab.press(-2);
    store.sync("/before?");
    tab.press(2);

    navigate(store, "push", "/list");

    expect(window.history.state).toEqual({ router: "/list" });
  });

  // ----- URL の書き換え -----
  it("面の下で書き換えた URL を、戻った先の 1 件にも写す", async () => {
    const store = start();
    store.show(closing(store));
    await settled();

    store.rewrite(new URL("/list?limit=48", window.location.href));
    store.rewrite(new URL("/list?limit=96", window.location.href));
    tab.press(-1);

    expect(window.location.search).toBe("?limit=96");
    expect(window.history.state).toMatchObject({ overlayHistory: { step: 0 } });
  });

  it("途中の書き換えで止まっていた 1 件へ戻っても、最後の URL に揃える", async () => {
    const store = start();
    store.rewrite(new URL("/list?limit=48", window.location.href));
    store.show(closing(store));
    await settled();

    store.rewrite(new URL("/list?limit=96", window.location.href));
    tab.press(-1);

    expect(window.location.search).toBe("?limit=96");
  });

  it("別の画面へ移って戻った後でも、書き換えた URL を、戻った先の 1 件に写す", async () => {
    const store = start();
    const surface = closing(store);
    store.show(surface);
    await settled();
    store.hide(surface);
    store.rewrite(new URL("/list?limit=48", window.location.href));
    navigate(store, "push", "/next");
    tab.press(-1);
    store.sync("/list?limit=48");

    store.show(surface);
    await settled();
    tab.press(-1);

    expect(surface.ask).toHaveBeenCalledOnce();
    expect(window.location.search).toBe("?limit=48");
  });

  it("読み込み直した後でも、書き換えた URL を、戻った先の 1 件に写す", async () => {
    const before = start();
    before.show(closing(before));
    await settled();
    before.rewrite(new URL("/list#item=2", window.location.href));
    removeListeners();

    const store = start();
    const surface = closing(store);
    store.show(surface);
    await settled();
    tab.press(-1);

    expect(surface.ask).toHaveBeenCalledOnce();
    expect(window.location.hash).toBe("#item=2");
  });

  it("別の組へ着いた後に、画面が替わらないうちにもう一度戻っても、前の画面の URL を写さない", async () => {
    const store = start();
    const surface = closing(store);
    store.show(surface);
    await settled();
    store.hide(surface);
    navigate(store, "push", "/items");
    store.rewrite(new URL("/items?limit=48", window.location.href));

    tab.press(-1);
    tab.press(-1);

    expect(tab.entries().map(({ url }) => url.replace(window.location.origin, ""))).toEqual([
      "/before",
      "/list",
      "/list",
      "/items?limit=48",
    ]);
  });

  it("別の組の書き換えた 1 件へ着き、画面が替わらないうちに手前へ戻ったら、その組の URL を写す", async () => {
    const store = start();
    const surface = closing(store);
    store.show(surface);
    await settled();
    store.hide(surface);
    store.rewrite(new URL("/list?limit=48", window.location.href));
    navigate(store, "push", "/items");
    store.show(surface);
    await settled();
    store.hide(surface);
    store.rewrite(new URL("/items?limit=96", window.location.href));

    tab.press(-2);
    tab.press(-1);

    expect(tab.entries().map(({ url }) => url.replace(window.location.origin, ""))).toEqual([
      "/before",
      "/list?limit=48",
      "/list?limit=48",
      "/items",
      "/items?limit=96",
    ]);
  });

  it("面を開く前に書き換えていても、書き換える前の URL で積まれた 1 件へ進んだら、最後の URL に揃える", async () => {
    const store = start();
    const surface = closing(store);
    store.rewrite(new URL("/list?limit=48", window.location.href));
    store.show(surface);
    await settled();
    window.history.pushState({ router: "取り直し" }, "", "/list");
    store.sync("/list?");
    tab.press(-1);
    expect(window.location.search).toBe("?limit=48");

    tab.press(1);

    expect(window.location.search).toBe("?limit=48");
    expect(window.history.state).toMatchObject({ overlayHistory: { step: 2 } });
  });

  it("読み込み直した画面でさらに書き換えても、戻った先の 1 件に最後の URL を写す", async () => {
    const before = start();
    before.show(closing(before));
    await settled();
    before.rewrite(new URL("/list?limit=48", window.location.href));
    removeListeners();

    const store = start();
    store.show(closing(store));
    await settled();
    store.rewrite(new URL("/list?limit=96", window.location.href));
    tab.press(-1);

    expect(window.location.search).toBe("?limit=96");
  });

  it("閉じてよいかの答えを待つ間に、書き換える前の URL へ置き換わっても、積み直した先で最後の URL に揃える", async () => {
    const store = start();
    const surface: Watched = { depth: 0, ask: vi.fn(), dismiss: vi.fn() };
    store.show(surface);
    await settled();
    store.rewrite(new URL("/list?limit=48", window.location.href));
    tab.press(-1);
    window.history.replaceState({ router: "取り直し" }, "", "/list");
    store.sync("/list?");
    store.answer(surface);
    await settled();

    tab.press(-1);

    expect(surface.ask).toHaveBeenCalledTimes(2);
    expect(window.location.search).toBe("?limit=48");
  });

  it("書き換える前の URL で 1 件積まれた所で読み込み直したら、戻った先も、いまの URL に揃える", async () => {
    const before = start();
    const drawer = closing(before);
    before.show(drawer);
    await settled();
    before.rewrite(new URL("/list?limit=48", window.location.href));
    window.history.pushState({ router: "取り直し" }, "", "/list");
    before.sync("/list?");
    expect(window.history.state).toMatchObject({ overlayHistory: { step: 2 } });
    removeListeners();

    const store = start();
    const surface = closing(store);
    store.show(surface);
    await settled();
    tab.press(-1);

    expect(surface.ask).toHaveBeenCalledOnce();
    expect(window.history.state).toMatchObject({ overlayHistory: { step: 1 } });
    expect(window.location.search).toBe("");
  });

  it("積まれた 1 件の上でさらに書き換えたら、手前の 2 件にも最後の URL を写す", async () => {
    const store = start();
    store.show(refusing(store));
    await settled();
    store.rewrite(new URL("/list?limit=48", window.location.href));
    window.history.pushState({ router: "取り直し" }, "", "/list");
    store.sync("/list?");
    store.rewrite(new URL("/list?limit=96", window.location.href));

    tab.press(-1);
    expect(window.location.search).toBe("?limit=96");

    await settled();
    tab.press(-1);
    expect(window.location.search).toBe("?limit=96");
    expect(window.history.state).toMatchObject({ overlayHistory: { step: 0 } });
  });

  it("書き換えずに同じ画面の中で積まれた URL は、戻った先へ写さない", async () => {
    const store = start();
    const surface = closing(store);
    store.show(surface);
    await settled();
    store.hide(surface);
    window.history.pushState({ router: "一覧" }, "", "/list#top");
    store.sync("/list?");

    tab.press(-1);

    expect(window.history.state).toMatchObject({ overlayHistory: { step: 1 } });
    expect(window.location.hash).toBe("");
  });

  it("名札が消えている間に書き換えても、付け直した後に読み込み直して戻った先で、最後の URL に揃える", async () => {
    const store = start();
    store.show(closing(store));
    await settled();
    window.history.replaceState({ router: "取り直し" }, "");

    store.rewrite(new URL("/list?limit=48", window.location.href));
    expect(window.history.state).toEqual({ router: "取り直し" });

    store.sync("/list?");
    removeListeners();
    start();
    tab.press(-1);
    expect(window.location.search).toBe("?limit=48");
  });

  it("行き来しながら 2 度書き換えて読み込み直した後でも、最後の URL に揃える", async () => {
    const before = start();
    const menu = closing(before);
    before.show(menu);
    await settled();
    before.rewrite(new URL("/list?limit=48", window.location.href));
    tab.press(-1);
    tab.press(1);
    before.rewrite(new URL("/list?limit=72", window.location.href));
    removeListeners();

    start();
    tab.press(-1);

    expect(window.history.state).toMatchObject({ overlayHistory: { step: 0 } });
    expect(window.location.search).toBe("?limit=72");
  });

  it("後から通知を受けるルーターは、直した後の URL を見る", async () => {
    const store = start();
    const surface = closing(store);
    store.show(surface);
    await settled();
    store.hide(surface);
    store.rewrite(new URL("/list?limit=48", window.location.href));
    navigate(store, "replace", "/next");
    const seen: string[] = [];
    router.mockImplementation(() => seen.push(window.location.search));

    tab.press(-1);

    expect(seen).toEqual(["?limit=48"]);
  });

  it("移った先で読み込み直した後に戻っても、組ごとに、その組の最後の URL に揃える", async () => {
    const before = start();
    const surface = closing(before);
    before.show(surface);
    await settled();
    before.hide(surface);
    before.rewrite(new URL("/list?limit=48", window.location.href));
    navigate(before, "push", "/items");
    before.show(surface);
    await settled();
    before.hide(surface);
    before.rewrite(new URL("/items?limit=96", window.location.href));
    navigate(before, "push", "/next");
    removeListeners();

    start();
    tab.press(-2);
    tab.press(-2);

    expect(tab.entries().map(({ url }) => url.replace(window.location.origin, ""))).toEqual([
      "/before",
      "/list?limit=48",
      "/list?limit=48",
      "/items?limit=96",
      "/items?limit=96",
      "/next",
    ]);
  });

  it("書き換えた URL をルーターが後から伝えてきても、同じ画面とみなして面を閉じない", async () => {
    const store = start();
    const surface = closing(store);
    store.show(surface);
    await settled();
    store.rewrite(new URL("/list?limit=48", window.location.href));

    store.sync("/list?limit=48");

    expect(surface.dismiss).not.toHaveBeenCalled();
  });

  it("最後に書いた URL と同じ画面へ移っても、面を閉じ、戻る 1 回で前の画面へ着く", async () => {
    const store = start();
    const surface = closing(store);
    store.show(surface);
    await settled();
    store.rewrite(new URL("/list?limit=48", window.location.href));

    navigate(store, "replace", "/list?limit=48");
    await settled();
    expect(surface.dismiss).toHaveBeenCalledOnce();

    tab.press(-1);
    tab.arrive();
    expect(window.location.pathname).toBe("/before");
  });

  it("ルーターが書いた URL を読み直した後でも、その画面の取り直しでは面を閉じない", async () => {
    const store = start();
    const surface = closing(store);
    store.show(surface);
    await settled();
    store.rewrite(new URL("/list?limit=48", window.location.href));
    store.sync("/list?limit=48");

    navigate(store, "replace", "/list?limit=48");

    expect(surface.dismiss).not.toHaveBeenCalled();
    expect(window.history.state).toMatchObject({ overlayHistory: { step: 1 } });
  });

  it("途中で書いた URL と同じ画面へ移っても、画面が変わったものとして面を閉じる", async () => {
    const store = start();
    const surface = closing(store);
    store.show(surface);
    await settled();
    store.rewrite(new URL("/list?limit=48", window.location.href));
    store.rewrite(new URL("/list?limit=96", window.location.href));

    navigate(store, "push", "/list?limit=48");

    expect(surface.dismiss).toHaveBeenCalledOnce();
  });

  it("同じ画面の別の 1 件へ戻って開いた面には、離れた 1 件で書いた URL を付けない", async () => {
    const store = start();
    navigate(store, "push", "/items");
    navigate(store, "push", "/list");
    store.rewrite(new URL("/list?limit=48", window.location.href));
    tab.press(-2);

    store.show(closing(store));
    await settled();
    tab.press(-1);

    expect(window.location.href).toBe(`${window.location.origin}/list`);
  });

  it("着いた先がまだ描かれないうちに開いた面には、離れた画面で書いた URL を付けない", async () => {
    const store = start();
    const surface = closing(store);
    store.show(surface);
    await settled();
    tab.press(-1);
    await settled();
    navigate(store, "replace", "/list?page=2");
    store.rewrite(new URL("/list?page=2&limit=48", window.location.href));
    tab.press(1);

    store.show(surface);
    await settled();
    tab.press(-1);

    expect(window.location.href).toBe(`${window.location.origin}/list`);
  });

  it("移った先の画面が、描き終えたと知らせる前に書いた URL を、移る前の 1 件に付けない", async () => {
    const store = start();
    const surface = closing(store);
    store.show(surface);
    await settled();
    store.hide(surface);
    window.history.replaceState({ router: "/items" }, "", "/items");

    store.rewrite(new URL("/items?limit=48", window.location.href));
    store.sync("/items?");
    expect(window.location.search).toBe("?limit=48");
    tab.press(-1);

    expect(window.location.href).toBe(`${window.location.origin}/list`);
  });

  it("移った先が、描き終えたと知らせる前に開いた面には、移る前の画面で書いた URL を付けない", async () => {
    const store = start();
    store.rewrite(new URL("/list?limit=48", window.location.href));
    window.history.pushState({ router: "/items" }, "", "/items");

    store.show(closing(store));
    await settled();
    tab.press(-1);

    expect(window.location.href).toBe(`${window.location.origin}/items`);
  });

  it("移った先が、描き終えたと知らせる前に、面を開いてから書いた URL も、離れて戻ると残っている", async () => {
    const store = start();
    window.history.pushState({ router: "/items" }, "", "/items");
    store.show(closing(store));
    await settled();
    store.rewrite(new URL("/items?limit=48", window.location.href));
    store.sync("/items?");

    navigate(store, "push", "/next");
    tab.press(-1);

    expect(window.location.search).toBe("?limit=48");
  });

  it("移った先が、描き終えたと知らせる前に書いた URL は、取り直しで消えても、離れて戻ると残っている", async () => {
    const store = start();
    window.history.pushState({ router: "/items" }, "", "/items");
    store.rewrite(new URL("/items?limit=48", window.location.href));
    store.show(closing(store));
    await settled();
    store.sync("/items?");

    // ルーターの取り直しが、自分の持つ URL を書き戻す。
    window.history.replaceState({ router: "/items" }, "", "/items");
    store.sync("/items?");
    navigate(store, "push", "/next");
    tab.press(-1);

    expect(window.location.search).toBe("?limit=48");
  });

  it("進めすぎた分を戻した先でも、その組の最後の URL に揃える", async () => {
    const store = start();
    const pushed = await navigateWhileAdvancing(store, "replace");
    store.show(closing(store));
    await settled();
    store.rewrite(new URL("/next?limit=48", window.location.href));

    tab.arriveDetached(pushed);
    tab.arrive();

    expect(window.history.state).toMatchObject({ overlayHistory: { step: 0 } });
    expect(window.location.search).toBe("?limit=48");
  });

  it("覚えておく組が 50 を超えたら、古い組の URL から忘れる", async () => {
    const store = start();
    const surface = closing(store);
    await Array.from({ length: 51 }, (_, index) => `/items/${index}`).reduce(
      async (previous, path) => {
        await previous;
        navigate(store, "push", path);
        store.show(surface);
        await settled();
        store.hide(surface);
        store.rewrite(new URL(`${path}?limit=48`, window.location.href));
      },
      Promise.resolve(),
    );

    tab.press(-101);
    expect(window.location.href).toBe(`${window.location.origin}/items/0`);
    tab.press(2);
    expect(window.location.href).toBe(`${window.location.origin}/items/1?limit=48`);
  });

  it("書き換えた画面の中で `#` の付いた 1 件へ移っても、続けて書き換える", () => {
    const store = start();
    store.rewrite(new URL("/list?limit=48", window.location.href));
    window.history.pushState(null, "", "#main");
    window.dispatchEvent(new PopStateEvent("popstate"));

    store.rewrite(new URL("/list?limit=96#main", window.location.href));

    expect(window.location.search).toBe("?limit=96");
  });

  it("手前の画面が置き換わった組の 1 件へ着いても、画面が替わるまでは書き換えない", async () => {
    const store = start();
    store.show(closing(store));
    await settled();
    tab.press(-1);
    navigate(store, "push", "/items");
    tab.press(-1);

    store.rewrite(new URL("/list?limit=48", window.location.href));

    expect(window.location.search).toBe("");
  });

  it("画面が替わる前に元の画面へ移り直したら、書き換えを再開する", () => {
    const store = start();
    tab.press(-1);
    navigate(store, "push", "/list");

    store.rewrite(new URL("/list?limit=48", window.location.href));

    expect(window.location.search).toBe("?limit=48");
  });

  it("別の画面の 1 件へ着いて画面が替わるまでは書き換えず、替わった後は書き換える", () => {
    const store = start();
    tab.press(-1);

    store.sync("/list?");
    store.rewrite(new URL("/before?limit=48", window.location.href));
    expect(window.location.search).toBe("");

    store.sync("/before?");
    store.rewrite(new URL("/before?limit=48", window.location.href));
    expect(window.location.search).toBe("?limit=48");
  });

  it("名札が消えている間に 1 件積まれてから書き換えても、組の続きとして数える", async () => {
    const store = start();
    store.show(closing(store));
    await settled();
    window.history.pushState({ router: "取り直し" }, "", "/list");

    store.rewrite(new URL("/list?limit=48", window.location.href));
    store.sync("/list?");

    expect(window.history.state).toMatchObject({ overlayHistory: { step: 2 } });
  });

  it("URL を書き換えた画面へ、替わらないうちに戻ってきても、積み直して頼む", async () => {
    const store = start();
    store.rewrite(new URL("/list?limit=48", window.location.href));
    const surface = refusing(store);
    store.show(surface);
    await settled();

    tab.press(-2);
    await settled();
    tab.press(1);
    await settled();
    tab.press(-1);

    expect(surface.ask).toHaveBeenCalledOnce();
    expect(window.location.search).toBe("?limit=48");
  });

  it("書き換えだけでは、履歴の件数も state も変えない", () => {
    const store = start();

    store.rewrite(new URL("/list?limit=48", window.location.href));

    expect(tab.entries()).toHaveLength(2);
    expect(window.history.state).toEqual({ router: "一覧" });
  });

  // ----- 登録 -----
  it("何度登録しても、受け手は 1 つにする", () => {
    const store = createOverlayHistoryStore();

    store.listen();
    store.listen();

    const registered = vi.mocked(window.addEventListener).mock.calls.map(([type]) => type);
    expect(registered.filter((type) => type === "popstate")).toHaveLength(1);
  });

  it("保存されたページが戻ってきたら、いま居る 1 件を読み直す", async () => {
    const store = start();
    const surface = closing(store);
    store.show(surface);
    await settled();
    store.hide(surface);

    window.history.replaceState({ router: "一覧" }, "");
    window.dispatchEvent(new Event("pageshow"));
    store.show(surface);
    await settled();

    expect(window.history.pushState).toHaveBeenCalledTimes(2);
  });

  it("保存されたページが戻ってきたら、離れていた間に変わった、その組の URL に揃える", async () => {
    const store = start();
    store.show(closing(store));
    await settled();
    const [[pair]] = JSON.parse(window.sessionStorage.getItem("overlayHistoryUrls") ?? "");
    window.sessionStorage.setItem(
      "overlayHistoryUrls",
      JSON.stringify([[pair, `${window.location.origin}/list?limit=48`]]),
    );

    window.dispatchEvent(new Event("pageshow"));

    expect(window.location.search).toBe("?limit=48");
  });

  // ----- 異常系 -----
  /** 保管場所の、挙げた操作を失敗させる。 */
  function breakStorage(...methods: readonly ("getItem" | "setItem" | "removeItem")[]) {
    for (const method of methods) {
      vi.spyOn(Storage.prototype, method).mockImplementation(() => {
        throw new Error("使えません");
      });
    }
  }

  it("保管場所を使えなくても、この文書の間は、組の最後の URL を覚えている", async () => {
    breakStorage("getItem", "setItem", "removeItem");
    const store = start();
    store.show(closing(store));
    await settled();
    store.rewrite(new URL("/list?limit=48", window.location.href));
    window.dispatchEvent(new Event("pageshow"));

    tab.press(-1);

    expect(window.location.search).toBe("?limit=48");
  });

  it("途中から保存できなくなったら、読み込み直した後に、前に残した URL へ戻さない", async () => {
    const before = start();
    const surface = closing(before);
    before.show(surface);
    await settled();
    before.hide(surface);
    before.rewrite(new URL("/list?limit=48", window.location.href));
    breakStorage("setItem");
    before.rewrite(new URL("/list?limit=96", window.location.href));
    navigate(before, "push", "/next");
    removeListeners();

    start();
    tab.press(-1);

    expect(window.location.search).toBe("?limit=96");
  });

  it("残してある URL を読めなくても、面を開ける", async () => {
    window.sessionStorage.setItem("overlayHistoryUrls", "{");
    const store = start();

    store.show(closing(store));
    await settled();

    expect(window.history.pushState).toHaveBeenCalledOnce();
  });

  it("保管場所を使えなくても、この文書の間は、手前が替わった組を覚えている", async () => {
    breakStorage("getItem", "setItem", "removeItem");
    const store = start();
    const surface = closing(store);
    store.show(surface);
    await settled();
    tab.press(-1);
    await settled();
    navigate(store, "replace", "/next");

    tab.press(1);

    expect(router).toHaveBeenCalledOnce();
    expect(window.history.state).toEqual({ router: "一覧" });
  });

  // ----- 画面を見分ける -----
  it("描き終えた画面への URL を、画面の下で検索条件を書き換えた後でも見分ける", () => {
    const store = start();
    store.sync("/list?sort=new");
    store.rewrite(new URL("/list?sort=new&limit=48", window.location.href));

    const isCurrent = (path: string) => store.isCurrent(new URL(path, window.location.href));

    expect(isCurrent("/list?sort=new")).toBe(true);
    expect(isCurrent("/list")).toBe(false);
    expect(isCurrent("/items?sort=new")).toBe(false);
  });

  it("数えない条件を渡すと、画面として知らされた後でも、その違いを無視する", () => {
    const store = start();
    store.sync("/list?sort=new&limit=48");

    const isCurrent = (path: string) =>
      store.isCurrent(new URL(path, window.location.href), ["limit"]);

    expect(isCurrent("/list?sort=new")).toBe(true);
    expect(isCurrent("/list?sort=new&limit=24")).toBe(true);
    expect(isCurrent("/list?sort=old&limit=48")).toBe(false);
    expect(store.isCurrent(new URL("/list?sort=new", window.location.href))).toBe(false);
  });

  it("別の画面の 1 件へ着き、まだ描かれていない間は、前の画面をいまの画面とみなさない", () => {
    const store = start();
    navigate(store, "push", "/items");

    tab.press(-1);

    expect(store.isCurrent(new URL("/items", window.location.href))).toBe(false);
  });

  it.each([
    { state: { overlayHistory: null } },
    { state: { overlayHistory: "post" } },
    { state: { overlayHistory: { step: 1 } } },
    { state: { overlayHistory: { pair: 1, step: 1 } } },
    { state: { overlayHistory: { pair: "a" } } },
    { state: { overlayHistory: { pair: "a", step: "1" } } },
    { state: "文字" },
  ])("名札として読めない $state の上では、新しく積む", async ({ state }) => {
    window.history.replaceState(state, "");
    const store = start();

    store.show(closing(store));
    await settled();

    expect(window.history.pushState).toHaveBeenCalledOnce();
  });
});
