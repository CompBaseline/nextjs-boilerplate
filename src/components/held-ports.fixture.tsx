import { type ReactNode, useState } from "react";

import type { HeldContent } from "@/model/held-submission/held-value";
import { createHeldValue } from "@/model/held-submission/held-value";

import type { HeldOpening, HeldPorts } from "./held-desk";
import { HeldPortsProvider } from "./use-held-submission";

const FIXTURE_KEY = "00000000-0000-4000-8000-000000000001";

let seals = 0;

/**
 * タブが成立を覚えるので、見本どうしで混ざらないように、毎回違う封を作る。
 *
 * @returns 封
 */
function newSeal(): string {
  seals += 1;

  return `sealed-${seals}`;
}

/** 前の送信の見本。`opening` は、開ける頼みへの答え。`never` は、答えないこと。 */
export type HeldFixture = {
  readonly heldKey: string;
  readonly opening: HeldOpening | "never";
};

/**
 * 前の送信が開いたときの答えを作る。
 *
 * @param content - 前に送った内容
 * @returns 開ける頼みへの答え
 */
export function openedHeld(content: HeldContent): HeldOpening {
  return { kind: "opened", key: FIXTURE_KEY, content };
}

/**
 * 保存と通信を、その場の値で置き換えた口を作る。
 *
 * @param earlier - 前の送信の見本
 * @param isStorageFull - 保存に失敗させるなら true
 * @returns 見本の口
 */
function createFixturePorts(earlier: HeldFixture | undefined, isStorageFull: boolean): HeldPorts {
  const items = new Map<string, string>();
  const heldKey = earlier?.heldKey;
  if (heldKey !== undefined) {
    items.set(heldKey, JSON.stringify(createHeldValue(0, newSeal())));
  }

  return {
    readPair: () => "pair",
    readItem: (key) => ({ kind: "read", value: items.get(key) ?? null }),
    writeItem: (key, value) => {
      if (isStorageFull) return false;
      items.set(key, value);

      return true;
    },
    removeItem: (key, expected) => {
      if (items.get(key) === expected) items.delete(key);

      return true;
    },
    seal: ({ person, operation }) =>
      Promise.resolve({
        key: `held-submission:${person}:${operation}`,
        value: createHeldValue(0, newSeal()),
      }),
    open: () =>
      earlier === undefined || earlier.opening === "never"
        ? new Promise(() => undefined)
        : Promise.resolve(earlier.opening),
  };
}

/**
 * 掃除の知らせを出さない。
 *
 * @returns 知らせを受けるのをやめる関数
 */
const neverSwept = () => () => undefined;

/** 見本の口を配る。前の送信を渡さなければ、何も預けていないタブになる。 */
export function HeldPortsFixture({
  earlier,
  isStorageFull = false,
  children,
}: {
  readonly earlier?: HeldFixture;
  readonly isStorageFull?: boolean;
  readonly children: ReactNode;
}) {
  const [ports] = useState(() => createFixturePorts(earlier, isStorageFull));

  return (
    <HeldPortsProvider pair="pair" ports={ports} subscribeSwept={neverSwept}>
      {children}
    </HeldPortsProvider>
  );
}
