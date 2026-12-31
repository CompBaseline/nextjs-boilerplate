"use server";

import { refresh, revalidatePath } from "next/cache";
import { redirect, unstable_rethrow } from "next/navigation";
import {
  adjustProductStock,
  createProduct,
  discontinueProduct,
  updateProduct,
  uploadProductImage,
} from "@/adapters/server/api/products";
import type { AttemptObserver } from "@/adapters/server/http/request";
import {
  createSubmissionTally,
  type SubmissionTally,
} from "@/adapters/server/http/submission-tally";
import { unsentFailureState } from "@/adapters/server/http/unsent-failure";
import { MAX_UPLOAD_BYTES } from "@/config/http/http.client";
import { findAppError, isUnauthenticated } from "@/errors/app-error";
import { ErrorKind } from "@/errors/error-kind";
import {
  ADMIN_PRODUCT_LIST_PATH,
  ADMIN_PRODUCT_NEW_PATH,
  adminProductDiscontinuePath,
  adminProductEditPath,
  adminProductStockPath,
} from "@/features/admin/paths";
import { toDiscontinueFieldErrors } from "@/features/admin/products/discontinue/discontinue-rejection";
import {
  DISCONTINUE_CONFLICT_MESSAGE,
  type DiscontinueProductState,
} from "@/features/admin/products/discontinue/form-state";
import { parseDiscontinueForm } from "@/features/admin/products/discontinue/parse-discontinue-form";
import {
  PRODUCT_IMAGE_ACCEPT,
  PRODUCT_IMAGE_ACCEPT_LABEL,
} from "@/features/admin/products/field-limits";
import { PRODUCT_FORM_NAMES } from "@/features/admin/products/form-names";
import type {
  ProductFormState,
  ProductImageUploadState,
} from "@/features/admin/products/form-state";
import {
  PRODUCT_DRAFT_OPEN_MESSAGE,
  PRODUCT_DRAFT_TARGET,
  PRODUCT_VERSION_CONFLICT_MESSAGE,
} from "@/features/admin/products/form-state";
import {
  parseProductDraftForm,
  parseProductEditForm,
} from "@/features/admin/products/parse-product-form";
import { STOCK_FORM_NAMES } from "@/features/admin/products/stock/form-names";
import {
  STOCK_OPEN_MESSAGE,
  STOCK_OUT_OF_RANGE_MESSAGE,
  type StockFormState,
} from "@/features/admin/products/stock/form-state";
import { parseStockForm } from "@/features/admin/products/stock/parse-stock-form";
import { loginPath } from "@/features/auth/facade/paths";
import {
  actionStateFromError,
  failedActionState,
  succeededActionState,
} from "@/model/action-state";
import { askToCheckFirst, carryOpenSubmissions } from "@/model/open-submission";
import {
  type ProductDiscontinueResult,
  type ProductId,
  toProductId,
} from "@/model/product/product";
import { readViewerField } from "@/model/viewer";
import { assertAdmin } from "../assert-admin";

const INVALID_INPUT_MESSAGE = "入力内容を確認してください。";

const MISSING_IMAGE_MESSAGE = "画像が選ばれていません。";
const UNSUPPORTED_IMAGE_MESSAGE = `${PRODUCT_IMAGE_ACCEPT_LABEL} のいずれかを選んでください。`;
const OVERSIZED_IMAGE_MESSAGE = "画像が大きすぎます。もっと小さいものを選んでください。";

/**
 * 商品 1 件を読む管理の画面を取り直させる。
 *
 * @remarks
 * 一覧へ送った後に「戻る」で開いたとき、変える前の版や在庫数を出さないためです。
 *
 * @param id - 変えた商品
 */
function revalidateProductScreens(id: ProductId): void {
  revalidatePath(adminProductEditPath(id));
  revalidatePath(adminProductStockPath(id));
  revalidatePath(adminProductDiscontinuePath(id));
}

