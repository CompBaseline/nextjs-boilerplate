// @vitest-environment jsdom

import { createRequire } from "node:module";

import type { ComponentProps } from "react";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";

const load = createRequire(import.meta.url);

/** 動かす React。Next.js は、`taint` を使う画面へ experimental を配る。 */
const EXPERIMENTAL = {
  react: "next/dist/compiled/react-experimental",
  client: "next/dist/compiled/react-dom-experimental/client",
  server: "next/dist/compiled/react-dom-experimental/server.browser",
};
const STABLE = { react: "react", client: "react-dom/client", server: "react-dom/server" };

const CHANNELS = [
  { name: "click を送り直す React", modules: EXPERIMENTAL, replayToggles: true },
  { name: "送り直しが選択を反転させないブラウザ", modules: EXPERIMENTAL, replayToggles: false },
  { name: "送り直しの無い React", modules: STABLE, replayToggles: true },
];

type Probe = {
  /** 値を渡す checkbox のうち、最初から入っている物。 */
  checked?: readonly string[];
  /** 選択の変更を受け付けないか。 */
  refuses?: boolean;
};

type Loaded = {
  react: typeof import("react");
  useKeepEarlyChoice: typeof import("./use-keep-early-choice")["useKeepEarlyChoice"];
};

/** いまの試験で動かす React と、その上で読み込んだ hook。 */
let loaded: Loaded;

function Choice(props: ComponentProps<"input">) {
  const ref = loaded.react.useRef<HTMLInputElement>(null);

  loaded.useKeepEarlyChoice(ref);

  return <input type="checkbox" {...props} ref={ref} />;
}

function Screen({
  checked = [],
  mode = "visible",
  onChange,
  refuses = false,
}: Probe & { mode?: "hidden" | "visible"; onChange: (name: string) => void }) {
  const [selected, setSelected] = loaded.react.useState(checked);
  const { Activity } = loaded.react;

  const change = (name: string) => {
    onChange(name);

    if (!refuses) {
      setSelected(
        selected.includes(name) ? selected.filter((value) => value !== name) : [...selected, name],
      );
    }
  };

  return (
    <Activity mode={mode}>
      {["a", "b"].map((name) => (
        <Choice
          aria-label={name}
          checked={selected.includes(name)}
          key={name}
          onChange={() => change(name)}
        />
      ))}
      <Choice aria-label="初期値なし" onChange={() => onChange("初期値なし")} />
      <Choice aria-label="初期値あり" defaultChecked onChange={() => onChange("初期値あり")} />
      <Choice aria-label="x" defaultChecked name="radio" type="radio" />
      <Choice aria-label="y" name="radio" type="radio" />
      <output>{selected.join(",")}</output>
    </Activity>
  );
}

/**
 * 指定した React の上に、画面がつながる前の checkbox を並べる。
 *
 * @param modules - 使う React の置き場所
 * @param probe - 並べ方
 * @returns 並べた checkbox を名前で引く関数と、画面をつなぐ関数、届いた `onChange` の記録
 */
async function openBeforeHydration(modules: typeof STABLE, probe: Probe = {}) {
  const react: typeof import("react") = load(modules.react);
  const { hydrateRoot }: typeof import("react-dom/client") = load(modules.client);
  const { renderToString }: typeof import("react-dom/server") = load(modules.server);

  vi.resetModules();
  vi.doMock("react", () => ({ ...react }));
  loaded = { react, ...(await import("./use-keep-early-choice")) };

  const changes: string[] = [];
  const screenIn = (mode: "hidden" | "visible") => (
    <Screen {...probe} mode={mode} onChange={(name) => changes.push(name)} />
  );

  const container = document.body.appendChild(document.createElement("div"));
  container.innerHTML = renderToString(screenIn("visible"));
  onTestFinished(() => container.remove());

  const inputOf = (name: string) => {
    const input = container.querySelector<HTMLInputElement>(`input[aria-label="${name}"]`);

    if (input === null) {
      throw new Error(`${name} がありません`);
    }

    return input;
  };

  return {
    changes,
    inputOf,
    shownSelection: () => container.querySelector("output")?.textContent,
    hydrate: async () => {
      const root = await react.act(async () => hydrateRoot(container, screenIn("visible")));
      onTestFinished(() => react.act(() => root.unmount()));

      return {
        click: (name: string) => react.act(async () => inputOf(name).click()),
        show: (mode: "hidden" | "visible") => react.act(async () => root.render(screenIn(mode))),
      };
    },
  };
}

