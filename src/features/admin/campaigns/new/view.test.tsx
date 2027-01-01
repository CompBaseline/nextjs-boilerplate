// @vitest-environment jsdom

import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Activity, type ReactNode, StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";

import { overlayHistoryStore } from "@/components/design-system/overlay/overlay-history-store";
import {
  type HeldFixture,
  HeldPortsFixture,
  openedHeld,
  openSent,
} from "@/components/held-ports.fixture";
import {
  PersonalContent,
  PersonalWatch,
  type PersonalWatcher,
} from "@/components/personal-content";
import { ErrorKind } from "@/errors/error-kind";
import { failedActionState, succeededActionState } from "@/model/action-state";
import type { HeldSeat } from "@/model/held-submission/held-form";
import type { HeldContent } from "@/model/held-submission/held-value";
import { type PersonalView, type PersonalViews, VIEWER_FIELD } from "@/model/viewer";

import { COUPON_DISCOUNT_KIND_MISSING_MESSAGE } from "../../coupon-discount";
import {
  COUPON_SCOPE_CATEGORY_MISSING_MESSAGE,
  COUPON_SCOPE_KIND_MISSING_MESSAGE,
} from "../../coupon-scope";
import { ADMIN_CAMPAIGN_LIST_PATH, ADMIN_CAMPAIGN_NEW_PATH } from "../../paths";
import { UnsavedChangesGuard } from "../../ui/unsaved-changes-guard/unsaved-changes-guard";
import {
  CAMPAIGN_CATEGORY_OPTIONS,
  FILLED_OWN_VALUES,
  FOUND_PRODUCTS,
} from "./campaign-new.fixture";
import {
  CAMPAIGN_CODE_INVALID_MESSAGE,
  CAMPAIGN_DATE_MISSING_MESSAGE,
  CAMPAIGN_ENDS_BEFORE_START_MESSAGE,
  CAMPAIGN_EXPIRES_BEFORE_END_MESSAGE,
  CAMPAIGN_LIMIT_INVALID_MESSAGE,
  CAMPAIGN_PER_USER_OVER_TOTAL_MESSAGE,
  CAMPAIGN_USABLE_AFTER_EXPIRY_MESSAGE,
  type CampaignOwnValues,
} from "./campaign-rules";
import { CAMPAIGN_CONFIRMED_VALUE } from "./form-names";
import {
  CAMPAIGN_CODE_CONFLICT_MESSAGE,
  type CreateCampaignAction,
  type CreateCampaignState,
} from "./form-state";
import { AdminCampaignCreateView } from "./view";

const guard = vi.hoisted(() => ({ when: false }));
const router = vi.hoisted(() => ({ replace: vi.fn() }));

vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/navigation")>()),
  useRouter: () => router,
}));

vi.mock("@/components/app-starter/navigation-guard/navigation-guard", () => ({
  NavigationGuard: ({ children, when }: { children: ReactNode; when: boolean }) => {
    guard.when = when;

    return children;
  },
}));

vi.mock("../../use-product-candidates", async (importOriginal) => {
  const fixture = await import("./campaign-new.fixture");

  return {
    ...(await importOriginal<typeof import("../../use-product-candidates")>()),
    useProductCandidates: () => fixture.FOUND_PRODUCTS,
  };
});

const LOCKED_MESSAGE =
  "前回の定義の結果が分かるまで、内容は変えられません。同じ内容でもう一度定義してください。";
const FORM_ERROR = "ただいま処理できません。時間をおいてもう一度お試しください。";
const EXPIRY_REJECTED = "クーポンの有効期限は受け付けられませんでした。入力し直してください。";
const AXE_OPTIONS = { rules: { "color-contrast": { enabled: false } } };

const SAVED: CreateCampaignState = succeededActionState(undefined);
const CONFLICTED = failedActionState<never, "code">({
  formError: null,
  fieldErrors: { code: [CAMPAIGN_CODE_CONFLICT_MESSAGE] },
  kind: ErrorKind.CONFLICT,
});
const UNAVAILABLE = failedActionState<never>({
  formError: FORM_ERROR,
  kind: ErrorKind.UNAVAILABLE,
});

const PERSON = "p".repeat(22);
const SEAT: HeldSeat = {
  person: PERSON,
  heldKey: `held-submission:${PERSON}:campaign-define`,
};
const EARLIER: HeldContent = [
  ["code", "WELCOME-2026"],
  ["startsAt", "2026-09-30T15:00:00.000Z"],
  ["endsAt", "2026-11-30T14:59:00.000Z"],
  ["couponExpiresAt", "2026-12-31T14:59:00.000Z"],
  ["usableFrom", "2026-10-31T15:00:00.000Z"],
  ["totalLimit", "1000"],
  ["perUserLimit", "2"],
  ["minPurchaseAmount", "50"],
  ["discountKind", "rate"],
  ["discountValue", "15"],
  ["discountMaxAmount", "20"],
  ["scopeKind", "category"],
  ["scopeCategoryId", "5dd52d84-78eb-4a52-ba0b-2e11c95c2af2"],
];

const RESTORED_MESSAGE =
  "前の送信が届いたかを確かめられていません。同じ内容でもう一度送ると、結果を確かめられます。";

/** 控えを持たないタブで描く。 */
function Tab({ children }: { readonly children: ReactNode }) {
  return <HeldPortsFixture>{children}</HeldPortsFixture>;
}

