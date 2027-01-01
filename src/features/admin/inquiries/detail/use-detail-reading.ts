"use client";

import { useRouter } from "next/navigation";
import { type RefObject, useCallback, useState } from "react";

import { earlierMessagesPath, fetchEarlierMessages } from "@/adapters/client/api/inquiries";
import type { LoadEarlierProps } from "@/components/app-starter/load-earlier/load-earlier";
import { useLoadEarlier } from "@/components/app-starter/load-earlier/use-load-earlier";
import { useViewerValue } from "@/components/viewer-boundary";
import type { InquiryHistory, InquiryId, InquiryMessage } from "@/model/inquiry/inquiry";
import {
  firstPosition,
  type InquiryReading,
  startReading,
  takeEarlier,
  takeHistory,
} from "@/model/inquiry/reading";

const LOAD_LABEL = "以前のやり取りを読む";

const LOADING_LABEL = "以前のやり取りを読み込んでいます";

const FAILURE_MESSAGE = "以前のやり取りを読み込めませんでした。";

/**
 * 開いている問い合わせのやり取りを、取り直しと読み足しをまたいで持ち続ける。
 *
 * @param inquiryId - 開いている問い合わせ
 * @param history - サーバが取得した正本
 * @param frameRef - やり取りを囲む枠
 * @returns 読んだやり取りと、以前の分を読む操作へ渡すもの
 */
export function useDetailReading(
  inquiryId: InquiryId,
  history: InquiryHistory,
  frameRef: RefObject<HTMLElement | null>,
): InquiryReading & { readonly earlier: LoadEarlierProps } {
  const router = useRouter();
  const viewer = useViewerValue();
  const [reading, setReading] = useState(() => startReading(history));

  if (reading.given !== history) {
    setReading(takeHistory(reading, history));
  }

  const first = firstPosition(reading.kept.messages);

  const read = useCallback(
    (signal: AbortSignal) =>
      fetchEarlierMessages(earlierMessagesPath(inquiryId), first, viewer, signal),
    [first, inquiryId, viewer],
  );
  const onRead = useCallback((messages: readonly InquiryMessage[]) => {
    setReading((current) => takeEarlier(current, messages));
  }, []);
  const onSignedOut = useCallback(() => router.refresh(), [router]);

  const state = useLoadEarlier({
    hasEarlier: first > 1,
    isUnread: reading.kept.isEarlierUnread,
    frameRef,
    read,
    onRead,
    onSignedOut,
  });

  return {
    ...reading,
    earlier: {
      state,
      label: LOAD_LABEL,
      loadingLabel: LOADING_LABEL,
      failureMessage: FAILURE_MESSAGE,
    },
  };
}
