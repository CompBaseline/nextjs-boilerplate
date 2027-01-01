// @vitest-environment jsdom

import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { axe } from "vitest-axe";

import type { InquiryFeedEvent } from "@/adapters/client/api/inquiries";
import { INQUIRY_BODY_MAX_LENGTH } from "@/adapters/client/api/inquiry-limits";
import type { StreamState } from "@/adapters/client/stream/connection";
import type { UseStreamOptions } from "@/adapters/client/stream/use-stream";
import {
  type HeldFixture,
  HeldPortsFixture,
  heldKeyOf,
  openedHeld,
  openSent,
} from "@/components/held-ports.fixture";
import { PersonalContent, PersonalWatch } from "@/components/personal-content";
import { ScreenPersonBoundary } from "@/components/viewer-boundary.fixture";
import { ErrorKind } from "@/errors/error-kind";
import { failedActionState, succeededActionState } from "@/model/action-state";
import type { HeldSeat } from "@/model/held-submission/held-form";
import {
  INQUIRY_AUTHOR_KIND,
  type InquiryHistory,
  type InquiryId,
  type InquiryMessage,
} from "@/model/inquiry/inquiry";
import { VIEWER_FIELD } from "@/model/viewer";
import { SCREEN_PERSON } from "@/model/viewer.fixture";

const { fetchEarlierMessages, useStream, resume, refresh, useOnlineStatus } = vi.hoisted(() => ({
  fetchEarlierMessages: vi.fn(),
  useStream: vi.fn(),
  resume: vi.fn(),
  refresh: vi.fn(),
  useOnlineStatus: vi.fn(() => true),
}));

