import type { ActionState } from "../action-state";
import { IDEMPOTENCY_KEY_FIELD } from "../idempotency-key";
import { VIEWER_FIELD } from "../viewer";
import type { HeldContent } from "./held-value";

/** 封を載せるフォーム項目の名前。 */
export const HELD_SEAL_FIELD = "heldSeal";

/** 画面が送信を預ける場所。`person` は画面を開いた人の照合値、`heldKey` は保存キー。言い切れなければ、どちらも空。 */
export type HeldSeat = { readonly person: string; readonly heldKey: string };

/** 封をした送信。内容は封の中にだけある。 */
export type HeldDelivery = {
  /** 送信のキー。 */
  readonly key: string;
  readonly seal: string;
};

/** 封をした送信への答え。`expired` は、期限を過ぎていたので送っていないこと。 */
export type HeldReply<T, TField extends string = string> =
  | ActionState<T, TField>
  | { readonly status: "expired" };

/**
 * 送る内容を `FormData` に組む。値が並びなら、同じ名前で 1 つずつ載せる。
 *
 * @param content - 送る内容
 * @returns 組んだ `FormData`
 */
export function formDataOf(content: HeldContent): FormData {
  const formData = new FormData();
  for (const [name, value] of content) {
    for (const item of typeof value === "string" ? [value] : value) formData.append(name, item);
  }

  return formData;
}

/**
 * 封をした送信を、Server Action へ渡す `FormData` に組む。
 *
 * @param delivery - 封をした送信
 * @param viewer - 画面を開いた人の照合値
 * @param outside - 封に入れない、いまの画面の値。送り直すときも、送る画面の値を載せる
 * @returns 組んだ `FormData`
 * @defaultValue `outside` は空
 */
export function toHeldFormData(
  { key, seal }: HeldDelivery,
  viewer: string,
  outside: Readonly<Record<string, string>> = {},
): FormData {
  const formData = new FormData();
  for (const [name, value] of Object.entries(outside)) formData.set(name, value);
  formData.set(VIEWER_FIELD, viewer);
  formData.set(IDEMPOTENCY_KEY_FIELD, key);
  formData.set(HELD_SEAL_FIELD, seal);

  return formData;
}

/**
 * `FormData` に載った封を読む。
 *
 * @param formData - 送信された内容
 * @returns 封。載っていなければ空文字
 */
export function readHeldSeal(formData: FormData): string {
  const seal = formData.get(HELD_SEAL_FIELD);

  return typeof seal === "string" ? seal : "";
}

/**
 * 封から出した内容に、封の外で届いた値を合わせて、検証が読む `FormData` に組む。
 *
 * @remarks
 * 内容の項目が封の外で届いても読みません。戻す内容と送る内容が、いつも同じになります。
 *
 * @param content - 封から出した内容
 * @param received - 届いた `FormData`
 * @param outside - 封の外から読む項目の名前。内容に同じ名前があれば、届いた値を採る
 * @returns 組んだ `FormData`
 */
export function withHeldContent(
  content: HeldContent,
  received: FormData,
  outside: readonly string[],
): FormData {
  const formData = formDataOf(content);
  for (const name of [IDEMPOTENCY_KEY_FIELD, ...outside]) {
    formData.delete(name);
    for (const value of received.getAll(name)) formData.append(name, value);
  }

  return formData;
}

/**
 * 送る内容から、欄 1 つの文を取り出す。
 *
 * @param content - 送る内容
 * @param name - 欄の名前
 * @returns 欄の文。欄が無いか、値が並びなら空文字
 */
export function heldTextOf(content: HeldContent, name: string): string {
  const value = content.find(([field]) => field === name)?.[1];

  return typeof value === "string" ? value : "";
}
