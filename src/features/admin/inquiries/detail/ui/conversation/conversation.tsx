"use client";

import { useRouter } from "next/navigation";
import { useCallback, useOptimistic, useRef, useState, useTransition } from "react";

import {
  INQUIRY_FEED_STREAM_TICKET_PATH,
  inquiryFeedEventSchema,
  toUpdatedInquiryId,
} from "@/adapters/client/api/inquiries";
import { useStream } from "@/adapters/client/stream/use-stream";
import { useOnlineStatus } from "@/capabilities/use-online-status";
import { useReplacedQuery } from "@/capabilities/use-replaced-query";
import { ConnectionStatus } from "@/components/app-starter/connection-status/connection-status";
import { HeldNotice } from "@/components/app-starter/held-notice/held-notice";
import { LoadEarlier } from "@/components/app-starter/load-earlier/load-earlier";
import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerViewport,
} from "@/components/design-system/container/message-scroller/message-scroller";
import { usePersonalVisibility } from "@/components/personal-content";
import { useFocusHandover } from "@/components/use-focus-handover";
import { useHeldSubmission } from "@/components/use-held-submission";
import { useHeldText } from "@/components/use-held-text";
import { useViewerValue } from "@/components/viewer-boundary";
import {
  type HeldDelivery,
  type HeldSeat,
  toHeldFormData,
} from "@/model/held-submission/held-form";
import type { ConflictMeaning } from "@/model/idempotency-key";
import { READING_START_KEY, toConversationDays } from "@/model/inquiry/conversation";
import type { InquiryHistory, InquiryId } from "@/model/inquiry/inquiry";
import { newUuid } from "@/model/uuid";

import { toFeedConnectionStatus } from "../../../connection-status";
import {
  INQUIRY_REPLY_OPERATION,
  REPLY_BODY_FIELD,
  REPLY_INQUIRY_ID_FIELD,
} from "../../../form-names";
import type { AdminInquiryReplyAction } from "../../../form-state";
import { parseReplyBody } from "../../../parse-reply-form";
import { AdminInquiryStalledNotice } from "../../../ui/stalled-notice/stalled-notice";
import { useDetailReading } from "../../use-detail-reading";
import { type AdminInquiryDraft, AdminInquiryMessageList } from "../message-list/message-list";
import { AdminInquiryReplyForm } from "../reply-form/reply-form";

/** 送信中のものがまだ 1 件も無い状態。描画のたびに新しい配列を作らない。 */
const NO_PENDING: readonly AdminInquiryDraft[] = [];

const VIEWPORT_LABEL = "利用者とのやり取り";

const FAILURE_TITLE = "回答を送信できませんでした";

const REPLY_CONFLICT = "in-progress" satisfies ConflictMeaning;

/** `AdminInquiryConversation` の props。 */
export type AdminInquiryConversationProps = {
  /** 回答先。 */
  inquiryId: InquiryId;
  /** 取得した正本。 */
  history: InquiryHistory;
  /** 回答の送信先。route が渡す。 */
  replyAction: AdminInquiryReplyAction;
  /** 回答を預ける場所。 */
  seat: HeldSeat;
};

/**
 * 運営から見たやり取りと、回答の送信。
 *
 * @remarks
 * **会話そのものは購読しません。** フィードを購読し、開いている問い合わせが動いたときだけ
 * 正本を取り直します。したがって新しい 1 通は、届いた本文ではなく取り直した正本として
 * 現れます。この経路しか無い理由は同 feature の [README](../../../README.md)。
 *
 * @param props - 回答先・取得した正本・回答の送信先。
 */
