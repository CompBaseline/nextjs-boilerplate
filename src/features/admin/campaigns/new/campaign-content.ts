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

/**
 * 画面が持つ欄の値を、預けて送る内容にする。
 *
 * @remarks
 * **ブラウザで呼びます。** 日時を、入力した人の時間帯で瞬間へ確定させるためです。値は送信先が読む形へ揃えます。
 *
 * @returns 送る内容
 */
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

/**
 * 預けて送った内容を、画面が持つ欄の値へ戻す。
 *
 * @remarks
 * **ブラウザで呼びます。** 瞬間を、見ている人の時間帯の日時へ戻すためです。
 *
 * @param content - 送った内容
 * @returns 欄の値
 */
export function campaignValuesOf(content: HeldContent): CouponFormInputs<CampaignOwnField> {
  const formData = formDataOf(content);
  /**
   * 項目の値を文字列で読む。
   *
   * @param name - 項目の名前
   * @returns 値。無ければ空の文字列
   */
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

/**
 * 数の綴りから、先頭の余分な 0 を落とす。小数の桁は変えない。
 *
 * @param digits - 数の綴り
 * @returns 落とした綴り
 */
function withoutLeadingZeros(digits: string): string {
  return digits.replace(/^0+(?=\d)/, "");
}

/**
 * クーポンの項目が、額か率を持つかを答える。
 *
 * @param name - 項目の名前
 * @returns 額か率を持つなら true
 */
function isAmount(name: string): boolean {
  return name === COUPON_DISCOUNT_FORM_NAMES.value || name === COUPON_DISCOUNT_FORM_NAMES.maxAmount;
}

/**
 * 商品を選んだときだけ、選んだ商品の名前を載せる。
 *
 * @returns 名前を載せる項目。商品を選んでいなければ空
 */
function productNameOf({ kind, productName }: CouponScopeValues): HeldContent {
  return kind === "product" ? [[CAMPAIGN_PRODUCT_NAME_FIELD, productName]] : [];
}
