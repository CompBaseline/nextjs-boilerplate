"use client";

import { usePathname } from "next/navigation";
import { type ReactNode, Suspense, useEffect } from "react";

import { openHeld, sealHeld, sweepHeld } from "@/adapters/client/http/held-submission";
import {
  listSessionKeys,
  readSessionItem,
  removeSessionItem,
  writeSessionItem,
} from "@/capabilities/session-storage";
import { readViewerPair, useViewerPair } from "@/capabilities/use-viewer-pair";
import type { HeldPorts } from "@/components/held-desk";
import { HeldPortsProvider } from "@/components/use-held-submission";
import { planSweep } from "@/model/held-submission/sweep";

const SWEEP_TIMEOUT_MS = 5_000;

const PORTS: HeldPorts = {
  readPair: readViewerPair,
  readItem: readSessionItem,
  writeItem: writeSessionItem,
  removeItem: removeSessionItem,
  seal: sealHeld,
  open: openHeld,
};

const sweptListeners = new Set<(key: string) => void>();

/**
 * 期限の掃除が消した保存キーの知らせを受ける。
 *
 * @param listener - 消した保存キーを受け取る関数
 * @returns 知らせを受けるのをやめる関数
 */
function subscribeSwept(listener: (key: string) => void): () => void {
  sweptListeners.add(listener);

  return () => {
    sweptListeners.delete(listener);
  };
}

/**
 * 控えを消し、消した保存キーを開いている画面へ知らせる。
 *
 * @param key - 保存キー
 * @param text - 並べた時の値。替わっていれば消さない
 */
function removeSwept(key: string, text: string): void {
  if (!removeSessionItem(key, text)) return;

  for (const listener of sweptListeners) listener(key);
}

/**
 * 読めない控えと、期限を過ぎた控えを消す。期限は、サーバーの時計で決める。
 *
 * @param leaving - 画面を離れた合図
 */
async function sweep(leaving: AbortSignal): Promise<void> {
  const items = (listSessionKeys() ?? []).flatMap((key) => {
    const reading = readSessionItem(key);

    return reading.kind === "read" && reading.value !== null ? [[key, reading.value] as const] : [];
  });
  const { broken, batches } = planSweep(items);
  for (const { key, text } of broken) removeSwept(key, text);

  try {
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
    // 消してよいと分からなければ残す。次に開いた画面がもう一度尋ねる。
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
function HeldSweep() {
  return <SweepOnMount key={usePathname()} />;
}

/**
 * どの画面でも、結果の分からない送信をこのタブに預け、期限を過ぎた物を消せるようにする。
 *
 * @remarks
 * 預けた本人が開かない画面でも掃除するので、画面ごとではなく全体を包みます。
 */
export function HeldSubmissions({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <HeldPortsProvider pair={useViewerPair()} ports={PORTS} subscribeSwept={subscribeSwept}>
      <Suspense fallback={null}>
        <HeldSweep />
      </Suspense>
      {children}
    </HeldPortsProvider>
  );
}