export function AdminInquiryConversation({
  history,
  inquiryId,
  replyAction,
  seat,
}: AdminInquiryConversationProps) {
  const router = useRouter();
  const online = useOnlineStatus();
  const viewer = useViewerValue();
  const gate = usePersonalVisibility();

  const frameRef = useRef<HTMLElement>(null);
  const { announcedFrom, earlier, kept, readFrom } = useDetailReading(inquiryId, history, frameRef);

  const [sending, addSending] = useOptimistic<readonly AdminInquiryDraft[], AdminInquiryDraft>(
    NO_PENDING,
    (current, draft) => [...current, draft],
  );
  const [bodyError, setBodyError] = useState<string | null>(null);
  const deliver = useCallback(
    (delivery: HeldDelivery) =>
      replyAction(toHeldFormData(delivery, seat.person, { [REPLY_INQUIRY_ID_FIELD]: inquiryId })),
    [inquiryId, replyAction, seat.person],
  );
  const held = useHeldSubmission({
    operation: INQUIRY_REPLY_OPERATION,
    target: inquiryId,
    seat,
    conflict: REPLY_CONFLICT,
    deliver,
  });
  const { outcomeOpen, send: sendHeld, state } = held;
  const body = useHeldText(held.fill, REPLY_BODY_FIELD);
  const isBlocked = held.isPending || held.isChecking || held.isUnverifiable;

  useReplacedQuery(
    READING_START_KEY,
    held.isPending || readFrom === null ? null : String(readFrom),
  );

  const reply = useCallback(
    async (formData: FormData) => {
      if (isBlocked) return;

      const parsed = parseReplyBody(formData);
      setBodyError(parsed.ok ? null : parsed.bodyError);
      if (!parsed.ok) return;

      await sendHeld([[REPLY_BODY_FIELD, parsed.body]], {
        onAccepted: () => addSending({ id: newUuid(), body: parsed.body }),
      });
    },
    [addSending, isBlocked, sendHeld],
  );

  const [isRefreshing, startRefresh] = useTransition();
  const refresh = useCallback(() => startRefresh(() => router.refresh()), [router]);

  const {
    state: streamState,
    isRefused,
    retake,
  } = useStream({
    ticketPath: INQUIRY_FEED_STREAM_TICKET_PATH,
    viewer,
    gate,
    initialCursor: null,
    schema: inquiryFeedEventSchema,
    onEvents: (events, isRetaking) => {
      if (!isRetaking && events.some((event) => toUpdatedInquiryId(event) === inquiryId)) {
        refresh();
      }
    },
    onResync: refresh,
    isRetaking: isRefreshing,
  });

  const isStalled = isRefused && online && streamState.kind !== "stopped";
  const noticeRef = useRef<HTMLDivElement>(null);
  useFocusHandover({ isOffered: isStalled, withinRef: noticeRef, toRef: frameRef });

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <div className="flex flex-col items-center gap-2" ref={noticeRef}>
        <ConnectionStatus status={toFeedConnectionStatus(streamState, online)} />
        <AdminInquiryStalledNotice
          hasDraft={body.text !== "" || isBlocked}
          isConnected={streamState.kind === "open"}
          isRetaking={isRefreshing}
          isStalled={isStalled}
          onRetake={retake}
          subject="やり取り"
        />
      </div>

      <MessageScroller className="min-h-0 flex-1">
        <MessageScrollerViewport aria-label={VIEWPORT_LABEL} className="px-1" ref={frameRef}>
          <MessageScrollerContent>
            <LoadEarlier {...earlier} />
            <AdminInquiryMessageList
              announcedFrom={announcedFrom}
              days={toConversationDays(kept.messages)}
              pending={sending}
            />
          </MessageScrollerContent>
        </MessageScrollerViewport>
        <MessageScrollerButton />
      </MessageScroller>

      <HeldNotice failureTitle={FAILURE_TITLE} held={held} />

      <AdminInquiryReplyForm
        action={reply}
        body={body}
        bodyError={bodyError}
        formProps={held.formProps}
        ignoresSend={held.ignoresSend}
        isBlocked={isBlocked}
        outcomeOpen={outcomeOpen}
        pending={held.isPending}
        state={state}
      />
    </div>
  );
}
