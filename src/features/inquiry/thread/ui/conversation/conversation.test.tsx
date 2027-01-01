// @vitest-environment jsdom

import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { axe } from "vitest-axe";
import type { InquiryConversationEvent } from "@/adapters/client/api/inquiries";
import { INQUIRY_BODY_MAX_LENGTH } from "@/adapters/client/api/inquiry-limits";
import type { StreamState } from "@/adapters/client/stream/subscription";
import type { UseStreamOptions } from "@/adapters/client/stream/use-stream";
import {
  type HeldFixture,
  HeldPortsFixture,
  openedHeld,
  openSent,
} from "@/components/held-ports.fixture";
import { PersonalContent, PersonalWatch } from "@/components/personal-content";
import { ScreenPersonBoundary } from "@/components/viewer-boundary.fixture";
import { ErrorKind } from "@/errors/error-kind";
import { failedActionState, succeededActionState } from "@/model/action-state";
import type { HeldSeat } from "@/model/held-submission/held-form";
import { INQUIRY_AUTHOR_KIND, type InquiryMessage } from "@/model/inquiry/inquiry";
import { VIEWER_FIELD } from "@/model/viewer";
import { SCREEN_PERSON } from "@/model/viewer.fixture";

const {
  fetchEarlierMessages,
  useStream,
  resume,
  refresh,
  useOnlineStatus,
  sendInquiryMessageAction,
} = vi.hoisted(() => ({
  fetchEarlierMessages: vi.fn(),
  useStream: vi.fn(),
  resume: vi.fn(),
  refresh: vi.fn(),
  useOnlineStatus: vi.fn(() => true),
  sendInquiryMessageAction: vi.fn(),
}));

