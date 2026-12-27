import { z } from "zod";

import { toProductId } from "@/model/product/product";
import type { ShownLine } from "./shown-lines";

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
