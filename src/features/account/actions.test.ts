import { beforeEach, describe, expect, it, vi } from "vitest";
import { attempting } from "@/adapters/server/http/submission-tally.fixture";
import { createAppError } from "@/errors/app-error";
import { getDefaultErrorMeta } from "@/errors/error-catalog";
import { ErrorKind } from "@/errors/error-kind";
import { withErrorDetails } from "@/errors/error-meta";
import { idleActionState } from "@/model/action-state";
import { HELD_SEAL_FIELD } from "@/model/held-submission/held-form";
import type { HeldContent } from "@/model/held-submission/held-value";
import { hasOpenSubmission } from "@/model/open-submission";
import { VIEWER_FIELD } from "@/model/viewer";
import { SCREEN_PERSON } from "@/model/viewer.fixture";

const { redirect, registerUser, revalidatePath, unstable_rethrow, updateMyProfile, withdrawMe } =
  vi.hoisted(() => ({
    redirect: vi.fn((path: string) => {
      throw new Error(`NEXT_REDIRECT:${path}`);
    }),
    registerUser: vi.fn(),
    revalidatePath: vi.fn(),
    unstable_rethrow: vi.fn(),
    updateMyProfile: vi.fn(),
    withdrawMe: vi.fn(),
  }));

const { checkHeld, findRegistrationForAttempt, warn } = vi.hoisted(() => ({
  checkHeld: vi.fn(),
  findRegistrationForAttempt: vi.fn(),
  warn: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath }));
vi.mock("next/navigation", () => ({ redirect, unstable_rethrow }));
vi.mock("@/logging/logging.server", () => ({
  getLogger: () => ({ warn }),
  reportQuietly: (task: () => void) => task(),
}));
vi.mock("@/adapters/server/held-submission/held-submission", () => ({ checkHeld }));
vi.mock("@/adapters/server/api/users", () => ({
  findRegistrationForAttempt,
  registerUser,
  updateMyProfile,
  withdrawMe,
}));

import { registerAction, updateProfileAction, withdrawAction } from "./actions";
import { MYPAGE_PATH } from "./facade/paths/paths";
import {
  PROFILE_TARGET,
  type ProfileFormState,
  WITHDRAW_TARGET,
  type WithdrawFormState,
} from "./form-state";
import { RETURN_URL_FIELD } from "./onboarding/form-names";

const PROFILE = {
  firstName: "太郎",
  lastName: "山田",
  email: "taro@example.com",
  phone: "09012345678",
  postalCode: "150-0001",
  prefecture: "東京都",
  city: "渋谷区",
  street: "神宮前 1-2-3",
  building: "サンプルマンション 101",
};

const IDLE_PROFILE: ProfileFormState = idleActionState();
const IDLE_WITHDRAW: WithdrawFormState = idleActionState();

function formDataOf(overrides: Partial<Record<string, string>> = {}): FormData {
  const formData = new FormData();
  formData.append(VIEWER_FIELD, SCREEN_PERSON.reference);

  for (const [name, value] of Object.entries({ ...PROFILE, ...overrides })) {
    formData.set(name, value);
  }

  return formData;
}

/** 封の中の内容。送信を組むたびに替わる。 */
let sealed: HeldContent = [];

/** 接続先が項目を名指しして拒んだ失敗。 */
function rejectedFields(details: readonly string[]): Error {
  return createAppError(ErrorKind.VALIDATION, {
    cause: withErrorDetails(new Error("接続先が拒みました"), details),
  });
}

beforeEach(() => {
  redirect.mockClear();
  warn.mockClear();
  unstable_rethrow.mockReset();
  revalidatePath.mockReset();
  checkHeld
    .mockReset()
    .mockImplementation(() => Promise.resolve({ kind: "sendable", content: sealed }));
  findRegistrationForAttempt.mockReset().mockResolvedValue("eligible");
  registerUser.mockReset().mockResolvedValue(undefined);
  updateMyProfile.mockReset().mockResolvedValue(PROFILE);
  withdrawMe.mockReset().mockResolvedValue(null);
});