/** 預けた送信を、初めの 1 回だけ開けないタブで描く。 */
function TabWithheldOnce({ children }: { readonly children: ReactNode }) {
  return <HeldPortsFixture withheldOpenings={1}>{children}</HeldPortsFixture>;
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

let settlePending: (() => void) | undefined;

beforeEach(() => {
  guard.when = false;
  router.replace.mockReset();
  window.history.replaceState(null, "", ADMIN_CAMPAIGN_NEW_PATH);
});

afterEach(async () => {
  await act(async () => settlePending?.());
  settlePending = undefined;
});

function sending(...results: CreateCampaignState[]) {
  const action = vi.fn<CreateCampaignAction>(() =>
    Promise.resolve(succeededActionState(undefined)),
  );

  for (const result of results) {
    action.mockResolvedValueOnce(result);
  }

  return action;
}

/** 答えを {@link answer} まで保留する送信先。 */
function holding() {
  const waiting = Promise.withResolvers<CreateCampaignState>();
  settlePending = () => waiting.resolve(succeededActionState(undefined));

  return {
    action: vi.fn<CreateCampaignAction>(() => waiting.promise),
    answer: (state: CreateCampaignState) => act(async () => waiting.resolve(state)),
  };
}

function screenOf(createAction: CreateCampaignAction, seat = SEAT) {
  return (
    <UnsavedChangesGuard>
      <AdminCampaignCreateView
        categoryOptions={CAMPAIGN_CATEGORY_OPTIONS}
        createAction={createAction}
        seat={seat}
      />
    </UnsavedChangesGuard>
  );
}

function renderView(createAction: CreateCampaignAction = sending(), wrapper: typeof Tab = Tab) {
  return render(screenOf(createAction), { wrapper });
}

/** アプリの中で離れて戻れる画面を描く。 */
function renderVisitable(createAction: CreateCampaignAction, wrapper: typeof Tab = Tab) {
  const pageOf = (mode: "visible" | "hidden") => (
    <Activity mode={mode}>{screenOf(createAction)}</Activity>
  );
  const { rerender } = render(pageOf("visible"), { wrapper });

  return {
    /** 開いている面を閉じて、画面を隠す。 */
    leave: () => {
      act(() => overlayHistoryStore.dismissAll());
      rerender(pageOf("hidden"));
    },
    comeBack: () => rerender(pageOf("visible")),
  };
}

/** 中身を隠して戻せる画面を描く。 */
function renderConcealable(createAction: CreateCampaignAction) {
  const tab = { isShown: true };
  const watcher: PersonalWatcher = {
    arrive: () => {},
    leave: () => {},
    reveal: () => tab.isShown,
    isShown: () => tab.isShown,
    isConfirmed: () => tab.isShown,
    hear: () => ({ ask: () => {}, refuse: () => {}, look: () => {}, stop: () => {} }),
  };
  const page = () => {
    const view: PersonalView = { kind: tab.isShown ? "shown" : "hidden" };
    const views: PersonalViews = {
      views: Object.assign(new Map(), { get: () => view }),
      reasons: new Set(),
    };

    return (
      <PersonalWatch views={views} watcher={watcher}>
        <PersonalContent attempt={null} pair="a" viewer="viewer" viewedAs="person">
          {screenOf(createAction)}
        </PersonalContent>
      </PersonalWatch>
    );
  };
  const { rerender } = render(page(), { wrapper: Tab });
  const turn = (isShown: boolean) => {
    tab.isShown = isShown;
    rerender(page());
  };

  return { conceal: () => turn(false), reveal: () => turn(true) };
}

function codeField(): HTMLElement {
  return screen.getByRole("textbox", { name: "キャンペーンコード", hidden: true });
}

function dateField(label: string): HTMLElement {
  return screen.getByLabelText(label);
}

function countField(name: string): HTMLElement {
  return screen.getByRole("spinbutton", { name });
}

function setDateTime(label: string, value: string) {
  fireEvent.change(dateField(label), { target: { value } });
}

async function fillAll(overrides: Partial<CampaignOwnValues> = {}) {
  const own = { ...FILLED_OWN_VALUES, ...overrides };

  await userEvent.type(codeField(), own.code);
  await userEvent.click(screen.getByRole("radio", { name: "定率" }));
  await userEvent.type(screen.getByRole("textbox", { name: "値引き率（%）" }), "15");
  await userEvent.type(screen.getByRole("textbox", { name: "上限額（ドル）" }), "20");
  await userEvent.click(screen.getByRole("radio", { name: "特定のカテゴリ" }));
  await userEvent.selectOptions(screen.getByRole("combobox", { name: "カテゴリ" }), "家電");
  setDateTime("配布開始", own.startsAt);
  setDateTime("配布終了", own.endsAt);
  setDateTime("クーポンの有効期限", own.couponExpiresAt);

  if (own.usableFrom !== "") {
    setDateTime("クーポンの利用開始", own.usableFrom);
  }

  await userEvent.type(countField("総枚数の上限"), own.totalLimit);
  await userEvent.type(countField("1 人あたりの上限"), own.perUserLimit);

  if (own.minPurchaseAmount !== "") {
    await userEvent.type(
      screen.getByRole("textbox", { name: "最低購入額（ドル）" }),
      own.minPurchaseAmount,
    );
  }
}

async function openConfirmation(): Promise<HTMLElement> {
  await userEvent.click(screen.getByRole("button", { name: "内容を確認する" }));

  return screen.findByRole("alertdialog");
}

async function send(dialog: HTMLElement) {
  await userEvent.click(await within(dialog).findByRole("button", { name: "定義する" }));
}

async function fillAndSend(overrides: Partial<CampaignOwnValues> = {}): Promise<HTMLElement> {
  await fillAll(overrides);

  const dialog = await openConfirmation();

  await send(dialog);

  return dialog;
}

function sent(action: ReturnType<typeof sending>, index: number): FormData {
  const formData = action.mock.calls[index]?.[0];

  if (formData === undefined) {
    throw new Error(`${index + 1} 回目の送信がありません`);
  }

  return openSent(formData, ["confirmed", VIEWER_FIELD]);
}

function summaryOf(dialog: HTMLElement): [string | null, string | null][] {
  const details = within(dialog).getAllByRole("definition");

  return within(dialog)
    .getAllByRole("term")
    .map((term, index) => [term.textContent, details[index]?.textContent ?? null]);
}

function detailOf(dialog: HTMLElement, term: string): string | null | undefined {
  return summaryOf(dialog).find(([shown]) => shown === term)?.[1];
}

describe("AdminCampaignCreateView", () => {
  // ----- 入力前 -----
  it("既定の選択を置かず、種別を選ぶまで額と対象の欄を出さない", () => {
    renderView();

    for (const name of ["定額", "定率", "全商品", "特定のカテゴリ", "特定の商品"]) {
      expect(screen.getByRole("radio", { name })).not.toBeChecked();
    }
    expect(screen.queryByRole("textbox", { name: "値引き額（ドル）" })).not.toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "値引き率（%）" })).not.toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "カテゴリ" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^商品 / })).not.toBeInTheDocument();
  });

  it("結果の定まらない送信が無いうちは、欄を止めず、止めた理由も出さない", () => {
    renderView();

    expect(screen.queryByText(LOCKED_MESSAGE)).not.toBeInTheDocument();
    expect(codeField()).toBeEnabled();
  });

  it("やめる導線を一覧へ向ける", () => {
    renderView();

    expect(screen.getByRole("link", { name: "キャンセル" })).toHaveAttribute(
      "href",
      ADMIN_CAMPAIGN_LIST_PATH,
    );
  });

  it("触れていない欄には誤りを出さない", () => {
    renderView();

    expect(codeField()).not.toHaveAccessibleDescription(
      expect.stringContaining(CAMPAIGN_CODE_INVALID_MESSAGE),
    );
    expect(countField("総枚数の上限")).not.toHaveAccessibleDescription(
      expect.stringContaining(CAMPAIGN_LIMIT_INVALID_MESSAGE),
    );
  });

  it("打って離れたコードが読めなければ、コードの欄にだけ誤りを出す", async () => {
    renderView();

    await userEvent.type(codeField(), "abc");
    await userEvent.tab();

    expect(codeField()).toHaveAccessibleDescription(
      expect.stringContaining(CAMPAIGN_CODE_INVALID_MESSAGE),
    );
    expect(countField("総枚数の上限")).not.toHaveAccessibleDescription(
      expect.stringContaining(CAMPAIGN_LIMIT_INVALID_MESSAGE),
    );
    expect(dateField("配布開始")).not.toHaveAccessibleDescription(
      expect.stringContaining(CAMPAIGN_DATE_MISSING_MESSAGE),
    );
  });

  it("開いた直後の a11y 検査を通る", async () => {
    const { container } = renderView();

    expect((await axe(container, AXE_OPTIONS)).violations).toEqual([]);
  });

  // ----- 入力中 -----
  it("何も打たずに確認へ進もうとすると、確認を開かず、必須の欄すべてに誤りを出す", async () => {
    renderView();

    await userEvent.click(screen.getByRole("button", { name: "内容を確認する" }));

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(codeField()).toHaveAccessibleDescription(
      expect.stringContaining(CAMPAIGN_CODE_INVALID_MESSAGE),
    );
    expect(screen.getByRole("group", { name: "値引きの種類" })).toHaveAccessibleDescription(
      COUPON_DISCOUNT_KIND_MISSING_MESSAGE,
    );
    expect(screen.getByRole("group", { name: "対象の範囲" })).toHaveAccessibleDescription(
      COUPON_SCOPE_KIND_MISSING_MESSAGE,
    );
    for (const label of ["配布開始", "配布終了", "クーポンの有効期限"]) {
      expect(dateField(label)).toHaveAccessibleDescription(
        expect.stringContaining(CAMPAIGN_DATE_MISSING_MESSAGE),
      );
    }
    for (const name of ["総枚数の上限", "1 人あたりの上限"]) {
      expect(countField(name)).toHaveAccessibleDescription(
        expect.stringContaining(CAMPAIGN_LIMIT_INVALID_MESSAGE),
      );
    }
    expect(dateField("クーポンの利用開始")).toHaveAttribute("aria-invalid", "false");
    expect(screen.getByRole("textbox", { name: "最低購入額（ドル）" })).toHaveAttribute(
      "aria-invalid",
      "false",
    );
  });

  it("誤りを出した状態で a11y 検査を通る", async () => {
    const { container } = renderView();

    await userEvent.click(screen.getByRole("button", { name: "内容を確認する" }));

    expect((await axe(container, AXE_OPTIONS)).violations).toEqual([]);
  });

  it("読めない欄があるうちは確認を開かず、その欄にだけ誤りを出す", async () => {
    renderView();

    await fillAll({ totalLimit: "0" });
    await userEvent.click(screen.getByRole("button", { name: "内容を確認する" }));

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(countField("総枚数の上限")).toHaveAccessibleDescription(
      expect.stringContaining(CAMPAIGN_LIMIT_INVALID_MESSAGE),
    );
    expect(countField("1 人あたりの上限")).toHaveAttribute("aria-invalid", "false");
    expect(codeField()).toHaveAttribute("aria-invalid", "false");
  });

  it("配布終了が配布開始より前なら、送る前に配布終了へ順序の誤りを出し、送らない", async () => {
    const action = sending();

    renderView(action);
    await fillAll({ endsAt: "2026-09-30T00:00" });
    await userEvent.click(screen.getByRole("button", { name: "内容を確認する" }));

    expect(dateField("配布終了")).toHaveAccessibleDescription(
      expect.stringContaining(CAMPAIGN_ENDS_BEFORE_START_MESSAGE),
    );
    expect(dateField("配布開始")).toHaveAttribute("aria-invalid", "false");
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(action).not.toHaveBeenCalled();
  });

  it("配布終了が配布開始と同じ時刻でも、順序の誤りを出して確認を開かない", async () => {
    renderView();

    await fillAll({ endsAt: FILLED_OWN_VALUES.startsAt });
    await userEvent.click(screen.getByRole("button", { name: "内容を確認する" }));

    expect(dateField("配布終了")).toHaveAccessibleDescription(
      expect.stringContaining(CAMPAIGN_ENDS_BEFORE_START_MESSAGE),
    );
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("配布終了が配布開始の 1 分後なら、確認を開く", async () => {
    renderView();

    await fillAll({ endsAt: "2026-10-01T00:01" });

    expect(await openConfirmation()).toBeInTheDocument();
  });

  it("配布開始を前へ直すと、配布終了に出ていた順序の誤りを下げる", async () => {
    renderView();

    await fillAll({ endsAt: "2026-09-30T00:00" });
    await userEvent.click(screen.getByRole("button", { name: "内容を確認する" }));
    setDateTime("配布開始", "2026-09-01T00:00");

    expect(dateField("配布終了")).not.toHaveAccessibleDescription(
      expect.stringContaining(CAMPAIGN_ENDS_BEFORE_START_MESSAGE),
    );
  });

  it("有効期限が配布終了より後でなければ、有効期限の欄に誤りを出す", async () => {
    renderView();

    await fillAll({ couponExpiresAt: FILLED_OWN_VALUES.endsAt });
    await userEvent.click(screen.getByRole("button", { name: "内容を確認する" }));

    expect(dateField("クーポンの有効期限")).toHaveAccessibleDescription(
      expect.stringContaining(CAMPAIGN_EXPIRES_BEFORE_END_MESSAGE),
    );
    expect(dateField("配布終了")).toHaveAttribute("aria-invalid", "false");
  });

  it("利用開始が有効期限より前でなければ、利用開始の欄に誤りを出す", async () => {
    renderView();

    await fillAll({ usableFrom: FILLED_OWN_VALUES.couponExpiresAt });
    await userEvent.click(screen.getByRole("button", { name: "内容を確認する" }));

    expect(dateField("クーポンの利用開始")).toHaveAccessibleDescription(
      expect.stringContaining(CAMPAIGN_USABLE_AFTER_EXPIRY_MESSAGE),
    );
    expect(dateField("クーポンの有効期限")).toHaveAttribute("aria-invalid", "false");
  });

  it("1 人あたりの上限が総枚数を超えれば、1 人あたりの上限の欄に誤りを出す", async () => {
    renderView();

    await fillAll({ perUserLimit: "1001" });
    await userEvent.click(screen.getByRole("button", { name: "内容を確認する" }));

    expect(countField("1 人あたりの上限")).toHaveAccessibleDescription(
      expect.stringContaining(CAMPAIGN_PER_USER_OVER_TOTAL_MESSAGE),
    );
    expect(countField("総枚数の上限")).toHaveAttribute("aria-invalid", "false");
  });

  it("値引きの種類を選ぶと、その種類の額の欄を出し、上限額は定率のときだけ出す", async () => {
    renderView();

    await userEvent.click(screen.getByRole("radio", { name: "定額" }));

    expect(screen.getByRole("textbox", { name: "値引き額（ドル）" })).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "上限額（ドル）" })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("radio", { name: "定率" }));

    expect(screen.getByRole("textbox", { name: "値引き率（%）" })).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "上限額（ドル）" })).toBeInTheDocument();
  });

  it("選んだカテゴリを外すと、離れるのを待たずにカテゴリの欄へ誤りを出す", async () => {
    renderView();

    await userEvent.click(screen.getByRole("radio", { name: "特定のカテゴリ" }));
    const category = screen.getByRole("combobox", { name: "カテゴリ" });

    expect(category).not.toHaveAccessibleDescription(
      expect.stringContaining(COUPON_SCOPE_CATEGORY_MISSING_MESSAGE),
    );

    await userEvent.selectOptions(category, "家電");
    await userEvent.selectOptions(category, "選んでください");

    expect(category).toHaveAccessibleDescription(
      expect.stringContaining(COUPON_SCOPE_CATEGORY_MISSING_MESSAGE),
    );
  });

  it("利用開始を打つと空欄に戻す操作を出し、押すと利用開始を空にする", async () => {
    renderView();

    expect(screen.queryByRole("button", { name: "利用開始を空欄に戻す" })).not.toBeInTheDocument();

    setDateTime("クーポンの利用開始", "2026-10-15T09:00");
    await userEvent.click(screen.getByRole("button", { name: "利用開始を空欄に戻す" }));

    expect(dateField("クーポンの利用開始")).toHaveValue("");
    expect(screen.queryByRole("button", { name: "利用開始を空欄に戻す" })).not.toBeInTheDocument();
  });

  it("打ち始めると書きかけとして離れる操作を見張らせ、画面が無くなれば見張りを解く", async () => {
    const { rerender } = renderView();

    expect(guard.when).toBe(false);

    await userEvent.type(codeField(), "W");

    await waitFor(() => expect(guard.when).toBe(true));

    rerender(
      <UnsavedChangesGuard>
        <p>別の画面</p>
      </UnsavedChangesGuard>,
    );

    await waitFor(() => expect(guard.when).toBe(false));
  });

  // ----- 確認中 -----
  it("確認では、保存される綴りのコードと、打った日時・値引き・対象・上限を順に復唱する", async () => {
    renderView();

    await fillAll();
    const dialog = await openConfirmation();

    expect(dialog).toHaveAccessibleName("この内容でキャンペーンを定義しますか？");
    expect(summaryOf(dialog)).toEqual([
      ["キャンペーンコード", "WELCOME-2026"],
      ["値引き", "15% 引き（1 回 20 ドルまで）"],
      ["値引きの対象", "特定のカテゴリ：家電"],
      ["配布期間", "2026/10/01 00:00 〜 2026/11/30 23:59"],
      ["クーポンの有効期限", "2026/12/31 23:59"],
      ["クーポンの利用開始", "受け取った時点から"],
      ["上限", "総 1000 枚・1 人 1 枚まで"],
      ["最低購入額", "50 ドル以上"],
    ]);
  });

  it("利用開始を打てばその日時を、最低購入額が空なら「なし」を復唱する", async () => {
    renderView();

    await fillAll({ usableFrom: "2026-10-15T09:00", minPurchaseAmount: "" });
    const dialog = await openConfirmation();

    expect(detailOf(dialog, "クーポンの利用開始")).toBe("2026/10/15 09:00");
    expect(detailOf(dialog, "最低購入額")).toBe("なし");
  });

  it("上限額を空にした定率は、上限を添えずに復唱する", async () => {
    renderView();

    await fillAll();
    await userEvent.clear(screen.getByRole("textbox", { name: "上限額（ドル）" }));
    const dialog = await openConfirmation();

    expect(detailOf(dialog, "値引き")).toBe("15% 引き");
  });

  it("定額へ切り替えると、打った値を額として復唱する", async () => {
    renderView();

    await fillAll();
    await userEvent.click(screen.getByRole("radio", { name: "定額" }));
    const dialog = await openConfirmation();

    expect(detailOf(dialog, "値引き")).toBe("15 ドル引き");
  });

  it("全商品を選ぶと、対象を添えずに復唱する", async () => {
    renderView();

    await fillAll();
    await userEvent.click(screen.getByRole("radio", { name: "全商品" }));
    const dialog = await openConfirmation();

    expect(detailOf(dialog, "値引きの対象")).toBe("全商品");
  });

  it("特定の商品を選ぶと、選んだ商品の名前で復唱し、その識別子を送る", async () => {
    const action = sending();
    const [product] = FOUND_PRODUCTS.status === "found" ? FOUND_PRODUCTS.items : [];

    renderView(action);
    await fillAll();
    await userEvent.click(screen.getByRole("radio", { name: "特定の商品" }));
    await userEvent.click(screen.getByRole("button", { name: /^商品 / }));
    await userEvent.click(await screen.findByRole("option", { name: "ワイヤレスイヤホン" }));
    const dialog = await openConfirmation();

    expect(detailOf(dialog, "値引きの対象")).toBe("特定の商品：ワイヤレスイヤホン");

    await send(dialog);
    await waitFor(() => expect(action).toHaveBeenCalledTimes(1));

    expect(sent(action, 0).get("scopeProductId")).toBe(product?.id);
    expect(sent(action, 0).get("scopeCategoryId")).toBeNull();
  });

  it("確認を通った送信に、保存される綴りのコード・打った値・瞬間へ確定させた日時・冪等キー・確認の合図・画面を開いた人の値を載せる", async () => {
    const action = sending();

    renderView(action);
    await fillAndSend();
    await waitFor(() => expect(action).toHaveBeenCalledTimes(1));

    const formData = sent(action, 0);

    expect(formData.get("code")).toBe("WELCOME-2026");
    expect(formData.get("startsAt")).toBe(new Date(FILLED_OWN_VALUES.startsAt).toISOString());
    expect(formData.get("endsAt")).toBe(new Date(FILLED_OWN_VALUES.endsAt).toISOString());
    expect(formData.get("couponExpiresAt")).toBe(
      new Date(FILLED_OWN_VALUES.couponExpiresAt).toISOString(),
    );
    expect(formData.get("usableFrom")).toBe("");
    expect(formData.get("totalLimit")).toBe("1000");
    expect(formData.get("perUserLimit")).toBe("1");
    expect(formData.get("minPurchaseAmount")).toBe("50");
    expect(formData.get("discountKind")).toBe("rate");
    expect(formData.get("discountValue")).toBe("15");
    expect(formData.get("discountMaxAmount")).toBe("20");
    expect(formData.get("scopeKind")).toBe("category");
    expect(formData.get("scopeCategoryId")).toBe(CAMPAIGN_CATEGORY_OPTIONS[0]?.value);
    expect(formData.get("scopeProductId")).toBeNull();
    expect(formData.get("idempotencyKey")).toMatch(/\S/);
    expect(formData.get("confirmed")).toBe(CAMPAIGN_CONFIRMED_VALUE);
    expect(formData.get(VIEWER_FIELD)).toBe(PERSON);
  });

  it("定率から定額へ切り替えると、打ってあった上限額を送らない", async () => {
    const action = sending();

    renderView(action);
    await fillAll();
    await userEvent.click(screen.getByRole("radio", { name: "定額" }));
    await send(await openConfirmation());
    await waitFor(() => expect(action).toHaveBeenCalledTimes(1));

    expect(sent(action, 0).get("discountKind")).toBe("flat");
    expect(sent(action, 0).get("discountMaxAmount")).toBeNull();
  });

  it("カテゴリから全商品へ切り替えると、選んであったカテゴリを送らない", async () => {
    const action = sending();

    renderView(action);
    await fillAll();
    await userEvent.click(screen.getByRole("radio", { name: "全商品" }));
    await send(await openConfirmation());
    await waitFor(() => expect(action).toHaveBeenCalledTimes(1));

    expect(sent(action, 0).get("scopeKind")).toBe("all");
    expect(sent(action, 0).get("scopeCategoryId")).toBeNull();
  });

  it("確認をやめると閉じ、打った値を残して送らない", async () => {
    const action = sending();

    renderView(action);
    await fillAll();
    const dialog = await openConfirmation();

    await userEvent.click(within(dialog).getByRole("button", { name: "やめる" }));

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(codeField()).toHaveValue(FILLED_OWN_VALUES.code);
    expect(dateField("配布開始")).toHaveValue(FILLED_OWN_VALUES.startsAt);
    expect(action).not.toHaveBeenCalled();
  });

  it("確認を開き直すと、直前の失敗を下げる", async () => {
    renderView(sending(failedActionState({ formError: FORM_ERROR, kind: ErrorKind.VALIDATION })));

    const dialog = await fillAndSend();

    await within(dialog).findByText(FORM_ERROR);
    await userEvent.click(within(dialog).getByRole("button", { name: "やめる" }));
    const reopened = await openConfirmation();

    expect(within(reopened).queryByRole("alert")).not.toBeInTheDocument();
  });

  it("確認を開いた状態で a11y 検査を通る", async () => {
    const { baseElement } = renderView();

    await fillAll();
    await openConfirmation();

    expect((await axe(baseElement, AXE_OPTIONS)).violations).toEqual([]);
  });

  // ----- 送信中 -----
  it("送っているあいだは確認を開いたまま、送信の操作を押せなくする", async () => {
    const action = vi.fn<CreateCampaignAction>(
      () =>
        new Promise((resolve) => {
          settlePending = () => resolve(succeededActionState(undefined));
        }),
    );

    renderView(action);
    const dialog = await fillAndSend();

    expect(await within(dialog).findByRole("button", { name: "定義しています…" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    expect(screen.getByRole("alertdialog")).toBe(dialog);
  });

  it("送っているあいだは確認を閉じさせず、欄も変えさせない", async () => {
    const { action } = holding();

    renderView(action);
    const dialog = await fillAndSend();

    expect(within(dialog).getByRole("button", { name: "やめる" })).toBeDisabled();
    await userEvent.keyboard("{Escape}");

    expect(screen.getByRole("alertdialog")).toBe(dialog);
    expect(codeField()).toBeDisabled();
    expect(screen.queryByText(LOCKED_MESSAGE)).not.toBeInTheDocument();
  });

  // ----- 送信中に画面を離れたとき -----
  it("離れた後に欄を名指ししない失敗が届いたら、確認を開き直し、やめると確認を開く操作へ戻す", async () => {
    const { action, answer } = holding();

    renderView(action);
    await fillAndSend();
    act(() => overlayHistoryStore.dismissAll());
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    const opener = screen.getByRole("button", { name: "内容を確認する" });
    expect(opener).toHaveAttribute("aria-disabled", "true");
    await userEvent.click(opener);
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();

    await answer(UNAVAILABLE);

    const dialog = await screen.findByRole("alertdialog");
    const alert = within(dialog).getByRole("alert");

    expect(alert).toHaveTextContent(FORM_ERROR);
    await waitFor(() => expect(alert.parentElement).toHaveFocus());

    await userEvent.click(within(dialog).getByRole("button", { name: "やめる" }));

    await waitFor(() =>
      expect(screen.getByRole("button", { name: "内容を確認する" })).toHaveFocus(),
    );
  });

  it("離れた後に欄の誤りが届いたら、確認を開き直さずに欄へ出す", async () => {
    const { action, answer } = holding();

    renderView(action);
    await fillAndSend();
    act(() => overlayHistoryStore.dismissAll());
    await answer(CONFLICTED);

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(codeField()).toHaveAccessibleDescription(
      expect.stringContaining(CAMPAIGN_CODE_CONFLICT_MESSAGE),
    );
  });

  // ----- 定義できたとき -----
  it("定義できたら一覧へ 1 回だけ移し、移るまで確認を待っている姿で残して、欄も触らせない", async () => {
    renderView(sending(SAVED));

    const dialog = await fillAndSend();

    await waitFor(() =>
      expect(router.replace).toHaveBeenCalledExactlyOnceWith(ADMIN_CAMPAIGN_LIST_PATH),
    );
    expect(screen.getByRole("alertdialog")).toBe(dialog);
    expect(within(dialog).getByRole("button", { name: "定義しています…" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    expect(within(dialog).getByRole("button", { name: "やめる" })).toBeDisabled();
    expect(codeField()).toBeDisabled();
  });

  it("定義できたら、書きかけとして離れる操作を見張らせない", async () => {
    renderView(sending(SAVED));

    await fillAndSend();

    await waitFor(() => expect(router.replace).toHaveBeenCalledOnce());
    await waitFor(() => expect(guard.when).toBe(false));
  });

  it("定義できなければ、一覧へ移さない", async () => {
    renderView(sending(UNAVAILABLE));

    const dialog = await fillAndSend();

    await within(dialog).findByText(FORM_ERROR);

    expect(router.replace).not.toHaveBeenCalled();
  });

  it("StrictMode で、定義できた後に Effect が続けて 2 回動いても、一覧へは 1 回だけ移す", async () => {
    const { action, answer } = holding();
    const pageOf = (mode: "visible" | "hidden") => (
      <StrictMode>
        <Activity mode={mode}>{screenOf(action)}</Activity>
      </StrictMode>
    );
    const { rerender } = render(pageOf("visible"), { wrapper: Tab });

    await fillAndSend();
    act(() => overlayHistoryStore.dismissAll());
    rerender(pageOf("hidden"));
    await answer(SAVED);
    rerender(pageOf("visible"));

    await waitFor(() => expect(router.replace).toHaveBeenCalledOnce());
  });

  it("隠れている間に定義できたら、また見えたときに 1 回だけ一覧へ移す", async () => {
    const { action, answer } = holding();
    const { comeBack, leave } = renderVisitable(action);

    await fillAndSend();
    leave();
    await answer(SAVED);

    expect(router.replace).not.toHaveBeenCalled();

    comeBack();

    await waitFor(() =>
      expect(router.replace).toHaveBeenCalledExactlyOnceWith(ADMIN_CAMPAIGN_LIST_PATH),
    );
  });

  it("定義した後にこの画面へ戻ると、一覧へ移さずに空の欄から始め、次の定義は別の冪等キーで送る", async () => {
    const action = sending(SAVED, SAVED);
    const { comeBack, leave } = renderVisitable(action);

    await fillAndSend();
    await waitFor(() => expect(router.replace).toHaveBeenCalledOnce());
    leave();
    comeBack();

    await waitFor(() => expect(codeField()).toHaveValue(""));
    expect(codeField()).toBeEnabled();
    expect(router.replace).toHaveBeenCalledOnce();

    await fillAndSend();

    await waitFor(() => expect(router.replace).toHaveBeenCalledTimes(2));
    expect(sent(action, 1).get("idempotencyKey")).not.toBe(sent(action, 0).get("idempotencyKey"));
  });

  it("確認が開いている間は、背面では何も伝えず、状態として伝える領域だけを置いたままにする", async () => {
    renderView(sending(UNAVAILABLE));
    const regions = screen.getAllByRole("status");
    expect(regions).toHaveLength(2);

    const dialog = await fillAndSend();
    await within(dialog).findByText(FORM_ERROR);
    expect(screen.getAllByText(FORM_ERROR)).toHaveLength(1);
    for (const region of regions) expect(region).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "やめる" }));

    expect(await screen.findByText(FORM_ERROR)).toBeVisible();
    for (const region of regions) expect(region).toBeInTheDocument();
  });

  // ----- 定義できる前に、ほかの画面へ向かったとき -----
  it("ほかの画面へ向かっている間に定義できたら、行き先を替えず、この画面へ戻ったときに一覧へ移す", async () => {
    const { action, answer } = holding();
    const { comeBack, leave } = renderVisitable(action);

    await fillAndSend();
    window.history.replaceState(null, "", "/admin/users");
    await answer(SAVED);
    await waitFor(() => expect(guard.when).toBe(false));
    leave();

    expect(router.replace).not.toHaveBeenCalled();

    window.history.replaceState(null, "", ADMIN_CAMPAIGN_NEW_PATH);
    comeBack();

    await waitFor(() =>
      expect(router.replace).toHaveBeenCalledExactlyOnceWith(ADMIN_CAMPAIGN_LIST_PATH),
    );
    expect(codeField()).toHaveValue("");
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("ほかの画面へ向かうのをやめて戻る操作をしたら、その場で一覧へ移す", async () => {
    const { action, answer } = holding();

    renderView(action);
    await fillAndSend();
    act(() => overlayHistoryStore.dismissAll());
    window.history.replaceState(null, "", "/admin/users");
    await answer(SAVED);
    await waitFor(() => expect(guard.when).toBe(false));
    expect(router.replace).not.toHaveBeenCalled();

    window.history.replaceState(null, "", ADMIN_CAMPAIGN_NEW_PATH);
    act(() => void window.dispatchEvent(new PopStateEvent("popstate")));

    expect(router.replace).toHaveBeenCalledExactlyOnceWith(ADMIN_CAMPAIGN_LIST_PATH);

    act(() => void window.dispatchEvent(new PopStateEvent("popstate")));

    expect(router.replace).toHaveBeenCalledOnce();
  });

  // ----- 画面を開いた人が替わったとき -----
  it("画面を開いた人が替わったら、フォームを作り直す", async () => {
    const { rerender } = renderView();
    await userEvent.type(codeField(), "WELCOME");
    const before = codeField();

    rerender(screenOf(sending(), { person: "next-person", heldKey: "next-key" }));

    expect(codeField()).not.toBe(before);
    expect(codeField()).toHaveValue("");
    expect(guard.when).toBe(false);
  });

  it("見えている間に中身を手放したら、一覧へ移さず、空の欄から始める", async () => {
    const { action, answer } = holding();
    const pageOf = (pair: string) => (
      <HeldPortsFixture pair={pair}>{screenOf(action)}</HeldPortsFixture>
    );
    const { rerender } = render(pageOf("pair"));

    await fillAndSend();
    window.history.replaceState(null, "", "/admin/users");
    await answer(SAVED);
    await waitFor(() => expect(guard.when).toBe(false));
    rerender(pageOf("next-pair"));
    await waitFor(() => expect(codeField()).toHaveValue(""));
    window.history.replaceState(null, "", ADMIN_CAMPAIGN_NEW_PATH);
    act(() => void window.dispatchEvent(new PopStateEvent("popstate")));

    expect(router.replace).not.toHaveBeenCalled();
    expect(codeField()).toBeEnabled();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  // ----- 確認を開いたまま離れて戻ったとき -----
  it("結果が分からないまま戻ると、内容を戻してから確認を開き、理由を出して、押すまで送らない", async () => {
    const { action, answer } = holding();
    const { comeBack, leave } = renderVisitable(action);

    await fillAndSend();
    leave();
    await answer(UNAVAILABLE);
    comeBack();

    const dialog = await screen.findByRole("alertdialog");
    const alert = within(dialog).getByRole("alert");

    expect(alert).toHaveTextContent("結果を確認できませんでした");
    expect(alert).toHaveTextContent(RESTORED_MESSAGE);
    expect(screen.getAllByText(RESTORED_MESSAGE)).toHaveLength(1);
    expect(detailOf(dialog, "キャンペーンコード")).toBe("WELCOME-2026");
    expect(codeField()).toBeDisabled();
    expect(action).toHaveBeenCalledOnce();

    await send(dialog);
    await waitFor(() => expect(action).toHaveBeenCalledTimes(2));

    expect([...sent(action, 1).entries()]).toEqual([...sent(action, 0).entries()]);
  });

  it("答えが届く前に戻り、その後に定義できても、確認を開かずに 1 回だけ一覧へ移す", async () => {
    const { action, answer } = holding();
    const { comeBack, leave } = renderVisitable(action);

    await fillAndSend();
    leave();
    comeBack();
    expect(router.replace).not.toHaveBeenCalled();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    await answer(SAVED);

    await waitFor(() =>
      expect(router.replace).toHaveBeenCalledExactlyOnceWith(ADMIN_CAMPAIGN_LIST_PATH),
    );
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("断られたと出た直後に離れても、戻ると確認を開いて理由を出す", async () => {
    const { comeBack, leave } = renderVisitable(
      sending(failedActionState({ formError: FORM_ERROR, kind: ErrorKind.VALIDATION })),
    );

    await within(await fillAndSend()).findByText(FORM_ERROR);
    leave();
    comeBack();

    expect(within(await screen.findByRole("alertdialog")).getByRole("alert")).toHaveTextContent(
      FORM_ERROR,
    );
  });

  it("戻って確かめられなければ確認を開かず、もう一度確かめると確認を開き、focus を理由へ移す", async () => {
    const { action, answer } = holding();
    const { comeBack, leave } = renderVisitable(action, TabWithheldOnce);

    await fillAndSend();
    leave();
    await answer(UNAVAILABLE);
    comeBack();

    const recheck = await screen.findByRole("button", { name: "もう一度確かめる" });
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    await userEvent.click(recheck);

    const alert = within(await screen.findByRole("alertdialog")).getByRole("alert");
    expect(alert).toHaveTextContent(RESTORED_MESSAGE);
    await waitFor(() => expect(alert.parentElement).toHaveFocus());
  });

  // ----- 送っている途中で中身が隠れたとき -----
  it("中身が隠れている間に定義できたら、また見えたときに 1 回だけ一覧へ移す", async () => {
    const { action, answer } = holding();
    const { conceal, reveal } = renderConcealable(action);

    await fillAndSend();
    conceal();
    await answer(SAVED);
    expect(router.replace).not.toHaveBeenCalled();

    reveal();

    await waitFor(() =>
      expect(router.replace).toHaveBeenCalledExactlyOnceWith(ADMIN_CAMPAIGN_LIST_PATH),
    );
  });

  it("中身が隠れている間に結果が分からなくなったら、内容を戻してから確認を開き、理由を出す", async () => {
    const { action, answer } = holding();
    const { conceal, reveal } = renderConcealable(action);

    await fillAndSend();
    conceal();
    await answer(UNAVAILABLE);
    reveal();

    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByRole("alert")).toHaveTextContent(RESTORED_MESSAGE);
    expect(detailOf(dialog, "キャンペーンコード")).toBe("WELCOME-2026");
    expect(action).toHaveBeenCalledOnce();
  });

  // ----- 欄の誤りで差し戻されたとき -----
  it("コードが既に使われていたら確認を閉じ、コードの欄に重複の文言を出す", async () => {
    renderView(sending(CONFLICTED));

    await fillAndSend();

    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(codeField()).toHaveAccessibleDescription(
      expect.stringContaining(CAMPAIGN_CODE_CONFLICT_MESSAGE),
    );
  });

  it("コードの重複のあとは欄を止めず、打ち直したコードを別の冪等キーで送る", async () => {
    const action = sending(CONFLICTED);

    renderView(action);
    await fillAndSend();
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());

    expect(screen.queryByText(LOCKED_MESSAGE)).not.toBeInTheDocument();
    expect(codeField()).toBeEnabled();

    await userEvent.clear(codeField());
    await userEvent.type(codeField(), "welcome-2027");
    await send(await openConfirmation());
    await waitFor(() => expect(action).toHaveBeenCalledTimes(2));

    expect(sent(action, 1).get("code")).toBe("WELCOME-2027");
    expect(sent(action, 1).get("idempotencyKey")).not.toBe(sent(action, 0).get("idempotencyKey"));
  });

  it("接続先が名指しした欄に返った文言を出し、確認を閉じる", async () => {
    renderView(
      sending(
        failedActionState({
          formError: null,
          fieldErrors: { couponExpiresAt: [EXPIRY_REJECTED] },
          kind: ErrorKind.VALIDATION,
        }),
      ),
    );

    await fillAndSend();

    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(dateField("クーポンの有効期限")).toHaveAccessibleDescription(
      expect.stringContaining(EXPIRY_REJECTED),
    );
  });

  it("返った文言は、その欄を打ち直すと下げる", async () => {
    renderView(
      sending(
        failedActionState({
          formError: null,
          fieldErrors: { couponExpiresAt: [EXPIRY_REJECTED] },
          kind: ErrorKind.VALIDATION,
        }),
      ),
    );

    await fillAndSend();
    await screen.findByText(EXPIRY_REJECTED);
    setDateTime("クーポンの有効期限", "2027-01-31T23:59");

    expect(screen.queryByText(EXPIRY_REJECTED)).not.toBeInTheDocument();
  });

  it.each([
    {
      field: "値引き率",
      change: () => userEvent.type(screen.getByRole("textbox", { name: "値引き率（%）" }), "0"),
    },
    {
      field: "対象のカテゴリ",
      change: () =>
        userEvent.selectOptions(screen.getByRole("combobox", { name: "カテゴリ" }), "雑貨"),
    },
  ])("返った文言は、$field を直しても下げる", async ({ change }) => {
    renderView(
      sending(
        failedActionState({
          formError: null,
          fieldErrors: { couponExpiresAt: [EXPIRY_REJECTED] },
          kind: ErrorKind.VALIDATION,
        }),
      ),
    );

    await fillAndSend();
    await screen.findByText(EXPIRY_REJECTED);
    await change();

    expect(screen.queryByText(EXPIRY_REJECTED)).not.toBeInTheDocument();
  });

  it("同じ内容で送り直して同じ拒否が返れば、下げた文言をまた出す", async () => {
    const rejected = () =>
      failedActionState<never, "couponExpiresAt">({
        formError: null,
        fieldErrors: { couponExpiresAt: [EXPIRY_REJECTED] },
        kind: ErrorKind.VALIDATION,
      });

    renderView(sending(rejected(), rejected()));
    await fillAndSend();
    await screen.findByText(EXPIRY_REJECTED);

    const reopened = await openConfirmation();

    expect(screen.queryByText(EXPIRY_REJECTED)).not.toBeInTheDocument();

    await send(reopened);

    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(dateField("クーポンの有効期限")).toHaveAccessibleDescription(
      expect.stringContaining(EXPIRY_REJECTED),
    );
  });

  // ----- 全体の文言だけが返ったとき -----
  it("欄を名指ししない拒否では確認を開いたまま、全体の文言を確認の中にだけ出す", async () => {
    renderView(sending(failedActionState({ formError: FORM_ERROR, kind: ErrorKind.VALIDATION })));

    const dialog = await fillAndSend();
    const alert = await within(dialog).findByRole("alert");

    expect(alert).toHaveTextContent("定義できませんでした");
    expect(alert).toHaveTextContent(FORM_ERROR);
    expect(screen.getByRole("alertdialog")).toBe(dialog);
    expect(screen.getAllByText(FORM_ERROR)).toHaveLength(1);
  });

  it("全体の文言も欄の誤りも無い失敗では、確認を開いたまま報せを出さない", async () => {
    const action = vi.fn<CreateCampaignAction>(
      () =>
        new Promise((resolve) => {
          settlePending = () =>
            resolve(failedActionState({ formError: null, kind: ErrorKind.VALIDATION }));
        }),
    );

    renderView(action);
    const dialog = await fillAndSend();

    expect(await within(dialog).findByRole("button", { name: "定義しています…" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );

    await act(async () => settlePending?.());

    expect(await within(dialog).findByRole("button", { name: "定義する" })).not.toHaveAttribute(
      "aria-disabled",
    );

    expect(within(dialog).queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByRole("alertdialog")).toBe(dialog);
  });

  it("全体の文言と欄の誤りが両方返れば確認を閉じ、全体の文言は出さない", async () => {
    renderView(
      sending(
        failedActionState({
          formError: FORM_ERROR,
          fieldErrors: { couponExpiresAt: [EXPIRY_REJECTED] },
          kind: ErrorKind.VALIDATION,
        }),
      ),
    );

    await fillAndSend();

    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(screen.getByText(EXPIRY_REJECTED)).toBeInTheDocument();
    expect(screen.queryByText(FORM_ERROR)).not.toBeInTheDocument();
  });

  // ----- 結果が定まらない失敗のあと -----
  it("結果が定まらない失敗のあとは止めた理由を出し、欄を止めて、確認へ進む操作だけを残す", async () => {
    renderView(sending(UNAVAILABLE));

    const dialog = await fillAndSend({ usableFrom: "2026-10-15T09:00" });

    await within(dialog).findByText(FORM_ERROR);
    await userEvent.click(within(dialog).getByRole("button", { name: "やめる" }));

    expect(screen.getByText(LOCKED_MESSAGE)).toBeInTheDocument();
    expect(codeField()).toBeDisabled();
    expect(dateField("配布開始")).toBeDisabled();
    expect(screen.getByRole("radio", { name: "定率" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "利用開始を空欄に戻す" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "内容を確認する" })).toBeEnabled();
  });

  it("止めたあとも確認を開け、1 回目と同じ冪等キーと同じ値で送り直す", async () => {
    const action = sending(UNAVAILABLE);

    renderView(action);
    const dialog = await fillAndSend();

    await within(dialog).findByText(FORM_ERROR);
    await userEvent.click(within(dialog).getByRole("button", { name: "やめる" }));
    await userEvent.type(codeField(), "X");
    await send(await openConfirmation());
    await waitFor(() => expect(action).toHaveBeenCalledTimes(2));

    expect(sent(action, 1).get("idempotencyKey")).toBe(sent(action, 0).get("idempotencyKey"));
    expect([...sent(action, 1).entries()]).toEqual([...sent(action, 0).entries()]);
  });

  it("結果が定まらない失敗のあとの送り直しが 409 なら、確認の中にどちらとも読める文言を出し、欄を止めたまま同じ冪等キーで送り直す", async () => {
    const action = sending(UNAVAILABLE, CONFLICTED);

    renderView(action);
    const dialog = await fillAndSend();

    await within(dialog).findByText(FORM_ERROR);
    await send(dialog);
    await within(dialog).findByText(
      /前回の定義がまだ処理中か、このキャンペーンコードが既に使われています/,
    );

    expect(within(dialog).getByRole("alert")).toHaveTextContent("結果を確認できませんでした");
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
    expect(codeField()).not.toHaveAccessibleDescription(
      expect.stringContaining(CAMPAIGN_CODE_CONFLICT_MESSAGE),
    );
    expect(screen.getByText(LOCKED_MESSAGE)).toBeInTheDocument();
    expect(codeField()).toBeDisabled();

    await send(screen.getByRole("alertdialog"));
    await waitFor(() => expect(action).toHaveBeenCalledTimes(3));

    expect(sent(action, 2).get("idempotencyKey")).toBe(sent(action, 0).get("idempotencyKey"));
  });

  it("結果が定まらない失敗のあとの送り直しが権限の不足で断られたら、定義できなかったとは言わず、欄を止めたまま同じ冪等キーで送り直す", async () => {
    const action = sending(
      UNAVAILABLE,
      failedActionState({ formError: "権限がありません。", kind: ErrorKind.PERMISSION_DENIED }),
    );

    renderView(action);
    const dialog = await fillAndSend();

    await within(dialog).findByText(FORM_ERROR);
    await send(dialog);
    await within(dialog).findByText("権限がありません。");

    expect(within(dialog).getByRole("alert")).toHaveTextContent("結果を確認できませんでした");
    expect(codeField()).toBeDisabled();

    await send(screen.getByRole("alertdialog"));
    await waitFor(() => expect(action).toHaveBeenCalledTimes(3));

    expect(sent(action, 2).get("idempotencyKey")).toBe(sent(action, 0).get("idempotencyKey"));
  });

  it("結果が定まらない失敗のあとの送り直しに欄を名指しした拒否が返れば、確認を閉じて欄に誤りを出し、欄の止めを解き、次は別の冪等キーで送る", async () => {
    const action = sending(
      UNAVAILABLE,
      failedActionState<never, "couponExpiresAt">({
        formError: null,
        fieldErrors: { couponExpiresAt: [EXPIRY_REJECTED] },
        kind: ErrorKind.VALIDATION,
      }),
    );

    renderView(action);
    const dialog = await fillAndSend();

    await within(dialog).findByText(FORM_ERROR);
    await send(dialog);

    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(dateField("クーポンの有効期限")).toHaveAccessibleDescription(
      expect.stringContaining(EXPIRY_REJECTED),
    );
    expect(screen.queryByText(LOCKED_MESSAGE)).not.toBeInTheDocument();
    expect(codeField()).toBeEnabled();

    await send(await openConfirmation());
    await waitFor(() => expect(action).toHaveBeenCalledTimes(3));

    expect(sent(action, 2).get("idempotencyKey")).not.toBe(sent(action, 0).get("idempotencyKey"));
  });

  it("送り直しが欄の拒否で定まったあとの送信が 409 なら、確認を閉じてコードの欄に重複の文言を出し、欄を止めない", async () => {
    const action = sending(
      UNAVAILABLE,
      failedActionState<never, "couponExpiresAt">({
        formError: null,
        fieldErrors: { couponExpiresAt: [EXPIRY_REJECTED] },
        kind: ErrorKind.VALIDATION,
      }),
      CONFLICTED,
    );

    renderView(action);
    const dialog = await fillAndSend();

    await within(dialog).findByText(FORM_ERROR);
    await send(dialog);
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    await send(await openConfirmation());

    await waitFor(() =>
      expect(codeField()).toHaveAccessibleDescription(
        expect.stringContaining(CAMPAIGN_CODE_CONFLICT_MESSAGE),
      ),
    );
    expect(action).toHaveBeenCalledTimes(3);
    expect(sent(action, 2).get("idempotencyKey")).not.toBe(sent(action, 0).get("idempotencyKey"));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(screen.queryByText(LOCKED_MESSAGE)).not.toBeInTheDocument();
    expect(codeField()).toBeEnabled();
  });

  it.each([
    ErrorKind.TOO_MANY_REQUESTS,
    ErrorKind.CANCELED,
    ErrorKind.UNAVAILABLE,
    ErrorKind.INTERNAL,
  ])("分類が %s の失敗は結果が定まらないため、欄を止める", async (kind) => {
    renderView(sending(failedActionState({ formError: FORM_ERROR, kind })));

    const dialog = await fillAndSend();

    await within(dialog).findByText(FORM_ERROR);

    expect(screen.getByText(LOCKED_MESSAGE)).toBeInTheDocument();
    expect(codeField()).toBeDisabled();
  });

  it.each([ErrorKind.VALIDATION, ErrorKind.CONFLICT, ErrorKind.INVALID_ARGUMENT])(
    "分類が %s の失敗は結果が定まっているため、欄を止めない",
    async (kind) => {
      renderView(sending(failedActionState({ formError: FORM_ERROR, kind })));

      const dialog = await fillAndSend();

      await within(dialog).findByText(FORM_ERROR);

      expect(screen.queryByText(LOCKED_MESSAGE)).not.toBeInTheDocument();
      expect(codeField()).toBeEnabled();
    },
  );

  it("分類を持たない失敗は送る前に止めたものとして、欄を止めない", async () => {
    renderView(sending(failedActionState({ formError: FORM_ERROR })));

    const dialog = await fillAndSend();

    await within(dialog).findByText(FORM_ERROR);

    expect(screen.queryByText(LOCKED_MESSAGE)).not.toBeInTheDocument();
    expect(codeField()).toBeEnabled();
  });

  it("送る前に止まった送信のあとは、打ち直した内容を別の送信として送る", async () => {
    const action = sending(failedActionState({ formError: FORM_ERROR }));

    renderView(action);
    const dialog = await fillAndSend();

    await within(dialog).findByText(FORM_ERROR);
    await userEvent.click(within(dialog).getByRole("button", { name: "やめる" }));
    await userEvent.clear(codeField());
    await userEvent.type(codeField(), "welcome-2027");
    await send(await openConfirmation());
    await waitFor(() => expect(action).toHaveBeenCalledTimes(2));

    expect(sent(action, 1).get("code")).toBe("WELCOME-2027");
    expect(sent(action, 1).get("idempotencyKey")).toBeTruthy();
    expect(sent(action, 1).get("idempotencyKey")).not.toBe(sent(action, 0).get("idempotencyKey"));
  });

  it("結果が定まらない失敗の送り直しが送る前に止まっても、欄を止めたまま同じ冪等キーと同じ値で送り直す", async () => {
    const action = sending(UNAVAILABLE, failedActionState({ formError: "送れませんでした。" }));

    renderView(action);
    const dialog = await fillAndSend();

    await within(dialog).findByText(FORM_ERROR);
    await send(dialog);
    await within(dialog).findByText("送れませんでした。");

    expect(within(dialog).getByRole("alert")).toHaveTextContent("結果を確認できませんでした");
    expect(codeField()).toBeDisabled();

    await send(screen.getByRole("alertdialog"));
    await waitFor(() => expect(action).toHaveBeenCalledTimes(3));

    expect([...sent(action, 2).entries()]).toEqual([...sent(action, 0).entries()]);
  });

  it("欄を止めた状態で a11y 検査を通る", async () => {
    const { container } = renderView(sending(UNAVAILABLE));

    const dialog = await fillAndSend();

    await within(dialog).findByText(FORM_ERROR);
    await userEvent.click(within(dialog).getByRole("button", { name: "やめる" }));

    expect((await axe(container, AXE_OPTIONS)).violations).toEqual([]);
  });

  // ----- 開き直したとき -----
  it("画面を開き直すと、前の画面と別の冪等キーで送る", async () => {
    const action = sending();
    const first = renderView(action);

    await fillAndSend();
    await waitFor(() => expect(action).toHaveBeenCalledTimes(1));
    first.unmount();

    renderView(action);
    await fillAndSend();
    await waitFor(() => expect(action).toHaveBeenCalledTimes(2));

    expect(sent(action, 1).get("idempotencyKey")).not.toBe(sent(action, 0).get("idempotencyKey"));
  });

  it("結果の分からない送信が残っていれば、送った値を欄へ戻して止め、前と同じ冪等キーと内容で送らせる", async () => {
    const action = sending();
    renderView(action, tabWithEarlier(openedHeld(EARLIER)));

    await waitFor(() => expect(codeField()).toHaveValue("WELCOME-2026"));
    expect(codeField()).toBeDisabled();
    expect(codeField().closest("form")).toHaveAttribute("autocomplete", "off");
    expect(dateField("配布開始")).toHaveValue("2026-10-01T00:00");
    expect(dateField("配布終了")).toHaveValue("2026-11-30T23:59");
    expect(dateField("クーポンの有効期限")).toHaveValue("2026-12-31T23:59");
    expect(dateField("クーポンの利用開始")).toHaveValue("2026-11-01T00:00");
    expect(countField("総枚数の上限")).toHaveValue(1000);
    expect(countField("1 人あたりの上限")).toHaveValue(2);
    expect(screen.getByRole("textbox", { name: "最低購入額（ドル）" })).toHaveValue("50");
    expect(screen.getByRole("radio", { name: "定率" })).toBeChecked();
    expect(screen.getByRole("textbox", { name: "値引き率（%）" })).toHaveValue("15");
    expect(screen.getByRole("textbox", { name: "上限額（ドル）" })).toHaveValue("20");
    expect(screen.getByText("結果を確認できませんでした")).toBeVisible();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(screen.getByText(LOCKED_MESSAGE)).toBeVisible();
    expect(action).not.toHaveBeenCalled();

    const dialog = await openConfirmation();
    expect(detailOf(dialog, "値引きの対象")).toBe("特定のカテゴリ：家電");
    await send(dialog);
    await waitFor(() => expect(router.replace).toHaveBeenCalledOnce());

    expect([...sent(action, 0).entries()]).toEqual(expect.arrayContaining([...EARLIER]));
    expect(sent(action, 0).get("idempotencyKey")).toBe("00000000-0000-4000-8000-000000000001");
  });

  it("戻した内容は、画面が隠れると手放し、ブラウザーの復元も止めたままにする", async () => {
    const { leave } = renderVisitable(sending(), tabWithEarlier(openedHeld(EARLIER)));
    await waitFor(() => expect(codeField()).toHaveValue("WELCOME-2026"));

    leave();

    await waitFor(() => expect(codeField()).toHaveValue(""));
    expect(codeField().closest("form")).toHaveAttribute("autocomplete", "off");
  });

  it("前の送信を確かめているあいだは、欄も確認へ進む操作も止める", async () => {
    renderView(sending(), tabWithEarlier("never"));

    expect(await screen.findByText("前の送信を確かめています…")).toBeVisible();
    expect(codeField()).toBeDisabled();
    expect(screen.getByRole("button", { name: "内容を確認する" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
  });

  it("前の送信を確かめられなければ、欄も確認へ進む操作も止め、もう一度確かめさせる", async () => {
    renderView(sending(), tabWithEarlier({ kind: "withheld" }));

    expect(await screen.findByRole("button", { name: "もう一度確かめる" })).toBeVisible();
    expect(codeField()).toBeDisabled();
    expect(screen.getByRole("button", { name: "内容を確認する" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
  });

  it("控えを置けなければ、送らずに確認を閉じ、確かめ直すと、打った値を残したまま直せるようにする", async () => {
    const action = sending();
    renderView(action, FullTab);

    await fillAndSend();
    const recheck = await screen.findByRole("button", { name: "もう一度確かめる" });

    expect(action).not.toHaveBeenCalled();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(screen.getByText("定義できませんでした")).toBeVisible();
    expect(codeField()).toBeDisabled();

    await userEvent.click(recheck);

    await waitFor(() => expect(codeField()).toBeEnabled());
    expect(screen.getByRole("form", { name: "キャンペーンの定義" })).toHaveFocus();
    expect(codeField()).toHaveValue(FILLED_OWN_VALUES.code);
  });
});
