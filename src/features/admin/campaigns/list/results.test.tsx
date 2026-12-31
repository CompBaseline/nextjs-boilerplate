// @vitest-environment jsdom

import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Fragment, Profiler, type ReactNode, startTransition, useId } from "react";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { axe } from "vitest-axe";

import { ErrorKind } from "@/errors/error-kind";
import { failedActionState } from "@/model/action-state";
import { type Campaign, toCampaignId } from "@/model/campaign/campaign";
import { IDEMPOTENCY_KEY_FIELD } from "@/model/idempotency-key";

const { getCampaignPage } = vi.hoisted(() => ({ getCampaignPage: vi.fn() }));

const router = vi.hoisted(() => ({ replace: vi.fn() }));

vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/navigation")>()),
  useRouter: () => router,
}));

vi.mock("@/adapters/server/api/campaigns", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/adapters/server/api/campaigns")>()),
  getCampaignPage,
}));

import { ADMIN_CAMPAIGN_LIST_PATH } from "../../paths";
import type { SuspendCampaignAction, SuspendCampaignState } from "./form-state";
import { AdminCampaignResults } from "./results";
import { CampaignSuspension } from "./ui/suspension/suspension";

const PER_PAGE = 20;
const NOW = new Date("2026-01-01T00:00:00.000Z");

const idle: SuspendCampaignAction = () => Promise.resolve({ status: "idle" });

function campaign(code: string, overrides: Partial<Campaign> = {}): Campaign {
  return {
    id: toCampaignId(`0195f0c2-0000-7000-8000-${code.padStart(12, "0")}`),
    code,
    discount: { kind: "flat", value: "5.00" },
    scopeKind: "all",
    startsAt: "2025-12-01T00:00:00.000Z",
    endsAt: "2026-01-31T15:00:00.000Z",
    couponExpiresAt: "2026-03-31T15:00:00.000Z",
    totalLimit: 1000,
    issuedCount: 300,
    suspendedAt: null,
    ...overrides,
  };
}

const UPCOMING = campaign("SPRING2026", { startsAt: "2026-03-01T00:00:00.000Z" });
const ACTIVE = campaign("WINTER2025");
const SUSPENDED = campaign("FLASH1225", { suspendedAt: "2025-12-22T03:30:00.000Z" });
const ENDED = campaign("AUTUMN2025", { endsAt: "2025-12-15T00:00:00.000Z" });

function page(items: readonly Campaign[], total: number) {
  return { items, total, perPage: PER_PAGE, offset: 0 };
}

async function renderResults(location = { page: 1 }, suspendAction = idle) {
  return (
    <CampaignSuspension place={String(location.page)} suspendAction={suspendAction}>
      <Fragment key={location.page}>
        {await AdminCampaignResults({ location, now: NOW, perPage: PER_PAGE })}
      </Fragment>
    </CampaignSuspension>
  );
}

function rowOf(code: string) {
  return screen.getByRole("row", { name: new RegExp(code) });
}

/** 配布中の行の停止を、確認から送る。 */
async function suspendActive() {
  await userEvent.click(screen.getByRole("button", { name: "WINTER2025 の操作" }));
  await userEvent.click(await screen.findByRole("menuitem", { name: "停止する" }));
  await userEvent.click(
    within(await screen.findByRole("alertdialog")).getByRole("button", { name: "停止する" }),
  );
}

/** 中身の描画が確定するたびに知らせる。 */
function Recorded({ children, onCommit }: { children: ReactNode; onCommit: () => void }) {
  return (
    <Profiler id={useId()} onRender={onCommit}>
      {children}
    </Profiler>
  );
}

/** 応答を待つ停止と、その応答を失敗にする操作。 */
function pendingSuspension() {
  const { promise, resolve } = Promise.withResolvers<SuspendCampaignState>();
  onTestFinished(() => resolve({ status: "idle" }));

  const settle = () =>
    resolve(failedActionState({ formError: "応答がありません", kind: ErrorKind.UNAVAILABLE }));

  return {
    fail: () => act(async () => settle()),
    settle,
    suspendAction: vi.fn<SuspendCampaignAction>(() => promise),
  };
}

beforeEach(() => {
  router.replace.mockReset();
  getCampaignPage.mockReset();
  getCampaignPage.mockResolvedValue(page([UPCOMING, ACTIVE, SUSPENDED, ENDED], 45));
});

