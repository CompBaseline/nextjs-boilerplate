"use client";

import Link from "next/link";
import { type ComponentProps, useCallback } from "react";

import { Button } from "@/components/design-system/action/button/button";
import { FilterBarActiveFilters, FilterChip } from "@/components/patterns/filter-bar/filter-bar";
import {
  PRODUCT_LIST_PATH,
  type ProductListSelection,
  toProductListHref,
} from "../../../facade/list-url/list-url";
import { type ActiveFilter, toActiveFilters } from "../../active-filters";
import { useProductFilterDraft } from "../../filter-draft";
import type { FilterOption } from "../../query";

type NavigateHandler = NonNullable<ComponentProps<typeof Link>["onNavigate"]>;

/** `ProductActiveFilters` の props。 */
export type ProductActiveFiltersProps = {
  /** 選べる分類。条件の表示名に使う。 */
  categories: readonly FilterOption[];
  /** いま一覧に効いている条件。 */
  selection: ProductListSelection;
};

/**
 * 条件も並びも、すべて外す。
 *
 * @returns 何も指定しない条件。
 */
const removeAll = (): ProductListSelection => ({});

/**
 * link の移動を、下書きの側の反映に置き換える。
 *
 * @param edit - 条件の外し方。
 * @returns link の `onNavigate` へ渡す関数。
 */
function useAmendOnNavigate(
  edit: (current: ProductListSelection) => ProductListSelection,
): NavigateHandler {
  const { amend } = useProductFilterDraft();

  return useCallback(
    (event) => {
      event.preventDefault();
      amend(edit);
    },
    [amend, edit],
  );
}

/** 条件 1 件と、その解除操作。 */
function ActiveFilterChip({
  filter,
}: {
  /** 並べる条件と、その外し方。 */
  filter: ActiveFilter;
}) {
  const { requested } = useProductFilterDraft();
  const onNavigate = useAmendOnNavigate(filter.remove);

  return (
    <FilterChip
      label={filter.label}
      onNavigate={onNavigate}
      removeHref={toProductListHref(filter.remove(requested))}
      value={filter.value}
    />
  );
}

/**
 * いま効いている条件の並びと、まとめて外す操作。
 *
 * @remarks
 * 並べるのは、一覧に効いている条件です。外した先は、一覧へ反映しようとしている条件から作ります。
 * 応答の前に続けて使っても、先の変更が残ります。
 *
 * 外す操作は link のままなので、別のタブでも開けます。
 *
 * @see Storybook `Features/Products/List/ActiveFilters`
 */
export function ProductActiveFilters({ categories, selection }: ProductActiveFiltersProps) {
  "use memo";

  const filters = toActiveFilters(categories, selection);
  const clearAll = useAmendOnNavigate(removeAll);

  return (
    <div className="flex items-end justify-between gap-4">
      <FilterBarActiveFilters className="min-w-0 flex-1">
        {filters.map((filter) => (
          <ActiveFilterChip filter={filter} key={filter.key} />
        ))}
      </FilterBarActiveFilters>
      {filters.length > 1 ? (
        <Button asChild className="shrink-0" size="sm" variant="ghost">
          <Link href={PRODUCT_LIST_PATH} onNavigate={clearAll}>
            条件をすべて解除
          </Link>
        </Button>
      ) : null}
    </div>
  );
}
