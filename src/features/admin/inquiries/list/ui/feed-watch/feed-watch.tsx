"use client";

import { useRouter } from "next/navigation";
import { useCallback, useRef, useTransition } from "react";

import {
  INQUIRY_FEED_STREAM_TICKET_PATH,
  inquiryFeedEventSchema,
} from "@/adapters/client/api/inquiries";
import { useStream } from "@/adapters/client/stream/use-stream";
import { useOnlineStatus } from "@/capabilities/use-online-status";
import { ConnectionStatus } from "@/components/app-starter/connection-status/connection-status";
import { usePersonalVisibility } from "@/components/personal-content";
import { useFocusHandover } from "@/components/use-focus-handover";
import { useViewerValue } from "@/components/viewer-boundary";

import { toFeedConnectionStatus } from "../../../connection-status";
import { AdminInquiryStalledNotice } from "../../../ui/stalled-notice/stalled-notice";

/**
 * 更新のあった問い合わせを拾い、一覧を取り直す。
 *
 * @remarks
 * **届いた内容で一覧を書き換えません。** フィードは並び順を決める更新日時も他の列も運ばず、手元で
 * 行を差し替えると取り直した一覧と食い違います。
 *
 * **開始位置を渡しません。** 一覧の取得がフィードの位置を返さないため、購読は発券が束ねた位置から
 * 始まります。更新を受信すると一覧を再取得します（同 feature の [README](../../../README.md)）。
 * 取り直しを求められたときに再開の位置を返さないのも同じ理由で、購読はそれを見込んで自分で張り直します。
 */
export function AdminInquiryFeedWatch() {
  const router = useRouter();
  const online = useOnlineStatus();
  const viewer = useViewerValue();
  const gate = usePersonalVisibility();

  const [isRefreshing, startRefresh] = useTransition();
  const refresh = useCallback(() => startRefresh(() => router.refresh()), [router]);

  const { state, isRefused, retake } = useStream({
    ticketPath: INQUIRY_FEED_STREAM_TICKET_PATH,
    viewer,
    gate,
    initialCursor: null,
    schema: inquiryFeedEventSchema,
    onEvents: (_events, isRetaking) => {
      if (!isRetaking) refresh();
    },
    onResync: refresh,
    isRetaking: isRefreshing,
  });

  const isStalled = isRefused && online && state.kind !== "stopped";
  const noticeRef = useRef<HTMLDivElement>(null);
  const statusRef = useRef<HTMLSpanElement>(null);
  useFocusHandover({ isOffered: isStalled, withinRef: noticeRef, toRef: statusRef });

  return (
    <div className="flex flex-col items-center gap-2" ref={noticeRef}>
      <ConnectionStatus
        ref={statusRef}
        status={toFeedConnectionStatus(state, online)}
        tabIndex={-1}
      />
      <AdminInquiryStalledNotice
        isConnected={state.kind === "open"}
        isRetaking={isRefreshing}
        isStalled={isStalled}
        onRetake={retake}
        subject="問い合わせ"
      />
    </div>
  );
}
