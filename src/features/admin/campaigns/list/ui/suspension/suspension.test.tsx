// @vitest-environment jsdom

import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Suspense, use, useCallback, useLayoutEffect } from "react";
import { describe, expect, it, onTestFinished, vi } from "vitest";

import { ErrorKind } from "@/errors/error-kind";
import { failedActionState, succeededActionState } from "@/model/action-state";
import { type CampaignId, toCampaignId } from "@/model/campaign/campaign";

import { SUSPEND_FORM_NAMES } from "../../form-names";
import {
  SUSPEND_RESEND_CONFLICT_MESSAGE,
  type SuspendCampaignAction,
  type SuspendCampaignState,
} from "../../form-state";
import { CampaignSuspension, useCampaignSuspension } from "./suspension";

const SPRING = { id: toCampaignId("0195f0c2-0000-7000-8000-0000000000c1"), code: "SPRING2026" };
const SUMMER = { id: toCampaignId("0195f0c2-0000-7000-8000-0000000000c2"), code: "SUMMER2026" };

/** 停止を送る行。 */
function Row({ code, id }: { code: string; id: CampaignId }) {
  const { formAction } = useCampaignSuspension();

  return (
    <form action={formAction}>
      <input name={SUSPEND_FORM_NAMES.campaignId} type="hidden" value={id} />
      <input name={SUSPEND_FORM_NAMES.campaignCode} type="hidden" value={code} />
      <button type="submit">{code} を停止する</button>
    </form>
  );
}

/** 停止済みの行を外側へ知らせる操作。 */
function Reporter({ ids }: { ids: readonly CampaignId[] }) {
  const { reportSuspended } = useCampaignSuspension();
  const report = useCallback(() => reportSuspended(ids), [ids, reportSuspended]);

  return (
    <button onClick={report} type="button">
      一覧を取り直す
    </button>
  );
}

/** 一覧が表示されたことを知らせる。 */
function Listed() {
  const { reportListed } = useCampaignSuspension();
  useLayoutEffect(reportListed, [reportListed]);

  return null;
}

function pageOf(place: string, suspendAction: SuspendCampaignAction) {
  return (
    <CampaignSuspension place={place} suspendAction={suspendAction}>
      <div key={place}>
        <Listed />
        <Row {...SPRING} />
        <Row {...SUMMER} />
        <Reporter ids={[SPRING.id]} />
      </div>
    </CampaignSuspension>
  );
}

/** 約束が済むまで、囲む待機の境界に一覧を隠させる。 */
function Waiting({ until }: { until: Promise<void> | null }) {
  if (until !== null) use(until);

  return null;
}

/** 一覧を、待機の境界の中に置く。`until` を渡すと、同じ場所のまま一覧が隠れる。 */
function suspendingPageOf(
  place: string,
  suspendAction: SuspendCampaignAction,
  until: Promise<void> | null = null,
) {
  return (
    <CampaignSuspension place={place} suspendAction={suspendAction}>
      <Suspense fallback={<p>読み込み中</p>} key={place}>
        <Listed />
        <Row {...SPRING} />
        <Row {...SUMMER} />
        <Waiting until={until} />
      </Suspense>
    </CampaignSuspension>
  );
}

const unavailable = () =>
  failedActionState<{ readonly code: string }>({
    formError: "応答がありません",
    kind: ErrorKind.UNAVAILABLE,
  });

const answering = (...states: SuspendCampaignState[]) =>
  vi.fn<SuspendCampaignAction>(() =>
    Promise.resolve(states.shift() ?? { status: "idle" as const }),
  );

const suspend = ({ code }: { code: string }) =>
  userEvent.click(screen.getByRole("button", { name: `${code} を停止する` }));

const titles = () => screen.queryAllByRole("alert").map((alert) => alert.textContent);

/** 出ている知らせが名指しするコードを、並び順のまま 1 つの文字列にする。 */
const shownCodes = () =>
  titles()
    .map((title) => title?.match(/SPRING2026|SUMMER2026/)?.[0])
    .join(" ");