vi.mock("@/adapters/client/api/inquiries", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/adapters/client/api/inquiries")>()),
  fetchEarlierMessages,
}));
vi.mock("@/adapters/client/stream/use-stream", () => ({ useStream }));
vi.mock("@/capabilities/use-online-status", () => ({ useOnlineStatus }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
vi.mock("../../../actions", () => ({ sendInquiryMessageAction }));

import type { sendInquiryMessageAction as SendAction } from "../../../actions";
import {
  EMPTY_HISTORY,
  HISTORY,
  INQUIRY_ID,
  LATEST_HISTORY,
  MESSAGES,
} from "../../../inquiry.fixture";
import { InquiryConversation } from "./conversation";

const PERSON = "p".repeat(22);

/** 送信を預ける場所と、見本のタブ。 */
const SEAT: HeldSeat = {
  person: PERSON,
  heldKey: `held-submission:${PERSON}:inquiry-message`,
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

/** 購読へ渡された指定。差し替えた `useStream` が受け取ったものをそのまま覚える。 */
let opened: UseStreamOptions<InquiryConversationEvent> | null = null;

function lastOptions(): UseStreamOptions<InquiryConversationEvent> {
  if (opened === null) {
    throw new Error("購読が開かれていません。");
  }

  return opened;
}

function eventFor(sequence: number, body: string): InquiryConversationEvent {
  return {
    type: "inquiry.message.created.v1",
    payload: {
      messageId: `m${sequence}`,
      inquiryId: INQUIRY_ID,
      author: { kind: INQUIRY_AUTHOR_KIND.operator },
      body,
      sequence,
      createdAt: "2026-09-02T05:00:00.000Z",
    },
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  sendInquiryMessageAction.mockResolvedValue(succeededActionState(undefined));
  opened = null;
  useOnlineStatus.mockReturnValue(true);
  useStream.mockImplementation((options: UseStreamOptions<InquiryConversationEvent>) => {
    opened = options;

    return { state: { kind: "open" }, resume };
  });
});

/** 送信欄へ本文を入れて送る。 */
async function send(body: string): Promise<void> {
  const user = userEvent.setup();

  await user.type(screen.getByLabelText("お問い合わせ内容"), body);
  await user.click(screen.getByRole("button", { name: "送信" }));
}

/** `index` 番目に送った内容。 */
function sentAt(index: number): FormData {
  const formData: unknown = sendInquiryMessageAction.mock.calls[index]?.[0];
  if (!(formData instanceof FormData)) throw new Error(`${index} 番目の送信がありません。`);

  return openSent(formData, [VIEWER_FIELD]);
}

function renderIn(wrapper: typeof Tab) {
  return render(<InquiryConversation history={EMPTY_HISTORY} seat={SEAT} />, { wrapper });
}

/** 以前のやり取りを読む操作を押す。 */
function readEarlier(): Promise<void> {
  return userEvent.click(screen.getByRole("button", { name: "以前のやり取りを読む" }));
}

describe("InquiryConversation", () => {
  // ----- 以前の分を読むとき -----
  it("以前の分を読むと先頭へ足し、読めた位置を URL に書き、購読には触れない", async () => {
    onTestFinished(() => window.history.replaceState(null, "", "/"));
    fetchEarlierMessages.mockResolvedValue(MESSAGES.slice(0, 2));
    render(<InquiryConversation history={LATEST_HISTORY} seat={SEAT} />, { wrapper: Tab });

    await readEarlier();

    expect(await screen.findByText(MESSAGES[0]?.body ?? "")).toBeVisible();
    expect(fetchEarlierMessages).toHaveBeenCalledExactlyOnceWith(
      "/api/inquiries/me/messages",
      3,
      SCREEN_PERSON.reference,
      expect.any(AbortSignal),
    );
    expect(window.location.search).toBe("?from=1");
    expect(resume).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "以前のやり取りを読む" })).not.toBeInTheDocument();
  });

  it("書きかけがあるまま以前の分を足しても、書きかけを残し、その後に届いた分も並べる", async () => {
    onTestFinished(() => window.history.replaceState(null, "", "/"));
    fetchEarlierMessages.mockResolvedValue(MESSAGES.slice(0, 2));
    render(<InquiryConversation history={LATEST_HISTORY} seat={SEAT} />, { wrapper: Tab });
    const field = screen.getByLabelText("お問い合わせ内容");
    await userEvent.type(field, "届いていますか");

    await readEarlier();
    expect(await screen.findByText(MESSAGES[0]?.body ?? "")).toBeVisible();
    expect(lastOptions().enabled).toBe(true);
    act(() => lastOptions().onEvents([eventFor(5, "発送しました。")], false));

    expect(screen.getByText("発送しました。")).toBeVisible();
    expect(screen.getByLabelText("お問い合わせ内容")).toBe(field);
    expect(field).toHaveValue("届いていますか");
  });

  it("前からの分と以前の分は読み上げる枠の外に、届いた分は枠の中に置き、取り直しても作り直さない", async () => {
    onTestFinished(() => window.history.replaceState(null, "", "/"));
    fetchEarlierMessages.mockResolvedValue(MESSAGES.slice(0, 2));
    const { rerender } = render(<InquiryConversation history={LATEST_HISTORY} seat={SEAT} />, {
      wrapper: Tab,
    });
    const log = screen.getByRole("log");
    expect(log).toBeEmptyDOMElement();
    act(() => lastOptions().onEvents([eventFor(5, "発送しました。")], false));
    const arrived = within(log).getByText("発送しました。");

    await readEarlier();
    expect(await screen.findByText(MESSAGES[0]?.body ?? "")).toBeVisible();
    rerender(
      <InquiryConversation
        history={{
          ...LATEST_HISTORY,
          messages: [
            ...LATEST_HISTORY.messages,
            {
              id: "m5",
              authorKind: INQUIRY_AUTHOR_KIND.operator,
              body: "発送しました。",
              sequence: 5,
              createdAt: new Date("2026-09-02T05:00:00.000Z"),
            },
          ],
          streamCursor: 5,
        }}
        seat={SEAT}
      />,
    );

    expect(within(log).getByText("発送しました。")).toBe(arrived);
    expect(log.querySelectorAll('[data-slot="message"]')).toHaveLength(1);
    expect(
      screen
        .getByRole("region", { name: "サポートとのやり取り" })
        .querySelectorAll('[data-slot="message"]'),
    ).toHaveLength(5);
  });

  it("間が空いた取り直しの後に以前の分を読んでも、枠の中の分は作り直さず、足した分は枠の外に置く", async () => {
    onTestFinished(() => window.history.replaceState(null, "", "/"));
    fetchEarlierMessages.mockResolvedValue(MESSAGES.slice(0, 3));
    const { rerender } = render(
      <InquiryConversation
        history={{ ...HISTORY, messages: MESSAGES.slice(0, 1), streamCursor: 1 }}
        seat={SEAT}
      />,
      { wrapper: Tab },
    );
    const log = screen.getByRole("log");
    rerender(
      <InquiryConversation history={{ ...HISTORY, messages: MESSAGES.slice(3) }} seat={SEAT} />,
    );
    const arrived = within(log).getByText(MESSAGES[3]?.body ?? "");

    await readEarlier();
    const added = await screen.findByText(MESSAGES[2]?.body ?? "");

    expect(log).not.toContainElement(added);
    expect(within(log).getByText(MESSAGES[3]?.body ?? "")).toBe(arrived);
    expect(log.querySelectorAll('[data-slot="message"]')).toHaveLength(1);
  });

  it("まだ 1 通も無いときも読み上げる枠を置き、最初の 1 通をその中に出す", () => {
    const { rerender } = render(<InquiryConversation history={EMPTY_HISTORY} seat={SEAT} />, {
      wrapper: Tab,
    });
    const log = screen.getByRole("log");

    rerender(
      <InquiryConversation
        history={{ ...HISTORY, messages: MESSAGES.slice(0, 1), streamCursor: 1 }}
        seat={SEAT}
      />,
    );

    expect(within(log).getByText(MESSAGES[0]?.body ?? "")).toBeVisible();
    expect(screen.queryByText(/まだやり取りはありません/)).not.toBeInTheDocument();
  });

  it("送信の答えを待つ間は URL を書かず、答えの後に書く", async () => {
    onTestFinished(() => window.history.replaceState(null, "", "/"));
    fetchEarlierMessages.mockResolvedValue(MESSAGES.slice(0, 2));
    const { promise, resolve } = Promise.withResolvers<Awaited<ReturnType<typeof SendAction>>>();
    sendInquiryMessageAction.mockReturnValue(promise);
    render(<InquiryConversation history={LATEST_HISTORY} seat={SEAT} />, { wrapper: Tab });
    await send("追加の質問です。");

    await readEarlier();
    expect(await screen.findByText(MESSAGES[0]?.body ?? "")).toBeVisible();
    expect(window.location.search).toBe("");
    await act(async () =>
      resolve(failedActionState({ formError: "送れません", kind: ErrorKind.VALIDATION })),
    );

    await waitFor(() => expect(window.location.search).toBe("?from=1"));
  });

  it("取り直しを待つ間に以前の分を足しても、取り直した正本が届くまで購読を再開しない", async () => {
    onTestFinished(() => window.history.replaceState(null, "", "/"));
    fetchEarlierMessages.mockResolvedValue(MESSAGES.slice(0, 2));
    const { rerender } = render(<InquiryConversation history={LATEST_HISTORY} seat={SEAT} />, {
      wrapper: Tab,
    });
    act(() => lastOptions().onResync());

    await readEarlier();
    expect(await screen.findByText(MESSAGES[0]?.body ?? "")).toBeVisible();
    expect(resume).not.toHaveBeenCalled();
    rerender(<InquiryConversation history={{ ...LATEST_HISTORY }} seat={SEAT} />);

    expect(resume).toHaveBeenCalledExactlyOnceWith("4");
  });

  // ----- 断られ続けたとき -----
  /** 断られ続けている購読として描かせる。 */
  function refuseStream(state: StreamState): void {
    useStream.mockImplementation((options: UseStreamOptions<InquiryConversationEvent>) => {
      opened = options;

      return { state, isRefused: true, retake: () => options.onResync(), resume };
    });
  }

  it("断られ続けたら知らせ、押すまで取り直さず、取り直す間は重ねて押せない", async () => {
    refuseStream({ kind: "reconnecting" });
    const { promise, resolve } = Promise.withResolvers<void>();
    refresh.mockReturnValue(promise);
    render(<InquiryConversation history={HISTORY} seat={SEAT} />, { wrapper: Tab });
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
    const { unmount } = render(<InquiryConversation history={HISTORY} seat={SEAT} />, {
      wrapper: Tab,
    });
    expect(
      screen.queryByRole("button", { name: "最新のやり取りを読み込む" }),
    ).not.toBeInTheDocument();
    unmount();

    refuseStream({ kind: "reconnecting" });
    useOnlineStatus.mockReturnValue(false);
    render(<InquiryConversation history={HISTORY} seat={SEAT} />, { wrapper: Tab });

    expect(
      screen.queryByRole("button", { name: "最新のやり取りを読み込む" }),
    ).not.toBeInTheDocument();
  });

  it("押した取り直しは、位置が同じ正本で届いても、その位置で購読を再開する", async () => {
    refuseStream({ kind: "reconnecting" });
    const { rerender } = render(<InquiryConversation history={HISTORY} seat={SEAT} />, {
      wrapper: Tab,
    });
    await userEvent.click(screen.getByRole("button", { name: "最新のやり取りを読み込む" }));
    expect(resume).not.toHaveBeenCalled();

    rerender(<InquiryConversation history={{ ...HISTORY }} seat={SEAT} />);

    expect(resume).toHaveBeenCalledExactlyOnceWith("4");
  });

  it("書きかけがあるか、送信を扱っていれば、取り直す前に失われることがあると伝える", async () => {
    refuseStream({ kind: "reconnecting" });
    const warning = "読み込めなかったときは、入力中の内容が消えることがあります。";
    const { unmount } = render(<InquiryConversation history={HISTORY} seat={SEAT} />, {
      wrapper: Tab,
    });
    expect(screen.queryByText(warning)).not.toBeInTheDocument();

    await userEvent.type(screen.getByLabelText("お問い合わせ内容"), "書きかけ");
    expect(screen.getByText(warning)).toBeVisible();
    unmount();
    renderIn(tabWithEarlier("never"));

    expect(await screen.findByText(warning)).toBeVisible();
  });

  it("ほかの理由で取り直している間も、重ねて押せない", async () => {
    refuseStream({ kind: "reconnecting" });
    const { promise, resolve } = Promise.withResolvers<void>();
    refresh.mockReturnValue(promise);
    render(<InquiryConversation history={HISTORY} seat={SEAT} />, { wrapper: Tab });

    act(() => lastOptions().onResync());
    await userEvent.click(screen.getByRole("button", { name: "最新のやり取りを読み込んでいます" }));
    expect(refresh).toHaveBeenCalledOnce();
    await act(async () => resolve());

    expect(screen.getByRole("button", { name: "最新のやり取りを読み込む" })).toBeVisible();
  });

  it("送信が済んだら、失われることがあるとは伝えない", async () => {
    refuseStream({ kind: "reconnecting" });
    sendInquiryMessageAction.mockResolvedValue(succeededActionState(undefined));
    render(<InquiryConversation history={HISTORY} seat={SEAT} />, { wrapper: Tab });

    await send("お願いします。");
    await waitFor(() => expect(screen.getByLabelText("お問い合わせ内容")).toHaveValue(""));

    expect(
      screen.queryByText("読み込めなかったときは、入力中の内容が消えることがあります。"),
    ).not.toBeInTheDocument();
  });

  it("取り直しが済んで操作が消えたら、操作に置いた focus をやり取りの枠へ移す", async () => {
    refuseStream({ kind: "open" });
    const { rerender } = render(<InquiryConversation history={HISTORY} seat={SEAT} />, {
      wrapper: Tab,
    });
    await userEvent.click(screen.getByRole("button", { name: "最新のやり取りを読み込む" }));

    useStream.mockImplementation(() => ({
      state: { kind: "open" },
      isRefused: false,
      resume: vi.fn(),
    }));
    rerender(<InquiryConversation history={{ ...HISTORY }} seat={SEAT} />);

    expect(screen.getByRole("region", { name: "サポートとのやり取り" })).toHaveFocus();
  });

  // ----- 受信しているとき -----
  it("取得した正本を並べる", () => {
    render(<InquiryConversation history={HISTORY} seat={SEAT} />, { wrapper: Tab });

    expect(screen.getByText(HISTORY.messages[0]?.body ?? "")).toBeVisible();
  });

  it("受信の状態を出す", () => {
    render(<InquiryConversation history={HISTORY} seat={SEAT} />, { wrapper: Tab });

    expect(screen.getByText("受信中")).toHaveAttribute("data-status", "receiving");
  });

  it("取得が返した位置から、画面を開いた人として購読する", () => {
    render(<InquiryConversation history={HISTORY} seat={SEAT} />, { wrapper: Tab });

    expect(lastOptions()).toMatchObject({
      enabled: true,
      initialCursor: "4",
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
        <PersonalContent attempt={null} pair="x" viewedAs="person" viewer="a">
          <Tab>
            <InquiryConversation history={HISTORY} seat={SEAT} />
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

  it("届いた 1 通を並びへ足す", () => {
    render(<InquiryConversation history={HISTORY} seat={SEAT} />, { wrapper: Tab });

    act(() => lastOptions().onEvents([eventFor(5, "追跡番号をご案内します。")], false));

    expect(screen.getByText("追跡番号をご案内します。")).toBeVisible();
  });

  it.each([{ isRetaking: false }, { isRetaking: true }])(
    "まとめて届いた 2 通を、順に並びへ足す（取り直しを伴う: $isRetaking）",
    ({ isRetaking }) => {
      render(<InquiryConversation history={HISTORY} seat={SEAT} />, { wrapper: Tab });

      act(() =>
        lastOptions().onEvents(
          [eventFor(5, "案内の 1 通目"), eventFor(6, "案内の 2 通目")],
          isRetaking,
        ),
      );

      expect(screen.getAllByText(/^案内の/).map(({ textContent }) => textContent)).toEqual([
        "案内の 1 通目",
        "案内の 2 通目",
      ]);
    },
  );

  it("同じ 1 通が二度届いても、二重に並ばない", () => {
    render(<InquiryConversation history={HISTORY} seat={SEAT} />, { wrapper: Tab });

    act(() => lastOptions().onEvents([eventFor(5, "重複")], false));
    act(() => lastOptions().onEvents([eventFor(5, "重複")], false));

    expect(screen.getAllByText("重複")).toHaveLength(1);
  });

  it("取り直しを求められたら、正本を取り直す", () => {
    render(<InquiryConversation history={HISTORY} seat={SEAT} />, { wrapper: Tab });

    act(() => lastOptions().onResync());

    expect(refresh).toHaveBeenCalledOnce();
  });

  it("取り直した正本の位置で購読を再開する", () => {
    const { rerender } = render(<InquiryConversation history={HISTORY} seat={SEAT} />, {
      wrapper: Tab,
    });
    const settled: InquiryMessage = {
      id: "m5",
      authorKind: INQUIRY_AUTHOR_KIND.operator,
      body: "追跡番号をご案内します。",
      sequence: 5,
      createdAt: new Date("2026-09-02T05:00:00.000Z"),
    };

    act(() => lastOptions().onEvents([eventFor(5, settled.body)], false));
    rerender(
      <InquiryConversation
        history={{ ...HISTORY, messages: [...HISTORY.messages, settled], streamCursor: 5 }}
        seat={SEAT}
      />,
    );

    expect(resume).toHaveBeenCalledWith("5");
    expect(screen.getAllByText(settled.body)).toHaveLength(1);
  });

  it("最新の分だけの正本に替わっても、前に読んだ分を残す", () => {
    const { rerender } = render(<InquiryConversation history={HISTORY} seat={SEAT} />, {
      wrapper: Tab,
    });

    rerender(
      <InquiryConversation
        history={{ ...HISTORY, messages: HISTORY.messages.slice(2) }}
        seat={SEAT}
      />,
    );

    expect(screen.getByText(HISTORY.messages[0]?.body ?? "")).toBeVisible();
  });

  it("飛んで届いた分があっても、正本の間が空けば前の分を残さない", () => {
    const { rerender } = render(<InquiryConversation history={HISTORY} seat={SEAT} />, {
      wrapper: Tab,
    });
    const settled: InquiryMessage = {
      id: "m7",
      authorKind: INQUIRY_AUTHOR_KIND.operator,
      body: "7 通目",
      sequence: 7,
      createdAt: new Date("2026-09-02T05:00:00.000Z"),
    };

    act(() => lastOptions().onEvents([eventFor(6, "6 通目")], false));
    rerender(
      <InquiryConversation
        history={{ ...HISTORY, messages: [settled], streamCursor: 7 }}
        seat={SEAT}
      />,
    );

    expect(screen.getByText("7 通目")).toBeVisible();
    expect(screen.queryByText("6 通目")).not.toBeInTheDocument();
    expect(screen.queryByText(HISTORY.messages[0]?.body ?? "")).not.toBeInTheDocument();
  });

  it("古い正本が後から届いても、いまの位置で購読を再開する", () => {
    const { rerender } = render(<InquiryConversation history={HISTORY} seat={SEAT} />, {
      wrapper: Tab,
    });

    act(() => lastOptions().onResync());
    rerender(
      <InquiryConversation
        history={{ ...HISTORY, messages: HISTORY.messages.slice(0, 3), streamCursor: 3 }}
        seat={SEAT}
      />,
    );

    expect(resume).toHaveBeenCalledExactlyOnceWith(String(HISTORY.streamCursor));
    expect(screen.getByText(HISTORY.messages[3]?.body ?? "")).toBeVisible();
  });

  it("取り直した正本の位置が変わらなくても、購読を再開する", () => {
    const { rerender } = render(<InquiryConversation history={HISTORY} seat={SEAT} />, {
      wrapper: Tab,
    });

    act(() => lastOptions().onResync());
    rerender(<InquiryConversation history={{ ...HISTORY }} seat={SEAT} />);

    expect(resume).toHaveBeenCalledWith(String(HISTORY.streamCursor));
  });

  it("求めていない取り直しでは、位置が同じまま購読を張り直さない", () => {
    const { rerender } = render(<InquiryConversation history={HISTORY} seat={SEAT} />, {
      wrapper: Tab,
    });

    rerender(<InquiryConversation history={{ ...HISTORY }} seat={SEAT} />);

    expect(resume).not.toHaveBeenCalled();
  });

  it("最初の描画では購読を張り直さない", () => {
    render(<InquiryConversation history={HISTORY} seat={SEAT} />, { wrapper: Tab });

    expect(resume).not.toHaveBeenCalled();
  });

  // ----- まだ 1 通も無いとき -----
  it("まだ 1 通も無いときは、案内を出す", () => {
    render(<InquiryConversation history={EMPTY_HISTORY} seat={SEAT} />, { wrapper: Tab });

    expect(screen.getByText(/まだやり取りはありません/)).toBeVisible();
  });

  it("まだ問い合わせが無ければ購読しない", () => {
    render(<InquiryConversation history={EMPTY_HISTORY} seat={SEAT} />, { wrapper: Tab });

    expect(lastOptions().enabled).toBe(false);
  });

  it("まだ問い合わせが無ければ、受信の状態は待機として出る", () => {
    render(<InquiryConversation history={EMPTY_HISTORY} seat={SEAT} />, { wrapper: Tab });

    expect(screen.getByText("待機中")).toHaveAttribute("data-status", "suspended");
  });

  // ----- 回線が切れているとき -----
  it("回線が切れていれば、購読の状態より先に伝える", () => {
    useOnlineStatus.mockReturnValue(false);
    render(<InquiryConversation history={HISTORY} seat={SEAT} />, { wrapper: Tab });

    expect(screen.getByText("オフライン")).toHaveAttribute("data-status", "offline");
  });

  // ----- 送っているとき -----
  it("応答を待つあいだ、送った本文を仮に並べる", async () => {
    const settle: { resolve: (() => void) | null } = { resolve: null };

    sendInquiryMessageAction.mockImplementation(
      async () =>
        new Promise((resolve) => {
          settle.resolve = () => {
            resolve(succeededActionState(undefined));
          };
        }),
    );
    render(<InquiryConversation history={EMPTY_HISTORY} seat={SEAT} />, { wrapper: Tab });
    await send("在庫はいつ戻りますか。");
    await waitFor(() => expect(settle.resolve).not.toBeNull());

    try {
      expect(
        within(screen.getByLabelText("サポートとのやり取り")).getByText("在庫はいつ戻りますか。"),
      ).toBeVisible();
    } finally {
      // 応答を待たせたままにすると、後続のテストへ遷移が残る。
      await act(async () => {
        settle.resolve?.();
      });
    }
  });

  // ----- 送り終えたとき -----
  it("送信が成立したら、次の 1 通は別の鍵で飛ばす", async () => {
    sendInquiryMessageAction.mockResolvedValue(succeededActionState(undefined));

    render(<InquiryConversation history={EMPTY_HISTORY} seat={SEAT} />, { wrapper: Tab });
    await send("在庫はいつ戻りますか。");
    await waitFor(() => expect(screen.getByLabelText("お問い合わせ内容")).toHaveValue(""));
    await send("色違いはありますか。");
    await waitFor(() => expect(sendInquiryMessageAction).toHaveBeenCalledTimes(2));

    expect(sentAt(1).get("idempotencyKey")).not.toBe(sentAt(0).get("idempotencyKey"));
  });

  it("送信が拒まれて結果が定まったら、書き直した 1 通は別の鍵で飛ばす", async () => {
    sendInquiryMessageAction.mockResolvedValue(
      failedActionState({ formError: "送れません", kind: ErrorKind.VALIDATION }),
    );

    render(<InquiryConversation history={EMPTY_HISTORY} seat={SEAT} />, { wrapper: Tab });
    await send("在庫はいつ戻りますか。");
    await screen.findByText("送れません");
    await send("色も知りたいです。");
    await waitFor(() => expect(sendInquiryMessageAction).toHaveBeenCalledTimes(2));

    expect(sentAt(1).get("idempotencyKey")).not.toBe(sentAt(0).get("idempotencyKey"));
  });

  it("結果が定まらない失敗では、同じ鍵のまま送り直させる", async () => {
    sendInquiryMessageAction.mockResolvedValue(
      failedActionState({ formError: "送れません", kind: ErrorKind.UNAVAILABLE }),
    );

    render(<InquiryConversation history={EMPTY_HISTORY} seat={SEAT} />, { wrapper: Tab });
    await send("在庫はいつ戻りますか。");
    await screen.findByText("送れません");
    await userEvent.click(screen.getByRole("button", { name: "送信" }));
    await waitFor(() => expect(sendInquiryMessageAction).toHaveBeenCalledTimes(2));

    expect(sentAt(1).get("idempotencyKey")).toBe(sentAt(0).get("idempotencyKey"));
  });

  it("結果が定まらない失敗の見出しでは、送信できなかったと言わない", async () => {
    sendInquiryMessageAction.mockResolvedValue(
      failedActionState({ formError: "応答がありません", kind: ErrorKind.UNAVAILABLE }),
    );

    render(<InquiryConversation history={EMPTY_HISTORY} seat={SEAT} />, { wrapper: Tab });

    await send("在庫はいつ戻りますか。");

    expect(await screen.findByText("結果を確認できませんでした")).toBeVisible();
    expect(screen.queryByText("送信できませんでした")).not.toBeInTheDocument();
  });

  it("初回の送信がはっきり断られたら、送信できなかったと見出しで伝える", async () => {
    sendInquiryMessageAction.mockResolvedValue(
      failedActionState({ formError: "権限がありません", kind: ErrorKind.PERMISSION_DENIED }),
    );

    render(<InquiryConversation history={EMPTY_HISTORY} seat={SEAT} />, { wrapper: Tab });

    await send("在庫はいつ戻りますか。");

    expect(await screen.findByText("送信できませんでした")).toBeVisible();
    expect(screen.queryByText("結果を確認できませんでした")).not.toBeInTheDocument();
  });

  it("結果が定まらない失敗の送り直しが権限の不足で断られても、同じ鍵と本文を保つ", async () => {
    sendInquiryMessageAction
      .mockResolvedValueOnce(
        failedActionState({ formError: "応答がありません", kind: ErrorKind.UNAVAILABLE }),
      )
      .mockResolvedValue(
        failedActionState({ formError: "権限がありません", kind: ErrorKind.PERMISSION_DENIED }),
      );

    render(<InquiryConversation history={EMPTY_HISTORY} seat={SEAT} />, { wrapper: Tab });
    await send("在庫はいつ戻りますか。");
    await screen.findByText("応答がありません");
    await userEvent.click(screen.getByRole("button", { name: "送信" }));
    await screen.findByText("権限がありません");
    await userEvent.type(screen.getByLabelText("お問い合わせ内容"), "追記");
    await userEvent.click(screen.getByRole("button", { name: "送信" }));
    await vi.waitFor(() => expect(sendInquiryMessageAction).toHaveBeenCalledTimes(3));

    expect(sentAt(2).get("idempotencyKey")).toBe(sentAt(0).get("idempotencyKey"));
    expect(sentAt(2).get("body")).toBe("在庫はいつ戻りますか。");
    expect(screen.getByLabelText("お問い合わせ内容")).toHaveValue("在庫はいつ戻りますか。");
    expect(screen.getByText("結果を確認できませんでした")).toBeVisible();
  });

  it("送る前に止まった送信のあとは、書き直した本文を別の送信として送る", async () => {
    sendInquiryMessageAction.mockResolvedValue(
      failedActionState({ formError: "送れませんでした。" }),
    );
    renderIn(Tab);

    await send("在庫はいつ戻りますか。");
    await screen.findByText("送れませんでした。");
    await send("急ぎです。");
    await waitFor(() => expect(sendInquiryMessageAction).toHaveBeenCalledTimes(2));

    expect(sentAt(1).get("idempotencyKey")).toBeTruthy();
    expect(sentAt(1).get("idempotencyKey")).not.toBe(sentAt(0).get("idempotencyKey"));
    expect(sentAt(1).get("body")).toBe("在庫はいつ戻りますか。急ぎです。");
  });

  it("結果が定まらない失敗の送り直しが送る前に止まっても、同じ鍵と本文を保つ", async () => {
    sendInquiryMessageAction
      .mockResolvedValueOnce(
        failedActionState({ formError: "応答がありません", kind: ErrorKind.UNAVAILABLE }),
      )
      .mockResolvedValue(failedActionState({ formError: "送れませんでした。" }));
    renderIn(Tab);

    await send("在庫はいつ戻りますか。");
    await screen.findByText("応答がありません");
    await userEvent.click(screen.getByRole("button", { name: "送信" }));
    await screen.findByText("送れませんでした。");
    await send("追記");
    await waitFor(() => expect(sendInquiryMessageAction).toHaveBeenCalledTimes(3));

    expect(sentAt(2).get("idempotencyKey")).toBe(sentAt(0).get("idempotencyKey"));
    expect(sentAt(2).get("body")).toBe("在庫はいつ戻りますか。");
    expect(screen.getByText("結果を確認できませんでした")).toBeVisible();
  });

  it("投稿の競合（409）は同じ鍵の投稿が処理中のことなので、同じ鍵のまま送り直させる", async () => {
    sendInquiryMessageAction.mockResolvedValue(
      failedActionState({ formError: "処理中です", kind: ErrorKind.CONFLICT }),
    );

    render(<InquiryConversation history={EMPTY_HISTORY} seat={SEAT} />, { wrapper: Tab });
    await send("在庫はいつ戻りますか。");
    await screen.findByText("処理中です");
    await userEvent.click(screen.getByRole("button", { name: "送信" }));
    await waitFor(() => expect(sendInquiryMessageAction).toHaveBeenCalledTimes(2));

    expect(sentAt(1).get("idempotencyKey")).toBe(sentAt(0).get("idempotencyKey"));
  });

  it("結果が定まらない失敗のあとは、送った本文を書き換えさせない", async () => {
    sendInquiryMessageAction.mockResolvedValue(
      failedActionState({ formError: "送れません", kind: ErrorKind.CONFLICT }),
    );

    render(<InquiryConversation history={EMPTY_HISTORY} seat={SEAT} />, { wrapper: Tab });

    await send("在庫はいつ戻りますか。");
    await screen.findByText(
      "前回の送信の結果が分かるまで、本文は書き換えられません。同じ本文でもう一度送信してください。",
    );

    const textarea = screen.getByLabelText("お問い合わせ内容");

    expect(textarea).toHaveAccessibleDescription(
      "前回の送信の結果が分かるまで、本文は書き換えられません。同じ本文でもう一度送信してください。",
    );

    await userEvent.type(textarea, "追記");

    expect(textarea).toHaveValue("在庫はいつ戻りますか。");
  });

  // ----- 送れなかったとき -----
  it("項目に紐づかない失敗を、送信欄の隣で知らせる", async () => {
    sendInquiryMessageAction.mockResolvedValue(
      failedActionState({ formError: "しばらくしてからお試しください。" }),
    );
    render(<InquiryConversation history={EMPTY_HISTORY} seat={SEAT} />, { wrapper: Tab });
    await send("在庫はいつ戻りますか。");

    expect(await screen.findByText("送信できませんでした")).toBeVisible();
    expect(screen.getByText("しばらくしてからお試しください。")).toBeVisible();
  });

  it("項目のエラーだけの失敗では、送信欄の隣に知らせを出さない", async () => {
    sendInquiryMessageAction.mockResolvedValue(
      failedActionState({ fieldErrors: { body: ["本文を入力してください。"] } }),
    );
    render(<InquiryConversation history={EMPTY_HISTORY} seat={SEAT} />, { wrapper: Tab });
    await send("在庫はいつ戻りますか。");

    expect(await screen.findByText("本文を入力してください。")).toBeVisible();
    expect(screen.queryByText("送信できませんでした")).not.toBeInTheDocument();
  });

  it("a11y 自動検査に違反しない", async () => {
    const { container } = render(<InquiryConversation history={HISTORY} seat={SEAT} />, {
      wrapper: Tab,
    });

    expect((await axe(container)).violations).toEqual([]);
  });

  it("送信に、画面を開いた人の値を載せる", async () => {
    sendInquiryMessageAction.mockResolvedValue(succeededActionState(undefined));
    renderIn(Tab);
    await send("在庫はいつ戻りますか。");
    await waitFor(() => expect(sendInquiryMessageAction).toHaveBeenCalledOnce());

    expect(sentAt(0).get(VIEWER_FIELD)).toBe(PERSON);
  });

  // ----- 送信を預けたとき -----
  it("続けて送っても、1 通だけを送る", async () => {
    sendInquiryMessageAction.mockResolvedValue(succeededActionState(undefined));
    renderIn(Tab);
    const textarea = screen.getByLabelText<HTMLTextAreaElement>("お問い合わせ内容");
    await userEvent.type(textarea, "本文");

    await act(async () => {
      textarea.form?.requestSubmit();
      textarea.form?.requestSubmit();
    });

    await waitFor(() => expect(textarea).toHaveValue(""));
    expect(sendInquiryMessageAction).toHaveBeenCalledOnce();
  });

  it("応答を待つあいだにもう一度送っても、増やさない", async () => {
    const answer = Promise.withResolvers<Awaited<ReturnType<typeof SendAction>>>();
    onTestFinished(() => answer.resolve(succeededActionState(undefined)));
    sendInquiryMessageAction.mockReturnValueOnce(answer.promise);
    renderIn(Tab);
    const textarea = screen.getByLabelText<HTMLTextAreaElement>("お問い合わせ内容");
    await send("本文");
    await waitFor(() => expect(sendInquiryMessageAction).toHaveBeenCalledOnce());

    await act(async () => textarea.form?.requestSubmit());
    await act(async () => answer.resolve(succeededActionState(undefined)));

    await waitFor(() => expect(textarea).toHaveValue(""));
    expect(sendInquiryMessageAction).toHaveBeenCalledOnce();
  });

  it("上限を超えた本文は、送らずに欄の誤りとして出す", async () => {
    renderIn(Tab);
    const textarea = screen.getByLabelText("お問い合わせ内容");
    fireEvent.change(textarea, { target: { value: "あ".repeat(INQUIRY_BODY_MAX_LENGTH + 1) } });

    await userEvent.click(screen.getByRole("button", { name: "送信" }));

    expect(textarea).toHaveAccessibleDescription(
      `本文は ${INQUIRY_BODY_MAX_LENGTH} 文字以内で入力してください。`,
    );
    expect(sendInquiryMessageAction).not.toHaveBeenCalled();
  });

  it("結果の分からない送信が残っていれば、本文を戻し、前と同じキーと本文だけを送らせる", async () => {
    sendInquiryMessageAction.mockResolvedValue(succeededActionState(undefined));
    renderIn(tabWithEarlier(openedHeld([["body", "前に送った本文"]])));
    const textarea = screen.getByLabelText<HTMLTextAreaElement>("お問い合わせ内容");

    await waitFor(() => expect(textarea).toHaveValue("前に送った本文"));
    expect(textarea).toHaveAttribute("readOnly");
    expect(textarea.form).toHaveAttribute("autocomplete", "off");
    expect(screen.getByText("結果を確認できませんでした")).toBeVisible();

    await userEvent.click(screen.getByRole("button", { name: "送信" }));

    await waitFor(() => expect(textarea).toHaveValue(""));
    expect(sentAt(0).get("body")).toBe("前に送った本文");
    expect(sentAt(0).get("idempotencyKey")).toBe("00000000-0000-4000-8000-000000000001");
  });

  it("前の送信を確かめられないあいだは、本文を持つフォームが送られても送らない", async () => {
    renderIn(tabWithEarlier({ kind: "withheld" }));
    await screen.findByRole("button", { name: "もう一度確かめる" });
    const textarea = screen.getByLabelText<HTMLTextAreaElement>("お問い合わせ内容");
    fireEvent.change(textarea, { target: { value: "本文" } });

    await act(async () => textarea.form?.requestSubmit());

    expect(sendInquiryMessageAction).not.toHaveBeenCalled();
  });

  it("前の送信を確かめているあいだは、送信を受けない", async () => {
    renderIn(tabWithEarlier("never"));

    expect(await screen.findByText("前の送信を確かめています…")).toBeVisible();
    expect(screen.getByLabelText("お問い合わせ内容")).toHaveAttribute("readOnly");
    expect(screen.getByRole("button", { name: "送信" })).toHaveAttribute("aria-disabled", "true");
  });

  it("前の送信を確かめられなければ、送信を受けず、もう一度確かめさせる", async () => {
    renderIn(tabWithEarlier({ kind: "withheld" }));

    expect(await screen.findByRole("button", { name: "もう一度確かめる" })).toBeVisible();
    expect(screen.getByLabelText("お問い合わせ内容")).toHaveAttribute("readOnly");
  });

  it("前の送信が届いていたと分かったら知らせ、次の送信を受ける", async () => {
    renderIn(tabWithEarlier({ kind: "settled" }));

    expect(await screen.findByText("前の送信は届いていました")).toBeVisible();
    expect(screen.getByLabelText("お問い合わせ内容")).not.toHaveAttribute("readOnly");
  });

  it("控えを置けなければ送らず、書いた本文を残し、確かめ直すと直せる", async () => {
    renderIn(FullTab);
    await send("書いた本文");

    await userEvent.click(await screen.findByRole("button", { name: "もう一度確かめる" }));

    const textarea = screen.getByLabelText("お問い合わせ内容");
    expect(screen.getByRole("form", { name: "お問い合わせの送信" })).toHaveFocus();
    expect(textarea).toHaveValue("書いた本文");
    expect(textarea).not.toHaveAttribute("readOnly");
    expect(sendInquiryMessageAction).not.toHaveBeenCalled();
  });

  it("期限を過ぎて送られなかったら知らせ、本文を残す", async () => {
    sendInquiryMessageAction.mockResolvedValue({ status: "expired" });
    renderIn(Tab);
    await send("書いた本文");

    expect(await screen.findByText(/時間がたったため/)).toBeVisible();
    expect(screen.getByLabelText("お問い合わせ内容")).toHaveValue("書いた本文");
  });
});
