import { MAX_ROUTE_LENGTH } from "@/adapters/http/telemetry-report";

/**
 * 値の並びと一致する区間のうち、最も後ろのものを探す。
 *
 * @param segments - パスを区切ったセグメント
 * @param values - 動的セグメントの値。catch-all では複数
 * @returns 区間が始まる位置。見つからなければ -1
 */
function findLastRun(segments: readonly string[], values: readonly string[]): number {
  return segments.findLastIndex((_, start) =>
    values.every((value, offset) => {
      const segment = segments[start + offset];

      return segment === value || segment === encodeURIComponent(value);
    }),
  );
}

/**
 * 実際のパスと動的セグメントの値から、route の型を組み立てる。
 *
 * @remarks
 * 観測基盤で同じルートを集約するため、`useParams()` の値を使って実パスからルート表記を組み立てます。
 * たとえば `/docs/42` の `slug` が `42` なら、`/docs/[slug]` に変換します。
 *
 * **符号化された値も戻します。** パスは percent-encode 済みで、`useParams()` が返すのは復号後の
 * 値です。日本語や記号を含む識別子では両者の綴りが違うため、復号後と符号化後の両方を試します。
 *
 * **同じ綴りの区間が複数あれば、後ろのものを値とみなします。** 静的なセグメントが値と同じ綴りに
 * なることがあるためです。値が、それより後ろの静的なセグメントと同じ綴りなら取り違えます。
 * `params` は、パスに現れる順に並んでいるものとします。
 *
 * @param pathname - `usePathname()` が返す実際のパス
 * @param params - `useParams()` が返す動的セグメントの値。catch-all は配列で届き、名前だけあって
 *   値が無いセグメントでは `undefined` が入る
 * @returns 組み立てた route。`MAX_ROUTE_LENGTH` を超える分は切り詰める
 */
export function toRoutePattern(
  pathname: string,
  params: Readonly<Record<string, string | readonly string[] | undefined>>,
): string {
  const segments = pathname.split("/");

  for (const [name, value] of Object.entries(params).reverse()) {
    if (value === undefined) {
      continue;
    }

    const values = typeof value === "string" ? [value] : value;

    if (values.join("").length === 0) {
      continue;
    }

    const start = findLastRun(segments, values);

    if (start !== -1) {
      segments.splice(
        start,
        values.length,
        typeof value === "string" ? `[${name}]` : `[...${name}]`,
      );
    }
  }

  return segments.join("/").slice(0, MAX_ROUTE_LENGTH);
}
