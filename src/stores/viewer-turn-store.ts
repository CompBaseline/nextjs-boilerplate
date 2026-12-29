"use client";

import { useEffect, useSyncExternalStore } from "react";
import { create } from "zustand";

import { AUTH_LAST_TURN_COOKIE_NAME, AUTH_TURN_COOKIE_NAME } from "@/model/viewer";

/** ログインの印の組を保つ横断 client 状態。 */
type ViewerTurnStore = {
  /** 最後に読んだ組。まだ読んでいなければ null。 */
  pair: string | null;
};

/** 読み込み直すと消え、次に読むまで「まだ読んでいない」に戻る。元の値は cookie が持つ。 */
const useViewerTurnStore = create<ViewerTurnStore>(() => ({ pair: null }));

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
  const pair = [AUTH_TURN_COOKIE_NAME, AUTH_LAST_TURN_COOKIE_NAME].map(readCookie).join(".");
  if (snapshot() !== pair) useViewerTurnStore.setState({ pair });

  return pair;
}

/**
 * 最後に読んだ組。サーバーでもブラウザーでも同じ所から読む。
 *
 * @returns 最後に読んだ組
 */
function snapshot(): string | null {
  return useViewerTurnStore.getState().pair;
}

/**
 * ログインの印の組が替わったことを購読する。
 *
 * @remarks
 * サーバーでは、いつも「まだ読んでいない」です。cookie の変化を知らせないブラウザーでは、画面が
 * 見えるようになった時に読み直します。
 *
 * @returns 最後に読んだ組。まだ読んでいなければ null
 */
export function useViewerPair(): string | null {
  useEffect(() => {
    const changes = "cookieStore" in window ? window.cookieStore : null;
    readViewerPair();
    changes?.addEventListener("change", readViewerPair);
    document.addEventListener("visibilitychange", readViewerPair);
    window.addEventListener("pageshow", readViewerPair);

    return () => {
      changes?.removeEventListener("change", readViewerPair);
      document.removeEventListener("visibilitychange", readViewerPair);
      window.removeEventListener("pageshow", readViewerPair);
    };
  }, []);

  return useSyncExternalStore(useViewerTurnStore.subscribe, snapshot, snapshot);
}