/**
 * 画像を 1 件アップロードする。
 *
 * @remarks
 * 主体の断言が要る action なので、この層に置きます（[同層の README](../../README.md)）。画面の側は
 * 送信先を受け取るだけです。
 *
 * **画面から受け取った時点でもう一度確かめます。** 送る前の判定はブラウザ側にあり、
 * 送信者が差し替えられます。署名付き URL の経路なら署名ポリシーが担う層がここには無いため、
 * この段が最後の砦です。
 *
 * 形式は宣言された `type` で見ます。これは送信者が付けられる値なので、中身がその形式である
 * ことまでは保証しません。中身の判定は保存する側が持ちます。
 *
 * @param _previous - 直前の action state（本体では参照しない）。
 * @param formData - アップロードする画像を積んだ送信内容。
 * @returns アップロード結果を表す action state。
 */
export async function uploadProductImageAction(
  _previous: ProductImageUploadState,
  formData: FormData,
): Promise<ProductImageUploadState> {
  const viewer = readViewerField(formData);

  try {
    await assertAdmin(ADMIN_PRODUCT_LIST_PATH, viewer);
  } catch (error) {
    unstable_rethrow(error);

    return actionStateFromError(error);
  }

  const image = formData.get(PRODUCT_FORM_NAMES.images);

  if (!(image instanceof File) || image.size === 0) {
    return failedActionState({ formError: MISSING_IMAGE_MESSAGE });
  }

  if (!PRODUCT_IMAGE_ACCEPT.split(",").includes(image.type)) {
    return failedActionState({ formError: UNSUPPORTED_IMAGE_MESSAGE });
  }

  if (image.size > MAX_UPLOAD_BYTES) {
    return failedActionState({ formError: OVERSIZED_IMAGE_MESSAGE });
  }

  try {
    return succeededActionState(await uploadProductImage(viewer, image));
  } catch (error) {
    if (isUnauthenticated(error)) redirect(loginPath(ADMIN_PRODUCT_LIST_PATH));

    return actionStateFromError(error);
  }
}

/**
 * 商品を作る。
 *
 * @remarks
 * 成立したら一覧へ送ります（`docs/spec/route/admin/products/new/page.function.md#on-success-go-to-the-list`）。
 *
 * @param previous - 直前の action state。
 * @param formData - 新規作成フォームの送信内容。
 * @returns 送信結果を表す action state。成立時は一覧へ redirect するため戻らない。
 */
export async function createProductAction(
  previous: ProductFormState,
  formData: FormData,
): Promise<ProductFormState> {
  const submission = createSubmissionTally();
  const state = await createDraft(formData, submission);

  const carried = carryOpenSubmissions(previous, state, formData, [
    { target: PRODUCT_DRAFT_TARGET, conclusion: submission.conclusion },
  ]);

  return askToCheckFirst(carried, formData, PRODUCT_DRAFT_TARGET, PRODUCT_DRAFT_OPEN_MESSAGE);
}

/**
 * 送信内容を確かめ、商品を作る。
 *
 * @param formData - 送信内容
 * @param submission - この送信の集計
 * @returns 失敗の状態。成立時は一覧へ redirect するため戻らない
 */
async function createDraft(
  formData: FormData,
  submission: SubmissionTally,
): Promise<ProductFormState> {
  const viewer = readViewerField(formData);

  try {
    await assertAdmin(ADMIN_PRODUCT_NEW_PATH, viewer);
  } catch (error) {
    unstable_rethrow(error);

    return actionStateFromError(error);
  }

  const parsed = parseProductDraftForm(formData);

  if (!parsed.ok) {
    return failedActionState({ formError: null, fieldErrors: parsed.fieldErrors });
  }

  try {
    await createProduct(viewer, parsed.value, submission.onAttempt);
  } catch (error) {
    unstable_rethrow(error);

    if (isUnauthenticated(error)) redirect(loginPath(ADMIN_PRODUCT_NEW_PATH));

    return actionStateFromError(
      error,
      submission.conclusion === "open" ? PRODUCT_DRAFT_OPEN_MESSAGE : undefined,
    );
  }

  redirect(ADMIN_PRODUCT_LIST_PATH);
}

