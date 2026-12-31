"use server";

import { revalidatePath } from "next/cache";
import { redirect, unstable_rethrow } from "next/navigation";

import {
  findRegistrationForAttempt,
  registerUser,
  updateMyProfile,
  withdrawMe,
} from "@/adapters/server/api/users";
import { checkHeld } from "@/adapters/server/held-submission/held-submission";
import type { AttemptObserver } from "@/adapters/server/http/request";
import { createSubmissionTally } from "@/adapters/server/http/submission-tally";
import { unsentFailureState } from "@/adapters/server/http/unsent-failure";
import { findAppError, isUnauthenticated } from "@/errors/app-error";
import { getDefaultErrorMeta, resolveErrorMeta } from "@/errors/error-catalog";
import { ErrorKind } from "@/errors/error-kind";
import { loginPath } from "@/features/auth/facade/paths";
import { getLogger, reportQuietly } from "@/logging/logging.server";
import {
  actionStateFromError,
  carryViewerRefusal,
  failedActionState,
  succeededActionState,
  withoutFailureKind,
} from "@/model/action-state";
import { type HeldReply, readHeldSeal, withHeldContent } from "@/model/held-submission/held-form";
import { IDEMPOTENCY_KEY_FIELD } from "@/model/idempotency-key";
import { carryOpenSubmissions } from "@/model/open-submission";
import type { ProfileField } from "@/model/user/profile-schema";
import { REGISTRATION_ATTEMPT_FIELD } from "@/model/user/registration";
import { readViewerField } from "@/model/viewer";
import { MYPAGE_PATH, PROFILE_EDIT_PATH } from "./facade/paths/paths";
import {
  PROFILE_TARGET,
  type ProfileFormState,
  WITHDRAW_TARGET,
  type WithdrawFormState,
} from "./form-state";
import { REGISTER_OPERATION, RETURN_URL_FIELD } from "./onboarding/form-names";
import {
  parseRegistrationForm,
  readRegistrationReturnUrl,
} from "./onboarding/parse-registration-form";
import { parseProfileForm } from "./parse-profile-form";
import { ONBOARDING_PATH } from "./paths";
import { toProfileFieldErrors } from "./profile-rejection";

const INVALID_INPUT_MESSAGE = "入力内容を確認してください。";
const BROKEN_REQUEST_MESSAGE = "登録の要求を受け取れませんでした。画面を開き直してください。";
const REGISTER_CONFLICT_MESSAGE =
  "この内容では登録できませんでした。すでに登録が済んでいるか、他の登録と重複しています。";
const WITHDRAW_CONFLICT_MESSAGE =
  "進行中の購入が残っているため退会できません。購入が完了またはキャンセルされてから、もう一度お試しください。";

/**
 * 接続先が項目を名指しして拒んだときの状態。
 *
 * @remarks
 * 送る前の検証が弾いたときと同じ形（フォーム全体の文言 + 項目ごとの文言）を返します。画面はどちらで
 * 弾かれたかを知らずに出せます。
 *
 * **名指しが 1 つも読めなければ何も返しません**（`toProfileFieldErrors` が空を返す）。分類ごとの
 * 文言は呼び出し元が {@link actionStateFromError} で付けます。
 *
 * @param error 送信で投げられたエラー
 * @returns 名指しがあれば失敗の状態。無ければ undefined
 */
function rejectedFieldsState(error: unknown): ProfileFormState | undefined {
  const fieldErrors = toProfileFieldErrors(error);

  return Object.keys(fieldErrors).length === 0
    ? undefined
    : failedActionState({
        formError: INVALID_INPUT_MESSAGE,
        fieldErrors,
        kind: ErrorKind.VALIDATION,
      });
}

/**
 * プロフィールを更新する。
 *
 * @remarks
 * 入力の読み取りと検証は `parseProfileForm` が持ちます。ここが持つのは**編成**だけで、解いて、
 * 渡して、結果を分類します。
 *
 * 成功しても画面を移しません（`docs/spec/route/shop/mypage/edit/page.screen.md#submission-result`）。
 * マイページは次に開いたとき新しい内容が出るよう、ここで再検証を要求します。
 *
 * @param previous - 直前のフォーム状態
 * @param formData - 送信された `FormData`
 * @returns 検証または更新の結果を表すフォーム状態
 */
