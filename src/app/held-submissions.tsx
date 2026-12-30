"use client";

import type { ReactNode } from "react";

import { openHeld, sealHeld } from "@/adapters/client/http/held-submission";
import {
  readSessionItem,
  removeSessionItem,
  writeSessionItem,
} from "@/capabilities/session-storage";
import { readViewerPair, useViewerPair } from "@/capabilities/use-viewer-pair";
import type { HeldPorts } from "@/components/held-desk";
import { HeldPortsProvider } from "@/components/use-held-submission";

import { subscribeSwept } from "./held-sweep";

const PORTS: HeldPorts = {
  readPair: readViewerPair,
  readItem: readSessionItem,
  writeItem: writeSessionItem,
  removeItem: removeSessionItem,
  seal: sealHeld,
  open: openHeld,
};

/**
 * 結果の分からない送信をこのタブに預けるための、保存と通信を配下へ渡す。
 *
 * @remarks
 * 送信を預ける画面の page が包みます。全画面では包みません。預けない画面にも、このコードを配ることになるためです。
 */
export function HeldSubmissions({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <HeldPortsProvider pair={useViewerPair()} ports={PORTS} subscribeSwept={subscribeSwept}>
      {children}
    </HeldPortsProvider>
  );
}
