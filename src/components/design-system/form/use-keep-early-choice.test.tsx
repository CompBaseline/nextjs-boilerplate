// @vitest-environment jsdom

import { createRequire } from "node:module";

import type { ComponentProps } from "react";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";

const load = createRequire(import.meta.url);

/** 動かす React。Next.js は、`taint` を使う画面へ experimental を配る。 */
const EXPERIMENTAL = {
  react: "next/dist/compiled/react-experimental",
  client: "next/dist/compiled/react-dom-experimental/client",
  server: "next/dist/compiled/react-dom-experimental/server.node",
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
  /** StrictMode で包むか。 */
  isStrict?: boolean;
};

/** つながった後にも変える、描き方。 */
type View = {
  mode?: "hidden" | "visible";
  /** checkbox を操作できなくする場所。 */
  disabledBy?: "input" | "fieldset";
  /** 替えると、checkbox を作り直す。 */
  generation?: number;
  /** checkbox を作った直後に、最初の値と違う選択へ変えるか。 */
  isChosenAtMount?: boolean;
};

type Loaded = {
  react: typeof import("react");
  useKeepEarlyChoice: typeof import("./use-keep-early-choice")["useKeepEarlyChoice"];
};

/** いまの試験で動かす React と、その上で読み込んだ hook。 */
let loaded: Loaded;

function Choice({
  isChosenAtMount = false,
  label,
  onChange,
  onClick,
  ...props
}: Omit<ComponentProps<"input">, "aria-label" | "onChange" | "onClick"> & {
  isChosenAtMount?: boolean;
  label: string;
  onChange?: (name: string) => void;
  onClick?: (name: string) => void;
}) {
  const ref = loaded.react.useRef<HTMLInputElement>(null);
  const change = loaded.react.useCallback(() => onChange?.(label), [label, onChange]);
  const click = loaded.react.useCallback(() => onClick?.(label), [label, onClick]);
  const attach = loaded.react.useCallback(
    (input: HTMLInputElement | null) => {
      ref.current = input;

      if (input !== null && isChosenAtMount) {
        input.checked = !input.defaultChecked;
      }
    },
    [isChosenAtMount],
  );

  loaded.useKeepEarlyChoice(ref);

  return (
    <input
      type="checkbox"
      {...props}
      aria-label={label}
      onChange={onChange && change}
      onClick={onClick && click}
      ref={attach}
    />
  );
}

function Screen({
  checked = [],
  disabledBy,
  generation = 0,
  isChosenAtMount = false,
  mode = "visible",
  onChange,
  onClick,
  refuses = false,
}: Omit<Probe, "isStrict"> &
  View & { onChange: (name: string) => void; onClick: (name: string) => void }) {
  const [selected, setSelected] = loaded.react.useState(checked);
  const { Activity } = loaded.react;

  const change = loaded.react.useCallback(
    (name: string) => {
      onChange(name);

      if (!refuses) {
        setSelected(
          selected.includes(name)
            ? selected.filter((value) => value !== name)
            : [...selected, name],
        );
      }
    },
    [onChange, refuses, selected],
  );

  return (
    <Activity mode={mode}>
      <fieldset disabled={disabledBy === "fieldset"}>
        {["a", "b"].map((name) => (
          <Choice
            checked={selected.includes(name)}
            disabled={disabledBy === "input"}
            isChosenAtMount={isChosenAtMount}
            key={`${name}-${generation}`}
            label={name}
            onChange={change}
            onClick={onClick}
          />
        ))}
        <Choice disabled={disabledBy === "input"} label="初期値なし" onChange={onChange} />
        <Choice defaultChecked label="初期値あり" onChange={onChange} />
        <Choice defaultChecked label="x" name="radio" type="radio" />
        <Choice label="y" name="radio" type="radio" />
        <output>{selected.join(",")}</output>
      </fieldset>
    </Activity>
  );
}

/**
 * 指定した React の上に、画面がつながる前の checkbox を並べる。
 *
 * @param modules - 使う React の置き場所
 * @param probe - 並べ方
 * @returns 並べた checkbox を名前で引く関数と、画面をつなぐ関数、届いた `onChange` と `onClick` の記録
 */