export async function updateProfileAction(
  previous: ProfileFormState,
  formData: FormData,
): Promise<ProfileFormState> {
  const submission = createSubmissionTally();
  const state = await updateProfile(formData, submission.onAttempt);

  return carryOpenSubmissions(previous, state, formData, [
    { target: PROFILE_TARGET, conclusion: submission.conclusion },
  ]);
}

/**
 * 送信内容を確かめ、プロフィールを更新する。
 *
 * @param formData - 送信内容
 * @param onAttempt - 試行ごとに、分かったことを受け取る関数
 * @returns 更新の結果
 */
async function updateProfile(
  formData: FormData,
  onAttempt: AttemptObserver,
): Promise<ProfileFormState> {
  const parsed = parseProfileForm(formData);

  if (!parsed.ok) {
    return failedActionState({
      formError: INVALID_INPUT_MESSAGE,
      fieldErrors: parsed.fieldErrors,
    });
  }

  try {
    await updateMyProfile(readViewerField(formData), parsed.profile, onAttempt);
  } catch (error) {
    unstable_rethrow(error);

    if (isUnauthenticated(error)) redirect(loginPath(PROFILE_EDIT_PATH));

    return rejectedFieldsState(error) ?? actionStateFromError(error);
  }

  revalidatePath(MYPAGE_PATH);

  return succeededActionState(undefined);
}

/**
 * 登録の状態を照会できなかったことを記録し、画面に出す文言を選ぶ。
 *
 * @param cause - 照会で投げられたエラー
 * @returns 失敗の分類に対するカタログの文言
 */
function reportLookupFailure(cause: unknown): string {
  reportQuietly(() =>
    getLogger().warn("登録の状態を照会できませんでした", {
      kind: findAppError(cause)?.kind,
    }),
  );

  return (resolveErrorMeta(cause) ?? getDefaultErrorMeta(ErrorKind.INTERNAL)).message;
}

/**
 * 登録の失敗をフォームに伝え、登録済みになっていれば手続きを継続する。
 *
 * @remarks
 * 登録の状態を照会できなければ、照会が拒まれたのだとしても、結果の分からない失敗として返します。照会の
 * 失敗は、登録が成立したかを教えないためです。照会でログインが切れていれば、ログイン画面へ送ります。
 *
 * @param error - 登録で投げられたエラー
 * @param attempt - 登録フォームが属する試行
 * @param returnUrl - 認証後の復帰先
 * @returns 登録操作を続けられないときのフォーム状態
 */
async function handleRegistrationFailure(
  error: unknown,
  attempt: string,
  returnUrl: string,
): Promise<ProfileFormState> {
  if (isUnauthenticated(error)) redirect(loginPath(returnUrl));

  const kind = findAppError(error)?.kind;
  if (
    kind === ErrorKind.CONFLICT ||
    kind === ErrorKind.UNAVAILABLE ||
    kind === ErrorKind.CANCELED ||
    kind === ErrorKind.INTERNAL
  ) {
    let registered: boolean;
    try {
      registered = (await findRegistrationForAttempt(attempt)) === "registered";
    } catch (cause) {
      unstable_rethrow(cause);

      if (isUnauthenticated(cause)) redirect(loginPath(returnUrl));
      return carryViewerRefusal(
        actionStateFromError(cause),
        failedActionState({ formError: reportLookupFailure(cause), kind: ErrorKind.UNAVAILABLE }),
      );
    }
    if (registered) redirect(ONBOARDING_PATH);
    if (kind === ErrorKind.CONFLICT) {
      return failedActionState({ formError: REGISTER_CONFLICT_MESSAGE, kind });
    }
  }
  return rejectedFieldsState(error) ?? actionStateFromError(error);
}

/**
 * 利用者として登録する。
 *
 * @remarks
 * 成立したら登録の画面を開き直し、その画面が戻り先へ送ります
 * （`docs/spec/route/auth/onboarding/page.function.md#submission`）。
 *
 * 冪等キーは画面が載せたものをそのまま渡します（`newIdempotencyKey`）。
 *
 * `409` にだけ専用の文言を当てます。登録を送る前の照会の失敗には、分類を付けません。
 *
 * @param formData - 送信された `FormData`
 * @returns 検証または登録に失敗したときのフォーム状態。成立した場合は redirect するため戻らない。期限を過ぎていて送らなかったときは `expired`
 */
