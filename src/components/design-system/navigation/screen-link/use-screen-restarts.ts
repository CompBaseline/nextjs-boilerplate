"use client";

import { useCallback, useSyncExternalStore } from "react";

const NO_KEYS: readonly string[] = [];

const restarts = new Map<string, number>();
const ownKeys = new Map<string, readonly string[]>();
const listeners = new Set<() => void>();

/**
 * 画面が次に描かれるときに、最初から開き直させる。
 *
 * @remarks
 * いま見えている姿は変えません。移動を待つ間に、離れる画面の見た目が動かないようにするためです。
 *
 * @param path - 開き直す画面の経路
 */
export function restartOnNextRender(path: string): void {
  restarts.set(path, restartsOf(path) + 1);
}

/**
 * いま見えている画面を、すぐに最初から開き直す。
 *
 * @param path - 開き直す画面の経路
 */
export function restartScreen(path: string): void {
  restartOnNextRender(path);

  for (const listener of listeners) {
    listener();
  }
}

/**
 * 画面を開き直すよう求められた回数を、いまの値で読む。
 *
 * @param path - 画面の経路
 * @returns 求められた回数
 */
export function restartsOf(path: string): number {
  return restarts.get(path) ?? 0;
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
 * 開き直すときに捨てたい状態を持つ部品の `key` に使います。
 *
 * @param path - この部品を置く画面の経路
 * @param keys - この部品が、読み進めた件数のように自分で URL に書く検索条件の名前。違っていても、
 *   別の画面とはみなさない。書かないなら省く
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
  const read = useCallback(() => restartsOf(path), [path]);

  return useSyncExternalStore(subscribe, read, () => 0);
}
