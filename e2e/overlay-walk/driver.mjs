// 1 本の操作の列を流し、操作のたびに、利用者から見た姿を模型と突き合わせる。
import { begin, choices, step } from "./model.mjs";

const PREFIX = "/zz-overlay-lab/";
const SHELL = ["bar", "cart"];

/** 種から決まる乱数。同じ種なら同じ列になる。 */
export const rng = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

/** 前の見直しで見つかった操作の列。乱数で出ない組み合わせも、ここで必ず流す。 */
export const KNOWN = {
  "1-1 同じ URL へ来直して開く": [
    ["push", "a"],
    ["open", ["side"]],
    ["close", "side"],
    ["push", "b"],
    ["push", "a"],
    ["open", ["side"]],
    ["back"],
    ["back"],
  ],
  "1-2 取り直しの後に往復して開閉": [
    ["push", "a"],
    ["open", ["side"]],
    ["close", "side"],
    ["refresh"],
    ["push", "b"],
    ["back"],
    ["open", ["side"]],
    ["close", "side"],
    ["refresh"],
    ["push", "b"],
    ["back"],
    ["open", ["side"]],
    ["close", "side"],
    ["back"],
    ["back"],
  ],
  "1-5 断る面のまま移る": [["push", "a"], ["open", ["wall"]], ["push", "b"], ["back"], ["back"]],
  "1-6 親子を同時に開く": [
    ["push", "a"],
    ["open", ["outer", "inner"]],
    ["back"],
    ["back"],
    ["back"],
  ],
  "1-7 進みを待つ間に push": [
    ["push", "a"],
    ["open", ["wall"]],
    ["backPush", "b"],
    ["open", ["side"]],
    ["back"],
  ],
  "1-7 進みを待つ間に replace": [
    ["push", "a"],
    ["open", ["wall"]],
    ["backReplace", "b"],
  ],
  "1-7 戻った直後のタイマーで push": [
    ["push", "a"],
    ["open", ["wall"]],
    ["backPush", "b", 0],
    ["open", ["side"]],
    ["back"],
  ],
  "1-7 戻った直後のタイマーで replace": [
    ["push", "a"],
    ["open", ["wall"]],
    ["backReplace", "b", 0],
  ],
  "1-7 進みが届く前に、取得済みの画面を push": [
    ["push", "a"],
    ["push", "b"],
    ["open", ["wall"]],
    ["backPush", "a", 0],
    ["open", ["side"]],
    ["back"],
    ["back"],
  ],
  "1-7 進みが届く前に、検索条件だけを push": [
    ["push", "b?q=1"],
    ["push", "b"],
    ["open", ["wall"]],
    ["backPush", "b?q=1", 0],
    ["back"],
  ],
  "1-7 進みが届く前に、取得済みの画面で replace": [
    ["push", "a"],
    ["push", "b"],
    ["push", "a?q=1"],
    ["open", ["wall"]],
    ["backReplace", "a", 0],
    ["open", ["side"]],
    ["back"],
  ],
  "1-7 戻って 150 ms 後に push": [
    ["push", "a"],
    ["open", ["wall"]],
    ["backPush", "b", 150],
    ["open", ["side"]],
    ["back"],
  ],
  "1-7 戻って 150 ms 後に replace": [
    ["push", "a"],
    ["open", ["wall"]],
    ["backReplace", "b", 150],
  ],
  // 応答は戻る操作の 150 ms 後に届く。進みを遅らせると、進みの途中に届く。
  "1-7 移動の応答を待つ間に戻る push": [
    ["push", "a"],
    ["open", ["wall"]],
    ["pushBack", "b", 300],
    ["open", ["side"]],
    ["back"],
  ],
  "1-7 移動の応答を待つ間に戻る replace": [
    ["push", "a"],
    ["open", ["wall"]],
    ["replaceBack", "b", 300],
  ],
  "1-7 送信の応答を待つ間に戻る": [
    ["push", "a"],
    ["open", ["wall"]],
    ["sendBack", "b", 300],
    ["open", ["side"]],
    ["back"],
  ],
  "2-2 面を開いたまま別の文書へ": [
    ["push", "a"],
    ["open", ["side"]],
    ["doc"],
    ["open", ["side"]],
    ["back"],
    ["back"],
  ],
  "2-2 断る面を開いたまま別の文書へ": [
    ["push", "a"],
    ["open", ["wall"]],
    ["doc"],
    ["open", ["side"]],
    ["back"],
  ],
  "2-3 手前が替わった 1 件へ進む": [
    ["push", "a"],
    ["open", ["side"]],
    ["back"],
    ["replace", "b"],
    ["forward"],
    ["open", ["side"]],
    ["back"],
  ],
  "2-3 手前が替わった後に読み込み直す": [
    ["push", "a"],
    ["open", ["side"]],
    ["back"],
    ["replace", "b"],
    ["reload"],
    ["forward"],
    ["open", ["side"]],
    ["back"],
  ],
  "1-3 検索条件だけの移動": [
    ["push", "a"],
    ["open", ["side"]],
    ["push", "a?q=1"],
    ["back"],
    ["back"],
  ],
  "1-5 断る面のまま検索条件だけ移り、開き直す": [
    ["push", "a"],
    ["open", ["wall"]],
    ["push", "a?q=1"],
    ["open", ["wall"]],
    ["back"],
  ],
  "1-5 断る面のまま移り、戻って開き直す": [
    ["push", "a"],
    ["open", ["wall"]],
    ["push", "b"],
    ["back"],
    ["open", ["wall"]],
    ["back"],
  ],
  "1-4 面の下で読み足し、取り直してから戻る": [
    ["push", "a"],
    ["open", ["side"]],
    ["more"],
    ["renew"],
    ["back"],
    ["back"],
  ],
  "1-4 面の下で読み足し、取り直してからボタンで閉じる": [
    ["push", "a"],
    ["open", ["side"]],
    ["more"],
    ["renew"],
    ["close", "side"],
    ["back"],
  ],
  "1-4 読み足してから開き、取り直す": [
    ["push", "a"],
    ["more"],
    ["open", ["side"]],
    ["renew"],
    ["close", "side"],
    ["back"],
  ],
  "1-4 面の下で読み足した件数が、戻っても残る": [
    ["push", "a"],
    ["open", ["side"]],
    ["more"],
    ["back"],
    ["count"],
  ],
  "1-7 進みを待つ間に、同じ画面の中を移る": [
    ["push", "a"],
    ["open", ["wall"]],
    ["backHash"],
    ["back"],
    ["back"],
  ],
  "1-7 ルートのエラーから復帰した後": [
    ["push", "a"],
    ["crash"],
    ["open", ["wall"]],
    ["pushBack", "b", 300],
    ["open", ["side"]],
    ["back"],
  ],
  "1-7 初めからルートのエラーだった後": [
    ["push", "a"],
    ["open", ["wall"]],
    ["pushBack", "b", 300],
    ["open", ["side"]],
    ["back"],
  ],
  "④ タブの先頭": [["open", ["side"]], ["close", "side"], ["head"]],
  "④ タブの先頭で、読み足して取り直す": [
    ["more"],
    ["open", ["side"]],
    ["renew"],
    ["close", "side"],
    ["head"],
  ],
};

