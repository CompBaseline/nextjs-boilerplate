import { findAppError } from "@/errors/app-error";
import { getDefaultErrorMeta, resolveErrorMeta } from "@/errors/error-catalog";
import { ErrorKind } from "@/errors/error-kind";

/**
 * 項目ごとの失敗の文言。値が無い項目は成功しているか、まだ検証していない。
 *
 * @remarks
 * 1 項目に複数の文言を持てる形にしています。検証は 1 項目につき複数の規則を当てるため、
 * 先頭だけを残す形にすると「なぜ通らないか」の残りが黙って落ちます。いくつ見せるかは
 * 表示側の判断です。
 */
export type FieldErrors<TField extends string = string> = Readonly<
  Partial<Record<TField, readonly string[]>>
>;

/**
 * Server Action が画面へ返す結果。
 *
 * @remarks
 * Server Action ごとに戻り値の形を発明しないための共通の器です。入力検証が返す項目エラーも、
 * 結果の通知手段の選択も、この形を入力に取ります。
 *
 * `useActionState` へ渡す値は表示用のデータで構成します。日時は文字列、失敗は文言と分類で表します
 * （[README](./README.md#how-display-types-are-shaped)）。
 *
 * @typeParam T - 成功時に画面へ返す値
 * @typeParam TField - 項目エラーのキーになり得る項目名
 */
export type ActionState<T, TField extends string = string> =
  | { readonly status: "idle" }
  | { readonly status: "success"; readonly value: T }
  | {
      readonly status: "error";
      /** フォーム全体に対する文言。どの項目にも紐づかない失敗を表す。無ければ null。 */
      readonly formError: string | null;
      /** 項目ごとの文言。どの項目にも紐づかない失敗では省略される。 */
      readonly fieldErrors?: FieldErrors<TField>;
      /**
       * 何が起きたかの分類。
       *
       * @remarks
       * **文言と別に持ちます。**画面が失敗の種類で出し分ける（衝突なら読み込み直す導線を添える、
       * など）とき、文言そのものを合図にすると、文言へ動的な要素を足した瞬間に出し分けが黙って
       * 壊れます。「何が起きたか」は機械向け、「何を言うか」は人間向けで、変更の理由が違います。
       */
      readonly kind?: ErrorKind;
      /**
       * 誰がログインしているかを理由に断られたか。
       *
       * @remarks
       * 分類を外した失敗にも残ります。送信が成立したかは表さないので、鍵の扱いや、結果が分からないことの
       * 判断には使いません。
       */
      readonly viewerRefused?: true;
    };

const VIEWER_REFUSALS: ReadonlySet<ErrorKind | undefined> = new Set([
  ErrorKind.UNAUTHENTICATED,
  ErrorKind.PERMISSION_DENIED,
  ErrorKind.VIEWER_CHANGED,
]);

/**
 * 誰がログインしているかを理由に断られた分類かを答える。
 *
 * @param kind - 失敗の分類。分類が無ければ undefined
 * @returns ログインしていない、役割が足りない、画面を開いた人と違う、のどれかなら true
 */
export function isViewerRefusal(kind: ErrorKind | undefined): boolean {
  return VIEWER_REFUSALS.has(kind);
}

/**
 * まだ送信していない状態。`useActionState` の初期値に渡す。
 *
 * @typeParam T - 成功時に画面へ返す値
 * @typeParam TField - 項目エラーのキーになり得る項目名
 * @returns 送信前を表す状態
 */
export function idleActionState<T, TField extends string = string>(): ActionState<T, TField> {
  return { status: "idle" };
}

/**
 * 成功した状態。
 *
 * @typeParam T - 成功時に画面へ返す値
 * @typeParam TField - 項目エラーのキーになり得る項目名
 * @param value - 成功時に画面へ返す値
 * @returns 渡した値を載せた成功の状態
 */
export function succeededActionState<T, TField extends string = string>(
  value: T,
): ActionState<T, TField> {
  return { status: "success", value };
}