vi.mock("@/adapters/client/api/inquiries", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/adapters/client/api/inquiries")>()),
  fetchEarlierMessages,
}));
vi.mock("@/adapters/client/stream/use-stream", () => ({ useStream }));
vi.mock("@/capabilities/use-online-status", () => ({ useOnlineStatus }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

import type { AdminInquiryReplyAction } from "../../../form-state";
import {
  ADMIN_INQUIRY_HISTORY,
  ADMIN_INQUIRY_ID,
  OTHER_INQUIRY_ID,
} from "../../../inquiries.fixture";
import { AdminInquiryConversation } from "./conversation";

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

const PERSON = "p".repeat(22);

/** 送信を預ける場所と、見本のタブ。 */
const SEAT: HeldSeat = {
  person: PERSON,
  heldKey: heldKeyOf(PERSON, "inquiry-reply", ADMIN_INQUIRY_ID),
};

/** 控えを持たないタブで描く。 */
function Tab({ children }: { readonly children: ReactNode }) {
  return (
    <ScreenPersonBoundary>
      <HeldPortsFixture>{children}</HeldPortsFixture>
    </ScreenPersonBoundary>
  );
}

/** 前の送信が残ったタブで描くための包み。 */
function tabWithEarlier(opening: HeldFixture["opening"]) {
  return ({ children }: { readonly children: ReactNode }) => (
    <HeldPortsFixture earlier={{ heldKey: SEAT.heldKey, opening }}>{children}</HeldPortsFixture>
  );
}

/** 控えを置けないタブで描く。 */
function FullTab({ children }: { readonly children: ReactNode }) {
  return <HeldPortsFixture isStorageFull>{children}</HeldPortsFixture>;
}

const replyAction = vi.fn<AdminInquiryReplyAction>(async () => succeededActionState(undefined));

/** `index` 番目に送った内容。 */
function sentAt(index: number): FormData {
  const formData = replyAction.mock.calls[index]?.[0];
  if (formData === undefined) throw new Error(`${index} 番目の回答がありません。`);

  return openSent(formData, [VIEWER_FIELD, "inquiryId"]);
}

/** 回答欄へ本文を入れて送る。 */
async function reply(body: string): Promise<void> {
  const user = userEvent.setup();

  await user.type(screen.getByLabelText("回答"), body);
  await user.click(screen.getByRole("button", { name: "回答する" }));
}

function renderIn(wrapper: typeof Tab) {
  return render(
    <AdminInquiryConversation
      history={ADMIN_INQUIRY_HISTORY}
      inquiryId={ADMIN_INQUIRY_ID}
      replyAction={replyAction}
      seat={SEAT}
    />,
    { wrapper },
  );
}

let opened: UseStreamOptions<InquiryFeedEvent> | null = null;

function lastOptions(): UseStreamOptions<InquiryFeedEvent> {
  if (opened === null) {
    throw new Error("購読が開かれていません。");
  }

  return opened;
}

function feedEvent(inquiryId: InquiryId): InquiryFeedEvent {
  return {
    type: "inquiry.thread.updated.v1",
    payload: {
      inquiryId,
      userId: "550e8400-e29b-41d4-a716-446655440000",
      sequence: 5,
      updatedAt: "2026-09-12T03:31:04.043410674+09:00",
    },
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  opened = null;
  useOnlineStatus.mockReturnValue(true);
  useStream.mockImplementation((options: UseStreamOptions<InquiryFeedEvent>) => {
    opened = options;

    return { state: { kind: "open" }, resume };
  });
});

describe("AdminInquiryConversation", () => {
  it("以前の分を、開いている問い合わせの口から読み、読めた位置を URL に書く", async () => {
    onTestFinished(() => window.history.replaceState(null, "", "/"));
    const { messages } = ADMIN_INQUIRY_HISTORY;
    fetchEarlierMessages.mockResolvedValue(messages.slice(0, 1));
    render(
      <AdminInquiryConversation
        history={{ ...ADMIN_INQUIRY_HISTORY, messages: messages.slice(1) }}
        inquiryId={ADMIN_INQUIRY_ID}
        replyAction={replyAction}
        seat={SEAT}
      />,
      { wrapper: Tab },
    );

    await userEvent.click(screen.getByRole("button", { name: "以前のやり取りを読む" }));

    expect(await screen.findByText(messages[0]?.body ?? "")).toBeVisible();
    expect(fetchEarlierMessages).toHaveBeenCalledExactlyOnceWith(
      `/api/inquiries/${ADMIN_INQUIRY_ID}/messages`,
      2,
      SCREEN_PERSON.reference,
      expect.any(AbortSignal),
    );
    expect(window.location.search).toBe("?from=1");
  });

  it("書きかけがあるまま以前の分を足しても、書きかけを残し、その後に取り直した分も並べる", async () => {
    onTestFinished(() => window.history.replaceState(null, "", "/"));
    const { messages } = ADMIN_INQUIRY_HISTORY;
    const conversationOf = (history: InquiryHistory) => (
      <AdminInquiryConversation
        history={history}
        inquiryId={ADMIN_INQUIRY_ID}
        replyAction={replyAction}
        seat={SEAT}
      />
    );
    const arrived: InquiryMessage = {
      id: "m4",
      authorKind: INQUIRY_AUTHOR_KIND.user,
      body: "届きました。",
      sequence: 4,
      createdAt: new Date("2026-09-03T01:00:00.000Z"),
    };
    fetchEarlierMessages.mockResolvedValue(messages.slice(0, 1));
    const { rerender } = render(
      conversationOf({ ...ADMIN_INQUIRY_HISTORY, messages: messages.slice(1) }),
      { wrapper: Tab },
    );
    const field = screen.getByLabelText("回答");
    await userEvent.type(field, "確認します");

    await userEvent.click(screen.getByRole("button", { name: "以前のやり取りを読む" }));
    expect(await screen.findByText(messages[0]?.body ?? "")).toBeVisible();
    expect(lastOptions().enabled).not.toBe(false);
    expect(refresh).not.toHaveBeenCalled();
    act(() => lastOptions().onEvents([feedEvent(ADMIN_INQUIRY_ID)], false));
    expect(refresh).toHaveBeenCalledOnce();
    rerender(
      conversationOf({
        ...ADMIN_INQUIRY_HISTORY,
        messages: [...messages.slice(1), arrived],
        streamCursor: 4,
      }),
    );

    expect(screen.getByText("届きました。")).toBeVisible();
    expect(screen.getByText(messages[0]?.body ?? "")).toBeVisible();
    expect(screen.getByLabelText("回答")).toBe(field);
    expect(field).toHaveValue("確認します");
  });

  it("間が空いた取り直しの後に以前の分を読んでも、枠の中の分は作り直さず、足した分は枠の外に置く", async () => {
    onTestFinished(() => window.history.replaceState(null, "", "/"));
    const { messages } = ADMIN_INQUIRY_HISTORY;
    const conversationOf = (history: InquiryHistory) => (
      <AdminInquiryConversation
        history={history}
        inquiryId={ADMIN_INQUIRY_ID}
        replyAction={replyAction}
        seat={SEAT}
      />
    );
    fetchEarlierMessages.mockResolvedValue(messages.slice(0, 2));
    const { rerender } = render(
      conversationOf({
        ...ADMIN_INQUIRY_HISTORY,
        messages: messages.slice(0, 1),
        streamCursor: 1,
      }),
      { wrapper: Tab },
    );
    const log = screen.getByRole("log");
    expect(log).toBeEmptyDOMElement();
    rerender(conversationOf({ ...ADMIN_INQUIRY_HISTORY, messages: messages.slice(2) }));
    const arrived = within(log).getByText(messages[2]?.body ?? "");

    await userEvent.click(screen.getByRole("button", { name: "以前のやり取りを読む" }));
    const added = await screen.findByText(messages[1]?.body ?? "");

    expect(log).not.toContainElement(added);
    expect(within(log).getByText(messages[2]?.body ?? "")).toBe(arrived);
    expect(log.querySelectorAll('[data-slot="message"]')).toHaveLength(1);
  });

  it("取得した正本を並べる", () => {
    renderIn(Tab);

    expect(screen.getByText(ADMIN_INQUIRY_HISTORY.messages[0]?.body ?? "")).toBeVisible();
  });

  it("最新の分だけの正本に替わっても、前に読んだ分を残す", () => {
    const { rerender } = renderIn(Tab);

    rerender(
      <AdminInquiryConversation
        history={{
          ...ADMIN_INQUIRY_HISTORY,
          messages: ADMIN_INQUIRY_HISTORY.messages.slice(1),
        }}
        inquiryId={ADMIN_INQUIRY_ID}
        replyAction={replyAction}
        seat={SEAT}
      />,
    );

    expect(screen.getByText(ADMIN_INQUIRY_HISTORY.messages[0]?.body ?? "")).toBeVisible();
  });

  it("更新の知らせを、開始位置を渡さずに、画面を開いた人として購読する", () => {
    renderIn(Tab);

    expect(lastOptions()).toMatchObject({
      ticketPath: "/api/inquiries/feed/stream-ticket",
      initialCursor: null,
      viewer: SCREEN_PERSON.reference,
    });
  });

  it("届いた物を、画面を囲む区画で確かめるように購読する", () => {
    const hear = vi.fn();
    render(
      <PersonalWatch
        views={{ views: new Map(), reasons: new Set() }}
        watcher={{
          arrive: vi.fn(),
          leave: vi.fn(),
          isShown: () => true,
          reveal: () => true,
          isConfirmed: () => true,
          hear,
        }}
      >
        <PersonalContent attempt={null} pair="x" viewedAs="admin" viewer="a">
          <Tab>
            <AdminInquiryConversation
              history={ADMIN_INQUIRY_HISTORY}
              inquiryId={ADMIN_INQUIRY_ID}
              replyAction={replyAction}
              seat={SEAT}
            />
          </Tab>
        </PersonalContent>
      </PersonalWatch>,
    );
    const hearing = { onAsked: vi.fn(), onConfirmed: vi.fn(), onDropped: vi.fn() };
    lastOptions().gate.hear(hearing);

    expect(hear).toHaveBeenCalledExactlyOnceWith(
      expect.any(String),
      expect.objectContaining({ onAsked: hearing.onAsked }),
    );
    expect(hearing.onConfirmed).not.toHaveBeenCalled();
  });

  it("開いている問い合わせが動いたら、正本を取り直す", () => {
    renderIn(Tab);

    act(() => lastOptions().onEvents([feedEvent(ADMIN_INQUIRY_ID)], false));

    expect(refresh).toHaveBeenCalledOnce();
  });

  it("別の問い合わせの更新では取り直さない", () => {
    renderIn(Tab);

    act(() => lastOptions().onEvents([feedEvent(OTHER_INQUIRY_ID)], false));

    expect(refresh).not.toHaveBeenCalled();
  });

  it.each([
    { title: "開いている問い合わせ", moved: ADMIN_INQUIRY_ID },
    { title: "別の問い合わせ", moved: OTHER_INQUIRY_ID },
  ])("$titleの更新と取り直しの求めが一緒に届いたら、1 度だけ取り直す", ({ moved }) => {
    renderIn(Tab);

    act(() => {
      lastOptions().onEvents([feedEvent(moved)], true);
      lastOptions().onResync();
    });

    expect(refresh).toHaveBeenCalledOnce();
  });

  it("取り直しを求められたときも取り直す", () => {
    renderIn(Tab);

    act(() => lastOptions().onResync());

    expect(refresh).toHaveBeenCalledOnce();
  });

  it("取り直した正本が届いても、購読の位置は渡さない", () => {
    const { rerender } = renderIn(Tab);
    act(() => lastOptions().onResync());

    rerender(
      <AdminInquiryConversation
        history={{ ...ADMIN_INQUIRY_HISTORY }}
        inquiryId={ADMIN_INQUIRY_ID}
        replyAction={replyAction}
        seat={SEAT}
      />,
    );

    expect(resume).not.toHaveBeenCalled();
  });

  // ----- 断られ続けたとき -----
  /** 断られ続けている購読として描かせる。 */
  function refuseStream(state: StreamState): void {
    useStream.mockImplementation((options: UseStreamOptions<InquiryFeedEvent>) => {
      opened = options;

      return { state, isRefused: true, retake: () => options.onResync(), resume: vi.fn() };
    });
  }

  it("断られ続けたら知らせ、押すまで取り直さず、取り直す間は重ねて押せない", async () => {
    refuseStream({ kind: "reconnecting" });
    const { promise, resolve } = Promise.withResolvers<void>();
    refresh.mockReturnValue(promise);
    renderIn(Tab);
    const retake = screen.getByRole("button", { name: "最新のやり取りを読み込む" });
    expect(screen.getByText("新しいやり取りを受け取れていません。")).toBeVisible();
    expect(refresh).not.toHaveBeenCalled();

    await userEvent.click(retake);
    await userEvent.click(retake);
    expect(refresh).toHaveBeenCalledOnce();
    expect(retake).toHaveAttribute("aria-disabled", "true");
    await act(async () => resolve());

    expect(retake).not.toHaveAttribute("aria-disabled", "true");
  });

  it("回線が切れているか、受信が打ち切られていれば、取り直す操作を出さない", () => {
    refuseStream({ kind: "stopped", reason: "server" });
    const { unmount } = renderIn(Tab);
    expect(
      screen.queryByRole("button", { name: "最新のやり取りを読み込む" }),
    ).not.toBeInTheDocument();
    unmount();

    refuseStream({ kind: "reconnecting" });
    useOnlineStatus.mockReturnValue(false);
    renderIn(Tab);

    expect(
      screen.queryByRole("button", { name: "最新のやり取りを読み込む" }),
    ).not.toBeInTheDocument();
  });

  it("書きかけがあるか、送信を扱っていれば、取り直す前に失われることがあると伝える", async () => {
    refuseStream({ kind: "reconnecting" });
    const warning = "読み込めなかったときは、入力中の内容が消えることがあります。";
    const { unmount } = renderIn(Tab);
    expect(screen.queryByText(warning)).not.toBeInTheDocument();

    await userEvent.type(screen.getByLabelText("回答"), "書きかけ");
    expect(screen.getByText(warning)).toBeVisible();
    unmount();
    renderIn(tabWithEarlier("never"));

    expect(await screen.findByText(warning)).toBeVisible();
  });

  it("ほかの理由で取り直している間も、重ねて押せない", async () => {
    refuseStream({ kind: "reconnecting" });
    const { promise, resolve } = Promise.withResolvers<void>();
    refresh.mockReturnValue(promise);
    renderIn(Tab);

    act(() => opened?.onResync());
    await userEvent.click(screen.getByRole("button", { name: "最新のやり取りを読み込んでいます" }));
    expect(refresh).toHaveBeenCalledOnce();
    await act(async () => resolve());

    expect(screen.getByRole("button", { name: "最新のやり取りを読み込む" })).toBeVisible();
  });

  it("送信が済んだら、失われることがあるとは伝えない", async () => {
    refuseStream({ kind: "reconnecting" });
    replyAction.mockResolvedValue(succeededActionState(undefined));
    renderIn(Tab);

    await reply("お願いします。");
    await waitFor(() => expect(screen.getByLabelText("回答")).toHaveValue(""));

    expect(
      screen.queryByText("読み込めなかったときは、入力中の内容が消えることがあります。"),
    ).not.toBeInTheDocument();
  });

  it("つながった後も抜けがあり得る間は、受け取れていない分があり得ると伝える", () => {
    refuseStream({ kind: "open" });
    renderIn(Tab);

    expect(screen.getByText("受け取れていないやり取りがあるかもしれません。")).toBeVisible();
    expect(screen.getByText("受信中")).toBeVisible();
  });

  it("取り直しが済んで操作が消えたら、操作に置いた focus をやり取りの枠へ移す", async () => {
    refuseStream({ kind: "open" });
    const { rerender } = renderIn(Tab);
    await userEvent.click(screen.getByRole("button", { name: "最新のやり取りを読み込む" }));

    useStream.mockImplementation(() => ({
      state: { kind: "open" },
      isRefused: false,
      resume: vi.fn(),
    }));
    rerender(
      <AdminInquiryConversation
        history={{ ...ADMIN_INQUIRY_HISTORY }}
        inquiryId={ADMIN_INQUIRY_ID}
        replyAction={replyAction}
        seat={SEAT}
      />,
    );

    expect(screen.getByRole("region", { name: "利用者とのやり取り" })).toHaveFocus();
  });

  it("回答欄を出す", () => {
    renderIn(Tab);

    expect(screen.getByLabelText("回答")).toBeInTheDocument();
  });

  it("受信の状態を出す", () => {
    renderIn(Tab);

    expect(screen.getByText("受信中")).toHaveAttribute("data-status", "receiving");
  });

  it("回線が切れていれば、購読の状態より先に伝える", () => {
    useOnlineStatus.mockReturnValue(false);
    renderIn(Tab);

    expect(screen.getByText("オフライン")).toHaveAttribute("data-status", "offline");
  });

  it("a11y 自動検査に違反しない", async () => {
    const { container } = renderIn(Tab);

    expect((await axe(container)).violations).toEqual([]);
  });

  it("項目に紐づかない失敗を、回答欄の隣で知らせる", async () => {
    const user = userEvent.setup();

    replyAction.mockResolvedValue(
      failedActionState({ formError: "しばらくしてからお試しください。" }),
    );
    renderIn(Tab);
    await user.type(screen.getByLabelText("回答"), "承知しました。");
    await user.click(screen.getByRole("button", { name: "回答する" }));

    expect(await screen.findByText("回答を送信できませんでした")).toBeVisible();
    expect(screen.getByText("しばらくしてからお試しください。")).toBeVisible();
  });

  it("回答が成立したら、次の 1 通は別の鍵で飛ばす", async () => {
    replyAction.mockResolvedValue(succeededActionState(undefined));
    renderIn(Tab);

    await reply("承知しました。");
    await waitFor(() => expect(screen.getByLabelText("回答")).toHaveValue(""));
    await reply("発送しました。");
    await waitFor(() => expect(replyAction).toHaveBeenCalledTimes(2));

    expect(sentAt(1).get("idempotencyKey")).not.toBe(sentAt(0).get("idempotencyKey"));
  });

  it("回答が拒まれて結果が定まったら、書き直した 1 通は別の鍵で飛ばす", async () => {
    replyAction.mockResolvedValue(
      failedActionState({ formError: "送れません", kind: ErrorKind.VALIDATION }),
    );
    renderIn(Tab);

    await reply("承知しました。");
    await screen.findByText("送れません");
    await reply("追記");
    await waitFor(() => expect(replyAction).toHaveBeenCalledTimes(2));

    expect(sentAt(1).get("idempotencyKey")).not.toBe(sentAt(0).get("idempotencyKey"));
    expect(sentAt(1).get("body")).toBe("承知しました。追記");
  });

  it("結果が定まらない失敗のあとは、本文を書き換えさせず、見出しで送信できなかったと言わない", async () => {
    replyAction.mockResolvedValue(
      failedActionState({ formError: "送れません", kind: ErrorKind.UNAVAILABLE }),
    );
    renderIn(Tab);

    await reply("承知しました。");
    await screen.findByText("送れません");
    await userEvent.type(screen.getByLabelText("回答"), "追記");

    expect(screen.getByLabelText("回答")).toHaveValue("承知しました。");
    expect(screen.getByText("結果を確認できませんでした")).toBeVisible();
    expect(screen.queryByText("回答を送信できませんでした")).not.toBeInTheDocument();
  });

  it("結果が定まらない失敗の送り直しが権限の不足で断られても、同じ鍵と本文を保つ", async () => {
    replyAction
      .mockResolvedValueOnce(
        failedActionState({ formError: "応答がありません", kind: ErrorKind.UNAVAILABLE }),
      )
      .mockResolvedValue(
        failedActionState({ formError: "権限がありません", kind: ErrorKind.PERMISSION_DENIED }),
      );
    renderIn(Tab);

    await reply("承知しました。");
    await screen.findByText("応答がありません");
    await userEvent.click(screen.getByRole("button", { name: "回答する" }));
    await screen.findByText("権限がありません");
    await userEvent.type(screen.getByLabelText("回答"), "追記");
    await userEvent.click(screen.getByRole("button", { name: "回答する" }));
    await waitFor(() => expect(replyAction).toHaveBeenCalledTimes(3));

    expect(sentAt(2).get("idempotencyKey")).toBe(sentAt(0).get("idempotencyKey"));
    expect(sentAt(2).get("body")).toBe("承知しました。");
    expect(screen.getByLabelText("回答")).toHaveValue("承知しました。");
    expect(screen.getByText("結果を確認できませんでした")).toBeVisible();
  });

  it("応答を待つあいだに本文を消そうとしても、送った本文が残る", async () => {
    const user = userEvent.setup();
    const answer = Promise.withResolvers<Awaited<ReturnType<AdminInquiryReplyAction>>>();
    const respond = () =>
      answer.resolve(failedActionState({ formError: "送れません", kind: ErrorKind.CONFLICT }));
    const waitingAction = vi.fn<AdminInquiryReplyAction>(() => answer.promise);

    onTestFinished(respond);

    render(
      <AdminInquiryConversation
        history={ADMIN_INQUIRY_HISTORY}
        inquiryId={ADMIN_INQUIRY_ID}
        replyAction={waitingAction}
        seat={SEAT}
      />,
      { wrapper: Tab },
    );

    await user.type(screen.getByLabelText("回答"), "承知しました。");
    await user.click(screen.getByRole("button", { name: "回答する" }));
    await screen.findByRole("button", { name: "送信中" });
    await user.type(screen.getByLabelText("回答"), "{Backspace}");
    await act(async () => respond());

    expect(await screen.findByText("送れません")).toBeVisible();
    expect(screen.getByLabelText("回答")).toHaveValue("承知しました。");
  });

  it("答えを待つ間は、送った本文を送信中としてやり取りの末尾に出し、答えが届くと外す", async () => {
    const answer = Promise.withResolvers<Awaited<ReturnType<AdminInquiryReplyAction>>>();
    onTestFinished(() => answer.resolve(succeededActionState(undefined)));
    replyAction.mockReturnValue(answer.promise);
    const { container } = renderIn(Tab);
    const last = () => [...container.querySelectorAll('[data-slot="message"]')].at(-1);

    await reply("承知しました。");

    await waitFor(() => expect(last()).toHaveTextContent("承知しました。"));
    expect(last()).toHaveTextContent("送信中");

    await act(async () => answer.resolve(succeededActionState(undefined)));

    await waitFor(() => expect(last()).not.toHaveTextContent("送信中"));
    expect(last()).not.toHaveTextContent("承知しました。");
  });

  it("送る前に止まった回答のあとは、書き直した本文を別の送信として送る", async () => {
    replyAction.mockResolvedValue(failedActionState({ formError: "送れませんでした。" }));
    renderIn(Tab);

    await reply("承知しました。");
    await screen.findByText("送れませんでした。");
    await reply("追記");
    await waitFor(() => expect(replyAction).toHaveBeenCalledTimes(2));

    expect(sentAt(1).get("idempotencyKey")).toMatch(UUID);
    expect(sentAt(1).get("idempotencyKey")).not.toBe(sentAt(0).get("idempotencyKey"));
    expect(sentAt(1).get("body")).toBe("承知しました。追記");
  });

  it("結果が定まらない失敗の送り直しが送る前に止まっても、同じ鍵と本文を保つ", async () => {
    replyAction
      .mockResolvedValueOnce(
        failedActionState({ formError: "応答がありません", kind: ErrorKind.UNAVAILABLE }),
      )
      .mockResolvedValue(failedActionState({ formError: "送れませんでした。" }));
    renderIn(Tab);

    await reply("承知しました。");
    await screen.findByText("応答がありません");
    await userEvent.click(screen.getByRole("button", { name: "回答する" }));
    await screen.findByText("送れませんでした。");
    await reply("追記");
    await waitFor(() => expect(replyAction).toHaveBeenCalledTimes(3));

    expect(sentAt(2).get("idempotencyKey")).toBe(sentAt(0).get("idempotencyKey"));
    expect(sentAt(2).get("body")).toBe("承知しました。");
    expect(screen.getByText("結果を確認できませんでした")).toBeVisible();
  });

  it("同じ鍵の回答がまだ処理中だと 409 で拒まれたら、本文を書き換えさせず、同じ鍵と同じ本文で送り直させる", async () => {
    const user = userEvent.setup();

    const conflictingAction = vi.fn<AdminInquiryReplyAction>(async () =>
      failedActionState({ formError: "送れません", kind: ErrorKind.CONFLICT }),
    );

    render(
      <AdminInquiryConversation
        history={ADMIN_INQUIRY_HISTORY}
        inquiryId={ADMIN_INQUIRY_ID}
        replyAction={conflictingAction}
        seat={SEAT}
      />,
      { wrapper: Tab },
    );

    await user.type(screen.getByLabelText("回答"), "承知しました。");
    await user.click(screen.getByRole("button", { name: "回答する" }));
    await screen.findByText("送れません");

    expect(screen.getByText("結果を確認できませんでした")).toBeVisible();
    expect(screen.queryByText("回答を送信できませんでした")).not.toBeInTheDocument();

    await user.type(screen.getByLabelText("回答"), "追記");
    await user.click(screen.getByRole("button", { name: "回答する" }));
    await waitFor(() => expect(conflictingAction).toHaveBeenCalledTimes(2));

    const [first = new FormData(), second = new FormData()] = conflictingAction.mock.calls.map(
      ([formData]) => formData,
    );

    expect(first.has("body")).toBe(false);
    expect(first.get("idempotencyKey")).toMatch(UUID);
    expect(openSent(first).get("body")).toBe("承知しました。");
    expect([...second.entries()]).toEqual([...first.entries()]);
  });

  it("全体の文言が無い失敗では、失敗の枠を出さない", async () => {
    const user = userEvent.setup();

    replyAction.mockResolvedValue(
      failedActionState<void, "body">({
        formError: null,
        fieldErrors: { body: ["本文を直してください"] },
        kind: ErrorKind.VALIDATION,
      }),
    );

    renderIn(Tab);

    await user.type(screen.getByLabelText("回答"), "承知しました。");
    await user.click(screen.getByRole("button", { name: "回答する" }));

    expect(await screen.findByText("本文を直してください")).toBeVisible();
    expect(screen.queryByRole("alert", { hidden: true })).not.toBeInTheDocument();
  });

  it("画面を開いた人の値と回答先を、回答に載せる", async () => {
    replyAction.mockResolvedValue(succeededActionState(undefined));
    renderIn(Tab);
    await reply("承知しました。");
    await waitFor(() => expect(replyAction).toHaveBeenCalledOnce());

    expect(sentAt(0).get(VIEWER_FIELD)).toBe(PERSON);
    expect(sentAt(0).get("inquiryId")).toBe(ADMIN_INQUIRY_ID);
  });

  // ----- 送信を預けたとき -----
  it("続けて送っても、1 通だけを送る", async () => {
    replyAction.mockResolvedValue(succeededActionState(undefined));
    renderIn(Tab);
    const textarea = screen.getByLabelText<HTMLTextAreaElement>("回答");
    await userEvent.type(textarea, "本文");

    await act(async () => {
      textarea.form?.requestSubmit();
      textarea.form?.requestSubmit();
    });

    await waitFor(() => expect(textarea).toHaveValue(""));
    expect(replyAction).toHaveBeenCalledOnce();
  });

  it("応答を待つあいだにもう一度送っても、増やさない", async () => {
    const answer = Promise.withResolvers<Awaited<ReturnType<AdminInquiryReplyAction>>>();
    onTestFinished(() => answer.resolve(succeededActionState(undefined)));
    replyAction.mockReturnValueOnce(answer.promise);
    renderIn(Tab);
    const textarea = screen.getByLabelText<HTMLTextAreaElement>("回答");
    await reply("本文");
    await waitFor(() => expect(replyAction).toHaveBeenCalledOnce());

    await act(async () => textarea.form?.requestSubmit());
    await act(async () => answer.resolve(succeededActionState(undefined)));

    await waitFor(() => expect(textarea).toHaveValue(""));
    expect(replyAction).toHaveBeenCalledOnce();
  });

  it("上限を超えた本文は、送らずに欄の誤りとして出す", async () => {
    renderIn(Tab);
    const textarea = screen.getByLabelText("回答");
    fireEvent.change(textarea, { target: { value: "あ".repeat(INQUIRY_BODY_MAX_LENGTH + 1) } });

    await userEvent.click(screen.getByRole("button", { name: "回答する" }));

    expect(textarea).toHaveAccessibleDescription(
      `本文は ${INQUIRY_BODY_MAX_LENGTH} 文字以内で入力してください。`,
    );
    expect(replyAction).not.toHaveBeenCalled();
  });

  it("結果の分からない送信が残っていれば、本文を戻し、前と同じキーと本文だけを送らせる", async () => {
    replyAction.mockResolvedValue(succeededActionState(undefined));
    renderIn(tabWithEarlier(openedHeld([["body", "前に送った本文"]])));
    const textarea = screen.getByLabelText<HTMLTextAreaElement>("回答");

    await waitFor(() => expect(textarea).toHaveValue("前に送った本文"));
    expect(textarea).toHaveAttribute("readOnly");
    expect(textarea.form).toHaveAttribute("autocomplete", "off");
    expect(screen.getByText("結果を確認できませんでした")).toBeVisible();

    await userEvent.click(screen.getByRole("button", { name: "回答する" }));

    await waitFor(() => expect(textarea).toHaveValue(""));
    expect(sentAt(0).get("body")).toBe("前に送った本文");
    expect(sentAt(0).get("idempotencyKey")).toBe("00000000-0000-4000-8000-000000000001");
  });

  it("ほかの問い合わせへの回答が残っていても、この問い合わせの回答欄には戻さない", async () => {
    const heldKey = heldKeyOf(PERSON, "inquiry-reply", OTHER_INQUIRY_ID);
    const opening = openedHeld([["body", "ほかの問い合わせへの本文"]]);
    renderIn(({ children }) => (
      <HeldPortsFixture earlier={{ heldKey, opening }}>{children}</HeldPortsFixture>
    ));

    await reply("承知しました。");
    await waitFor(() => expect(replyAction).toHaveBeenCalledOnce());

    expect(sentAt(0).get("body")).toBe("承知しました。");
  });

  it("前の送信を確かめられないあいだは、本文を持つフォームが送られても送らない", async () => {
    renderIn(tabWithEarlier({ kind: "withheld" }));
    await screen.findByRole("button", { name: "もう一度確かめる" });
    const textarea = screen.getByLabelText<HTMLTextAreaElement>("回答");
    fireEvent.change(textarea, { target: { value: "本文" } });

    await act(async () => textarea.form?.requestSubmit());

    expect(replyAction).not.toHaveBeenCalled();
  });

  it("前の送信を確かめているあいだは、送信を受けない", async () => {
    renderIn(tabWithEarlier("never"));

    expect(await screen.findByText("前の送信を確かめています…")).toBeVisible();
    expect(screen.getByLabelText("回答")).toHaveAttribute("readOnly");
    expect(screen.getByRole("button", { name: "回答する" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
  });

  it("前の送信を確かめられなければ、送信を受けず、もう一度確かめさせる", async () => {
    renderIn(tabWithEarlier({ kind: "withheld" }));

    expect(await screen.findByRole("button", { name: "もう一度確かめる" })).toBeVisible();
    expect(screen.getByLabelText("回答")).toHaveAttribute("readOnly");
  });

  it("前の送信が届いていたと分かったら知らせ、次の送信を受ける", async () => {
    renderIn(tabWithEarlier({ kind: "settled" }));

    expect(await screen.findByText("前の送信は届いていました")).toBeVisible();
    expect(screen.getByLabelText("回答")).not.toHaveAttribute("readOnly");
  });

  it("控えを置けなければ送らず、書いた本文を残し、確かめ直すと直せる", async () => {
    renderIn(FullTab);
    await reply("書いた本文");

    await userEvent.click(await screen.findByRole("button", { name: "もう一度確かめる" }));

    const textarea = screen.getByLabelText("回答");
    expect(screen.getByRole("form", { name: "回答の送信" })).toHaveFocus();
    expect(textarea).toHaveValue("書いた本文");
    expect(textarea).not.toHaveAttribute("readOnly");
    expect(replyAction).not.toHaveBeenCalled();
  });

  it("期限を過ぎて送られなかったら知らせ、本文を残す", async () => {
    replyAction.mockResolvedValue({ status: "expired" });
    renderIn(Tab);
    await reply("書いた本文");

    expect(await screen.findByText(/時間がたったため/)).toBeVisible();
    expect(screen.getByLabelText("回答")).toHaveValue("書いた本文");
  });
});