/** 面の下で読み足し、積んだ 1 件だけに件数を残す。手前の 1 件は、古い URL のままになる。 */
const STALE = [["open", ["side"]], ["more"], ["close", "side"]];

/**
 * 断られた面へ進み直し、進めすぎた分を戻す間に、別の移動を割り込ませる列。
 *
 * 時機は、通知を受けた回数で決める。`undone` は進めすぎた 1 件へ着いた直後、`settled` は 1 件戻した直後。
 */
export const CROSSINGS = Object.fromEntries(
  ["push", "replace"].flatMap((how) =>
    ["undone", "settled"].flatMap((stage) =>
      [
        { label: "戻る", delta: -1, before: [] },
        { label: "進む", delta: 1, before: [] },
        { label: "2 件戻る（着いた先の組が古い URL を持つ）", delta: -2, before: STALE },
      ].map(({ label, delta, before }) => [
        `${how} / ${stage === "undone" ? "着いた直後" : "1 件戻した直後"} / ${label}`,
        [
          ["push", "a"],
          ...before,
          ["push", "b"],
          ...(how === "push" ? [] : [["push", "a?q=1"]]),
          ["open", ["wall"]],
          ["cross", "a", { how, stage, delta }],
        ],
      ]),
    ),
  ),
);

/**
 * 割り込んだ後に居てよい画面の並び。置き換えた画面は、上に残ることも、下に残ることもある。
 * 「戻る」は、並びの中で 1 つ手前の、違う画面へ着く。
 */
