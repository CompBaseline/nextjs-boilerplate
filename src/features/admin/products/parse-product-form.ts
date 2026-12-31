import type { FieldErrors } from "@/model/action-state";
import type { ProductDraft, ProductEdit, ProductImageDraft } from "@/model/product/product";
import { toProductCategoryId, toProductStatusId } from "@/model/product/product";

import { instantOf } from "../wall-clock";
import { PRODUCT_FORM_NAMES } from "./form-names";
import { PRODUCT_VERSION_LOST_MESSAGE, type ProductFormField } from "./form-state";
import type { ProductValidatedField } from "./product-rules";
import { PRODUCT_COMMON_VALIDATED_FIELDS, PRODUCT_FIELD_RULES } from "./product-rules";

/** 読み取りの結果。読めた場合だけ値を持つ。 */
export type ProductFormParseResult<T> =
  | { readonly ok: true; readonly value: T }
  | {
      readonly ok: false;
      readonly fieldErrors: FieldErrors<ProductFormField>;
      /** 項目に紐づかない失敗。フォーム全体の前提が崩れているときだけ付く。 */
      readonly formError?: string;
    };

/**
 * 空欄を undefined として読む。form は未入力を空文字として送るため。
 *
 * @param form - 読み取り元の form
 * @param key - 読む項目の名前
 * @returns トリム済みの値。空欄なら undefined
 */
function readText(form: FormData, key: string): string | undefined {
  const value = form.get(key);

  if (typeof value !== "string") return undefined;

  const trimmed = value.trim();

  return trimmed === "" ? undefined : trimmed;
}

/**
 * 画像の一覧を読む。
 *
 * @remarks
 * 表示順は**送られてきた並びそのもの**です。画面が並べ替えた結果がその並びであり、番号を別の欄で
 * 受け取ると、並びと番号のどちらが正かが決まりません。
 *
 * @param form - 読み取り元の form
 * @returns 表示順を保った画像の一覧
 */
function readImages(form: FormData): readonly ProductImageDraft[] {
  return form
    .getAll(PRODUCT_FORM_NAMES.images)
    .filter((value): value is string => typeof value === "string" && value !== "")
    .map((imagePath, index) => ({ imagePath, displaySort: index + 1 }));
}

/**
 * 画面が確定させた公開日時の瞬間を読む。
 *
 * @remarks
 * 入力欄が運ぶ壁時計の値は、入力した人の時間帯でしか瞬間にできません。画面が瞬間を載せる前に
 * 送られたときは、配備先の時間帯で読むとずれた日時が正しい値として保存されるので、読まずに返します。
 *
 * server が描いた入力欄の値が届いたときは、画面が確定させる前に送られています。入力欄がその値のまま
 * なら、添えてある保存済みの瞬間を使います。書き換わっていれば、その瞬間は別の日時を指すので使いません。
 *
 * @param form - 読み取り元の form
 * @returns 確定させた瞬間。運ばれてこないか、読めないか、入力欄と食い違えば undefined
 */
function readPublishedInstant(form: FormData): Date | undefined {
  const rendered = readText(form, PRODUCT_FORM_NAMES.publishedAtRendered);

  if (rendered !== undefined && rendered !== readText(form, PRODUCT_FORM_NAMES.publishedAt)) {
    return undefined;
  }

  return instantOf(readText(form, PRODUCT_FORM_NAMES.publishedAtInstant) ?? "") ?? undefined;
}

/**
 * 版を読む。
 *
 * @remarks
 * 版は利用者が入力する項目ではないため、形の上での判定を持つ項目の一覧には入りません。読めない
 * ときは「編集の前提が失われた」であって、直せる入力の誤りではありません。
 *
 * @param form - 読み取り元の form
 * @returns 版の番号。読めなければ undefined
 */
function readVersion(form: FormData): number | undefined {
  const raw = readText(form, PRODUCT_FORM_NAMES.version);

  if (raw === undefined) return undefined;

  const value = Number(raw);

  return Number.isInteger(value) && value >= 0 ? value : undefined;
}

/** 共通部分の読み取りと、そこで見つかった誤り。 */
type CommonFields = {
  readonly draft: Omit<ProductDraft, "quantity">;
  readonly fieldErrors: Record<string, readonly string[]>;
};

/**
 * 判定を掛けずに、項目の値だけを読む。
 *
 * @param form - 読み取り元の form
 * @param field - 読む項目
 * @returns トリム済みの値。読めなければ空文字
 */
function read(form: FormData, field: ProductValidatedField): string {
  const raw = form.get(PRODUCT_FORM_NAMES[field]);

  return (typeof raw === "string" ? raw : "").trim();
}