/**
 * 失敗した状態。フォーム全体の文言・項目ごとの文言・分類は、いずれも省略できる。
 *
 * @remarks
 * 分類が、誰がログインしているかを理由に断られたものなら、その印も付けます。
 *
 * @typeParam T - 成功時に画面へ返す値
 * @typeParam TField - 項目エラーのキーになり得る項目名
 * @param options - フォーム全体の文言・項目ごとの文言・分類。省略時はすべて空
 * @returns 組み立てた失敗の状態
 */
export function failedActionState<T, TField extends string = string>(
  options: { formError?: string | null; fieldErrors?: FieldErrors<TField>; kind?: ErrorKind } = {},
): ActionState<T, TField> {
  return {
    status: "error",
    formError: options.formError ?? null,
    fieldErrors: options.fieldErrors,
    kind: options.kind,
    viewerRefused: isViewerRefusal(options.kind) ? true : undefined,
  };
}

/**
 * 投げられたエラーを失敗の状態へ写す。
 *
 * @remarks
 * 文言は、渡されなければ `errors` カタログが分類ごとに持つものを使います。Server Action の
 * 数だけ同じ失敗に別の文言が付くのを避けるため、渡すのは、その操作でしか言えないことがあるときだけに
 * します。
 *
 * 分類の付いていないエラーは `internal` として扱います。文言を付けずに返すと、画面には
 * 「失敗したが理由の表示は無い」状態が出ます。原因の詳細は外へ出せませんが、失敗したことは
 * 伝わらなければなりません。
 *
 * @typeParam T - 成功時に画面へ返す値
 * @typeParam TField - 項目エラーのキーになり得る項目名
 * @param error - 投げられた値
 * @param formError - カタログの文言の代わりに載せる文言
 * @returns 文言と分類を載せた失敗の状態
 */
export function actionStateFromError<T, TField extends string = string>(
  error: unknown,
  formError?: string,
): ActionState<T, TField> {
  const kind = findAppError(error)?.kind ?? ErrorKind.INTERNAL;
  const meta = resolveErrorMeta(error) ?? getDefaultErrorMeta(ErrorKind.INTERNAL);

  return failedActionState({ formError: formError ?? meta.message, kind });
}

/**
 * 失敗の状態から、分類だけを外す。誰がログインしているかを理由に断られた印は残す。
 *
 * @typeParam T - 成功時に画面へ返す値
 * @typeParam TField - 項目エラーのキーになり得る項目名
 * @param state - 外す前の状態
 * @returns 分類を持たない失敗の状態。失敗でなければ `state` のまま
 */
export function withoutFailureKind<T, TField extends string = string>(
  state: ActionState<T, TField>,
): ActionState<T, TField> {
  return state.status === "error" ? { ...state, kind: undefined } : state;
}

/**
 * 誰がログインしているかを理由に断られた印を、別の失敗へ移す。
 *
 * @remarks
 * 断られた理由の代わりに、結果が分からないことなどを伝えるときに使います。文言と分類は `to` のままです。
 *
 * @typeParam T - 成功時に画面へ返す値
 * @typeParam TField - 項目エラーのキーになり得る項目名
 * @param from - 起きた失敗
 * @param to - 代わりに画面へ返す失敗
 * @returns `from` に印があり、`to` が失敗なら、印を付けた `to`。それ以外は `to` のまま
 */
export function carryViewerRefusal<T, TField extends string = string>(
  from: ActionState<unknown>,
  to: ActionState<T, TField>,
): ActionState<T, TField> {
  return isRefusedForViewer(from) && to.status === "error" ? { ...to, viewerRefused: true } : to;
}

/**
 * 誰がログインしているかを理由に断られた結果かを答える。
 *
 * @param state - Server Action の結果
 * @returns 印の付いた失敗なら true
 */
export function isRefusedForViewer(state: ActionState<unknown>): boolean {
  return state.status === "error" && state.viewerRefused === true;
}
