// @vitest-environment jsdom

import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { axe } from "vitest-axe";

import {
  type HeldFixture,
  HeldPortsFixture,
  openedHeld,
  openSent,
} from "@/components/held-ports.fixture";
import { ErrorKind } from "@/errors/error-kind";
import { failedActionState, succeededActionState } from "@/model/action-state";
import type { HeldSeat } from "@/model/held-submission/held-form";
import type { HeldContent } from "@/model/held-submission/held-value";
import { IDEMPOTENCY_KEY_FIELD } from "@/model/idempotency-key";
import { toSafeReturnUrl } from "@/model/return-url";
import { VIEWER_FIELD } from "@/model/viewer";

const { fetchAddresses, registerAction } = vi.hoisted(() => ({
  fetchAddresses: vi.fn(),
  registerAction: Object.assign(vi.fn(), {
    bind() {
      return this;
    },
    $$FORM_ACTION: () => ({
      action: "",
      data: null,
      encType: "multipart/form-data",
      method: "POST",
      name: "action",
    }),
  }),
}));

vi.mock("@/adapters/client/api/addresses", () => ({ fetchAddresses }));
vi.mock("../actions", () => ({ registerAction }));

import { ADDRESS_LOOKUP, PREFECTURES, PROFILE } from "../account.fixture";
import type { ProfileFormState } from "../form-state";
import { RETURN_URL_FIELD } from "./form-names";
import { OnboardingView } from "./view";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const LOCKED_MESSAGE =
  "前回の登録の結果が分かるまで、内容は変えられません。同じ内容でもう一度登録してください。";

const PERSON = "p".repeat(22);
const SEAT: HeldSeat = { person: PERSON, heldKey: `held-submission:${PERSON}:register` };
const EARLIER: HeldContent = [
  ["lastName", "山田"],
  ["firstName", "太郎"],
  ["email", "taro.yamada@example.com"],
  ["phone", "09012345678"],
  ["postalCode", "150-0001"],
  ["prefecture", "東京都"],
  ["city", "渋谷区"],
  ["street", "神宮前 1-2-3"],
  ["building", "パークサイドレジデンス 1201"],
];

/** 控えを持たないタブで描く。 */
function Tab({ children }: { readonly children: ReactNode }) {
  return <HeldPortsFixture>{children}</HeldPortsFixture>;
}

/** 前の登録が残ったタブで描くための包み。 */
function tabWithEarlier(opening: HeldFixture["opening"]) {
  return ({ children }: { readonly children: ReactNode }) => (
    <HeldPortsFixture earlier={{ heldKey: SEAT.heldKey, opening }}>{children}</HeldPortsFixture>
  );
}

/** 控えを置けないタブで描く。 */
function FullTab({ children }: { readonly children: ReactNode }) {
  return <HeldPortsFixture isStorageFull>{children}</HeldPortsFixture>;
}

const VIEW = (
  <OnboardingView
    attempt="test-attempt"
    prefectures={PREFECTURES}
    returnUrl={toSafeReturnUrl("/mypage")}
    seat={SEAT}
  />
);

function renderView(wrapper: typeof Tab = Tab) {
  return render(VIEW, { wrapper });
}

/** `index` 番目に送った内容。 */
function sentAt(index: number): FormData {
  const formData: unknown = registerAction.mock.calls[index]?.[0];
  if (!(formData instanceof FormData)) throw new Error(`${index} 番目の送信がありません。`);

  return openSent(formData, [RETURN_URL_FIELD, "attempt", VIEWER_FIELD]);
}

/** 確認の段が読み返す値。 */
function shownValues(): (string | null)[] {
  return screen.getAllByRole("definition").map(({ textContent }) => textContent);
}

type User = ReturnType<typeof userEvent.setup>;

/** 基本情報の段を埋める。 */
async function fillBasics(user: User): Promise<void> {
  await user.type(screen.getByLabelText("名字"), PROFILE.lastName);
  await user.type(screen.getByLabelText("名前"), PROFILE.firstName);
  await user.type(screen.getByLabelText("メールアドレス"), PROFILE.email);
  await user.type(screen.getByLabelText("電話番号"), PROFILE.phone);
}