/**
 * 商品を更新する。
 *
 * @remarks
 * `409` にだけ専用の文言を当てます。カタログの既定文言は分類だけを伝えるもので、拒まれた理由が
 * 「読み込んでからの間に別の人が更新した」ことであるのは、この画面でしか言えません。
 *
 * @param previous - 直前の action state。
 * @param formData - 編集フォームの送信内容。
 * @returns 送信結果を表す action state。成立時は一覧へ redirect するため戻らない。
 */
export async function updateProductAction(
  previous: ProductFormState,
  formData: FormData,
): Promise<ProductFormState> {
  const submission = createSubmissionTally();
  const state = await updateEdited(formData, submission.onAttempt);

  return carryOpenSubmissions(previous, state, formData, [
    { target: readTarget(formData, "id"), conclusion: submission.conclusion },
  ]);
}

/**
 * 送信内容を確かめ、商品を更新する。
 *
 * @param formData - 送信内容
 * @param onAttempt - 試行ごとに、分かったことを受け取る関数
 * @returns 失敗の状態。成立時は一覧へ redirect するため戻らない
 */
async function updateEdited(
  formData: FormData,
  onAttempt: AttemptObserver,
): Promise<ProductFormState> {
  const viewer = readViewerField(formData);

  try {
    await assertAdmin(ADMIN_PRODUCT_LIST_PATH, viewer);
  } catch (error) {
    unstable_rethrow(error);

    return actionStateFromError(error);
  }

  const id = formData.get("id");
  const parsed = parseProductEditForm(formData);

  if (!parsed.ok) {
    return failedActionState({
      formError: parsed.formError ?? null,
      fieldErrors: parsed.fieldErrors,
    });
  }

  if (typeof id !== "string" || id === "") {
    return failedActionState({ formError: INVALID_INPUT_MESSAGE });
  }

  try {
    const productId = toProductId(id);

    await updateProduct(viewer, productId, parsed.value, onAttempt);
    revalidateProductScreens(productId);
  } catch (error) {
    unstable_rethrow(error);

    if (isUnauthenticated(error)) redirect(loginPath(ADMIN_PRODUCT_LIST_PATH));

    if (findAppError(error)?.kind === ErrorKind.CONFLICT) {
      return failedActionState({
        formError: PRODUCT_VERSION_CONFLICT_MESSAGE,
        kind: ErrorKind.CONFLICT,
      });
    }

    return actionStateFromError(error);
  }

  redirect(ADMIN_PRODUCT_LIST_PATH);
}

/**
 * 在庫を動かす。
 *
 * @remarks
 * 送るのは増減量だけです。成立したら一覧へ送ります
 * （`docs/spec/route/admin/products/[id]/stock/page.function.md#on-success-go-to-the-list`）。
 *
 * @param previous - 直前の action state。
 * @param formData - 在庫の増減を指定する送信内容。
 * @returns 送信結果を表す action state。成立時は一覧へ redirect するため戻らない。
 */
export async function adjustProductStockAction(
  previous: StockFormState,
  formData: FormData,
): Promise<StockFormState> {
  const submission = createSubmissionTally();
  const state = await adjustStock(formData, submission);
  const target = readTarget(formData, STOCK_FORM_NAMES.productId);
  const carried = carryOpenSubmissions(previous, state, formData, [
    { target, conclusion: submission.conclusion },
  ]);

  return askToCheckFirst(carried, formData, target, STOCK_OPEN_MESSAGE);
}

/**
 * 送信内容を確かめ、在庫を増減する。
 *
 * @param formData - 送信内容
 * @param submission - この送信の集計
 * @returns 失敗の状態。成立時は一覧へ redirect するため戻らない
 */