const ORDERS = {
  push: [["start", "a", "b", "a"]],
  replace: [
    ["start", "a", "b", "a"],
    ["start", "a", "b", "a", "a?q=1"],
    ["start", "a", "b", "a?q=1", "a"],
  ],
};

/**
 * 割り込んだ後の姿と、その次の「戻る」を確かめる。起こせていなければ `missed` を返す。
 *
 * `isBlocked` は、進めすぎが起きないと見込む列である。起きていなければ、面が残らず、次の「戻る」が効くかを
 * 同じように確かめる。進み直しが移動の後に出ていなければ、見たい場面になっていないので `missed` にする。
 */
async function afterCrossing(page, { how, isBlocked }, seen, slow) {
  const { hit, isStale, isLate, undone } = await page.evaluate(() => ({
    hit: window.labCross?.hit === true,
    undone: window.labCross?.undone ?? 0,
    isLate: (() => {
      const names = window.labTrail.map((line) => line.replace(/^\d+ /, ""));
      const forward = names.lastIndexOf("go 1");
      const moved = names.findLastIndex((line) => line.startsWith("pushState /"));
      return moved >= 0 && forward > moved;
    })(),
    isStale:
      history.state?.overlayHistory !== undefined &&
      history.state.overlayHistory.pair === sessionStorage.labMorePair &&
      !location.search.includes("first="),
  }));
  if (isBlocked) {
    if (undone > 0) return { bad: "進めすぎが起きた" };
    if (!isLate) return { missed: true };
  } else if (!hit) return { missed: true };
  const text = ({ url, screen, open }) => `${url} [${open.join("+")}] 画面 ${screen}`;
  const isMatched = ({ url, screen, open }) => screen === url.split("?")[0] && open.length === 0;
  if (!isMatched(seen)) return { bad: `割り込んだ後、URL と画面が合わない: ${text(seen)}` };
  if (isStale) return { bad: `割り込んだ後、件数が URL から消えた: ${text(seen)}` };
  if (!ORDERS[how].some((order) => order.includes(seen.url)))
    return { bad: `割り込んだ後、知らない画面に居る: ${text(seen)}` };
  if (seen.url === "start") return { landed: seen.url };
  const allowed = ORDERS[how].flatMap((order) =>
    order.flatMap((url, index) => (url === seen.url ? [order[index - 1]] : [])),
  );
  await page.evaluate(() => history.back());
  const next = await settled(page, slow);
  if (!isMatched(next) || !allowed.includes(next.url))
    return {
      bad: `次の戻る: 見込み ${allowed.join(" か ")} / 実際 ${text(next)}（${seen.url} から）`,
    };
  return { landed: seen.url };
}

/** 始め方が違う列。`first` はタブで最初に開く画面、`broken` は最初の描画から落とす。 */
export const STARTS = {
  "1-7 初めからルートのエラーだった後": { broken: true },
  "④ タブの先頭": { first: "a" },
  "④ タブの先頭で、読み足して取り直す": { first: "a" },
};

