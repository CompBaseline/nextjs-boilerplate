"use client";

import { useCallback, useState } from "react";
import { Button } from "@/components/design-system/action/button/button";
import { ScrollArea } from "@/components/design-system/container/scroll-area/scroll-area";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/design-system/overlay/sheet/sheet";
import { ActionBar } from "@/components/patterns/action-bar/action-bar";
import { ACTION_BAR_POSITION } from "@/components/patterns/action-bar/action-bar.definition";
import { FilterBarTrigger } from "@/components/patterns/filter-bar/filter-bar";

import {
  FILTER_KEY,
  type ProductListSelection,
  toProductListHref,
  toSelectedValues,
} from "../../../facade/list-url/list-url";
import { useProductFilterDraft } from "../../filter-draft";
import { formatPriceCondition } from "../../price-range";
import type { FilterOption } from "../../query";
import { formatStockQuantity } from "../../stock-availability";
import { useFilteredCount } from "../../use-filtered-count";
import { ProductFilterFields } from "../filter-fields/filter-fields";

/** `ProductFilterSheet` の props。 */
export type ProductFilterSheetProps = {
  /** 選べる分類。 */
  categories: readonly FilterOption[];
  /** 一度に選べる分類の数。 */
  categoryLimit: number;
  /** いま効いている条件。 */
  selection: ProductListSelection;
};

/**
 * いま効いている条件の数。入力欄 1 つを 1 件と数え、指定なしは数えない。
 *
 * @remarks
 * 入力欄の上では「指定なし」に見える値（目盛りに無い価格、在庫状況のどれにも当たらない在庫数）も、
 * 条件としては効いているので数えます。
 *
 * @param selection - いま効いている検索条件。
 * @returns 効いている条件の件数。
 */
function countActive(selection: ProductListSelection): number {
  return [
    formatPriceCondition(selection) !== undefined,
    toSelectedValues(selection, FILTER_KEY.CATEGORY).length > 0,
    formatStockQuantity(selection) !== undefined,
  ].filter(Boolean).length;
}

/**
 * 組み立てた条件を確定する操作。その条件に一致する件数を添える。
 *
 * @remarks
 * 件数は、これが描かれている間だけ数えます。
 */
function ConfirmButton({
  onConfirm,
}: {
  /** 押したときに呼ぶ。 */
  onConfirm: () => void;
}) {
  const { draft } = useProductFilterDraft();
  const { count } = useFilteredCount(draft);

  return (
    <Button onClick={onConfirm} type="button">
      {count === undefined ? "この条件で見る" : `この条件で見る（該当件数 ${count} 件）`}
    </Button>
  );
}

/**
 * 脇に領域を持てない幅での絞り込み。overlay の中で条件を組み、まとめて確定する。
 *
 * @remarks
 * 条件を変えて確定すると、その条件が一覧へ届いたときに閉じます。
 * 確定は履歴を積まず差し替え（`applyInPlace`）、開くときに下書きを捨てません。待っているあいだは
 * `aria-busy` で支援技術へ伝えます。理由は
 * [画面要件](../../../../../../docs/spec/route/shop/products/page.screen.md#applying-the-conditions)
 * が持ちます。
 */
export function ProductFilterSheet({
  categories,
  categoryLimit,
  selection,
}: ProductFilterSheetProps) {
  "use memo";

  const [open, setOpen] = useState(false);
  const { draft, pending, change, clear, applyInPlace } = useProductFilterDraft();
  const appliedHref = toProductListHref(selection);
  const [knownHref, setKnownHref] = useState(appliedHref);

  // 一覧に効いている条件が変わったら閉じる。
  if (knownHref !== appliedHref) {
    setKnownHref(appliedHref);
    setOpen(false);
  }

  const confirm = useCallback(() => {
    if (toProductListHref(draft) === appliedHref) {
      setOpen(false);

      return;
    }

    applyInPlace();
  }, [appliedHref, applyInPlace, draft]);

  return (
    <Sheet onOpenChange={setOpen} open={open}>
      <ActionBar position={ACTION_BAR_POSITION.FIXED}>
        <SheetTrigger asChild>
          <FilterBarTrigger className="w-full" count={countActive(selection)} />
        </SheetTrigger>
      </ActionBar>
      <SheetContent aria-busy={pending} className="flex flex-col" side="bottom">
        <SheetHeader>
          <SheetTitle>絞り込み</SheetTitle>
          <SheetDescription>条件を選んでから、下の操作で一覧に反映します。</SheetDescription>
        </SheetHeader>
        <ScrollArea
          aria-label="絞り込みの条件"
          className="min-h-16 flex-1 overscroll-auto px-4"
          tabIndex={-1}
        >
          <ProductFilterFields
            categories={categories}
            categoryLimit={categoryLimit}
            draft={draft}
            onChange={change}
          />
        </ScrollArea>
        <SheetFooter>
          <ConfirmButton onConfirm={confirm} />
          <Button onClick={clear} type="button" variant="outline">
            条件をすべて外す
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
