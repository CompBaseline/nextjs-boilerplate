"use client";

import { type ChangeEvent, useCallback, useId } from "react";

import { Label } from "@/components/design-system/form/label/label";
import { SelectNative } from "@/components/design-system/form/select-native/select-native";
import { FILTER_KEY, toSelectedValue } from "../../../facade/list-url/list-url";
import { useProductFilterDraft } from "../../filter-draft";
import type { FilterOption } from "../../query";

/** `ProductSortSelect` の props。 */
export type ProductSortSelectProps = {
  /** 選べる並び順。 */
  options: readonly FilterOption[];
};

/**
 * 一覧の並び替え。
 *
 * @remarks
 * 幅によらず選んだ時点で反映します（[画面要件](../../../../../../docs/spec/route/shop/products/page.screen.md#responsive-layout)）。
 *
 * `select` を使い、小さい画面でも端末の標準の選択 UI を利用できるようにします。
 */
export function ProductSortSelect({ options }: ProductSortSelectProps) {
  const { requested, pending, amend } = useProductFilterDraft();
  const fieldId = useId();

  const change = useCallback(
    (event: ChangeEvent<HTMLSelectElement>) => {
      const order = event.target.value;

      amend((current) => ({ ...current, [FILTER_KEY.SORT]: order }));
    },
    [amend],
  );

  return (
    <div className="flex items-center gap-2">
      <Label className="shrink-0" htmlFor={fieldId}>
        並び替え
      </Label>
      <SelectNative
        aria-busy={pending}
        id={fieldId}
        onChange={change}
        value={toSelectedValue(requested, FILTER_KEY.SORT)}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </SelectNative>
    </div>
  );
}