describe("useKeepEarlyChoice", () => {
  afterEach(() => {
    vi.doUnmock("react");
    vi.unstubAllGlobals();
  });

  describe.each(CHANNELS)("$name", ({ modules, replayToggles }) => {
    const open = (probe?: Probe) => {
      vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);

      if (!replayToggles) {
        vi.stubGlobal("PointerEvent", undefined);
      }

      return openBeforeHydration(modules, probe);
    };

    it("つながる前に入れた選択を残し、onChange を 1 回だけ届ける", async () => {
      const { changes, hydrate, inputOf, shownSelection } = await open();

      inputOf("a").click();
      await hydrate();

      expect(inputOf("a").checked).toBe(true);
      expect(shownSelection()).toBe("a");
      expect(changes).toEqual(["a"]);
    });

    it("つながる前に外した選択を残し、onChange を 1 回だけ届ける", async () => {
      const { changes, hydrate, inputOf, shownSelection } = await open({ checked: ["a"] });

      inputOf("a").click();
      await hydrate();

      expect(inputOf("a").checked).toBe(false);
      expect(shownSelection()).toBe("");
      expect(changes).toEqual(["a"]);
    });

    it("つながる前に複数を選んでも、すべて残し、onChange を 1 回ずつ届ける", async () => {
      const { changes, hydrate, inputOf, shownSelection } = await open();

      inputOf("a").click();
      inputOf("b").click();
      await hydrate();

      expect([inputOf("a").checked, inputOf("b").checked]).toEqual([true, true]);
      expect(shownSelection()).toBe("a,b");
      expect(changes).toEqual(["a", "b"]);
    });

    it("つながる前に触らなければ、選択を変えず、onChange も届けない", async () => {
      const { changes, hydrate, inputOf } = await open({ checked: ["a"] });

      await hydrate();

      expect([inputOf("a").checked, inputOf("b").checked]).toEqual([true, false]);
      expect([inputOf("初期値なし").checked, inputOf("初期値あり").checked]).toEqual([false, true]);
      expect(changes).toEqual([]);
    });

    it("初期値だけを渡した checkbox でも、つながる前の選択を残す", async () => {
      const { changes, hydrate, inputOf } = await open();

      inputOf("初期値なし").click();
      inputOf("初期値あり").click();
      await hydrate();

      expect([inputOf("初期値なし").checked, inputOf("初期値あり").checked]).toEqual([true, false]);
      expect(changes).toEqual(["初期値なし", "初期値あり"]);
    });

    it("画面が受け付けない選択は最初の値へ戻し、もう一度は届けない", async () => {
      const { changes, hydrate, inputOf } = await open({ refuses: true });

      inputOf("a").click();
      await hydrate();

      expect(inputOf("a").checked).toBe(false);
      expect(changes).toEqual(["a"]);
    });

    it("つながる前に選んだ radio は、選ばれたまま残る", async () => {
      const { hydrate, inputOf } = await open();

      inputOf("y").click();
      await hydrate();

      expect([inputOf("x").checked, inputOf("y").checked]).toEqual([false, true]);
    });

    it("つながった後の選択は、画面を隠して戻しても変えない", async () => {
      const { changes, hydrate, inputOf } = await open();
      const { click, show } = await hydrate();

      await click("a");
      await show("hidden");
      await show("visible");

      expect(inputOf("a").checked).toBe(true);
      expect(changes).toEqual(["a"]);
    });
  });
});