/**
 * 住所の段を埋める。
 *
 * @remarks
 * 郵便番号から focus が外れた時点で補完が走り、都道府県と市区町村には値が入ります。**利用者が
 * 実際に打つのと同じ順で触るため、補完が埋めた欄はいったん空にしてから入れ直します。** 追記に
 * すると、補完の結果と入力が二重になります。
 */
async function fillAddress(user: User): Promise<void> {
  await user.type(screen.getByLabelText("郵便番号"), PROFILE.postalCode);
  await user.selectOptions(screen.getByLabelText("都道府県"), PROFILE.prefecture);

  const city = screen.getByLabelText("市区町村");

  await user.clear(city);
  await user.type(city, PROFILE.city);
  await user.type(screen.getByLabelText("丁目・番地"), PROFILE.street);
}

/** 段を進める。押せるようになるまで待ってから押す。 */
async function goNext(user: User, name: string): Promise<void> {
  const next = await screen.findByRole("button", { name });

  await waitFor(() => expect(next).toBeEnabled());
  await user.click(next);
}

/** 確認の段まで進める。 */
async function goToConfirm(user: User): Promise<void> {
  await fillBasics(user);
  await goNext(user, "次へ");
  await fillAddress(user);
  await goNext(user, "確認へ進む");
}

beforeEach(() => {
  fetchAddresses.mockReset().mockResolvedValue(ADDRESS_LOOKUP);
  registerAction.mockReset().mockResolvedValue(succeededActionState(undefined));
});

