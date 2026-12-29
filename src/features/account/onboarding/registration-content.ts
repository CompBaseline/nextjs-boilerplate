import { heldTextOf } from "@/model/held-submission/held-form";
import type { HeldContent } from "@/model/held-submission/held-value";
import type { ProfileInput } from "@/model/user/profile-schema";

import { REGISTRATION_FIELDS } from "./steps";

/**
 * 登録の欄の値を、預けて送る内容にする。
 *
 * @param values - 欄の値
 * @returns 送る内容
 */
export function registrationContentOf(values: ProfileInput): HeldContent {
  return REGISTRATION_FIELDS.map((field) => [field, values[field] ?? ""] as const);
}

/**
 * 預けて送った内容を、登録の欄の値へ戻す。
 *
 * @param content - 送った内容
 * @returns 欄の値。内容に無い欄は空文字
 */
export function registrationValuesOf(content: HeldContent): ProfileInput {
  return {
    lastName: heldTextOf(content, "lastName"),
    firstName: heldTextOf(content, "firstName"),
    email: heldTextOf(content, "email"),
    phone: heldTextOf(content, "phone"),
    postalCode: heldTextOf(content, "postalCode"),
    prefecture: heldTextOf(content, "prefecture"),
    city: heldTextOf(content, "city"),
    street: heldTextOf(content, "street"),
    building: heldTextOf(content, "building"),
  };
}
