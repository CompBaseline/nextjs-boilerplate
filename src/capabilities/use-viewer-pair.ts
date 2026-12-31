"use client";

import { useSyncExternalStore } from "react";

import { toViewerPair } from "@/model/viewer";

/** 最後に読んだ組。まだ読んでいなければ null。読み込み直すと消える。元の値は cookie が持つ。 */
let latest: string | null = null;
const listeners = new Set<() => void>();

/**
 * cookie の値を読む。
 *
 * @param name - cookie の名前
 * @returns cookie の値。無ければ空の文字列
 */
function readCookie(name: string): string {
  const found = document.cookie.split("; ").find((entry) => entry.startsWith(`${name}=`));

  return found?.slice(name.length + 1) ?? "";
}

/**
 * いまのログインの印の組を読み、購読している側へ反映する。
 *
 * @remarks
 * ログインとログアウトのたびに替わります。比べるためだけの値で、誰かは分かりません。
 *
 * @returns 組。どちらの cookie も無いときも、決まった値になる
 */
export function readViewerPair(): string {
  const pair = toViewerPair(readCookie);
  if (latest !== pair) {
    latest = pair;
    for (const listener of listeners) listener();
  }

  return pair;
}

/**
 * 組が替わったことを購読する。購読を始めるときに 1 度読む。
 *
 * @param onStoreChange - 組が替わったときに呼ぶ通知
 * @returns 購読解除関数
 */
function subscribe(onStoreChange: () => void): () => void {
  listeners.add(onStoreChange);
  readViewerPair();

  return () => {
    listeners.delete(onStoreChange);
  };
}

/**
 * 最後に読んだ組を返す。
 *
 * @returns 最後に読んだ組。まだ読んでいなければ null
 */
function snapshot(): string | null {
  return latest;
}

/**
 * サーバーで描くときの値。常に「まだ読んでいない」を返す。サーバーの HTML は、ログインの印を読む前の画面になる。
 *
 * @returns 常に null
 */
function serverSnapshot(): null {
  return null;
}

/**
 * ログインの印の組が替わったことを購読する。
 *
 * @remarks
 * サーバーと最初の描画では、いつも「まだ読んでいない」です。値で要素の幅や並びを変える条件描画には使いません。
 *
 * 印が替わるきっかけは聞きません。{@link readViewerPair} が違う組を読んだときに替わります。全画面では、見ている人の
 * 見張り（`src/app/viewer-watcher.ts`）が、きっかけのたびに読みます。
 *
 * @returns 最後に読んだ組。まだ読んでいなければ null
 */
export function useViewerPair(): string | null {
  return useSyncExternalStore(subscribe, snapshot, serverSnapshot);
}