describe("AdminCampaignResults", () => {
  // ----- 行があるとき -----
  it("いま見ているページと 1 ページの件数を取得の条件へ写す", async () => {
    render(await renderResults({ page: 2 }));

    expect(getCampaignPage).toHaveBeenCalledWith({ page: 2, perPage: PER_PAGE });
  });

  it.each([
    { code: "SPRING2026", name: "配布前" },
    { code: "WINTER2025", name: "配布中" },
    { code: "FLASH1225", name: "停止" },
    { code: "AUTUMN2025", name: "期間外" },
  ])("受け取った時刻で状態を決め、$code の行に $name を出す", async ({ code, name }) => {
    render(await renderResults());

    expect(within(rowOf(code)).getByText(name)).toBeInTheDocument();
  });

  it("停止した行だけが、操作を持たない", async () => {
    render(await renderResults());

    expect(screen.queryByRole("button", { name: "FLASH1225 の操作" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "SPRING2026 の操作" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "WINTER2025 の操作" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "AUTUMN2025 の操作" })).toBeInTheDocument();
  });

  it("残り枚数を、総枚数から配った枚数を引いて出す", async () => {
    render(await renderResults());

    expect(within(rowOf("WINTER2025")).getByText("700 / 1,000")).toBeInTheDocument();
  });

  it("全件数と 1 ページの件数から、跳べるページ数を導く", async () => {
    render(await renderResults());

    const nav = screen.getByRole("navigation", { name: "キャンペーン一覧のページ送り" });

    expect(within(nav).getByRole("link", { name: "3 ページ目" })).toBeInTheDocument();
    expect(within(nav).queryByRole("link", { name: "4 ページ目" })).not.toBeInTheDocument();
  });

  it("いま見ているページを現在地として示す", async () => {
    render(await renderResults({ page: 2 }));

    expect(screen.getByRole("link", { name: "2 ページ目" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(screen.getByRole("link", { name: "1 ページ目" })).not.toHaveAttribute("aria-current");
  });

  it("先頭ページへは、条件を載せない住所で移る", async () => {
    render(await renderResults({ page: 2 }));

    expect(screen.getByRole("link", { name: "1 ページ目" })).toHaveAttribute(
      "href",
      ADMIN_CAMPAIGN_LIST_PATH,
    );
  });

  it("2 ページ目からは、ページ番号を載せた住所で移る", async () => {
    render(await renderResults({ page: 2 }));

    expect(screen.getByRole("link", { name: "3 ページ目" })).toHaveAttribute(
      "href",
      `${ADMIN_CAMPAIGN_LIST_PATH}?page=3`,
    );
  });

  it("a11y 検査を通る", async () => {
    const { container } = render(await renderResults());

    expect(
      (await axe(container, { rules: { "color-contrast": { enabled: false } } })).violations,
    ).toEqual([]);
  });

  // ----- 1 ページに収まるとき -----
  it("前後のどちらへも進めない", async () => {
    getCampaignPage.mockResolvedValue(page([ACTIVE], 1));

    render(await renderResults());

    expect(screen.getByRole("button", { name: "前へ（前のページ）" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "次へ（次のページ）" })).toBeDisabled();
  });

  // ----- 空のとき -----
  it("1 件も無ければ、無いことを伝える", async () => {
    getCampaignPage.mockResolvedValue(page([], 0));

    render(await renderResults());

    expect(screen.getByText("キャンペーンはまだありません。")).toBeInTheDocument();
  });

  it.each([
    { name: "最後のページ", total: 45, path: `${ADMIN_CAMPAIGN_LIST_PATH}?page=3` },
    { name: "1 件も無ければ先頭のページ", total: 0, path: ADMIN_CAMPAIGN_LIST_PATH },
  ])("最後のページを越えた番号なら、$nameへ移す", async ({ total, path }) => {
    getCampaignPage.mockResolvedValue(page([], total));

    render(await renderResults({ page: 50 }));

    expect(router.replace).toHaveBeenCalledExactlyOnceWith(path);
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(document.querySelector('[data-slot="skeleton"]')).not.toBeNull();
  });

  it("応答を待つ間に最後のページへ移されても、後から届いた失敗を出し、同じ冪等キーで送り直す", async () => {
    const { fail, suspendAction } = pendingSuspension();
    const { rerender } = render(await renderResults({ page: 1 }, suspendAction));

    await suspendActive();
    rerender(await renderResults({ page: 50 }, suspendAction));
    rerender(await renderResults({ page: 3 }, suspendAction));
    await fail();

    expect(screen.getByRole("alert")).toHaveTextContent("WINTER2025");

    await suspendActive();
    const keys = suspendAction.mock.calls.map(([, formData]) =>
      formData.get(IDEMPOTENCY_KEY_FIELD),
    );

    expect(keys).toEqual([expect.any(String), keys[0]]);
  });

  it("最後のページへ移される途中に届いた失敗も、移った先で出し、次に移ると下げる", async () => {
    const { fail, suspendAction } = pendingSuspension();
    const { rerender } = render(await renderResults({ page: 1 }, suspendAction));

    await suspendActive();
    rerender(await renderResults({ page: 50 }, suspendAction));
    await fail();
    rerender(await renderResults({ page: 3 }, suspendAction));

    expect(screen.getByRole("alert")).toHaveTextContent("WINTER2025");

    rerender(await renderResults({ page: 2 }, suspendAction));

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("停止の応答と一緒に、いまのページが最後のページを越えても、その失敗を移った先で出す", async () => {
    const { settle, suspendAction } = pendingSuspension();
    const commits: { answered: boolean; listed: boolean }[] = [];
    const record = () =>
      commits.push({
        answered: document.querySelector('[role="alert"]') !== null,
        listed: document.querySelector("table") !== null,
      });
    const recorded = (results: ReactNode) => <Recorded onCommit={record}>{results}</Recorded>;
    const { rerender } = render(recorded(await renderResults({ page: 3 }, suspendAction)));

    await suspendActive();
    getCampaignPage.mockResolvedValue(page([ACTIVE], 25));
    const past = await renderResults({ page: 3 }, suspendAction);
    commits.length = 0;
    await act(async () => {
      startTransition(() => rerender(recorded(past)));
      settle();
    });
    expect(commits.find(({ answered, listed }) => answered || !listed)).toEqual({
      answered: true,
      listed: false,
    });
    expect(router.replace).toHaveBeenCalledExactlyOnceWith(`${ADMIN_CAMPAIGN_LIST_PATH}?page=2`);
    rerender(recorded(await renderResults({ page: 2 }, suspendAction)));

    expect(screen.getByRole("alert")).toHaveTextContent("WINTER2025");
  });

  // ----- 取得が失敗したとき -----
  it("取得が失敗すれば、その失敗を境界へ渡す", async () => {
    getCampaignPage.mockRejectedValue(new Error("取得に失敗しました"));

    await expect(renderResults()).rejects.toThrow("取得に失敗しました");
  });
});
