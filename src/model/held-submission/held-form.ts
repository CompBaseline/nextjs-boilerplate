import type { ActionState } from "../action-state";
import { IDEMPOTENCY_KEY_FIELD } from "../idempotency-key";
import { VIEWER_FIELD } from "../viewer";
import type { HeldContent } from "./held-value";

/** 封を載せるフォーム項目の名前。 */
export const HELD_SEAL_FIELD = "heldSeal";

/** 画面が送信を預ける場所。`person` は画面を開いた人の照合値、`heldKey` は保存キー。言い切れなければ、どちらも空。 */
export type HeldSeat = { readonly person: string; readonly heldKey: string };

/** 封をした送信。 */
export type HeldDelivery = {
  /** 送信のキー。 */
  readonly key: string;
  readonly content: HeldContent;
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
  { key, content, seal }: HeldDelivery,
  viewer: string,
  outside: Readonly<Record<string, string>> = {},
): FormData {
  const formData = formDataOf(content);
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