const see = (page) =>
  page
    .evaluate(
      (prefix) => ({
        // 読み足した件数は、取り直すと URL から消える。消えてよい値なので、画面の区別には使わない。
        url: (location.pathname + location.search)
          .replace(prefix, "")
          .replace(/^r\//, "")
          .replace(/([?&])first=\d+&?/, "$1")
          .replace(/[?&]$/, ""),
        // URL だけが変わって画面が替わらないことがある。実際に見えている画面も読む。
        screen: [...document.querySelectorAll("h1")]
          .filter((e) => e.checkVisibility?.() !== false)
          .map((e) => e.textContent)
          .join("+"),
        open: [...document.querySelectorAll('[role="dialog"],[role="alertdialog"]')]
          .filter((e) => e.dataset.state === "open" && e.checkVisibility?.() !== false)
          .map((e) => e.querySelector("h2")?.textContent ?? "?"),
      }),
      PREFIX,
    )
    .catch(() => ({ url: "(読めない)", screen: "", open: [] }));

/** 進む操作を遅らせる時間。断る面を元へ戻す「進み」の間に、別の移動を挟めるようにする。 */
const SLOW_FORWARD = 400;

/** 見えるものが続けて同じになるまで待つ。 */
async function settled(page, slow, after = 0) {
  await page.waitForTimeout((slow ? SLOW_FORWARD + 400 : 180) + after);
  let last = "";
  let calm = 0;
  let now;
  for (let i = 0; i < 60 && calm < 4; i++) {
    now = await see(page);
    const text = JSON.stringify(now);
    calm = text === last ? calm + 1 : 0;
    last = text;
    await page.waitForTimeout(60);
  }
  return now;
}

const ready = (page) =>
  page.waitForFunction(() => window.labScreen && window.labShell, null, { timeout: 15_000 });

const flip = (page, names, on) =>
  page.evaluate(
    ([list, value, shell]) => {
      const pick = (inShell) =>
        Object.fromEntries(
          list.filter((n) => shell.includes(n) === inShell).map((n) => [n, value]),
        );
      window.labScreen.set(pick(false));
      window.labShell.set(pick(true));
    },
    [names, on, SHELL],
  );

/** ルートのエラー画面から「再試行する」で戻る。 */
async function retry(page) {
  const button = page.getByRole("button", { name: "再試行する" });
  await button.waitFor({ timeout: 15_000 });
  await page.evaluate(() => sessionStorage.removeItem("labBrokenStart"));
  await button.click();
  await button.waitFor({ state: "detached", timeout: 15_000 });
}

async function act(page, [name, arg, after], top, late) {
  const url = typeof arg === "string" ? `${PREFIX}r/${arg}` : null;
  switch (name) {
    case "open":
      // 持ち主の値は、検査の側では下ろさない。下ろすと、閉じた後に開き直せない不具合を見逃す。
      return flip(page, arg, true);
    case "close":
      return flip(page, arg === "outer" ? ["outer", "inner"] : [arg], false);
    case "more":
      return page.evaluate(() => {
        window.labScreen.more();
        sessionStorage.labMorePair = history.state?.overlayHistory?.pair ?? "";
      });
    case "renew":
      return page.evaluate(() => window.labScreen.renew());
    case "count":
      return;
    case "crash":
      await page.evaluate(() => window.labCrash());
      await retry(page);
      return ready(page);
    case "refresh":
      return page.evaluate(() => window.next.router.refresh());
    case "write":
      return page.evaluate(() => history.replaceState(history.state, "", location.href));
    case "resize":
      await page.evaluate(() => window.labShell.narrow(false));
      await page.waitForTimeout(late ? 0 : 120);
      return page.evaluate(() => window.labShell.narrow(true));
    case "reload":
      await page.reload({ waitUntil: "load" });
      return ready(page);
    case "doc":
      await page.goto("/about", { waitUntil: "load" });
      await page.goBack({ waitUntil: "commit" });
      return ready(page);
    case "push":
    case "replace":
      return page.evaluate(([how, to]) => window.next.router[how](to), [name, url]);
    case "closePush":
    case "closeReplace":
      return page.evaluate(
        ([how, to, n, shell]) => {
          (shell ? window.labShell : window.labScreen).set({ [n]: false });
          window.next.router[how](to);
        },
        [name === "closePush" ? "push" : "replace", url, top, SHELL.includes(top)],
      );
    case "backPush":
    case "backReplace":
      return page.evaluate(
        ([how, to, wait]) => {
          window.labOnPop = () => {
            window.labOnPop = undefined;
            const go = () => window.next.router[how](to);
            if (wait === null) go();
            else setTimeout(go, wait);
          };
          history.back();
        },
        [name === "backPush" ? "push" : "replace", url, after ?? (late ? 0 : null)],
      );
    case "cross":
      return page.evaluate(
        ([to, { how, stage, delta }]) => {
          const cross = { hit: false, undone: 0, received: 0 };
          window.labCross = cross;
          window.labOnPop = () => {
            window.labOnPop = undefined;
            setTimeout(() => window.next.router[how](to), 0);
          };
          // 面の持ち主が、進めすぎた分を戻すよう頼んだ通知を 1 回目と数える。
          window.labOnUndo = () => {
            window.labOnUndo = undefined;
            cross.undone = 1;
          };
          window.labAfterStore = () => {
            if (cross.undone === 0 || cross.hit) return;
            cross.received += 1;
            if (cross.received < (stage === "undone" ? 1 : 2)) return;
            cross.hit = true;
            window.labTrail.push(`割り込み ${delta}`);
            if (delta === 1) history.forward();
            else if (delta === -1) history.back();
            else window.labGo(delta);
          };
          history.back();
        },
        [url, after],
      );
    case "pushBack":
    case "replaceBack":
    case "sendBack":
      return page.evaluate(
        ([how, to, hold]) => {
          window.labHold = hold;
          if (how === "sendBack") window.labScreen.send(to);
          else window.next.router[how === "pushBack" ? "push" : "replace"](to);
          setTimeout(() => {
            window.labTrail.push(`待っている応答 ${window.labWaiting}`);
            window.labHeld = window.labWaiting > 0;
            history.back();
          }, hold / 2);
        },
        [name, url, after],
      );
    case "backHash":
      return page.evaluate(() => {
        window.labOnPop = () => {
          window.labOnPop = undefined;
          window.next.router.push(`${location.pathname}${location.search}#x`);
        };
        history.back();
      });
    case "back":
    case "head":
      return page.evaluate(() => history.back());
    case "forward":
      return page.evaluate(() => history.forward());
    default:
      throw new Error(name);
  }
}

/**
 * 1 本を流す。`given` があればその列を、無ければ乱数で `length` 手を流す。
 * 返す `bad` が `null` でなければ、最後の手で約束が破れている。
 */
export async function walk(
  browser,
  { baseURL, api, random, given, length, slow, first, broken, isBlocked },
) {
  const context = await browser.newContext({ baseURL, reducedMotion: "reduce" });
  await context.addCookies([{ name: "consent_choice", value: "denied.1", url: baseURL }]);
  let page = await context.newPage();
  const errors = [];
  // 実装が popstate の伝わりを止めても受け取れるよう、文書の先頭で先に登録する。
  await context.addInitScript((withoutNavigation) => {
    if (withoutNavigation)
      Object.defineProperty(window, "navigation", { configurable: true, value: undefined });
    // 文書が替わっても数えが残るよう、タブの保管場所に積む。
    const count = (name) =>
      sessionStorage.setItem(name, String(Number(sessionStorage.getItem(name) ?? 0) + 1));
    // 同じ組の中の移動か。直前に居た 1 件の名札と、着いた 1 件の名札を比べる。
    const pairNow = () => history.state?.overlayHistory?.pair;
    let pairBefore = pairNow();
    let isInside = false;
    // 起きた順を残す。落ちたときに、どこで移動が消えたかを記録から読むため。
    const trail = [];
    const from = performance.now();
    const note = (text) => trail.push(`${Math.round(performance.now() - from)} ${text}`);
    const mark = () => JSON.stringify(history.state?.overlayHistory ?? null);
    // 履歴の並びと、いま居る位置。読む口が無いブラウザでは件数だけになる。
    const entries = () => {
      const list = window.navigation?.entries?.().map((entry) => entry.url?.split("/").at(-1));
      const at = window.navigation?.currentEntry?.index;
      return `履歴=${history.length} ${list?.join(",") ?? ""}@${at ?? "?"}`;
    };
    window.labTrail = trail;
    addEventListener(
      "popstate",
      () => {
        isInside = pairBefore !== undefined && pairBefore === pairNow();
        pairBefore = pairNow();
        note(`popstate ${location.pathname} ${mark()} 組の中=${isInside} ${entries()}`);
        queueMicrotask(() => note(`popstate の直後の microtask: event=${window.event?.type}`));
        // 通知の処理が全部済んだ後の位置。通知の時点とずれるブラウザがある。
        setTimeout(() => note(`通知の後 ${location.pathname} ${mark()} ${entries()}`), 0);
        window.labOnPop?.();
      },
      { capture: true },
    );
    // アプリが登録した受け手へ、実際に届いた分だけを残す。先の受け手が止めていれば、ここには出ない。
    const wrapped = new WeakMap();
    // ルーターが先に受け取った回数。移動が消えるかは時間の当たり方で変わるので、順そのものを数える。
    const received = new WeakSet();
    const add = EventTarget.prototype.addEventListener;
    const remove = EventTarget.prototype.removeEventListener;
    EventTarget.prototype.addEventListener = function (type, listener, options) {
      if (type !== "popstate" || typeof listener !== "function")
        return add.call(this, type, listener, options);
      const who = options?.capture ? "面の持ち主" : "ルーター";
      const run = (event) => {
        note(`受信: ${who}`);
        if (options?.capture) received.add(event);
        else {
          if (!received.has(event)) count("labRouterFirst");
          count(isInside ? "labRouterInside" : "labRouterOutside");
        }
        listener.call(this, event);
        if (options?.capture) window.labAfterStore?.();
        note(`受信おわり: ${who} 止めた=${event.cancelBubble}`);
      };
      wrapped.set(listener, run);
      return add.call(this, type, run, options);
    };
    EventTarget.prototype.removeEventListener = function (type, listener, options) {
      const run = type === "popstate" && listener ? wrapped.get(listener) : undefined;
      return remove.call(this, type, run ?? listener, options);
    };
    const treeOf = (state) => {
      const text = JSON.stringify(state?.__PRIVATE_NEXTJS_INTERNALS_TREE?.tree ?? null);
      return ["start", "a", "b"].filter((name) => text.includes(`"${name}"`)).join("+") || "なし";
    };
    const travel = History.prototype.go;
    window.labGo = (delta) => travel.call(history, delta);
    for (const name of ["pushState", "replaceState", "go", "back"]) {
      const original = History.prototype[name];
      History.prototype[name] = function (...args) {
        const detail =
          name === "go"
            ? args[0]
            : name === "back"
              ? ""
              : `${args[2] ?? "(URL なし)"} 木=${treeOf(args[0])} 名札=${JSON.stringify(args[0]?.overlayHistory ?? null)} event=${window.event?.type}`;
        note(`${name} ${detail}`);
        if (name === "go" && args[0] < 0) window.labOnUndo?.();
        const result = original.apply(this, args);
        if (name === "pushState") note(`積んだ後 ${entries()}`);
        if (name.endsWith("State")) pairBefore = pairNow();
        return result;
      };
    }
    const request = window.fetch;
    window.fetch = (...args) => {
      const url = String(args[0]?.url ?? args[0]).replace(location.origin, "");
      note(`fetch ${url}`);
      const hold = window.labHold ?? 0;
      window.labHold = 0;
      window.labWaiting = (window.labWaiting ?? 0) + 1;
      const answered = request(...args);
      return Promise.all([answered, new Promise((resolve) => setTimeout(resolve, hold))]).then(
        ([response]) => {
          window.labWaiting--;
          note(`fetch 済 ${response.status} ${url}`);
          return response;
        },
        (error) => {
          window.labWaiting--;
          note(`fetch 失敗 ${error} ${url}`);
          throw error;
        },
      );
    };
    addEventListener("pageshow", (e) => {
      if (e.persisted) sessionStorage.labRestored = Number(sessionStorage.labRestored ?? 0) + 1;
    });
  }, !api);
  if (slow) {
    await context.addInitScript((wait) => {
      const go = History.prototype.go;
      History.prototype.go = function (delta) {
        if (delta > 0) setTimeout(() => go.call(this, delta), wait);
        else go.call(this, delta);
      };
    }, SLOW_FORWARD);
  }
  if (broken) {
    await context.addInitScript(() => {
      if (sessionStorage.labStarted) return;
      sessionStorage.labStarted = "1";
      sessionStorage.labBrokenStart = "1";
    });
  }
  // 新しいタブは空の文書から始まり、移るとその 1 件が履歴に残るブラウザがある。先頭の画面から始める列は、
  // 別のタブに開かせる。最初の空の文書は、そこで置き換わる。
  if (first) {
    const opened = context.waitForEvent("page");
    await page.evaluate(
      (url) => {
        window.open(url);
      },
      new URL(`${PREFIX}r/${first}`, baseURL).href,
    );
    page = await opened;
  }
  page.on("pageerror", (e) => {
    if (!String(e).includes("labCrash")) errors.push(String(e).slice(0, 200));
  });
  if (first) await page.waitForLoadState("load");
  else await page.goto(`${PREFIX}start`, { waitUntil: "load" });
  if (broken) await retry(page);
  await page.waitForFunction(() => window.next?.router?.push);
  if (first) {
    await ready(page);
    // 手前に 1 件でもあれば、先頭の画面を見たことにならない。
    const entries = await page.evaluate(() => history.length);
    if (entries !== 1) errors.push(`タブの先頭から始まっていない: 履歴 ${entries} 件`);
  }
  await page.waitForTimeout(150);
  // 「なし」の組で本当に無いことを確かめる。あるまま流して、通ったことにしない。
  const hasNavigation = await page.evaluate(() => window.navigation !== undefined);
  if (!api && hasNavigation) errors.push("Navigation API を無くせていない");
  let model = begin(first);
  let bad = null;
  let trail = [];
  let crossing = null;
  const done = [];
  for (let i = 0; i < (given?.length ?? length) && bad === null; i++) {
    let op = given?.[i];
    if (!op) {
      const list = choices(model);
      let r = random() * list.reduce((sum, [w]) => sum + w, 0);
      op =
        list.find(([w]) => {
          r -= w;
          return r < 0;
        })?.[1] ?? list.at(-1)[1];
    }
    // 前の画面へ着いたら終わる。その先には、比べる相手が無い。
    if (given && op[0] === "back" && model.at === 0) break;
    const late = random() < 0.5;
    done.push(op.flat().join(" ") + (late && /^(back[PR]|resize)/.test(op[0]) ? "（遅）" : ""));
    await act(page, op, model.open.at(-1), late).catch((e) =>
      errors.push(`操作 ${op[0]}: ${String(e).slice(0, 200)}`),
    );
    const seen = await settled(page, slow, op[0] === "cross" ? 0 : op[2]);
    // 着く画面が 1 つに決まらないので、模型ではなく、許される並びと比べて終わる。
    if (op[0] === "cross") {
      crossing = await afterCrossing(page, { ...op[2], isBlocked }, seen, slow);
      trail = await page.evaluate(() => window.labTrail.slice(-80)).catch(() => []);
      bad = crossing.bad ?? null;
      break;
    }
    // 応答を待っていなければ、見たい場面になっていない。通ったことにしない。
    if (/Back$/.test(op[0]) && !(await page.evaluate(() => window.labHeld)))
      errors.push(`操作 ${op[0]}: 応答を待っていなかった`);
    if (op[0] === "count" && !(await page.evaluate(() => location.search.includes("first="))))
      errors.push("読み足した件数が URL から消えた");
    // 先頭より手前へは戻れない。1 回で先頭の 1 件に着いていれば、空振りはその 1 回で終わる。
    if (op[0] === "head") {
      const left = await page.evaluate(
        () => window.navigation?.currentEntry?.index ?? history.state?.overlayHistory?.step,
      );
      if (left !== 0) errors.push(`タブの先頭へ 1 回で着かない: 残り ${left}`);
    }
    const result = step(model, op, seen);
    // 通った列の順も、落ちた列と比べるために返す。
    if (result.bad || /^back[PR]/.test(op[0]) || op[0].endsWith("Back"))
      trail = await page.evaluate(() => window.labTrail.slice(-80)).catch(() => []);
    if (result.bad) bad = result.bad;
    else model = result.next;
  }
  // 読めなければ 0 とみなさず、落とす。
  const counts = await page
    .evaluate(() => {
      const read = (name) => Number(sessionStorage.getItem(name) ?? 0);
      return {
        restored: read("labRestored"),
        routerFirst: read("labRouterFirst"),
        routerInside: read("labRouterInside"),
        routerOutside: read("labRouterOutside"),
      };
    })
    .catch(() => null);
  if (counts === null) errors.push("数えを読めなかった");
  if (counts?.routerFirst > 0) errors.push(`ルーターが先に通知を受けた: ${counts.routerFirst} 回`);
  if (counts?.routerInside > 0)
    errors.push(`組の中の通知がルーターへ届いた: ${counts.routerInside} 回`);
  if (errors.length > 0 && trail.length === 0)
    trail = await page.evaluate(() => window.labTrail.slice(-80)).catch(() => []);
  await context.close();
  return {
    bad,
    crossing,
    done,
    errors,
    trail,
    restored: counts?.restored ?? 0,
    outside: counts?.routerOutside ?? 0,
    hasNavigation,
  };
}
