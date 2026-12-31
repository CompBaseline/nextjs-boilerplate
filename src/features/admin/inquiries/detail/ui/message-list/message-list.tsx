import { cn } from "@/components/cn";
import { MessageScrollerLog } from "@/components/design-system/container/message-scroller/message-scroller";
import { Bubble, BubbleContent } from "@/components/design-system/display/bubble/bubble";
import { BUBBLE_VARIANT } from "@/components/design-system/display/bubble/bubble.definition";
import { Marker, MarkerContent } from "@/components/design-system/display/marker/marker";
import { MARKER_VARIANT } from "@/components/design-system/display/marker/marker.definition";
import {
  Message,
  MessageContent,
  MessageFooter,
  MessageGroup,
  MessageHeader,
} from "@/components/design-system/display/message/message";
import { MESSAGE_ALIGN } from "@/components/design-system/display/message/message.definition";
import { formatTime } from "@/model/datetime";
import { type ConversationDay, splitAnnounced } from "@/model/inquiry/conversation";
import { INQUIRY_AUTHOR_KIND, type InquiryMessage } from "@/model/inquiry/inquiry";
import { withPartSpan } from "@/observability/render-span";

/** 送り手ごとの呼び名。 */
const AUTHOR_LABEL: Readonly<Record<string, string>> = {
  [INQUIRY_AUTHOR_KIND.user]: "利用者",
  [INQUIRY_AUTHOR_KIND.operator]: "運営",
};

const SENDING_LABEL = "送信中";

/** `AdminInquiryMessageList` の props。 */
export type AdminInquiryMessageListProps = {
  /** 日付で区切った、確定しているやり取り。 */
  days: readonly ConversationDay[];
  /** この位置より前は、新着として読み上げない。 */
  announcedFrom: number;
  /** まだ応答が返っていない回答。識別子を伴う理由は利用者側と同じ。 */
  pending: readonly AdminInquiryDraft[];
};

/** まだ応答が返っていない回答 1 件。 */
export type AdminInquiryDraft = {
  readonly id: string;
  readonly body: string;
};

/**
 * 送り手ごとに向きと面を変える、メッセージ 1 件の吹き出し。
 *
 * @param props - 描画するメッセージ 1 件。
 */
function AdminInquiryMessageRow({ message }: { message: InquiryMessage }) {
  const mine = message.authorKind === INQUIRY_AUTHOR_KIND.operator;

  return (
    <Message align={mine ? MESSAGE_ALIGN.END : MESSAGE_ALIGN.START} data-scroll-anchor="">
      <MessageContent>
        <MessageHeader>
          {AUTHOR_LABEL[message.authorKind]} {formatTime(message.createdAt)}
        </MessageHeader>
        <Bubble variant={mine ? BUBBLE_VARIANT.DEFAULT : BUBBLE_VARIANT.MUTED}>
          <BubbleContent className="whitespace-pre-wrap break-words">{message.body}</BubbleContent>
        </Bubble>
      </MessageContent>
    </Message>
  );
}

/** 1 日ぶんのやり取り。 */
function AdminInquiryMessageDay({
  day,
  isDateShown = true,
}: {
  day: ConversationDay;
  isDateShown?: boolean;
}) {
  return (
    <>
      {isDateShown ? (
        <Marker variant={MARKER_VARIANT.SEPARATOR}>
          <MarkerContent>{day.day}</MarkerContent>
        </Marker>
      ) : null}
      <MessageGroup>
        {day.messages.map((message) => (
          <AdminInquiryMessageRow key={message.id} message={message} />
        ))}
      </MessageGroup>
    </>
  );
}

/**
 * 運営から見たやり取りの並び。
 *
 * @remarks
 * 取得も並べ替えも持たず、確定した並びを描くだけです。日付の区切りを挟む理由は利用者側と
 * 同じで、時刻だけを見せているためです。
 *
 * @see Storybook `Features/Admin/Inquiries/Detail/MessageList`
 */
export const AdminInquiryMessageList = withPartSpan(
  "features/admin/inquiries/detail/ui/message-list/message-list",
  ({ announcedFrom, days, pending }: AdminInquiryMessageListProps) => {
    const { arrived, isSameDay, settled } = splitAnnounced(days, announcedFrom);
    const isLogEmpty = arrived.length === 0 && pending.length === 0;
    const logSpacing = cn(settled.length > 0 && !isLogEmpty && (isSameDay ? "pt-2" : "pt-4"));

    return (
      <div>
        <div className="flex flex-col gap-4">
          {settled.map((day) => (
            <AdminInquiryMessageDay day={day} key={day.day} />
          ))}
        </div>

        <MessageScrollerLog className={logSpacing}>
          {arrived.map((day, index) => (
            <AdminInquiryMessageDay
              day={day}
              isDateShown={!(isSameDay && index === 0)}
              key={day.day}
            />
          ))}

          {pending.length === 0 ? null : (
            <MessageGroup>
              {pending.map((draft) => (
                <Message align={MESSAGE_ALIGN.END} key={draft.id}>
                  <MessageContent>
                    <MessageHeader>{AUTHOR_LABEL[INQUIRY_AUTHOR_KIND.operator]}</MessageHeader>
                    <Bubble variant={BUBBLE_VARIANT.DEFAULT}>
                      <BubbleContent className="whitespace-pre-wrap break-words">
                        {draft.body}
                      </BubbleContent>
                    </Bubble>
                    <MessageFooter>{SENDING_LABEL}</MessageFooter>
                  </MessageContent>
                </Message>
              ))}
            </MessageGroup>
          )}
        </MessageScrollerLog>
      </div>
    );
  },
);