async function openBeforeHydration(
  modules: typeof STABLE,
  { isStrict = false, ...probe }: Probe = {},
  before: View = {},
) {
  const react: typeof import("react") = load(modules.react);
  const { hydrateRoot }: typeof import("react-dom/client") = load(modules.client);
  const { renderToString }: typeof import("react-dom/server") = load(modules.server);

  vi.resetModules();
  vi.doMock("react", () => ({ ...react }));
  loaded = { react, ...(await import("./use-keep-early-choice")) };

  const changes: string[] = [];
  const clicks: string[] = [];
  const recordTo = (names: string[]) => (name: string) => {
    names.push(name);
  };
  const recordChange = recordTo(changes);
  const recordClick = recordTo(clicks);
  const Wrapper = isStrict ? react.StrictMode : react.Fragment;
  const screenAs = (view: View) => (
    <Wrapper>
      <main>
        <Screen {...probe} {...view} onChange={recordChange} onClick={recordClick} />
      </main>
    </Wrapper>
  );

  const container = document.body.appendChild(document.createElement("div"));
  container.append(
    ...new DOMParser().parseFromString(renderToString(screenAs(before)), "text/html").body
      .childNodes,
  );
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
    clicks,
    inputOf,
    shownSelection: () => container.querySelector("output")?.textContent,
    hydrate: async () => {
      const root = await react.act(async () => hydrateRoot(container, screenAs(before)));
      onTestFinished(() => react.act(() => root.unmount()));

      return {
        click: (name: string) => react.act(async () => inputOf(name).click()),
        show: (view: View) => react.act(async () => root.render(screenAs(view))),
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

    describe.each([
      { place: "StrictMode の外", isStrict: false },
      { place: "StrictMode の中", isStrict: true },
    ])("$place", ({ isStrict }) => {
      it("つながる前に入れた選択を残し、onChange と onClick を 1 回だけ届ける", async () => {
        const { changes, clicks, hydrate, inputOf, shownSelection } = await open({ isStrict });

        inputOf("a").click();
        await hydrate();

        expect(inputOf("a").checked).toBe(true);
        expect(shownSelection()).toBe("a");
        expect(changes).toEqual(["a"]);
        expect(clicks).toEqual(["a"]);
      });

      it("つながる前に外した選択を残し、onChange と onClick を 1 回だけ届ける", async () => {
        const { changes, clicks, hydrate, inputOf, shownSelection } = await open({
          checked: ["a"],
          isStrict,
        });

        inputOf("a").click();
        await hydrate();

        expect(inputOf("a").checked).toBe(false);
        expect(shownSelection()).toBe("");
        expect(changes).toEqual(["a"]);
        expect(clicks).toEqual(["a"]);
      });

      it("つながる前に複数を選んでも、すべて残し、onChange と onClick を 1 回ずつ届ける", async () => {
        const { changes, clicks, hydrate, inputOf, shownSelection } = await open({ isStrict });

        inputOf("a").click();
        inputOf("b").click();
        await hydrate();

        expect([inputOf("a").checked, inputOf("b").checked]).toEqual([true, true]);
        expect(shownSelection()).toBe("a,b");
        expect(changes).toEqual(["a", "b"]);
        expect(clicks).toEqual(["a", "b"]);
      });

      it("つながる前に選んだ欄を作り直しても、選択を変えず、onChange と onClick をもう一度は届けない", async () => {
        const { changes, clicks, hydrate, inputOf } = await open({ isStrict });

        inputOf("a").click();
        const { click, show } = await hydrate();
        const first = inputOf("a");
        await show({ generation: 1 });

        expect(inputOf("a")).not.toBe(first);
        expect(inputOf("a").checked).toBe(true);
        expect(changes).toEqual(["a"]);
        expect(clicks).toEqual(["a"]);

        await click("a");

        expect(inputOf("a").checked).toBe(false);
        expect(changes).toEqual(["a", "a"]);
        expect(clicks).toEqual(["a", "a"]);
      });

      it("つながった後に作った欄は、最初の値と違っていても変えず、onChange と onClick を届けない", async () => {
        const { changes, clicks, hydrate, inputOf } = await open({ isStrict });

        const { show } = await hydrate();
        await show({ generation: 1, isChosenAtMount: true });

        expect(inputOf("a").checked).toBe(true);
        expect(changes).toEqual([]);
        expect(clicks).toEqual([]);
      });

      it("つながる前に選んだ欄を隠して戻しても、選択を変えず、onChange と onClick をもう一度は届けない", async () => {
        const { changes, clicks, hydrate, inputOf } = await open({ isStrict });

        inputOf("a").click();
        const { show } = await hydrate();
        await show({ mode: "hidden" });
        await show({ mode: "visible" });

        expect(inputOf("a").checked).toBe(true);
        expect(changes).toEqual(["a"]);
        expect(clicks).toEqual(["a"]);
      });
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
      await show({ mode: "hidden" });
      await show({ mode: "visible" });

      expect(inputOf("a").checked).toBe(true);
      expect(changes).toEqual(["a"]);
    });
  });

  describe.each([
    { name: "click を送り直す React", modules: EXPERIMENTAL, keptWithoutValue: false },
    { name: "送り直しの無い React", modules: STABLE, keptWithoutValue: true },
  ])("$name の、操作できない欄", ({ modules, keptWithoutValue }) => {
    it.each<Required<Pick<View, "disabledBy">>>([
      { disabledBy: "input" },
      { disabledBy: "fieldset" },
    ])(
      "$disabledBy で無効なら、最初の値と違っても onChange を届けず、後で操作できるようになっても動かない",
      async (before) => {
        vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
        const { changes, clicks, hydrate, inputOf } = await openBeforeHydration(
          modules,
          {},
          before,
        );

        inputOf("a").checked = true;
        inputOf("初期値なし").checked = true;
        const { click, show } = await hydrate();

        expect(inputOf("初期値なし").checked).toBe(keptWithoutValue);

        await show({});

        expect(inputOf("a").checked).toBe(false);
        expect(inputOf("初期値なし").checked).toBe(keptWithoutValue);
        expect(changes).toEqual([]);

        clicks.length = 0;
        await click("b");

        expect(changes).toEqual(["b"]);
        expect(clicks).toEqual(["b"]);
      },
    );
  });
});
