import { type ReactNode, useState } from "react";

import type { HeldContent } from "@/model/held-submission/held-value";
import { createHeldValue } from "@/model/held-submission/held-value";

import type { HeldOpening, HeldPorts } from "./held-desk";
import { HeldPortsProvider } from "./use-held-submission";

const FIXTURE_KEY = "00000000-0000-4000-8000-000000000001";

/** 前の送信の見本。`opening` は、開ける頼みへの答え。`never` は、答えないこと。 */
export type HeldFixture = {
  readonly heldKey: string;
  readonly opening: HeldOpening | "never";
};

/** 前の送信が開いたときの答えを作る。 */
export function openedHeld(content: HeldContent): HeldOpening {
  return { kind: "opened", key: FIXTURE_KEY, content };
}

/** 保存と通信を、その場の値で置き換えた口を作る。 */
function createFixturePorts(earlier: HeldFixture | undefined, isStorageFull: boolean): HeldPorts {
  const items = new Map<string, string>();
  const heldKey = earlier?.heldKey;
  if (heldKey !== undefined) {
    items.set(heldKey, JSON.stringify(createHeldValue(0, "earlier")));
  }
  let count = 0;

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
    seal: ({ person, operation }) => {
      count += 1;

      return Promise.resolve({
        key: `held-submission:${person}:${operation}`,
        value: createHeldValue(0, `sealed-${count}`),
      });
    },
    open: () =>
      earlier === undefined || earlier.opening === "never"
        ? new Promise(() => undefined)
        : Promise.resolve(earlier.opening),
  };
}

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