describe("updateProfileAction", () => {
  // ----- 正常系 -----
  it("解いた入力を更新へ渡す", async () => {
    await updateProfileAction(IDLE_PROFILE, formDataOf());

    expect(updateMyProfile).toHaveBeenCalledWith(SCREEN_PERSON, PROFILE, expect.any(Function));
  });

  it("成功したとき成功の状態を返す", async () => {
    await expect(updateProfileAction(IDLE_PROFILE, formDataOf())).resolves.toEqual({
      status: "success",
      value: undefined,
    });
  });

  it("成功したときマイページの再検証を要求する", async () => {
    await updateProfileAction(IDLE_PROFILE, formDataOf());

    expect(revalidatePath).toHaveBeenCalledWith(MYPAGE_PATH);
  });

  it("空欄の建物名を値の無い状態として渡す", async () => {
    await updateProfileAction(IDLE_PROFILE, formDataOf({ building: "" }));

    expect(updateMyProfile).toHaveBeenCalledWith(
      SCREEN_PERSON,
      { ...PROFILE, building: null },
      expect.any(Function),
    );
  });

  // ----- 異常系 -----
  it("入力が規則を外れたとき更新へ出さず、項目の文言を返す", async () => {
    const state = await updateProfileAction(IDLE_PROFILE, formDataOf({ email: "taro@" }));

    expect(updateMyProfile).not.toHaveBeenCalled();
    expect(state).toEqual({
      status: "error",
      formError: "入力内容を確認してください。",
      fieldErrors: { email: ["メールアドレスの形式が正しくありません。"] },
    });
  });

  it("入力が規則を外れたとき再検証を要求しない", async () => {
    await updateProfileAction(IDLE_PROFILE, formDataOf({ email: "taro@" }));

    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("更新が拒まれたとき分類に応じた文言を返す", async () => {
    updateMyProfile.mockImplementation(
      attempting(createAppError(ErrorKind.CONFLICT), "sent", "refused"),
    );

    await expect(updateProfileAction(IDLE_PROFILE, formDataOf())).resolves.toEqual({
      status: "error",
      formError: "現在の状態ではこの操作を実行できません。",
      fieldErrors: undefined,
      kind: ErrorKind.CONFLICT,
    });
  });

  it("接続先が項目を名指しして拒んだとき、その項目の文言として返す", async () => {
    updateMyProfile.mockImplementation(attempting(rejectedFields(["email"]), "sent", "refused"));

    await expect(updateProfileAction(IDLE_PROFILE, formDataOf())).resolves.toMatchObject({
      status: "error",
      fieldErrors: {
        email: ["メールアドレスは受け付けられませんでした。入力し直してください。"],
      },
      kind: ErrorKind.VALIDATION,
    });
  });

  it("名指しの無い検証の失敗は、項目に紐づけずカタログの文言で返す", async () => {
    updateMyProfile.mockImplementation(
      attempting(createAppError(ErrorKind.VALIDATION), "sent", "refused"),
    );

    await expect(updateProfileAction(IDLE_PROFILE, formDataOf())).resolves.toMatchObject({
      formError: "入力内容を確認してください。",
      fieldErrors: undefined,
    });
  });

  it("分類の付いていない失敗のとき internal の文言を返す", async () => {
    updateMyProfile.mockImplementation(attempting(new Error("boom"), "sent"));

    await expect(updateProfileAction(IDLE_PROFILE, formDataOf())).resolves.toMatchObject({
      formError: "問題が発生しました。時間をおいて再試行してください。",
    });
  });

  it("認証が切れていたら、編集画面へ戻る入り直しへ送り、再検証を要求しない", async () => {
    updateMyProfile.mockImplementation(
      attempting(createAppError(ErrorKind.UNAUTHENTICATED), "sent", "refused"),
    );

    await expect(updateProfileAction(IDLE_PROFILE, formDataOf())).rejects.toThrow(
      "NEXT_REDIRECT:/login?returnUrl=%2Fmypage%2Fedit",
    );
    expect(redirect).toHaveBeenCalledOnce();
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("更新が失敗したとき再検証を要求しない", async () => {
    updateMyProfile.mockImplementation(attempting(new Error("boom"), "sent"));

    await updateProfileAction(IDLE_PROFILE, formDataOf());

    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("応答の届かない送信を、その対象の結果が分からないものとして返す", async () => {
    updateMyProfile.mockImplementationOnce(
      attempting(createAppError(ErrorKind.UNAVAILABLE), "sent"),
    );

    const state = await updateProfileAction(IDLE_PROFILE, formDataOf());

    expect(hasOpenSubmission(state, SCREEN_PERSON.reference, PROFILE_TARGET)).toBe(true);
  });

  it.each([
    { label: "断られた送信", reports: ["sent", "refused"] as const },
    { label: "送る前に止まった送信", reports: [] as const },
  ])("$labelは、結果が分からないものとして返さない", async ({ reports }) => {
    updateMyProfile.mockImplementationOnce(
      attempting(createAppError(ErrorKind.UNAVAILABLE), ...reports),
    );

    const state = await updateProfileAction(IDLE_PROFILE, formDataOf());

    expect(state).toMatchObject({ status: "error" });
    expect(hasOpenSubmission(state, SCREEN_PERSON.reference, PROFILE_TARGET)).toBe(false);
  });

  it("結果の分からない送信が残る対象は、次の送信が断られても残す", async () => {
    updateMyProfile
      .mockImplementationOnce(attempting(createAppError(ErrorKind.UNAVAILABLE), "sent"))
      .mockImplementationOnce(
        attempting(createAppError(ErrorKind.PERMISSION_DENIED), "sent", "refused"),
      );

    const open = await updateProfileAction(IDLE_PROFILE, formDataOf());
    const state = await updateProfileAction(open, formDataOf());

    expect(state).toMatchObject({ status: "error", kind: ErrorKind.PERMISSION_DENIED });
    expect(hasOpenSubmission(state, SCREEN_PERSON.reference, PROFILE_TARGET)).toBe(true);
  });

  it("結果の分からない送信が残る対象は、成立したら残さない", async () => {
    updateMyProfile
      .mockImplementationOnce(attempting(createAppError(ErrorKind.UNAVAILABLE), "sent"))
      .mockImplementationOnce(attempting(undefined, "sent", "completed"));

    const open = await updateProfileAction(IDLE_PROFILE, formDataOf());
    const state = await updateProfileAction(open, formDataOf());

    expect(state).toMatchObject({ status: "success" });
    expect(hasOpenSubmission(state, SCREEN_PERSON.reference, PROFILE_TARGET)).toBe(false);
  });
});

describe("registerAction", () => {
  const IDEMPOTENCY_KEY = "0195f0c2-0000-7000-8000-00000000000f";

  /** 登録の送信。入力は封に入れ、封の外にはほかの項目だけを載せる。 */
  function registrationFormDataOf(overrides: Partial<Record<string, string>> = {}): FormData {
    const formData = formDataOf({
      idempotencyKey: IDEMPOTENCY_KEY,
      attempt: "test-attempt",
      [RETURN_URL_FIELD]: "/mypage",
      ...overrides,
    });
    sealed = Object.keys(PROFILE).map((name) => [name, String(formData.get(name))] as const);
    for (const name of Object.keys(PROFILE)) formData.delete(name);

    return formData;
  }

  // ----- 正常系 -----
  it("解いた入力と鍵を登録へ渡す", async () => {
    await expect(registerAction(registrationFormDataOf())).rejects.toThrow("NEXT_REDIRECT");

    expect(registerUser).toHaveBeenCalledWith(PROFILE, IDEMPOTENCY_KEY, expect.any(Function));
  });

  it("送る前に、届いた鍵と封が、登録のものかを確かめる", async () => {
    await expect(
      registerAction(registrationFormDataOf({ [HELD_SEAL_FIELD]: "sealed" })),
    ).rejects.toThrow("NEXT_REDIRECT");

    expect(checkHeld).toHaveBeenCalledExactlyOnceWith({
      operation: "register",
      target: null,
      key: IDEMPOTENCY_KEY,
      seal: "sealed",
    });
  });

  it("成立したら登録状態の再確認へ送る", async () => {
    await expect(
      registerAction(registrationFormDataOf({ [RETURN_URL_FIELD]: "/checkout" })),
    ).rejects.toThrow("NEXT_REDIRECT");

    expect(redirect).toHaveBeenCalledWith("/onboarding");
  });

  // ----- 異常系 -----
  it("封の外で届いた入力は使わず、封の中の入力を登録へ渡す", async () => {
    const formData = registrationFormDataOf();
    formData.set("email", "other@example.com");

    await expect(registerAction(formData)).rejects.toThrow("NEXT_REDIRECT");

    expect(registerUser).toHaveBeenCalledExactlyOnceWith(
      PROFILE,
      IDEMPOTENCY_KEY,
      expect.any(Function),
    );
  });

  it("入力の誤りは項目ごとに返し、登録を呼ばない", async () => {
    const state = await registerAction(registrationFormDataOf({ email: "" }));

    expect(state).toMatchObject({
      status: "error",
      fieldErrors: { email: ["メールアドレスを入力してください。"] },
    });
    expect(registerUser).not.toHaveBeenCalled();
  });

  it("封の期限が過ぎていたら、登録を送らずに、期限を過ぎたことを返す", async () => {
    checkHeld.mockResolvedValue({ kind: "expired" });

    await expect(registerAction(registrationFormDataOf())).resolves.toEqual({ status: "expired" });
    expect(registerUser).not.toHaveBeenCalled();
  });

  it("封がこの登録のものでなければ、画面を開き直すよう伝えて登録を呼ばない", async () => {
    checkHeld.mockResolvedValue({ kind: "mismatched" });

    await expect(registerAction(registrationFormDataOf())).resolves.toMatchObject({
      status: "error",
      formError: "登録の要求を受け取れませんでした。画面を開き直してください。",
    });
    expect(registerUser).not.toHaveBeenCalled();
  });

  it("封をした人といまの人が違えば、送らずに、照らし合わないときと同じ文と、ログインの理由で断られた印を返す", async () => {
    checkHeld.mockResolvedValue({ kind: "person-mismatch" });

    expect(await registerAction(registrationFormDataOf())).toMatchObject({
      status: "error",
      formError: "登録の要求を受け取れませんでした。画面を開き直してください。",
      kind: undefined,
      viewerRefused: true,
    });
    expect(registerUser).not.toHaveBeenCalled();
  });

  it("封の期限が過ぎていても、登録済みと確認できれば先へ進める", async () => {
    checkHeld.mockResolvedValue({ kind: "expired" });
    findRegistrationForAttempt.mockResolvedValue("registered");

    await expect(registerAction(registrationFormDataOf())).rejects.toThrow(
      "NEXT_REDIRECT:/onboarding",
    );
    expect(registerUser).not.toHaveBeenCalled();
  });

  it("鍵の無い送信は、画面を開き直すよう伝えて登録を呼ばない", async () => {
    const formData = registrationFormDataOf();
    formData.delete("idempotencyKey");

    const state = await registerAction(formData);

    expect(state).toMatchObject({
      status: "error",
      formError: "登録の要求を受け取れませんでした。画面を開き直してください。",
    });
    expect(registerUser).not.toHaveBeenCalled();
  });

  it.each([null, ""])("登録試行の識別子が %j なら照会も登録もしない", async (attempt) => {
    const form = registrationFormDataOf();
    if (attempt === null) form.delete("attempt");
    else form.set("attempt", attempt);

    await expect(registerAction(form)).resolves.toMatchObject({
      status: "error",
      formError: "登録の要求を受け取れませんでした。画面を開き直してください。",
    });
    expect(findRegistrationForAttempt).not.toHaveBeenCalled();
    expect(registerUser).not.toHaveBeenCalled();
  });

  it("登録結果の再照会で認証が切れたら戻り先を保ってログインへ送る", async () => {
    registerUser.mockImplementation(attempting(createAppError(ErrorKind.CANCELED), "sent"));
    findRegistrationForAttempt
      .mockResolvedValueOnce("eligible")
      .mockRejectedValueOnce(createAppError(ErrorKind.UNAUTHENTICATED));

    await expect(registerAction(registrationFormDataOf())).rejects.toThrow(
      "NEXT_REDIRECT:/login?returnUrl=%2Fmypage",
    );
    expect(registerUser).toHaveBeenCalledOnce();
  });

  it("登録の後の照会で Next.js の制御の例外を受けたら、失敗にせずそのまま投げる", async () => {
    const control = new Error("制御の例外");
    registerUser.mockImplementation(attempting(createAppError(ErrorKind.UNAVAILABLE), "sent"));
    findRegistrationForAttempt.mockResolvedValueOnce("eligible").mockRejectedValueOnce(control);
    unstable_rethrow.mockImplementation((error: unknown) => {
      if (error === control) throw error;
    });

    await expect(registerAction(registrationFormDataOf())).rejects.toBe(control);
    expect(warn).not.toHaveBeenCalled();
  });

  it.each([
    {
      name: "競合の後に照会が一時的に失敗したら",
      kind: ErrorKind.CONFLICT,
      cause: createAppError(ErrorKind.UNAVAILABLE),
      formError: "現在サービスを利用できません。しばらくしてから再試行してください。",
    },
    {
      name: "結果の分からない失敗の後に照会が権限の不足で断られたら",
      kind: ErrorKind.UNAVAILABLE,
      cause: createAppError(ErrorKind.PERMISSION_DENIED),
      formError: "この操作を実行する権限がありません。",
      viewerRefused: true,
    },
    {
      name: "結果の分からない失敗の後に照会が分類の無い失敗になったら",
      kind: ErrorKind.CANCELED,
      cause: new Error("照会の失敗"),
      formError: getDefaultErrorMeta(ErrorKind.INTERNAL).message,
    },
  ])(
    "$name、照会の失敗の文言を、結果の分からない失敗として伝える",
    async ({ kind, cause, formError, viewerRefused }) => {
      registerUser.mockImplementation(attempting(createAppError(kind), "sent", "refused"));
      findRegistrationForAttempt.mockResolvedValueOnce("eligible").mockRejectedValueOnce(cause);

      await expect(registerAction(registrationFormDataOf())).resolves.toMatchObject({
        status: "error",
        kind: ErrorKind.UNAVAILABLE,
        formError,
        viewerRefused,
      });
      expect(redirect).not.toHaveBeenCalled();
      expect(registerUser).toHaveBeenCalledOnce();
      expect(warn).toHaveBeenCalledOnce();
    },
  );

  it("登録を送る前の照会が権限の不足で断られたら、分類は付けずに、ログインの理由で断られた印を返す", async () => {
    findRegistrationForAttempt.mockRejectedValue(createAppError(ErrorKind.PERMISSION_DENIED));

    await expect(registerAction(registrationFormDataOf())).resolves.toMatchObject({
      status: "error",
      kind: undefined,
      viewerRefused: true,
    });
    expect(registerUser).not.toHaveBeenCalled();
  });

  it.each([
    {
      kind: ErrorKind.UNAVAILABLE,
      cause: createAppError(ErrorKind.UNAVAILABLE, { cause: new Error("照会の失敗") }),
      formError: "現在サービスを利用できません。しばらくしてから再試行してください。",
    },
    {
      kind: undefined,
      cause: new Error("照会の失敗"),
      formError: getDefaultErrorMeta(ErrorKind.INTERNAL).message,
    },
  ])(
    "登録を送る前の照会が失敗したら、登録を送らず、分類の無い失敗として「$formError」を伝える",
    async ({ kind, cause, formError }) => {
      findRegistrationForAttempt.mockRejectedValue(cause);

      const state = await registerAction(registrationFormDataOf());

      expect(state).toEqual({
        status: "error",
        formError,
        fieldErrors: undefined,
        kind: undefined,
      });
      expect(registerUser).not.toHaveBeenCalled();
      expect(warn).toHaveBeenCalledExactlyOnceWith("登録の状態を照会できませんでした", { kind });
    },
  );

  it("登録を送る前の照会でログインが切れていれば、ログインへ送る", async () => {
    findRegistrationForAttempt.mockRejectedValue(createAppError(ErrorKind.UNAUTHENTICATED));

    await expect(registerAction(registrationFormDataOf())).rejects.toThrow("NEXT_REDIRECT:/login");
    expect(registerUser).not.toHaveBeenCalled();
  });

  it("書き込み後の競合でも本人の登録を確認できれば登録を繰り返さない", async () => {
    registerUser.mockImplementation(
      attempting(createAppError(ErrorKind.CONFLICT), "sent", "refused"),
    );
    findRegistrationForAttempt
      .mockResolvedValueOnce("eligible")
      .mockResolvedValueOnce("registered");

    await expect(registerAction(registrationFormDataOf())).rejects.toThrow(
      "NEXT_REDIRECT:/onboarding",
    );
    expect(registerUser).toHaveBeenCalledOnce();
    expect(findRegistrationForAttempt.mock.calls).toEqual([["test-attempt"], ["test-attempt"]]);
  });

  it("登録の応答を読めなかったときも、登録済みと確認できれば登録を繰り返さずに進む", async () => {
    registerUser.mockImplementation(attempting(createAppError(ErrorKind.INTERNAL), "sent"));
    findRegistrationForAttempt
      .mockResolvedValueOnce("eligible")
      .mockResolvedValueOnce("registered");

    await expect(registerAction(registrationFormDataOf())).rejects.toThrow(
      "NEXT_REDIRECT:/onboarding",
    );
    expect(registerUser).toHaveBeenCalledOnce();
    expect(findRegistrationForAttempt.mock.calls).toEqual([["test-attempt"], ["test-attempt"]]);
  });

  it("登録の応答を読めず、登録済みとも確認できなければ、結果の分からない失敗として伝える", async () => {
    registerUser.mockImplementation(attempting(createAppError(ErrorKind.INTERNAL), "sent"));

    await expect(registerAction(registrationFormDataOf())).resolves.toMatchObject({
      status: "error",
      kind: ErrorKind.INTERNAL,
      formError: "問題が発生しました。時間をおいて再試行してください。",
    });
    expect(findRegistrationForAttempt.mock.calls).toEqual([["test-attempt"], ["test-attempt"]]);
    expect(redirect).not.toHaveBeenCalled();
  });

  it("登録の応答を読めず、再照会も失敗したら、照会の失敗を伝える", async () => {
    registerUser.mockImplementation(attempting(createAppError(ErrorKind.INTERNAL), "sent"));
    findRegistrationForAttempt
      .mockResolvedValueOnce("eligible")
      .mockRejectedValueOnce(createAppError(ErrorKind.UNAVAILABLE));

    await expect(registerAction(registrationFormDataOf())).resolves.toMatchObject({
      status: "error",
      kind: ErrorKind.UNAVAILABLE,
      formError: "現在サービスを利用できません。しばらくしてから再試行してください。",
    });
    expect(redirect).not.toHaveBeenCalled();
  });

  it("再送前に登録済みと確認できれば書き込まずに進む", async () => {
    findRegistrationForAttempt.mockResolvedValue("registered");

    await expect(registerAction(registrationFormDataOf())).rejects.toThrow(
      "NEXT_REDIRECT:/onboarding",
    );
    expect(registerUser).not.toHaveBeenCalled();
  });

  it("競合には、この画面でしか言えない文言を当てる", async () => {
    registerUser.mockImplementation(
      attempting(createAppError(ErrorKind.CONFLICT), "sent", "refused"),
    );

    const state = await registerAction(registrationFormDataOf());

    expect(state).toMatchObject({
      status: "error",
      formError:
        "この内容では登録できませんでした。すでに登録が済んでいるか、他の登録と重複しています。",
      kind: ErrorKind.CONFLICT,
    });
  });

  it("接続先が項目を名指しして拒んだとき、その項目の文言として返す", async () => {
    registerUser.mockImplementation(attempting(rejectedFields(["postalCode"]), "sent", "refused"));

    const state = await registerAction(registrationFormDataOf());

    expect(state).toMatchObject({
      status: "error",
      fieldErrors: {
        postalCode: ["郵便番号は受け付けられませんでした。入力し直してください。"],
      },
      kind: ErrorKind.VALIDATION,
    });
    expect(redirect).not.toHaveBeenCalled();
  });

  it("認証が切れていたら、戻り先を保ったまま登録画面へ戻る入り直しへ送る", async () => {
    registerUser.mockImplementation(
      attempting(createAppError(ErrorKind.UNAUTHENTICATED), "sent", "refused"),
    );

    await expect(
      registerAction(registrationFormDataOf({ [RETURN_URL_FIELD]: "/checkout" })),
    ).rejects.toThrow("NEXT_REDIRECT:/login?returnUrl=%2Fcheckout");
    expect(redirect).toHaveBeenCalledOnce();
  });

  it("登録を送る前に止まったら、登録を照会し直さず、分類を付けずに理由だけを返す", async () => {
    registerUser.mockImplementation(attempting(createAppError(ErrorKind.UNAVAILABLE)));

    await expect(registerAction(registrationFormDataOf())).resolves.toMatchObject({
      status: "error",
      formError: "現在サービスを利用できません。しばらくしてから再試行してください。",
      kind: undefined,
    });
    expect(findRegistrationForAttempt).toHaveBeenCalledExactlyOnceWith("test-attempt");
    expect(redirect).not.toHaveBeenCalled();
  });

  it("競合以外の失敗は分類のまま伝える", async () => {
    registerUser.mockImplementation(attempting(createAppError(ErrorKind.UNAVAILABLE), "sent"));

    const state = await registerAction(registrationFormDataOf());

    expect(state).toMatchObject({ status: "error", kind: ErrorKind.UNAVAILABLE });
    expect(redirect).not.toHaveBeenCalled();
  });
});

/** 画面を開いた人の値だけを載せた、退会の送信。 */
function withdrawForm(): FormData {
  const form = new FormData();
  form.append(VIEWER_FIELD, SCREEN_PERSON.reference);

  return form;
}

describe("withdrawAction", () => {
  // ----- 正常系 -----
  it("退会を実行する", async () => {
    await expect(withdrawAction(IDLE_WITHDRAW, withdrawForm())).rejects.toThrow("NEXT_REDIRECT:/");
    expect(withdrawMe).toHaveBeenCalledExactlyOnceWith(SCREEN_PERSON, expect.any(Function));
  });

  it("成立したら留まる先が無いのでトップへ送る", async () => {
    await expect(withdrawAction(IDLE_WITHDRAW, withdrawForm())).rejects.toThrow("NEXT_REDIRECT:/");
    expect(redirect).toHaveBeenCalledWith("/");
  });

  it("IdP のログアウトを経由してから戻す", async () => {
    const logout = "https://idp.example.test/oidc/logout";
    withdrawMe.mockResolvedValue(logout);

    await expect(withdrawAction(IDLE_WITHDRAW, withdrawForm())).rejects.toThrow(
      `NEXT_REDIRECT:${logout}`,
    );
    expect(redirect).toHaveBeenCalledWith(logout);
  });

  // ----- 異常系 -----
  it("進行中の購入が残っているとき、この画面でしか言えない理由を返す", async () => {
    withdrawMe.mockRejectedValue(createAppError(ErrorKind.CONFLICT));

    await expect(withdrawAction(IDLE_WITHDRAW, withdrawForm())).resolves.toEqual({
      status: "error",
      formError:
        "進行中の購入が残っているため退会できません。購入が完了またはキャンセルされてから、もう一度お試しください。",
      fieldErrors: undefined,
      kind: ErrorKind.CONFLICT,
    });
  });

  it("それ以外の分類はカタログの文言をそのまま返す", async () => {
    withdrawMe.mockRejectedValue(createAppError(ErrorKind.UNAVAILABLE));

    await expect(withdrawAction(IDLE_WITHDRAW, withdrawForm())).resolves.toMatchObject({
      formError: "現在サービスを利用できません。しばらくしてから再試行してください。",
      kind: ErrorKind.UNAVAILABLE,
    });
  });

  it("分類の付いていない失敗のとき internal の文言を返す", async () => {
    withdrawMe.mockRejectedValue(new Error("boom"));

    await expect(withdrawAction(IDLE_WITHDRAW, withdrawForm())).resolves.toMatchObject({
      formError: "問題が発生しました。時間をおいて再試行してください。",
    });
  });

  it("認証が切れていたら、マイページへ戻る入り直しへ送る", async () => {
    withdrawMe.mockRejectedValue(createAppError(ErrorKind.UNAUTHENTICATED));

    await expect(withdrawAction(IDLE_WITHDRAW, withdrawForm())).rejects.toThrow(
      "NEXT_REDIRECT:/login?returnUrl=%2Fmypage",
    );
    expect(redirect).toHaveBeenCalledOnce();
  });

  it("失敗したとき画面を移さない", async () => {
    withdrawMe.mockRejectedValue(createAppError(ErrorKind.CONFLICT));

    await withdrawAction(IDLE_WITHDRAW, withdrawForm());

    expect(redirect).not.toHaveBeenCalled();
  });

  it.each([
    { label: "応答の無い送信", reports: ["sent"] as const, isOpen: true },
    { label: "断られた送信", reports: ["sent", "refused"] as const, isOpen: false },
    { label: "送る前に止まった送信", reports: [] as const, isOpen: false },
  ])("$labelを、結果が分からないものとして返すか: $isOpen", async ({ reports, isOpen }) => {
    withdrawMe.mockImplementation(attempting(createAppError(ErrorKind.UNAVAILABLE), ...reports));

    const state = await withdrawAction(IDLE_WITHDRAW, withdrawForm());

    expect(hasOpenSubmission(state, SCREEN_PERSON.reference, WITHDRAW_TARGET)).toBe(isOpen);
  });

  it("結果の分からない退会が残っていれば、次の送信が断られても残す", async () => {
    withdrawMe
      .mockImplementationOnce(attempting(createAppError(ErrorKind.UNAVAILABLE), "sent"))
      .mockImplementationOnce(attempting(createAppError(ErrorKind.CONFLICT), "sent", "refused"));

    const open = await withdrawAction(IDLE_WITHDRAW, withdrawForm());
    const state = await withdrawAction(open, withdrawForm());

    expect(state).toMatchObject({ status: "error", kind: ErrorKind.CONFLICT });
    expect(hasOpenSubmission(state, SCREEN_PERSON.reference, WITHDRAW_TARGET)).toBe(true);
  });
});