async function adjustStock(
  formData: FormData,
  submission: SubmissionTally,
): Promise<StockFormState> {
  const viewer = readViewerField(formData);

  try {
    await assertAdmin(ADMIN_PRODUCT_LIST_PATH, viewer);
  } catch (error) {
    unstable_rethrow(error);

    return actionStateFromError(error);
  }

  const parsed = parseStockForm(formData);

  if (!parsed.ok) {
    return failedActionState({ formError: parsed.formError, fieldErrors: parsed.fieldErrors });
  }

  try {
    await adjustProductStock(viewer, parsed.productId, parsed.delta, submission.onAttempt);
  } catch (error) {
    unstable_rethrow(error);

    if (isUnauthenticated(error)) redirect(loginPath(ADMIN_PRODUCT_LIST_PATH));

    if (findAppError(error)?.kind === ErrorKind.VALIDATION) {
      return failedActionState({
        formError: null,
        fieldErrors: { quantity: [STOCK_OUT_OF_RANGE_MESSAGE] },
        kind: ErrorKind.VALIDATION,
      });
    }

    return actionStateFromError(
      error,
      submission.conclusion === "open" ? STOCK_OPEN_MESSAGE : undefined,
    );
  }

  revalidateProductScreens(parsed.productId);
  redirect(ADMIN_PRODUCT_LIST_PATH);
}

/**
 * 商品を廃番にし、代替クーポンを発行する。
 *
 * @remarks
 * 成立しても画面を移らず、この画面を取り直させます
 * （`docs/spec/route/admin/products/[id]/discontinue/page.function.md#submission`）。進行中の購入が
 * 残って拒まれたとき（`409`）も取り直させ、専用の文言を当てます。
 *
 * @param _previous - 直前の action state（本体では参照しない）。
 * @param formData - 廃番の指示の送信内容。
 * @returns 送信結果を表す action state。成立時は実行の応答を載せる。
 */
export async function discontinueProductAction(
  _previous: DiscontinueProductState,
  formData: FormData,
): Promise<DiscontinueProductState> {
  const viewer = readViewerField(formData);

  try {
    await assertAdmin(ADMIN_PRODUCT_LIST_PATH, viewer);
  } catch (error) {
    unstable_rethrow(error);

    return unsentFailureState("product.discontinue", error);
  }

  const parsed = parseDiscontinueForm(formData);

  if (!parsed.ok) {
    return failedActionState({ formError: parsed.formError, fieldErrors: parsed.fieldErrors });
  }

  const submission = createSubmissionTally();
  let result: ProductDiscontinueResult;

  try {
    result = await discontinueProduct(
      viewer,
      parsed.productId,
      parsed.conditions,
      parsed.idempotencyKey,
      submission.onAttempt,
    );
  } catch (error) {
    unstable_rethrow(error);

    if (isUnauthenticated(error)) redirect(loginPath(ADMIN_PRODUCT_LIST_PATH));

    if (submission.conclusion === "unsent") {
      return unsentFailureState("product.discontinue", error);
    }

    if (findAppError(error)?.kind === ErrorKind.CONFLICT) {
      refresh();

      return failedActionState({
        formError: DISCONTINUE_CONFLICT_MESSAGE,
        kind: ErrorKind.CONFLICT,
      });
    }

    const fieldErrors = toDiscontinueFieldErrors(error);

    if (Object.keys(fieldErrors).length > 0) {
      return failedActionState({ formError: null, fieldErrors, kind: ErrorKind.VALIDATION });
    }

    return actionStateFromError(error);
  }

  refresh();

  return succeededActionState(result);
}

/**
 * 送信内容から、対象の識別子を読む。
 *
 * @param formData - 送信内容
 * @param name - フォームの項目名
 * @returns 識別子。読めなければ null
 */
function readTarget(formData: FormData, name: string): string | null {
  const value = formData.get(name);

  return typeof value === "string" && value !== "" ? value : null;
}
