import { formDataOf } from "@/model/held-submission/held-form";
import type { HeldContent } from "@/model/held-submission/held-value";

import { COUPON_DISCOUNT_FORM_NAMES, readCouponDiscountValues } from "../../coupon-discount";
import { type CouponScopeValues, readCouponScopeValues } from "../../coupon-scope";
import { couponFieldsOf } from "../../coupon-summary";
import type { CouponFormInputs } from "../../use-coupon-form-values";
import { instantToWallClock } from "../../wall-clock";
import { type CampaignOwnValues, normalizeCampaignCode, submissionOf } from "./campaign-rules";
import { CAMPAIGN_FORM_NAMES, CAMPAIGN_PRODUCT_NAME_FIELD } from "./form-names";
import type { CampaignOwnField } from "./form-state";

export function campaignContentOf({
  own: typed,
  discount,
  scope,
}: CouponFormInputs<CampaignOwnField>): HeldContent {
  const { own } = submissionOf(typed, discount, scope);
  const coupon = couponFieldsOf(discount, scope).map(
    ([name, value]) => [name, isAmount(name) ? withoutLeadingZeros(value) : value] as const,
  );

  return [
    [CAMPAIGN_FORM_NAMES.code, normalizeCampaignCode(own.code)],
    [CAMPAIGN_FORM_NAMES.startsAt, own.startsAt],
    [CAMPAIGN_FORM_NAMES.endsAt, own.endsAt],
    [CAMPAIGN_FORM_NAMES.couponExpiresAt, own.couponExpiresAt],
    [CAMPAIGN_FORM_NAMES.usableFrom, own.usableFrom],
    [CAMPAIGN_FORM_NAMES.totalLimit, withoutLeadingZeros(own.totalLimit)],
    [CAMPAIGN_FORM_NAMES.perUserLimit, withoutLeadingZeros(own.perUserLimit)],
    [CAMPAIGN_FORM_NAMES.minPurchaseAmount, withoutLeadingZeros(own.minPurchaseAmount)],
    ...coupon,
    ...productNameOf(scope),
  ];
}

export function campaignValuesOf(content: HeldContent): CouponFormInputs<CampaignOwnField> {
  const formData = formDataOf(content);
  const textOf = (name: string): string => {
    const value = formData.get(name);

    return typeof value === "string" ? value : "";
  };
  const own: CampaignOwnValues = {
    code: textOf(CAMPAIGN_FORM_NAMES.code),
    startsAt: instantToWallClock(textOf(CAMPAIGN_FORM_NAMES.startsAt)),
    endsAt: instantToWallClock(textOf(CAMPAIGN_FORM_NAMES.endsAt)),
    couponExpiresAt: instantToWallClock(textOf(CAMPAIGN_FORM_NAMES.couponExpiresAt)),
    usableFrom: instantToWallClock(textOf(CAMPAIGN_FORM_NAMES.usableFrom)),
    totalLimit: textOf(CAMPAIGN_FORM_NAMES.totalLimit),
    perUserLimit: textOf(CAMPAIGN_FORM_NAMES.perUserLimit),
    minPurchaseAmount: textOf(CAMPAIGN_FORM_NAMES.minPurchaseAmount),
  };

  return {
    own,
    discount: readCouponDiscountValues(formData),
    scope: {
      ...readCouponScopeValues(formData),
      productName: textOf(CAMPAIGN_PRODUCT_NAME_FIELD),
    },
  };
}

function withoutLeadingZeros(digits: string): string {
  return digits.replace(/^0+(?=\d)/, "");
}

function isAmount(name: string): boolean {
  return name === COUPON_DISCOUNT_FORM_NAMES.value || name === COUPON_DISCOUNT_FORM_NAMES.maxAmount;
}

function productNameOf({ kind, productName }: CouponScopeValues): HeldContent {
  return kind === "product" ? [[CAMPAIGN_PRODUCT_NAME_FIELD, productName]] : [];
}
