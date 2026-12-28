// 週次の workflow が受け取った期間の指定を、イベントのファイルから取り出す判定。ファイルを読むのは
// 入口([weekly/index.ts](weekly/index.ts))が持つ。
import { z } from "zod";

/** GitHub Actions のイベントのうち、期間の指定に使う所。定期実行のイベントは `inputs` を持たない。 */
const dispatchEvent = z.object({
  inputs: z.object({ from: z.string().optional(), to: z.string().optional() }).nullish(),
});

/**
 * GitHub Actions のイベントから、期間の指定を取り出す。
 *
 * @param event - イベントのファイルの中身（JSON）
 * @returns 期間の両端の指定。空欄と、入力を持たないイベントでは undefined
 * @throws JSON として読めないか、入力の形が違うとき。入力の値は文に含めない
 */
export function eventPeriod(event: string): {
  readonly from: string | undefined;
  readonly to: string | undefined;
} {
  try {
    const { inputs } = dispatchEvent.parse(JSON.parse(event));

    return { from: inputs?.from || undefined, to: inputs?.to || undefined };
  } catch {
    throw new Error("イベントから期間の指定を読めない");
  }
}