/**
 * 1 項目を読み、形の上での判定に掛ける。
 *
 * @remarks
 * **判定と文言は {@link PRODUCT_FIELD_RULES} が持ちます。**同じ判定を画面の側も通るため、ここへ
 * 書き写すと同じ誤りに 2 通りの言い方が生まれ、片方だけを直せます。
 *
 * @param form - 読み取り元の form
 * @param field - 判定する項目
 * @param fieldErrors - 見つかった誤りを書き込む先
 * @returns トリム済みの値
 */
function check(
  form: FormData,
  field: ProductValidatedField,
  fieldErrors: Record<string, readonly string[]>,
): string {
  const raw = form.get(PRODUCT_FORM_NAMES[field]);
  const value = typeof raw === "string" ? raw : "";
  const message = PRODUCT_FIELD_RULES[field](value);

  if (message !== undefined) fieldErrors[field] = [message];

  return value.trim();
}

/**
 * 共通項目を読み、形の上での判定に掛ける。
 *
 * @param form - 読み取り元の form
 * @returns 共通部分の読み取り結果と、見つかった誤り
 */
function parseCommon(form: FormData): CommonFields {
  const fieldErrors: Record<string, readonly string[]> = {};

  // 判定は名簿を回して掛ける。1 件ずつ書き並べると、項目を足したときに書き漏らした項目だけが
  // 判定を通らずに素通しする。値の写し方は項目ごとに違うので、そちらは下で個別に読む。
  for (const field of PRODUCT_COMMON_VALIDATED_FIELDS) check(form, field, fieldErrors);

  const name = read(form, "name");
  const price = read(form, "price");
  const categoryId = toProductCategoryId(read(form, "categoryId"));
  const statusId = toProductStatusId(read(form, "statusId"));
  const threshold = read(form, "stockWarningThreshold");
  const publishedAt = read(form, "publishedAt");
  // 形として読めないことは規則が既に言っている。重ねて言うと、同じ項目に 2 つの文言が並ぶ。
  const instant =
    publishedAt === "" || fieldErrors["publishedAt"] !== undefined
      ? null
      : readPublishedInstant(form);

  if (instant === undefined) {
    fieldErrors["publishedAt"] = [
      ...(fieldErrors["publishedAt"] ?? []),
      "公開日時を確定できませんでした。入力し直してください。",
    ];
  }

  return {
    draft: {
      name,
      description: readText(form, PRODUCT_FORM_NAMES.description) ?? null,
      price,
      stockWarningThreshold: threshold === "" ? null : Number(threshold),
      categoryId,
      statusId,
      publishedAt: instant ?? null,
      images: readImages(form),
    },
    fieldErrors,
  };
}

/**
 * 作成のフォームを読む。
 *
 * @remarks
 * 検証をここに置くのは、**送信の編成と入力の読み取りを分ける**ためです。ここが持つのは form の
 * 綴りと、利用者へ返す文言までで、業務としての妥当性は backend が決めます。
 *
 * @param form - 送信されたフォームの中身
 * @returns 読み取りの結果
 */
export function parseProductDraftForm(form: FormData): ProductFormParseResult<ProductDraft> {
  const { draft, fieldErrors } = parseCommon(form);

  const quantity = check(form, "quantity", fieldErrors);

  if (Object.keys(fieldErrors).length > 0) {
    return { ok: false, fieldErrors };
  }

  return { ok: true, value: { ...draft, quantity: Number(quantity) } };
}

/**
 * 編集のフォームを読む。
 *
 * @remarks
 * 版を必ず要求します。読み込んだ時点の版が無いまま送ると、その間の他者の更新を黙って消します。
 *
 * @param form - 送信されたフォームの中身
 * @returns 読み取りの結果
 */
export function parseProductEditForm(form: FormData): ProductFormParseResult<ProductEdit> {
  const { draft, fieldErrors } = parseCommon(form);

  const version = readVersion(form);

  // 版が無いまま先へ進ませない。既定値へ倒すと、読み込んでいない版で他者の更新を上書きする。
  // これは項目の誤りではないので、項目へ相乗りさせない。相乗りさせると要約がその項目の名前を
  // 前置きし、直しようのない入力欄を指す導線が出る。
  if (version === undefined) {
    return { ok: false, fieldErrors, formError: PRODUCT_VERSION_LOST_MESSAGE };
  }

  if (Object.keys(fieldErrors).length > 0) {
    return { ok: false, fieldErrors };
  }

  return { ok: true, value: { ...draft, version } };
}
