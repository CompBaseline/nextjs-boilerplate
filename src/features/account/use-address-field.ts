"use client";

import { useCallback, useState } from "react";

import { profileSchema } from "@/model/user/profile-schema";

import type { AddressCompletion, AddressCompletionResult } from "./use-address-completion";
import { useAddressCompletion } from "./use-address-completion";
import type { FieldRegistration, ProfileFields } from "./use-profile-fields";

/**
 * 補完の結果に対応する読み上げ用の文言。
 *
 * @remarks
 * 待機中の文言を持ちません（`docs/spec/route/shop/mypage/edit/page.screen.md#how-address-autocomplete-looks`）。
 * 進行中であることは操作の側が示します。
 */
const COMPLETION_MESSAGES: Readonly<Record<AddressCompletionResult, string>> = {
  idle: "",
  filled: "郵便番号から住所を補完しました。番地から先を入力してください。",
  empty: "この郵便番号に該当する住所が見つかりませんでした。手入力を続けてください。",
  unavailable: "住所の自動入力がいま使えません。都道府県から先を手入力してください。",
};

/**
 * 住所を引ける郵便番号か。
 *
 * @param postalCode - 入力されている値
 * @returns 欄の検証を通る形なら true
 */
function isLookable(postalCode: string): boolean {
  return profileSchema.shape.postalCode.safeParse(postalCode).success;
}

/** {@link useAddressField} が返すもの。 */
export type AddressField = {
  /** 郵便番号の入力欄へ渡す配線。検証のあとに補完も走る。 */
  readonly registration: FieldRegistration;
  /** 検索の操作。 */
  readonly onSearch: () => void;
  /** 取得中の補完を打ち切る。送信した時点で呼び、送った内容のあとに値を変えない。 */
  readonly cancel: () => void;
  /** 取得の最中か。操作を押せなくするのに使う。 */
  readonly searching: boolean;
  /**
   * 補完の機構が使えないと判った状態か。
   *
   * @remarks
   * 該当なしとは分けます。押しても永久に何も起きない操作を押せるままにすると、利用者は
   * 郵便番号を疑って何度も試します。
   */
  readonly unavailable: boolean;
  /** 読み上げ用の文言。何も起きていなければ空。 */
  readonly message: string;
};

/**
 * 郵便番号の入力欄に、住所の補完を足す。
 *
 * @remarks
 * 補完そのもの（取得・候補の突き合わせ・打ち切り）は {@link useAddressCompletion} が持ちます。
 * ここが持つのは**フォームへの当て方**だけです。
 *
 * 検証と補完の両方を blur で走らせます。`register` が返す `onBlur` は検証しか持たないので、
 * 差し替えずに包みます。落とすと、この項目だけ検証されなくなります。
 *
 * 欄の検証を通らない値では引かず、欄の誤りだけを見せます。取得中に値が変わったら打ち切ります。
 * 前の郵便番号の住所を、直している途中の欄へ入れないためです。
 *
 * 補完の結果は、引いた郵便番号が欄に在るあいだだけ見せます。補完の機構が使えないことだけは、
 * 操作を押せない理由なので出したままにします。
 *
 * 番地は補完に含まれないため、町域を入れるのは丁目・番地が空のときだけです。既に書いてある
 * 町域と番地を町域だけで置き換えません。
 *
 * @returns 郵便番号欄の配線・検索操作・取得中の補完を打ち切る操作・取得中かどうか・読み上げ用の文言
 */
export function useAddressField({ fieldOf, getValues, setValue }: ProfileFields): AddressField {
  const applyCompletion = useCallback(
    ({ city, prefecture, town }: AddressCompletion) => {
      if (prefecture !== undefined) {
        setValue("prefecture", prefecture, { shouldValidate: true });
      }

      if (city !== undefined) {
        setValue("city", city, { shouldValidate: true });
      }

      if (town !== undefined && getValues("street") === "") {
        setValue("street", town, { shouldValidate: true });
      }
    },
    [getValues, setValue],
  );

  const { cancel, complete, loading, result } = useAddressCompletion(applyCompletion);

  const [answeredFor, setAnsweredFor] = useState<string | null>(null);

  const lookUp = useCallback(
    async (postalCode: string, options?: { readonly force: boolean }) => {
      await complete(postalCode, options);
      setAnsweredFor(postalCode);
    },
    [complete],
  );

  const onSearch = useCallback(() => {
    const postalCode = getValues("postalCode");

    if (isLookable(postalCode)) {
      void lookUp(postalCode, { force: true });

      return;
    }

    // 触った扱いにしないと、直しても次に focus が外れるまで誤りが残る。
    setValue("postalCode", postalCode, { shouldTouch: true, shouldValidate: true });
  }, [getValues, lookUp, setValue]);

  const unavailable = result === "unavailable";
  const validatingRegistration = fieldOf("postalCode").registration;

  return {
    registration: {
      ...validatingRegistration,
      onChange: async (event) => {
        if (loading) {
          cancel();
        }

        await validatingRegistration.onChange(event);
      },
      onBlur: async (event) => {
        await validatingRegistration.onBlur(event);

        const postalCode = String(event.target.value);

        if (isLookable(postalCode)) {
          await lookUp(postalCode);
        }
      },
    },
    onSearch,
    cancel,
    searching: loading,
    unavailable,
    message:
      unavailable || answeredFor === getValues("postalCode") ? COMPLETION_MESSAGES[result] : "",
  };
}
