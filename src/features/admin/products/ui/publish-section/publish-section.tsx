"use client";

import { useCallback, useSyncExternalStore } from "react";

import { Button } from "@/components/design-system/action/button/button";
import type { AdminSelectOption } from "../../../ui/select-field/select-field";
import { AdminSelectField } from "../../../ui/select-field/select-field";
import { AdminTextField } from "../../../ui/text-field/text-field";
import { instantToWallClock, wallClockToInstant } from "../../../wall-clock";
import { PRODUCT_FORM_NAMES } from "../../form-names";
import { controlIdOf } from "../../form-sections";
import type { ProductFormValues } from "../../use-product-values";

/**
 * 描いた場所は変わらない。購読しないので、解除も何もしない。
 *
 * @returns 何もしない解除関数。
 */
function subscribeToNothing(): () => void {
  return () => undefined;
}

/**
 * ブラウザで描いているか。
 *
 * @remarks
 * server の描画と最初の描画では false です。effect で後から切り替えると、mount した直後にもう
 * 1 回描き直すことになります。
 *
 * @returns ブラウザで描いていれば true
 */
function useIsInBrowser(): boolean {
  return useSyncExternalStore(
    subscribeToNothing,
    () => true,
    () => false,
  );
}

/**
 * 入力された公開日時を、送る瞬間へ確定させる。
 *
 * @param wallClock - 入力欄の値
 * @param saved - 保存されている公開日時。無ければ空文字
 * @returns 送る瞬間。入力欄が保存されている日時を指したままなら、秒より下も含めて保存されている値
 */
function toPublishedInstant(wallClock: string, saved: string): string {
  return wallClock === instantToWallClock(saved) ? saved : wallClockToInstant(wallClock);
}

/** `ProductPublishSection` の props。 */
export type ProductPublishSectionProps = {
  /** 入力欄の `id` の前置き。 */
  idPrefix: string;
  /** 選べる状態。 */
  statusOptions: readonly AdminSelectOption[];
  /** 入力の状態と操作。 */
  form: ProductFormValues;
  /**
   * 保存されている公開日時。
   *
   * @defaultValue 保存されていない扱い
   */
  savedPublishedAt?: Date | null;
};

/**
 * 公開の扱い。
 *
 * @remarks
 * 状態と公開日時を同じ段に置きます。どちらも「この商品を今どう扱うか」を決めるもので、片方だけを
 * 見て決められません。
 *
 * **状態は在庫・販売の状態であり、公開の可否とは別の軸です。** 公開されるかどうかは公開日時が
 * 決めます。
 *
 * 未公開へ戻す操作を別に置きます。`datetime-local` は年・月・日・時・分がそれぞれ独立した区画で、
 * 空へ戻すには区画の数だけ消す操作が要ります。「公開をやめる」という 1 つの意図に対して操作が
 * 複数回要るのは、意図と操作の粒度が合っていません。
 *
 * 公開日時は、入力した人の時間帯で確定させた瞬間を添えて送ります。確定できるのはブラウザだけなので、
 * server の描画には、保存されている瞬間と、入力欄に描いた値を載せます。ブラウザで描き直す前に送られても、
 * 読む側は、入力欄が描いたままのときだけ、保存されている瞬間を使えます。
 *
 * @param props - 入力欄の `id` の前置き・選べる状態・入力の状態と操作。
 */
export function ProductPublishSection({
  form,
  idPrefix,
  savedPublishedAt = null,
  statusOptions,
}: ProductPublishSectionProps) {
  const { errors, setValue, touch, values } = form;

  const changeStatus = useCallback(
    (value: string) => {
      setValue("statusId", value);
      touch("statusId");
    },
    [setValue, touch],
  );
  const changePublishedAt = useCallback(
    (value: string) => setValue("publishedAt", value),
    [setValue],
  );
  const leavePublishedAt = useCallback(() => touch("publishedAt"), [touch]);

  const isInBrowser = useIsInBrowser();
  const savedInstant = savedPublishedAt?.toISOString() ?? "";
  const unpublish = useCallback(() => setValue("publishedAt", ""), [setValue]);

  return (
    <div className="grid gap-6">
      <input
        name={PRODUCT_FORM_NAMES.publishedAtInstant}
        type="hidden"
        value={isInBrowser ? toPublishedInstant(values.publishedAt, savedInstant) : savedInstant}
      />
      {isInBrowser ? null : (
        <input
          name={PRODUCT_FORM_NAMES.publishedAtRendered}
          type="hidden"
          value={values.publishedAt}
        />
      )}
      <AdminSelectField
        controlId={controlIdOf(idPrefix, "statusId")}
        label="状態"
        message={errors.statusId?.[0]}
        name={PRODUCT_FORM_NAMES.statusId}
        onValueChange={changeStatus}
        options={statusOptions}
        value={values.statusId}
      />
      <div className="grid gap-2">
        <AdminTextField
          controlId={controlIdOf(idPrefix, "publishedAt")}
          description="空欄のままにすると未公開です。"
          label="公開日時"
          message={errors.publishedAt?.[0]}
          name={PRODUCT_FORM_NAMES.publishedAt}
          onLeave={leavePublishedAt}
          onValueChange={changePublishedAt}
          required={false}
          type="datetime-local"
          value={values.publishedAt}
        />
        <div>
          <Button
            disabled={values.publishedAt === ""}
            onClick={unpublish}
            size="sm"
            type="button"
            variant="outline"
          >
            非公開にする
          </Button>
        </div>
      </div>
    </div>
  );
}