describe("CampaignSuspension", () => {
  it("送る前は、一覧だけを出す", () => {
    render(pageOf("1", answering()));

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "SPRING2026 を停止する" })).toBeInTheDocument();
  });

  it("2 行の失敗を、新しい順に両方出す", async () => {
    render(pageOf("1", answering(unavailable(), unavailable())));

    await suspend(SPRING);
    await screen.findByText(/^SPRING2026 の停止の結果/);
    await suspend(SUMMER);
    await screen.findByText(/^SUMMER2026 の停止の結果/);

    expect(titles()).toEqual([
      expect.stringContaining("SUMMER2026"),
      expect.stringContaining("SPRING2026"),
    ]);
  });

  it("失敗した行を送り直して成立したら、その行の失敗だけを下げる", async () => {
    render(
      pageOf(
        "1",
        answering(unavailable(), unavailable(), succeededActionState({ code: SPRING.code })),
      ),
    );

    await suspend(SPRING);
    await screen.findByText(/^SPRING2026 の停止の結果/);
    await suspend(SUMMER);
    await screen.findByText(/^SUMMER2026 の停止の結果/);
    await suspend(SPRING);
    await screen.findByText("SPRING2026 の配布を停止しました");

    expect(titles()).toEqual([
      expect.stringContaining("SPRING2026 の配布を停止しました"),
      expect.stringContaining("SUMMER2026"),
    ]);
  });

  it("結果が分からないまま送り直して競合したら、どちらとも読める文を出す", async () => {
    render(
      pageOf(
        "1",
        answering(
          unavailable(),
          failedActionState({ formError: "すでに停止されています", kind: ErrorKind.CONFLICT }),
        ),
      ),
    );

    await suspend(SPRING);
    await screen.findByText("応答がありません");
    await suspend(SPRING);

    expect(
      await screen.findByText(`SPRING2026 ${SUSPEND_RESEND_CONFLICT_MESSAGE}`),
    ).toBeInTheDocument();
    expect(screen.queryByText("すでに停止されています")).not.toBeInTheDocument();
    expect(screen.getByText("SPRING2026 の停止の結果を確認できませんでした")).toBeInTheDocument();
  });

  it("一覧が停止済みと知らせた行の失敗は、最新の結果でなければ下げる", async () => {
    render(pageOf("1", answering(unavailable(), unavailable())));

    await suspend(SPRING);
    await screen.findByText(/^SPRING2026 の停止の結果/);
    await userEvent.click(screen.getByRole("button", { name: "一覧を取り直す" }));
    expect(titles()).toEqual([expect.stringContaining("SPRING2026")]);

    await suspend(SUMMER);
    await screen.findByText(/^SUMMER2026 の停止の結果/);

    expect(titles()).toEqual([expect.stringContaining("SUMMER2026")]);
  });

  it("2 行の停止が成立したら、一覧が停止済みと並べた後も、どちらの成立も出す", async () => {
    render(
      pageOf(
        "1",
        answering(
          succeededActionState({ code: SPRING.code }),
          succeededActionState({ code: SUMMER.code }),
        ),
      ),
    );

    await suspend(SPRING);
    await screen.findByText("SPRING2026 の配布を停止しました");
    await suspend(SUMMER);
    await screen.findByText("SUMMER2026 の配布を停止しました");
    await userEvent.click(screen.getByRole("button", { name: "一覧を取り直す" }));

    expect(titles()).toEqual([
      expect.stringContaining("SUMMER2026 の配布を停止しました"),
      expect.stringContaining("SPRING2026 の配布を停止しました"),
    ]);
  });

  it("ページを移った後に届いた失敗を、移った先の一覧の上に出し、もう一度移ると下げる", async () => {
    const { promise, resolve } = Promise.withResolvers<SuspendCampaignState>();
    onTestFinished(() => resolve({ status: "idle" }));
    const suspendAction = () => promise;
    const { rerender } = render(pageOf("1", suspendAction));

    await suspend(SPRING);
    rerender(pageOf("2", suspendAction));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    await act(async () => resolve(unavailable()));
    expect(titles()).toEqual([expect.stringContaining("SPRING2026")]);
    expect(
      screen
        .getByRole("alert")
        .compareDocumentPosition(screen.getByRole("button", { name: "SPRING2026 を停止する" })),
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);

    rerender(pageOf("3", suspendAction));

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("同じ場所で一覧が隠れている間に場所が変わったら、隠れる前と後に届いた失敗を、次の一覧から離れるまで残す", async () => {
    const { promise, resolve } = Promise.withResolvers<SuspendCampaignState>();
    const waiting = Promise.withResolvers<void>();
    onTestFinished(() => {
      resolve({ status: "idle" });
      waiting.resolve();
    });
    const suspendAction = vi
      .fn<SuspendCampaignAction>(() => promise)
      .mockResolvedValueOnce(unavailable());
    const { rerender } = render(suspendingPageOf("1", suspendAction));

    await suspend(SPRING);
    await screen.findByText(/^SPRING2026 の停止の結果/);
    await suspend(SUMMER);
    await act(async () => rerender(suspendingPageOf("1", suspendAction, waiting.promise)));
    expect(screen.getByText("読み込み中")).toBeInTheDocument();
    await act(async () => resolve(unavailable()));
    await act(async () => rerender(suspendingPageOf("2", suspendAction)));

    expect(shownCodes()).toBe("SUMMER2026 SPRING2026");

    await act(async () => rerender(suspendingPageOf("3", suspendAction)));

    expect(titles()).toEqual([]);
  });
});

describe("useCampaignSuspension", () => {
  it("外側の部品が無ければ、使い方の誤りとして投げる", () => {
    expect(() => render(<Row {...SPRING} />)).toThrow("CampaignSuspension の内側で使ってください");
  });
});