export async function registerAction(formData: FormData): Promise<HeldReply<void, ProfileField>> {
  const attempt = formData.get(REGISTRATION_ATTEMPT_FIELD);
  if (typeof attempt !== "string" || attempt === "") {
    return failedActionState({ formError: BROKEN_REQUEST_MESSAGE });
  }

  let status: Awaited<ReturnType<typeof findRegistrationForAttempt>>;
  let held: Awaited<ReturnType<typeof checkHeld>>;
  try {
    status = await findRegistrationForAttempt(attempt);
    held = await checkHeld({
      operation: REGISTER_OPERATION,
      target: null,
      key: formData.get(IDEMPOTENCY_KEY_FIELD),
      seal: readHeldSeal(formData),
    });
  } catch (error) {
    unstable_rethrow(error);

    if (isUnauthenticated(error)) redirect(loginPath(readRegistrationReturnUrl(formData)));
    return carryViewerRefusal(
      actionStateFromError(error),
      failedActionState({ formError: reportLookupFailure(error) }),
    );
  }
  if (status !== "eligible") redirect(ONBOARDING_PATH);
  if (held.kind === "expired") return { status: "expired" };
  if (held.kind === "mismatched") return failedActionState({ formError: BROKEN_REQUEST_MESSAGE });
  if (held.kind === "person-mismatch") {
    return withoutFailureKind(
      failedActionState({ formError: BROKEN_REQUEST_MESSAGE, kind: ErrorKind.VIEWER_CHANGED }),
    );
  }

  const parsed = parseRegistrationForm(withHeldContent(held.content, formData, [RETURN_URL_FIELD]));

  if (parsed.status === "broken-request") {
    return failedActionState({ formError: BROKEN_REQUEST_MESSAGE });
  }

  if (parsed.status === "invalid-input") {
    return failedActionState({
      formError: INVALID_INPUT_MESSAGE,
      fieldErrors: parsed.fieldErrors,
    });
  }

  const submission = createSubmissionTally();

  try {
    await registerUser(parsed.profile, parsed.idempotencyKey, submission.onAttempt);
  } catch (error) {
    unstable_rethrow(error);

    if (submission.conclusion === "unsent" && !isUnauthenticated(error)) {
      return unsentFailureState("user.register", error);
    }

    return handleRegistrationFailure(error, attempt, parsed.returnUrl);
  }

  redirect(ONBOARDING_PATH);
}

/**
 * 退会する。
 *
 * @remarks
 * 成立したら session は破棄済みなのでトップへ送ります
 * （`docs/spec/route/shop/mypage/page.function.md#account-closure`）。
 *
 * **{@link withdrawMe} が返す送り先を経由してから戻します。** 経由する先を持たない IdP なら
 * 直接トップへ送ります。
 *
 * `409` にだけ専用の文言を当てます。
 *
 * @param previous - 直前のフォーム状態
 * @param formData - 画面を開いた人の値を含む送信内容
 * @returns 失敗したときのフォーム状態。成立した場合は redirect するため戻らない
 */
export async function withdrawAction(
  previous: WithdrawFormState,
  formData: FormData,
): Promise<WithdrawFormState> {
  const submission = createSubmissionTally();
  const state = await withdraw(formData, submission.onAttempt);

  return carryOpenSubmissions(previous, state, formData, [
    { target: WITHDRAW_TARGET, conclusion: submission.conclusion },
  ]);
}

/**
 * 退会し、成立したら次の画面へ送る。
 *
 * @param formData - 画面を開いた人の値を含む送信内容
 * @param onAttempt - 退会の試行ごとに、分かったことを受け取る関数
 * @returns 失敗したときのフォーム状態。成立した場合は redirect するため戻らない
 */
async function withdraw(
  formData: FormData,
  onAttempt: AttemptObserver,
): Promise<WithdrawFormState> {
  let destination: string | null;

  try {
    destination = await withdrawMe(readViewerField(formData), onAttempt);
  } catch (error) {
    if (isUnauthenticated(error)) redirect(loginPath(MYPAGE_PATH));

    if (findAppError(error)?.kind === ErrorKind.CONFLICT) {
      return failedActionState({ formError: WITHDRAW_CONFLICT_MESSAGE, kind: ErrorKind.CONFLICT });
    }

    return actionStateFromError(error);
  }

  redirect(destination ?? "/");
}