describe("OnboardingView", () => {
  it("サーバーが描いた HTML では、form の送信先をページごとの POST にしない", () => {
    const markup = renderToString(<Tab>{VIEW}</Tab>);

    expect(markup).toContain("<form");
    expect(markup).not.toContain('method="POST"');
  });

  it("開いた直後は最初の段だけを見せる", () => {
    renderView();

    expect(screen.getByLabelText("名字")).toBeVisible();
    expect(screen.queryByLabelText("郵便番号")).not.toBeInTheDocument();
  });

  it("段を埋めると次へ進める", async () => {
    const user = userEvent.setup();

    renderView();
    await fillBasics(user);
    await goNext(user, "次へ");

    expect(await screen.findByLabelText("郵便番号")).toBeVisible();
  });

  it("最後の段では、進む操作が送信の操作に替わる", async () => {
    const user = userEvent.setup();

    renderView();
    await goToConfirm(user);

    expect(await screen.findByRole("button", { name: "登録する" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "確認へ進む" })).not.toBeInTheDocument();
  });

  it("見えていない段の入力も含めて 1 度で送る", async () => {
    const user = userEvent.setup();

    renderView();
    await goToConfirm(user);
    await user.click(await screen.findByRole("button", { name: "登録する" }));

    await waitFor(() => expect(registerAction).toHaveBeenCalledOnce());

    const formData = sentAt(0);

    expect(formData.get("lastName")).toBe(PROFILE.lastName);
    expect(formData.get("city")).toBe(PROFILE.city);
  });

  it("登録の試行、冪等キー、戻り先、画面を開いた人の値を送信に載せる", async () => {
    const user = userEvent.setup();

    renderView();
    await goToConfirm(user);
    await user.click(await screen.findByRole("button", { name: "登録する" }));

    await waitFor(() => expect(registerAction).toHaveBeenCalledOnce());

    const formData = sentAt(0);

    expect(formData.get(IDEMPOTENCY_KEY_FIELD)).toMatch(UUID);
    expect(formData.get(RETURN_URL_FIELD)).toBe("/mypage");
    expect(formData.get("attempt")).toBe("test-attempt");
    expect(formData.get(VIEWER_FIELD)).toBe(PERSON);
  });

  it("競合後に入力の修正を選んだら、別の鍵で送る", async () => {
    const user = userEvent.setup();

    registerAction.mockResolvedValueOnce(
      failedActionState({
        formError: "すでに登録が済んでいます。",
        kind: ErrorKind.CONFLICT,
      }),
    );
    renderView();
    await goToConfirm(user);
    await user.click(await screen.findByRole("button", { name: "登録する" }));
    await screen.findByText("すでに登録が済んでいます。");
    await user.click(screen.getByRole("button", { name: "入力を修正してやり直す" }));
    await user.click(await screen.findByRole("button", { name: "登録する" }));

    await waitFor(() => expect(registerAction).toHaveBeenCalledTimes(2));

    const first = sentAt(0);
    const second = sentAt(1);

    expect(second.get(IDEMPOTENCY_KEY_FIELD)).toMatch(UUID);
    expect(second.get(IDEMPOTENCY_KEY_FIELD)).not.toBe(first.get(IDEMPOTENCY_KEY_FIELD));
  });

  it("結果が定まらない失敗のあとは、段を動けなくして同じ鍵で送り直させる", async () => {
    const user = userEvent.setup();

    registerAction.mockResolvedValueOnce(
      failedActionState({
        formError: "しばらくしてからお試しください。",
        kind: ErrorKind.UNAVAILABLE,
      }),
    );
    renderView();
    await goToConfirm(user);
    await user.click(await screen.findByRole("button", { name: "登録する" }));

    expect(
      await screen.findByText(
        "前回の登録の結果が分かるまで、内容は変えられません。同じ内容でもう一度登録してください。",
      ),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "戻る" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "基本情報" })).toBeDisabled();

    await user.click(await screen.findByRole("button", { name: "登録する" }));

    await waitFor(() => expect(registerAction).toHaveBeenCalledTimes(2));

    const first = sentAt(0);
    const second = sentAt(1);

    expect(first.get(IDEMPOTENCY_KEY_FIELD)).toMatch(UUID);
    expect(second.get(IDEMPOTENCY_KEY_FIELD)).toBe(first.get(IDEMPOTENCY_KEY_FIELD));
  });

  it("結果が定まらない失敗の送り直しが権限の不足で断られたら、段を止めたまま、直してやり直すことも選べる", async () => {
    const user = userEvent.setup();

    registerAction
      .mockResolvedValueOnce(
        failedActionState({ formError: "現在利用できません。", kind: ErrorKind.UNAVAILABLE }),
      )
      .mockResolvedValueOnce(
        failedActionState({ formError: "権限がありません。", kind: ErrorKind.PERMISSION_DENIED }),
      );
    renderView();
    await goToConfirm(user);
    await user.click(await screen.findByRole("button", { name: "登録する" }));
    await screen.findByText("現在利用できません。");
    expect(
      screen.queryByRole("button", { name: "入力を修正してやり直す" }),
    ).not.toBeInTheDocument();
    await user.click(await screen.findByRole("button", { name: "登録する" }));
    await screen.findByText("権限がありません。");

    expect(screen.getByText(LOCKED_MESSAGE)).toBeVisible();
    expect(screen.getByText("結果を確認できませんでした")).toBeVisible();
    expect(screen.queryByText("登録できませんでした")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "戻る" })).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "入力を修正してやり直す" }));

    const submit = await screen.findByRole("button", { name: "登録する" });
    expect(screen.getByRole("form", { name: "会員登録" })).toHaveFocus();
    expect(screen.queryByText(LOCKED_MESSAGE)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "戻る" })).toBeEnabled();

    await user.click(submit);
    await waitFor(() => expect(registerAction).toHaveBeenCalledTimes(3));

    const [first, second, third] = registerAction.mock.calls.map(([sent]) =>
      sent.get(IDEMPOTENCY_KEY_FIELD),
    );

    expect(second).toBe(first);
    expect(third).toMatch(UUID);
    expect(third).not.toBe(first);
  });

  it("登録の応答を待つあいだは、段を動けなくする", async () => {
    const user = userEvent.setup();
    const { promise, resolve } = Promise.withResolvers<ProfileFormState>();
    onTestFinished(() => resolve(failedActionState()));

    registerAction.mockReturnValueOnce(promise);
    renderView();
    await goToConfirm(user);
    await user.click(await screen.findByRole("button", { name: "登録する" }));

    expect(screen.getByRole("button", { name: "戻る" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "基本情報" })).toBeDisabled();

    await act(async () =>
      resolve(failedActionState({ formError: "拒まれました。", kind: ErrorKind.VALIDATION })),
    );

    expect(screen.getByRole("button", { name: "戻る" })).toBeEnabled();
  });

  it("競合の後に送り直した応答を待つあいだは、入力を修正してやり直せない", async () => {
    const user = userEvent.setup();
    const { promise, resolve } = Promise.withResolvers<ProfileFormState>();
    onTestFinished(() => resolve(failedActionState()));
    const conflicted: ProfileFormState = failedActionState({
      formError: "すでに登録が済んでいます。",
      kind: ErrorKind.CONFLICT,
    });

    registerAction.mockResolvedValueOnce(conflicted).mockReturnValueOnce(promise);
    renderView();
    await goToConfirm(user);
    await user.click(await screen.findByRole("button", { name: "登録する" }));
    await screen.findByText("すでに登録が済んでいます。");
    await user.click(await screen.findByRole("button", { name: "登録する" }));

    expect(screen.getByRole("button", { name: "入力を修正してやり直す" })).toBeDisabled();

    await act(async () => resolve(conflicted));

    expect(screen.getByRole("button", { name: "入力を修正してやり直す" })).toBeEnabled();
  });

  it("送る前に止まった登録のあとは、戻って直した内容を別の送信として送る", async () => {
    const user = userEvent.setup();

    registerAction.mockResolvedValueOnce(failedActionState({ formError: "送れませんでした。" }));
    renderView();
    await goToConfirm(user);
    await user.click(await screen.findByRole("button", { name: "登録する" }));
    await screen.findByText("送れませんでした。");
    await user.click(screen.getByRole("button", { name: "戻る" }));
    await user.type(screen.getByLabelText("丁目・番地"), "101");
    await goNext(user, "確認へ進む");
    await user.click(await screen.findByRole("button", { name: "登録する" }));
    await waitFor(() => expect(registerAction).toHaveBeenCalledTimes(2));

    expect(sentAt(1).get(IDEMPOTENCY_KEY_FIELD)).toMatch(UUID);
    expect(sentAt(1).get(IDEMPOTENCY_KEY_FIELD)).not.toBe(sentAt(0).get(IDEMPOTENCY_KEY_FIELD));
    expect(sentAt(1).get("street")).toBe(`${PROFILE.street}101`);
  });

  it("結果が定まらない失敗の送り直しが分類の無い失敗になっても、段を止めたまま、同じ鍵と内容で送る", async () => {
    const user = userEvent.setup();

    registerAction
      .mockResolvedValueOnce(
        failedActionState({ formError: "現在利用できません。", kind: ErrorKind.UNAVAILABLE }),
      )
      .mockResolvedValueOnce(failedActionState({ formError: "照会できませんでした。" }));
    renderView();
    await goToConfirm(user);
    await user.click(await screen.findByRole("button", { name: "登録する" }));
    await screen.findByText("現在利用できません。");
    await user.click(await screen.findByRole("button", { name: "登録する" }));
    await screen.findByText("照会できませんでした。");

    expect(screen.getByRole("button", { name: "戻る" })).toBeDisabled();
    expect(
      screen.queryByRole("button", { name: "入力を修正してやり直す" }),
    ).not.toBeInTheDocument();

    await user.click(await screen.findByRole("button", { name: "登録する" }));
    await waitFor(() => expect(registerAction).toHaveBeenCalledTimes(3));

    const [first, second, third] = registerAction.mock.calls.map(([sent]) => [...sent.entries()]);

    expect(first?.map(([name]) => name)).not.toContain("prefecture");
    expect(sentAt(0).get("prefecture")).toBe(PROFILE.prefecture);
    expect(second).toEqual(first);
    expect(third).toEqual(first);
  });

  it.each([
    {
      name: "登録の応答を読めなかった",
      kind: ErrorKind.INTERNAL,
      formError: "問題が発生しました。時間をおいて再試行してください。",
    },
    {
      name: "登録の状態の照会も失敗した",
      kind: ErrorKind.UNAVAILABLE,
      formError: "現在サービスを利用できません。しばらくしてから再試行してください。",
    },
  ])(
    "$nameときは、結果を確認できなかったと伝え、同じ鍵と内容で送り直させる",
    async ({ formError, kind }) => {
      const user = userEvent.setup();

      registerAction.mockResolvedValueOnce(failedActionState({ formError, kind }));
      renderView();
      await goToConfirm(user);
      await user.click(await screen.findByRole("button", { name: "登録する" }));

      expect(await screen.findByText(formError)).toBeVisible();
      expect(screen.getByText("結果を確認できませんでした")).toBeVisible();
      expect(screen.queryByText("登録できませんでした")).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "戻る" })).toBeDisabled();

      await user.click(await screen.findByRole("button", { name: "登録する" }));
      await waitFor(() => expect(registerAction).toHaveBeenCalledTimes(2));

      const [first, second] = registerAction.mock.calls.map(([sent]) => [...sent.entries()]);

      expect(first?.map(([name]) => name)).not.toContain("prefecture");
      expect(sentAt(0).get("prefecture")).toBe(PROFILE.prefecture);
      expect(first).toContainEqual([IDEMPOTENCY_KEY_FIELD, expect.stringMatching(UUID)]);
      expect(second).toEqual(first);
    },
  );

  it("初回の登録が権限の不足で断られたら、段を止めない", async () => {
    const user = userEvent.setup();

    registerAction.mockResolvedValueOnce(
      failedActionState({ formError: "権限がありません。", kind: ErrorKind.PERMISSION_DENIED }),
    );
    renderView();
    await goToConfirm(user);
    await user.click(await screen.findByRole("button", { name: "登録する" }));
    await screen.findByText("権限がありません。");

    expect(screen.getByText("登録できませんでした")).toBeVisible();
    expect(screen.queryByText(LOCKED_MESSAGE)).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "入力を修正してやり直す" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "戻る" })).toBeEnabled();
  });

  it("項目の誤りで拒まれたあとは、段を戻って直せる", async () => {
    const user = userEvent.setup();

    registerAction.mockResolvedValueOnce(
      failedActionState({
        formError: "入力内容を確認してください。",
        fieldErrors: { postalCode: ["郵便番号は受け付けられませんでした。入力し直してください。"] },
        kind: ErrorKind.VALIDATION,
      }),
    );
    renderView();
    await goToConfirm(user);
    await user.click(await screen.findByRole("button", { name: "登録する" }));
    await screen.findByText("入力内容を確認してください。");
    await user.click(screen.getByRole("button", { name: "戻る" }));

    const postalCode = screen.getByLabelText("郵便番号");

    expect(postalCode).toBeVisible();

    await user.clear(postalCode);
    await user.type(postalCode, "220-0012");

    expect(postalCode).toHaveValue("220-0012");
  });

  it("結果が定まらなかった登録の送り直しが拒まれたら、段を動けるように戻し、案内を下げる", async () => {
    const user = userEvent.setup();

    registerAction
      .mockResolvedValueOnce(
        failedActionState({
          formError: "しばらくしてからお試しください。",
          kind: ErrorKind.UNAVAILABLE,
        }),
      )
      .mockResolvedValueOnce(
        failedActionState({
          formError: "入力内容を確認してください。",
          kind: ErrorKind.VALIDATION,
        }),
      );
    renderView();
    await goToConfirm(user);
    await user.click(await screen.findByRole("button", { name: "登録する" }));
    await screen.findByText(LOCKED_MESSAGE);
    await user.click(await screen.findByRole("button", { name: "登録する" }));
    await screen.findByText("入力内容を確認してください。");

    expect(screen.queryByText(LOCKED_MESSAGE)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "戻る" })).toBeEnabled();
  });

  it("続けて登録を送っても、1 回目だけを送る", async () => {
    const user = userEvent.setup();
    const { container } = renderView();
    await goToConfirm(user);

    await act(async () => {
      container.querySelector("form")?.requestSubmit();
      container.querySelector("form")?.requestSubmit();
    });

    await waitFor(() => expect(registerAction).toHaveBeenCalled());
    expect(registerAction).toHaveBeenCalledOnce();
  });

  it("住所の補完を待っているうちに登録を送ったら、遅れて返った補完で送った住所を書き換えない", async () => {
    const user = userEvent.setup();
    const lookup = Promise.withResolvers<typeof ADDRESS_LOOKUP>();
    const registered = Promise.withResolvers<ProfileFormState>();
    onTestFinished(() => {
      lookup.resolve(ADDRESS_LOOKUP);
      registered.resolve(succeededActionState(undefined));
    });
    registerAction.mockReturnValueOnce(registered.promise);
    renderView();
    await goToConfirm(user);
    await user.click(screen.getByRole("button", { name: "戻る" }));
    fetchAddresses.mockClear().mockReturnValueOnce(lookup.promise);

    const postalCode = screen.getByLabelText("郵便番号");

    await user.clear(postalCode);
    await user.type(postalCode, "105-0014");
    await goNext(user, "確認へ進む");
    await waitFor(() =>
      expect(fetchAddresses).toHaveBeenCalledExactlyOnceWith("105-0014", expect.anything()),
    );
    await user.click(await screen.findByRole("button", { name: "登録する" }));
    await waitFor(() => expect(registerAction).toHaveBeenCalledOnce());
    expect(sentAt(0).get("city")).toBe(PROFILE.city);

    await act(async () => {
      lookup.resolve({
        candidates: [{ prefecture: PROFILE.prefecture, city: "港区", town: "芝" }],
        isFallback: false,
      });
    });

    expect(shownValues()).toContain(PROFILE.city);
    expect(shownValues()).not.toContain("港区");
  });

  it("拒まれたあとも、打った内容を欄に残す", async () => {
    const user = userEvent.setup();

    registerAction.mockResolvedValueOnce(
      failedActionState({ formError: "入力内容を確認してください。", kind: ErrorKind.VALIDATION }),
    );
    renderView();
    await goToConfirm(user);
    await user.click(await screen.findByRole("button", { name: "登録する" }));
    await screen.findByText("入力内容を確認してください。");

    expect(screen.getByLabelText("名字")).toHaveValue(PROFILE.lastName);
    expect(screen.getByLabelText("市区町村")).toHaveValue(PROFILE.city);
  });

  it("拒まれた後も選んだ都道府県を残し、押し直すとその値を送る", async () => {
    const user = userEvent.setup();

    registerAction.mockResolvedValue(
      failedActionState({ formError: "入力内容を確認してください。", kind: ErrorKind.VALIDATION }),
    );
    renderView();
    await goToConfirm(user);
    await user.click(await screen.findByRole("button", { name: "登録する" }));
    await screen.findByText("入力内容を確認してください。");

    expect(screen.getByLabelText("都道府県")).toHaveValue(PROFILE.prefecture);

    await user.click(await screen.findByRole("button", { name: "登録する" }));
    await waitFor(() => expect(registerAction).toHaveBeenCalledTimes(2));

    expect(sentAt(1).get("prefecture")).toBe(PROFILE.prefecture);
  });

  it("埋まっていない段からは進めない", () => {
    renderView();

    expect(screen.getByRole("button", { name: "次へ" })).toBeDisabled();
  });

  it("必須が 1 つ欠けているだけでも進めない", async () => {
    const user = userEvent.setup();

    renderView();
    await user.type(screen.getByLabelText("名字"), PROFILE.lastName);
    await user.type(screen.getByLabelText("名前"), PROFILE.firstName);
    await user.type(screen.getByLabelText("メールアドレス"), PROFILE.email);

    expect(screen.getByRole("button", { name: "次へ" })).toBeDisabled();
  });

  it("登録できなかった理由をフォームの先頭に出す", async () => {
    const user = userEvent.setup();

    registerAction.mockResolvedValue(
      failedActionState({ formError: "すでに登録が済んでいます。" }),
    );
    renderView();
    await goToConfirm(user);
    await user.click(await screen.findByRole("button", { name: "登録する" }));

    expect(await screen.findByText("すでに登録が済んでいます。")).toBeVisible();
  });

  it("項目ごとの誤りだけの失敗では、フォームの先頭にバナーを出さない", async () => {
    const user = userEvent.setup();

    registerAction.mockResolvedValue(
      failedActionState({ fieldErrors: { email: ["メールアドレスの形式が正しくありません。"] } }),
    );
    renderView();
    await goToConfirm(user);
    await user.click(await screen.findByRole("button", { name: "登録する" }));

    await waitFor(() => expect(registerAction).toHaveBeenCalledOnce());

    expect(screen.queryByText("登録できませんでした")).not.toBeInTheDocument();
  });

  it("結果の分からない登録が残っていれば、確認の段で開き、前と同じ鍵と内容を、いまの試行で送らせる", async () => {
    renderView(tabWithEarlier(openedHeld(EARLIER)));
    const submit = await screen.findByRole("button", { name: "登録する" });

    expect(screen.getByText("結果を確認できませんでした")).toBeVisible();
    expect(screen.getByText(LOCKED_MESSAGE)).toBeVisible();
    expect(screen.getByRole("button", { name: "戻る" })).toBeDisabled();
    expect(shownValues()).toEqual(EARLIER.map(([, value]) => value));
    expect(submit.closest("form")).toHaveAttribute("autocomplete", "off");
    expect(registerAction).not.toHaveBeenCalled();

    await userEvent.click(submit);
    await waitFor(() => expect(registerAction).toHaveBeenCalledOnce());

    expect([...sentAt(0).entries()]).toEqual(expect.arrayContaining([...EARLIER]));
    expect(sentAt(0).get(IDEMPOTENCY_KEY_FIELD)).toBe("00000000-0000-4000-8000-000000000001");
    expect(sentAt(0).get("attempt")).toBe("test-attempt");
  });

  it("前の登録が成立したら、欄を空にして初めの段へ戻し、打つまではブラウザーの復元を止めておく", async () => {
    renderView(tabWithEarlier(openedHeld(EARLIER)));
    await userEvent.click(await screen.findByRole("button", { name: "登録する" }));

    const lastName = await screen.findByLabelText("名字");

    expect(lastName).toHaveValue("");
    expect(lastName).toHaveAttribute("autocomplete", "off");

    await userEvent.type(lastName, "山");

    expect(lastName).toHaveAttribute("autocomplete", "family-name");
  });

  it("前の登録を確かめているあいだは、欄を止める", async () => {
    renderView(tabWithEarlier("never"));

    expect(await screen.findByText("前の送信を確かめています…")).toBeVisible();
    expect(screen.getByLabelText("名字")).toBeDisabled();
  });

  it("前の登録を確かめられなければ、欄を止め、もう一度確かめさせる", async () => {
    renderView(tabWithEarlier({ kind: "withheld" }));

    expect(await screen.findByRole("button", { name: "もう一度確かめる" })).toBeVisible();
    expect(screen.getByLabelText("名字")).toBeDisabled();
  });

  it("控えを置けなければ送らず、確かめ直すと、打った内容と段を残したまま送れるようにする", async () => {
    const user = userEvent.setup();

    renderView(FullTab);
    await goToConfirm(user);
    await user.click(await screen.findByRole("button", { name: "登録する" }));
    const recheck = await screen.findByRole("button", { name: "もう一度確かめる" });

    expect(registerAction).not.toHaveBeenCalled();
    expect(screen.getByText("登録できませんでした")).toBeVisible();

    await user.click(recheck);

    const submit = await screen.findByRole("button", { name: "登録する" });
    await waitFor(() => expect(submit).toBeEnabled());
    expect(screen.getByRole("form", { name: "会員登録" })).toHaveFocus();
    expect(screen.getByLabelText("名字")).toHaveValue(PROFILE.lastName);
  });

  it("a11y 自動検査に違反しない", async () => {
    const { container } = renderView();

    expect((await axe(container)).violations).toEqual([]);
  });
});
