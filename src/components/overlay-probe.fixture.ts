/** 試しの枝だけの診断。面・画面・`body` の変化と、履歴の動きを、起きた順に残す。merge しない。 */

const SURFACES = '[role="dialog"],[role="alertdialog"]';
const WATCHED = ["style", "data-state", "aria-hidden", "inert"];
const SETTLE_MS = 500;
const REPORTED = 6500;

let lines: string[] = [];
let from = 0;
let observer: MutationObserver | null = null;
let isInstalled = false;
let write: (text: string) => void = () => undefined;

const markOf = () => JSON.stringify(window.history.state?.overlayHistory ?? null);

function nameOf(node: Node): string {
  if (!(node instanceof HTMLElement)) return node.nodeName;
  const role = node.getAttribute("role") ?? node.dataset["slot"] ?? "";
  return `${node.tagName.toLowerCase()}${role === "" ? "" : `[${role}]`}`;
}

function describe(element: HTMLElement): string {
  const { display, pointerEvents } = element.style;
  return `${nameOf(element)} state=${element.dataset["state"] ?? "-"} pe=${pointerEvents || "-"}(計算 ${window.getComputedStyle(element).pointerEvents}) display=${display || "-"} hidden=${element.getAttribute("aria-hidden") ?? "-"}`;
}

const isWatched = (node: Node) =>
  node === document.body ||
  (node instanceof HTMLElement && (node.dataset["state"] !== undefined || node.matches(SURFACES)));

function record(mutations: readonly MutationRecord[]): void {
  for (const { addedNodes, attributeName, oldValue, removedNodes, target } of mutations) {
    if (attributeName === null) {
      for (const node of addedNodes) if (isWatched(node)) push(`付いた: ${nameOf(node)}`);
      for (const node of removedNodes) if (isWatched(node)) push(`外れた: ${nameOf(node)}`);
    } else if (target instanceof HTMLElement) {
      const value = target.getAttribute(attributeName);
      if (value !== oldValue && (isWatched(target) || attributeName === "style")) {
        push(`${nameOf(target)} ${attributeName}: ${oldValue ?? "-"} → ${value ?? "-"}`);
      }
    }
  }
}

const push = (text: string) => lines.push(`${Math.round(performance.now() - from)} ${text}`);

/** 記録の出し先を決める。テストの側が、ログへ書く関数を渡す。 */
export function reportTo(output: (text: string) => void): void {
  write = output;
}

/** 起きたことを 1 行残す。先に、それまでの DOM の変化を書き出す。 */
export function note(text: string): void {
  record(observer?.takeRecords() ?? []);
  push(text);
}

/** `body` と、いま在る面と、その祖先の姿を残す。 */
export function snapshot(label: string): void {
  note(
    `== ${label} ${window.location.pathname}${window.location.search}${window.location.hash} 名札=${markOf()}`,
  );
  push(describe(document.body));
  const surfaces = [...document.querySelectorAll<HTMLElement>(SURFACES)];
  push(`面の数 ${surfaces.length} focus=${nameOf(document.activeElement ?? document.body)}`);
  for (const surface of surfaces) {
    for (
      let at: HTMLElement | null = surface;
      at !== null && at !== document.body;
      at = at.parentElement
    ) {
      push(`  ${describe(at)}`);
    }
  }
}

function install(): void {
  if (isInstalled) return;
  isInstalled = true;

  for (const name of ["pushState", "replaceState", "go", "back", "forward"] as const) {
    const original = window.History.prototype[name];
    Object.assign(window.History.prototype, {
      [name](this: History, ...args: unknown[]) {
        note(
          `history.${name} ${name.endsWith("State") ? String(args[2] ?? "") : String(args[0] ?? "")}`,
        );
        Reflect.apply(original, this, args);
        if (name.endsWith("State")) push(`  名札=${markOf()}`);
      },
    });
  }
  for (const type of ["popstate", "hashchange"]) {
    window.addEventListener(
      type,
      () => note(`${type} ${window.location.pathname}${window.location.hash} 名札=${markOf()}`),
      { capture: true },
    );
  }
}

const isTimerReal = () => !("clock" in setTimeout);

/** テストの中身を包む。記録は必ずログへ出し、落ちたら、落ちた時点と少し後の姿を失敗の文にも足す。 */
export function diagnose<T extends unknown[]>(
  name: string,
  body: (...args: T) => Promise<void> | void,
): (...args: T) => Promise<void> {
  return async (...args) => {
    lines = [];
    from = performance.now();
    install();
    observer = new MutationObserver(record);
    observer.observe(document.body, {
      attributeFilter: WATCHED,
      attributeOldValue: true,
      attributes: true,
      childList: true,
      subtree: true,
    });

    try {
      await body(...args);
      note("通った");
    } catch (error) {
      snapshot("落ちた時点");
      if (isTimerReal()) {
        await new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
        snapshot(`落ちてから ${SETTLE_MS} ms 後`);
      }
      const text = lines.join("\n");
      const original = error instanceof Error ? error.message : String(error);
      throw new Error(`[診断] ${name}\n${text.slice(-REPORTED)}\n---\n${original.slice(0, 600)}`, {
        cause: error,
      });
    } finally {
      observer.disconnect();
      observer = null;
      write(`${lines.map((line) => `[診断] ${name} | ${line}`).join("\n")}\n`);
    }
  };
}
