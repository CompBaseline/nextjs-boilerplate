// @vitest-environment jsdom

import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";

import type { InquiryFeedEvent } from "@/adapters/client/api/inquiries";
import type { StreamState } from "@/adapters/client/stream/connection";
import type { UseStreamOptions } from "@/adapters/client/stream/use-stream";
import { PersonalContent, PersonalWatch } from "@/components/personal-content";
import { ScreenPersonBoundary } from "@/components/viewer-boundary.fixture";
import { type InquiryId, toInquiryId } from "@/model/inquiry/inquiry";
import { SCREEN_PERSON } from "@/model/viewer.fixture";

const { useStream, resume, refresh, useOnlineStatus } = vi.hoisted(() => ({
  useStream: vi.fn(),
  resume: vi.fn(),
  refresh: vi.fn(),
  useOnlineStatus: vi.fn(() => true),
}));

vi.mock("@/adapters/client/stream/use-stream", () => ({ useStream }));
vi.mock("@/capabilities/use-online-status", () => ({ useOnlineStatus }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

import { AdminInquiryFeedWatch } from "./feed-watch";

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
      sequence: 3,
      updatedAt: "2026-09-12T03:31:04.043410674+09:00",
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  opened = null;
  useOnlineStatus.mockReturnValue(true);
  useStream.mockImplementation((options: UseStreamOptions<InquiryFeedEvent>) => {
    opened = options;

    return { state: { kind: "open" }, resume };
  });
});

describe("AdminInquiryFeedWatch", () => {
  it("更新の知らせを、開始位置を渡さずに、画面を開いた人として購読する", () => {
    render(<AdminInquiryFeedWatch />, { wrapper: ScreenPersonBoundary });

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
          <AdminInquiryFeedWatch />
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

  it("更新が届いたら一覧を取り直す", () => {
    render(<AdminInquiryFeedWatch />);

    act(() =>
      lastOptions().onEvents(
        [feedEvent(toInquiryId("0198a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a60"))],
        false,
      ),
    );

    expect(refresh).toHaveBeenCalledOnce();
  });

  it("更新と取り直しの求めが一緒に届いたら、一覧を 1 度だけ取り直す", () => {
    render(<AdminInquiryFeedWatch />);

    act(() => {
      lastOptions().onEvents(
        [feedEvent(toInquiryId("0198a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a60"))],
        true,
      );
      lastOptions().onResync();
    });

    expect(refresh).toHaveBeenCalledOnce();
  });

  it("取り直しを求められたときも一覧を取り直す", () => {
    render(<AdminInquiryFeedWatch />);

    act(() => lastOptions().onResync());

    expect(refresh).toHaveBeenCalledOnce();
  });

  it("取り直した一覧が描かれても、購読の位置は渡さない", () => {
    const { rerender } = render(<AdminInquiryFeedWatch />);
    act(() => lastOptions().onResync());

    rerender(<AdminInquiryFeedWatch />);

    expect(resume).not.toHaveBeenCalled();
  });

  it("受信の状態を出す", () => {
    render(<AdminInquiryFeedWatch />);

    expect(screen.getByText("受信中")).toHaveAttribute("data-status", "receiving");
  });

  it("回線が切れていれば、購読の状態より先に伝える", () => {
    useOnlineStatus.mockReturnValue(false);
    render(<AdminInquiryFeedWatch />);

    expect(screen.getByText("オフライン")).toHaveAttribute("data-status", "offline");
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
    render(<AdminInquiryFeedWatch />);
    const retake = screen.getByRole("button", { name: "最新の問い合わせを読み込む" });
    expect(screen.getByText("新しい問い合わせを受け取れていません。")).toBeVisible();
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
    const { unmount } = render(<AdminInquiryFeedWatch />);
    expect(
      screen.queryByRole("button", { name: "最新の問い合わせを読み込む" }),
    ).not.toBeInTheDocument();
    unmount();

    refuseStream({ kind: "reconnecting" });
    useOnlineStatus.mockReturnValue(false);
    render(<AdminInquiryFeedWatch />);

    expect(
      screen.queryByRole("button", { name: "最新の問い合わせを読み込む" }),
    ).not.toBeInTheDocument();
  });

  it("ほかの理由で取り直している間も、重ねて押せない", async () => {
    refuseStream({ kind: "reconnecting" });
    const { promise, resolve } = Promise.withResolvers<void>();
    refresh.mockReturnValue(promise);
    render(<AdminInquiryFeedWatch />);

    act(() => opened?.onResync());
    await userEvent.click(
      screen.getByRole("button", { name: "最新の問い合わせを読み込んでいます" }),
    );
    expect(refresh).toHaveBeenCalledOnce();
    await act(async () => resolve());

    expect(screen.getByRole("button", { name: "最新の問い合わせを読み込む" })).toBeVisible();
  });

  it("つながった後も抜けがあり得る間は、受け取れていない分があり得ると伝える", () => {
    refuseStream({ kind: "open" });
    render(<AdminInquiryFeedWatch />);

    expect(screen.getByText("受け取れていない問い合わせがあるかもしれません。")).toBeVisible();
    expect(screen.getByText("受信中")).toBeVisible();
  });

  it("取り直しが済んで操作が消えたら、操作に置いた focus を受信の状態へ移す", async () => {
    refuseStream({ kind: "open" });
    const { rerender } = render(<AdminInquiryFeedWatch />);
    await userEvent.click(screen.getByRole("button", { name: "最新の問い合わせを読み込む" }));

    useStream.mockImplementation(() => ({
      state: { kind: "open" },
      isRefused: false,
      resume: vi.fn(),
    }));
    rerender(<AdminInquiryFeedWatch />);

    expect(screen.getByText("受信中")).toHaveFocus();
  });

  it("a11y 自動検査に違反しない", async () => {
    const { container } = render(<AdminInquiryFeedWatch />);

    expect((await axe(container)).violations).toEqual([]);
  });
});
