const MARKER = "overlayHistory";

export type Surface = { readonly ask: () => void; path: string };
type Place = "kept" | "under" | null;

const lab = () => window as unknown as { noKey?: boolean; labNote?: (text: string) => void };

/** Navigation API が分かる環境でだけ、いまの 1 件の番号を返す。 */
function readIndex(): number | null {
  if (lab().noKey === true || !("navigation" in window)) return null;
  return window.navigation.currentEntry?.index ?? null;
}
function readPlace(): Place {
  const mark: unknown = window.history.state?.[MARKER];
  return mark === "kept" || mark === "under" ? mark : null;
}
const stamp = (mark: "kept" | "under") =>
  window.history.replaceState({ ...window.history.state, [MARKER]: mark }, "");

export function createOverlayHistoryStore() {
  let surfaces: Surface[] = [];
  /** 積んだ 1 件の上にいるなら、その場所。 */
  let kept: { href: string; index: number | null } | null = null;
  let asking: Surface | null = null;
  let returning = false;
  let advancing = false;
  let scheduled = false;
  let listening = false;

  const enter = () => {
    kept = { href: window.location.href, index: readIndex() };
  };

  function settle() {
    if (asking !== null || advancing) return;
    if (kept !== null && readPlace() !== "kept") {
      const same = kept.href === window.location.href && kept.index === readIndex();
      if (same) {
        stamp("kept");
        enter();
      } else kept = null;
    }
    const wanted = surfaces.length > 0;
    if (!wanted || kept !== null) {
      returning = false;
      return;
    }
    if (returning) {
      returning = false;
      advancing = true;
      window.history.go(1);
      return;
    }
    stamp("under");
    window.history.pushState({ ...window.history.state, [MARKER]: "kept" }, "");
    enter();
  }
  function schedule() {
    if (scheduled) return;
    scheduled = true;
    queueMicrotask(() => {
      scheduled = false;
      settle();
    });
  }

  function handlePopState() {
    const from = kept;
    const wasAdvancing = advancing;
    advancing = false;
    const place = readPlace();
    if (place === "kept" || (wasAdvancing && place === null)) {
      enter();
      schedule();
      return;
    }
    kept = null;
    if (from === null) return;
    const index = readIndex();
    const isUnder =
      from.index !== null && index !== null
        ? index === from.index - 1
        : place === "under" || window.location.href === from.href;
    if (!isUnder) return;
    const top = surfaces.at(-1);
    if (top !== undefined) {
      returning = true;
      asking = top;
      top.ask();
      return;
    }
    if (index === null || !window.navigation.canGoBack) return;
    if (window.navigation.entries()[index + 1]?.url === window.location.href) {
      lab().labNote?.("skip");
      window.history.back();
    }
  }

  function listen() {
    if (listening) return;
    listening = true;
    if (readPlace() === "kept") enter();
    window.addEventListener("popstate", handlePopState);
  }

  return {
    listen,
    create: (ask: () => void): Surface => ({ ask, path: "" }),
    show(surface: Surface) {
      listen();
      surface.path = window.location.pathname;
      surfaces = [...surfaces.filter((s) => s !== surface), surface];
      schedule();
    },
    hide(surface: Surface) {
      surfaces = surfaces.filter((s) => s !== surface);
      if (asking === surface) asking = null;
      if (surface.path !== window.location.pathname) surface.ask();
      schedule();
    },
    answer(surface: Surface) {
      if (asking !== surface) return;
      asking = null;
      schedule();
    },
  };
}
export const overlayHistoryStore = createOverlayHistoryStore();
