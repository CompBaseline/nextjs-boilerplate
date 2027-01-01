// @vitest-environment jsdom

import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { axe } from "vitest-axe";

import { toConversationDays } from "@/model/inquiry/conversation";

import { ADMIN_INQUIRY_HISTORY } from "../../../inquiries.fixture";
import { AdminInquiryMessageList } from "./message-list";

const DAYS = toConversationDays(ADMIN_INQUIRY_HISTORY.messages);

describe("AdminInquiryMessageList", () => {
  it("やり取りを本文として並べる", () => {
    render(<AdminInquiryMessageList announcedFrom={1} days={DAYS} pending={[]} />);

    expect(screen.getByText(ADMIN_INQUIRY_HISTORY.messages[0]?.body ?? "")).toBeVisible();
  });

  it("運営の発言を右へ、利用者を左へ寄せる", () => {
    const { container } = render(
      <AdminInquiryMessageList announcedFrom={1} days={DAYS} pending={[]} />,
    );
    const messages = container.querySelectorAll('[data-slot="message"]');

    expect(messages[0]).toHaveAttribute("data-align", "start");
    expect(messages[1]).toHaveAttribute("data-align", "end");
  });

  it("送り手の文字と寄せる向きを、同じ 1 通の中で対応させる", () => {
    const { container } = render(
      <AdminInquiryMessageList announcedFrom={1} days={DAYS} pending={[]} />,
    );
    const messages = [...container.querySelectorAll<HTMLElement>('[data-slot="message"]')];

    for (const message of messages) {
      const mine = message.getAttribute("data-align") === "end";

      expect(within(message).getByText(mine ? /運営/ : /利用者/)).toBeVisible();
      expect(within(message).queryByText(mine ? /利用者/ : /運営/)).not.toBeInTheDocument();
    }
  });

  it("送り手ごとに吹き出しの見え方を変える", () => {
    const { container } = render(
      <AdminInquiryMessageList announcedFrom={1} days={DAYS} pending={[]} />,
    );
    const messages = [...container.querySelectorAll<HTMLElement>('[data-slot="message"]')];

    for (const message of messages) {
      const mine = message.getAttribute("data-align") === "end";
      const bubble = message.querySelector('[data-slot="bubble"]');

      expect(bubble).toHaveAttribute("data-variant", mine ? "default" : "muted");
    }
  });

  it("保留中の回答に本文と送信中の表示を出す", () => {
    render(
      <AdminInquiryMessageList
        announcedFrom={1}
        days={DAYS}
        pending={[{ id: "draft-1", body: "確認しております。" }]}
      />,
    );

    expect(screen.getByText("確認しております。")).toBeVisible();
    expect(screen.getByText("送信中")).toBeVisible();
  });

  it("送信中の回答を、確定した運営の発言と同じ面で描く", () => {
    render(
      <AdminInquiryMessageList
        announcedFrom={1}
        days={DAYS}
        pending={[{ id: "draft-1", body: "確認しております。" }]}
      />,
    );

    const settled = screen.getByText(
      "お問い合わせありがとうございます。確認いたしますので、少々お待ちください。",
    );
    const pending = screen.getByText("確認しております。");

    expect(pending.className).toBe(settled.className);
    expect(pending.parentElement).toHaveAttribute("data-variant", "default");
    expect(settled.parentElement).toHaveAttribute("data-variant", "default");
  });

  it("a11y 自動検査に違反しない", async () => {
    const { container } = render(
      <AdminInquiryMessageList announcedFrom={1} days={DAYS} pending={[]} />,
    );

    expect((await axe(container)).violations).toEqual([]);
  });

  it.each([
    { title: "日の変わり目", from: 3, spacing: "pt-4" },
    { title: "同じ日の途中", from: 2, spacing: "pt-2" },
  ])(
    "新着の位置が$titleなら、そこからだけを読み上げる枠に入れ、日付は 1 度ずつ出す",
    ({ from, spacing }) => {
      const { container } = render(
        <AdminInquiryMessageList announcedFrom={from} days={DAYS} pending={[]} />,
      );
      const log = screen.getByRole("log");
      const messages = [...container.querySelectorAll('[data-slot="message"]')];
      const markers = [...container.querySelectorAll('[data-slot="marker"]')];

      expect(messages.map((message) => log.contains(message))).toEqual(
        messages.map((_, index) => index + 1 >= from),
      );
      expect(markers.map((marker) => marker.textContent)).toEqual(["2026/09/01", "2026/09/02"]);
      expect(markers.map((marker) => log.contains(marker))).toEqual([false, true]);
      expect(messages.every((message) => message.hasAttribute("data-scroll-anchor"))).toBe(true);
      expect(log).toHaveClass(spacing);
      expect(container.querySelector("[aria-live]")).toBeNull();
    },
  );

  it("新着が無くても読み上げる枠を置き、送信中の 1 通はその中に出す", () => {
    const { rerender } = render(
      <AdminInquiryMessageList announcedFrom={100} days={DAYS} pending={[]} />,
    );
    const log = screen.getByRole("log");
    expect(log).toBeEmptyDOMElement();

    rerender(
      <AdminInquiryMessageList
        announcedFrom={100}
        days={DAYS}
        pending={[{ id: "draft-1", body: "確認します" }]}
      />,
    );

    expect(screen.getByRole("log")).toBe(log);
    expect(within(log).getByText("確認します")).toBeVisible();
  });
});
