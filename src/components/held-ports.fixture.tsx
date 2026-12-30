import { type ReactNode, useLayoutEffect, useState } from "react";

import { readHeldSeal, withHeldContent } from "@/model/held-submission/held-form";
import type { HeldContent } from "@/model/held-submission/held-value";
import { createHeldValue } from "@/model/held-submission/held-value";

import type { HeldOpening, HeldPorts } from "./held-desk";
import { HeldPortsProvider } from "./use-held-submission";

const FIXTURE_KEY = "00000000-0000-4000-8000-000000000001";

const sealed = new Map<string, { readonly key: string; readonly content: HeldContent }>();

/**
 * 見本の封を作る。
 *
 * @remarks
 * タブが成立を覚えるので、見本どうしで混ざらないように、毎回違う封にします。
 *
 * @param content - 封に入れる内容
 * @param key - 封に入れる冪等キー
 * @returns 封
 * @defaultValue `key` は前の送信の見本のキー
 */
function newSeal(content: HeldContent, key: string = FIXTURE_KEY): string {
  const seal = `sealed-${sealed.size + 1}`;
  sealed.set(seal, { key, content });

  return seal;
}

/**
 * 見本の封を付けて送られた物を、サーバーが検証に渡す形に開く。
 *
 * @param sent - 送られた `FormData`
 * @param outside - 封の外から読む項目の名前
 * @returns 封の内容、冪等キー、`outside` の値だけを合わせた `FormData`
 * @throws 見本の封が付いていないとき
 */
export function openSent(sent: FormData, outside: readonly string[] = []): FormData {
  const submission = sealed.get(readHeldSeal(sent));
  if (submission === undefined) throw new Error("見本の封が付いていない送信です。");

  return withHeldContent(submission.content, sent, outside);
}

/**
 * 見本の保存キーを作る。
 *
 * @param person - 画面を開いた人の照合値
 * @param operation - 操作の名前
 * @param target - 操作の対象。22 文字より長く、末尾が対象ごとに違う物
 * @returns 保存キー
 * @defaultValue `target` は対象が無いことを表す null
 */
export function heldKeyOf(person: string, operation: string, target: string | null = null): string {
  const key = `held-submission:${person}:${operation}`;

  return target === null ? key : `${key}:${target.slice(-22)}`;
}

/** 見本のログインに付く、印の組。 */
const FIXTURE_PAIR = "pair";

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
 * @param withheldOpenings - 見本の画面から預けた送信を、初めの何回だけ開けないことにするか
 * @returns 見本の口と、印の組を替える関数
 */
function createFixturePorts(
  earlier: HeldFixture | undefined,
  isStorageFull: boolean,
  withheldOpenings: number,
): { readonly ports: HeldPorts; readonly turnPair: (pair: string) => void } {
  let currentPair = FIXTURE_PAIR;
  let refusals = withheldOpenings;
  let earlierSeal: string | null = null;
  const items = new Map<string, string>();
  if (earlier !== undefined) {
    const { heldKey, opening } = earlier;
    const content = opening !== "never" && opening.kind === "opened" ? opening.content : [];
    earlierSeal = newSeal(content);
    items.set(heldKey, JSON.stringify(createHeldValue(0, earlierSeal)));
  }

  const ports: HeldPorts = {
    readPair: () => currentPair,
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
    seal: ({ person, operation, target, key, content }) =>
      Promise.resolve({
        key: heldKeyOf(person, operation, target),
        value: createHeldValue(0, newSeal(content, key)),
      }),
    open: ({ value }) => {
      if (earlier !== undefined && value.seal === earlierSeal) {
        return earlier.opening === "never"
          ? new Promise(() => undefined)
          : Promise.resolve(earlier.opening);
      }

      refusals -= 1;
      const submission = refusals >= 0 ? undefined : sealed.get(value.seal);

      return Promise.resolve(
        submission === undefined ? { kind: "withheld" } : { kind: "opened", ...submission },
      );
    },
  };

  return {
    ports,
    turnPair: (pair) => {
      currentPair = pair;
    },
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
  withheldOpenings = 0,
  pair = FIXTURE_PAIR,
  children,
}: {
  readonly earlier?: HeldFixture;
  readonly isStorageFull?: boolean;
  readonly withheldOpenings?: number;
  readonly pair?: string;
  readonly children: ReactNode;
}) {
  const [{ ports, turnPair }] = useState(() =>
    createFixturePorts(earlier, isStorageFull, withheldOpenings),
  );

  useLayoutEffect(() => turnPair(pair), [pair, turnPair]);

  return (
    <HeldPortsProvider pair={pair} ports={ports} subscribeSwept={neverSwept}>
      {children}
    </HeldPortsProvider>
  );
}
