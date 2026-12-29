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
import type { HeldPorts } from "@/components/held-desk";
import { HeldPortsProvider } from "@/components/use-held-submission";
import { planSweep } from "@/model/held-submission/sweep";
import { readViewerPair, useViewerPair } from "@/stores/viewer-turn-store";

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

function subscribeSwept(listener: (key: string) => void): () => void {
  sweptListeners.add(listener);

  return () => {
    sweptListeners.delete(listener);
  };
}

function removeSwept(key: string, text: string): void {
  if (!removeSessionItem(key, text)) return;

  for (const listener of sweptListeners) listener(key);
}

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

function SweepOnMount() {
  useEffect(() => {
    const leaving = new AbortController();
    void sweep(leaving.signal);

    return () => leaving.abort();
  }, []);

  return null;
}

function HeldSweep() {
  return <SweepOnMount key={usePathname()} />;
}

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
