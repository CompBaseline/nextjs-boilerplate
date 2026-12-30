"use client";

import { usePathname } from "next/navigation";
import { Suspense, useEffect } from "react";

import {
  listSessionKeys,
  readSessionItem,
  removeSessionItem,
} from "@/capabilities/session-storage";
import { isHeldKey } from "@/model/held-submission/held-key";

const SWEEP_TIMEOUT_MS = 5_000;

const sweptListeners = new Set<(key: string) => void>();

/**
 * 期限の掃除が消した保存キーの知らせを受ける。
 *
 * @param listener - 消した保存キーを受け取る関数
 * @returns 知らせを受けるのをやめる関数
 */
export function subscribeSwept(listener: (key: string) => void): () => void {
  sweptListeners.add(listener);

  return () => {
    sweptListeners.delete(listener);
  };
}

/**
 * 控えを消し、消した保存キーを開いている画面へ知らせる。
 *
 * @param key - 保存キー
 * @param text - 並べた時の値。替わっていれば、消さず、知らせない
 */
function removeSwept(key: string, text: string): void {
  if (!removeSessionItem(key, text)) return;

  const left = readSessionItem(key);
  if (left.kind === "read" && left.value !== null) return;

  for (const listener of sweptListeners) listener(key);
}

/**
 * タブに残る控えの、保存キーを並べる。
 *
 * @returns 保存キーの並び。保存の仕組みを使えなければ空
 */
function listHeldKeys(): readonly string[] {
  return (listSessionKeys() ?? []).filter(isHeldKey);
}

/**
 * 読めない控えと、期限を過ぎた控えを消す。期限は、サーバーの時計で決める。
 *
 * @remarks
 * 控えを読む部品と通信は、控えが在るときだけ読み込みます。どの画面にも置く物なので、控えの無い画面へは配りません。
 *
 * @param leaving - 画面を離れた合図
 */
async function sweep(leaving: AbortSignal): Promise<void> {
  if (listHeldKeys().length === 0) return;

  try {
    const [{ sweepHeld }, { planSweep }] = await Promise.all([
      import("@/adapters/client/http/held-submission"),
      import("@/model/held-submission/sweep"),
    ]);
    const items = listHeldKeys().flatMap((key) => {
      const reading = readSessionItem(key);

      return reading.kind === "read" && reading.value !== null
        ? [[key, reading.value] as const]
        : [];
    });
    const { broken, batches } = planSweep(items);
    for (const { key, text } of broken) removeSwept(key, text);

    for (const batch of batches) {
      const removable = await sweepHeld(
        batch.map(({ at }) => at),
        AbortSignal.any([leaving, AbortSignal.timeout(SWEEP_TIMEOUT_MS)]),
      );
      for (const { key, text } of batch.filter((_, index) => removable[index] === true)) {
        removeSwept(key, text);
      }
    }
  } catch {
    // 部品を読み込めないか、消してよいと分からなければ残す。次に開いた画面がもう一度試す。
  }
}

/** 置かれたときに 1 度だけ掃除する。 */
function SweepOnMount() {
  useEffect(() => {
    const leaving = new AbortController();
    void sweep(leaving.signal);

    return () => leaving.abort();
  }, []);

  return null;
}

/** 画面を移るたびに掃除する。 */
function SweepOnMove() {
  return <SweepOnMount key={usePathname()} />;
}

/**
 * どの画面でも、このタブに預けた送信のうち、期限を過ぎた物を消す。
 *
 * @remarks
 * 預けた本人が開かない画面でも掃除するので、root layout に置きます。
 */
export function HeldSweep() {
  return (
    <Suspense fallback={null}>
      <SweepOnMove />
    </Suspense>
  );
}
