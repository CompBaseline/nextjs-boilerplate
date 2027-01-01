// @vitest-environment jsdom

import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { axe } from "vitest-axe";

import { toConversationDays } from "@/model/inquiry/conversation";

import { INQUIRY_AUTHOR_KIND, type InquiryMessage } from "@/model/inquiry/inquiry";

import { HISTORY, MESSAGES } from "../../../inquiry.fixture";
import { InquiryMessageList } from "./message-list";

const DAYS = toConversationDays(HISTORY.messages);

describe("InquiryMessageList", () => {
  it("やり取りを本文として並べる", () => {
    render(<InquiryMessageList announcedFrom={1} days={DAYS} pending={[]} />);

    for (const message of MESSAGES) {
      expect(screen.getByText(message.body)).toBeVisible();
    }
  });

  it("会話が複数日にわたるときは両方の日付を表示する", () => {
    render(<InquiryMessageList announcedFrom={1} days={DAYS} pending={[]} />);

    expect(screen.getByText("2026/09/01")).toBeVisible();
    expect(screen.getByText("2026/09/02")).toBeVisible();
  });

  it("どの発言にも、誰がいつ送ったかを文字で示す", () => {
    const { container } = render(<InquiryMessageList announcedFrom={1} days={DAYS} pending={[]} />);
    const rows = [...container.querySelectorAll('[data-slot="message"]')];

    expect(rows.map((row) => row.textContent)).toEqual([
      `あなた 10:00${MESSAGES[0]?.body}`,
      `サポート 10:05${MESSAGES[1]?.body}`,
      `サポート 11:10${MESSAGES[2]?.body}`,
      `あなた 11:12${MESSAGES[3]?.body}`,
    ]);
  });

  it("自分の発言を右へ、サポートを左へ寄せる", () => {
    const { container } = render(<InquiryMessageList announcedFrom={1} days={DAYS} pending={[]} />);
    const messages = container.querySelectorAll('[data-slot="message"]');

    expect(messages[0]).toHaveAttribute("data-align", "end");
    expect(messages[1]).toHaveAttribute("data-align", "start");
  });

  it("送信中の 1 通に本文と送信中の表示を添える", () => {
    render(
      <InquiryMessageList
        announcedFrom={1}
        days={DAYS}
        pending={[{ id: "draft-1", body: "追跡番号を教えてください。" }]}
      />,
    );

    const rows = screen.getAllByText(/追跡番号を教えてください。/);

    expect(rows).toHaveLength(1);
    expect(screen.getByText("送信中")).toBeVisible();
  });

  it("送信中の 1 通を、確定した自分の発言と同じ面で描く", () => {
    render(
      <InquiryMessageList
        announcedFrom={1}
        days={DAYS}
        pending={[{ id: "draft-1", body: "追跡番号を教えてください。" }]}
      />,
    );

    const settled = screen.getByText("注文した商品がまだ届きません。発送状況を教えてください。");
    const pending = screen.getByText("追跡番号を教えてください。");

    expect(pending.className).toBe(settled.className);
    expect(pending.parentElement).toHaveAttribute("data-variant", "default");
    expect(settled.parentElement).toHaveAttribute("data-variant", "default");
  });

  it("送信中が無ければ、その区画を描かない", () => {
    render(<InquiryMessageList announcedFrom={1} days={DAYS} pending={[]} />);

    expect(screen.queryByText("送信中")).not.toBeInTheDocument();
  });

  it("同じ本文を続けて送っても、それぞれ並ぶ", () => {
    render(
      <InquiryMessageList
        announcedFrom={1}
        days={[]}
        pending={[
          { id: "draft-1", body: "確認します" },
          { id: "draft-2", body: "確認します" },
        ]}
      />,
    );

    expect(screen.getAllByText("確認します")).toHaveLength(2);
  });

  it("本文の改行を保つ", () => {
    const multiline: InquiryMessage = {
      id: "m-multiline",
      authorKind: INQUIRY_AUTHOR_KIND.user,
      body: "1 行目\n2 行目",
      sequence: 1,
      createdAt: new Date("2026-09-01T01:00:00.000Z"),
    };

    render(
      <InquiryMessageList announcedFrom={1} days={toConversationDays([multiline])} pending={[]} />,
    );

    expect(screen.getByText(/1 行目/)).toHaveClass("whitespace-pre-wrap");
  });

  it("確定済みと送信中がどちらも空なら表示する文言はない", () => {
    const { container } = render(<InquiryMessageList announcedFrom={1} days={[]} pending={[]} />);

    expect(container.textContent).toBe("");
  });

  it("a11y 自動検査に違反しない", async () => {
    const { container } = render(
      <InquiryMessageList
        announcedFrom={1}
        days={DAYS}
        pending={[{ id: "draft-1", body: "送信中の本文" }]}
      />,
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
        <InquiryMessageList announcedFrom={from} days={DAYS} pending={[]} />,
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
      <InquiryMessageList announcedFrom={100} days={DAYS} pending={[]} />,
    );
    const log = screen.getByRole("log");
    expect(log).toBeEmptyDOMElement();

    rerender(
      <InquiryMessageList
        announcedFrom={100}
        days={DAYS}
        pending={[{ id: "draft-1", body: "確認します" }]}
      />,
    );

    expect(screen.getByRole("log")).toBe(log);
    expect(within(log).getByText("確認します")).toBeVisible();
  });
});
