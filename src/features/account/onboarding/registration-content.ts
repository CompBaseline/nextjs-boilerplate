import { heldTextOf } from "@/model/held-submission/held-form";
import type { HeldContent } from "@/model/held-submission/held-value";
import type { ProfileInput } from "@/model/user/profile-schema";

import { REGISTRATION_FIELDS } from "./steps";

export function registrationContentOf(values: ProfileInput): HeldContent {
  return REGISTRATION_FIELDS.map((field) => [field, values[field] ?? ""] as const);
}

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
