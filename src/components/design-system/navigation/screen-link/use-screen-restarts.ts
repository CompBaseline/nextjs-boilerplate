"use client";

import { useCallback, useSyncExternalStore } from "react";

const NO_KEYS: readonly string[] = [];

const restarts = new Map<string, number>();
const ownKeys = new Map<string, readonly string[]>();
const listeners = new Set<() => void>();

/**
 * 画面を最初から開き直すよう、その画面の部品へ知らせる。
 *
 * @remarks
 * 隠れている画面は、次に見えたときに気づきます。
 *
 * @param path - 開き直す画面の経路
 */
export function restartScreen(path: string): void {
  restarts.set(path, (restarts.get(path) ?? 0) + 1);

  for (const listener of listeners) {
    listener();
  }
}

/**
 * 画面が自分で URL に書く検索条件の名前を求める。
 *
 * @param path - 画面の経路
 * @returns 名前。書くと伝えた部品が無ければ空
 */
export function ownKeysOf(path: string): readonly string[] {
  return ownKeys.get(path) ?? NO_KEYS;
}

/**
 * 画面を開き直すよう求められた回数を数える。
 *
 * @remarks
 * 開き直すときに捨てたい状態を持つ部品の `key` に使います。増えるのは導線を押したときだけなので、
 * 戻る操作で着いた画面は、離れたときの姿で戻ります。
 *
 * @param path - この部品を置く画面の経路
 * @param keys - この部品が、読み進めた件数のように自分で URL に書く検索条件の名前。違っていても、
 *   別の画面とはみなさない
 * @returns 求められた回数
 */
export function useScreenRestarts(path: string, keys: readonly string[] = NO_KEYS): number {
  const subscribe = useCallback(
    (listener: () => void) => {
      ownKeys.set(path, keys);
      listeners.add(listener);
      // 隠れている間に求められた分は、見えて購読し直したこの時に読む。
      listener();

      return () => {
        listeners.delete(listener);
      };
    },
    [keys, path],
  );
  const read = useCallback(() => restarts.get(path) ?? 0, [path]);

  return useSyncExternalStore(subscribe, read, () => 0);
}
