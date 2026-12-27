import { z } from "zod";

import type { Cart, CartLine } from "@/model/cart/cart";
import { hasBlockingIssue } from "@/model/cart/issue-notice";
import { type ProductId, toProductId } from "@/model/product/product";

/** 明細 1 件の、購入の条件。 */
export type LineTerms = {
  /** 単価。USD の decimal 文字列のまま持つ。 */
  readonly unitPrice: string | null;
  /** 数量。 */
  readonly quantity: number;
};

/** 画面で見せた、購入に載る明細 1 件。 */
export type ShownLine = LineTerms & {
  /** 商品。 */
  readonly productId: ProductId;
};

/** 画面で見せた内容と、いまのカートとの違い 1 件。 */
export type LineChange =
  /** 単価か数量が違う。 */
  | {
      readonly kind: "changed";
      readonly productId: ProductId;
      readonly name: string | null;
      readonly before: LineTerms;
      readonly after: LineTerms;
    }
  /** 見せていない明細が購入に載る。 */
  | {
      readonly kind: "added";
      readonly productId: ProductId;
      readonly name: string | null;
      readonly after: LineTerms;
    }
  /** 見せた明細がカートに残っているが、買えない。 */
  | { readonly kind: "unavailable"; readonly productId: ProductId; readonly name: string | null }
  /** 見せた明細がカートに無い。 */
  | { readonly kind: "removed"; readonly productId: ProductId };

const shownLinesSchema = z
  .array(
    z.strictObject({
      productId: z.uuid().transform(toProductId),
      unitPrice: z
        .string()
        .max(40)
        .regex(/^\d+(\.\d+)?$/)
        .nullable(),
      quantity: z.int().positive(),
    }),
  )
  .refine((lines) => new Set(lines.map(({ productId }) => productId)).size === lines.length);

/**
 * 明細から、購入の条件だけを取り出す。
 *
 * @param line - 取り出す明細
 * @returns 単価と数量
 */
function termsOf(line: LineTerms): LineTerms {
  return { unitPrice: line.unitPrice, quantity: line.quantity };
}

/**
 * 画面で見せた明細のうち購入に載るものを、form の 1 項目に載せる文字列にする。
 *
 * @remarks
 * 比べるためだけの値です。購入の中身と請求額を、ここから決めないでください。
 *
 * @param lines - 画面で見せている明細
 * @returns 商品・単価・数量を並べた文字列
 */
export function encodeShownLines(lines: readonly CartLine[]): string {
  return JSON.stringify(
    lines
      .filter((line) => !hasBlockingIssue(line))
      .map((line) => ({ productId: line.productId, ...termsOf(line) })),
  );
}

/**
 * 送信に載った、画面で見せた明細を読む。
 *
 * @param value - 送信された項目の値
 * @returns 読めた明細。値が無い、形が違う、同じ商品が 2 回あるときは null
 */
export function parseShownLines(value: unknown): readonly ShownLine[] | null {
  if (typeof value !== "string") {
    return null;
  }

  let decoded: unknown;

  try {
    decoded = JSON.parse(value);
  } catch {
    return null;
  }

  return shownLinesSchema.safeParse(decoded).data ?? null;
}

/**
 * 画面で見せた明細と、いまのカートとの違いを求める。
 *
 * @param shown - 画面で見せた明細
 * @param cart - いまのカート
 * @returns 明細ごとの違い。無ければ空
 */
export function changesSinceShown(shown: readonly ShownLine[], cart: Cart): readonly LineChange[] {
  const current = new Map(cart.lines.map((line) => [line.productId, line]));
  const known = new Set(shown.map(({ productId }) => productId));

  const altered = shown.flatMap((before): LineChange[] => {
    const { productId } = before;
    const line = current.get(productId);

    if (line === undefined) {
      return [{ kind: "removed", productId }];
    }

    if (hasBlockingIssue(line)) {
      return [{ kind: "unavailable", productId, name: line.name }];
    }

    return line.unitPrice === before.unitPrice && line.quantity === before.quantity
      ? []
      : [
          {
            kind: "changed",
            productId,
            name: line.name,
            before: termsOf(before),
            after: termsOf(line),
          },
        ];
  });

  const added = cart.lines
    .filter((line) => !known.has(line.productId) && !hasBlockingIssue(line))
    .map(
      (line): LineChange => ({
        kind: "added",
        productId: line.productId,
        name: line.name,
        after: termsOf(line),
      }),
    );

  return [...altered, ...added];
}
