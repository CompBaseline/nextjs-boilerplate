import type { ReactNode } from "react";

import { readCartViewer } from "@/adapters/server/api/cart";
import { ViewerBoundary } from "@/components/viewer-boundary";
import { toViewerValue } from "@/model/viewer";

/**
 * カートを見ている人の値を読み、中身へ配る。
 *
 * @remarks
 * ログインしていない人どうしも見分けます。カートの中身と同じ `Suspense` の内側に置きます。
 */
export async function CartViewer({ children }: { readonly children: ReactNode }) {
  return <ViewerBoundary viewer={toViewerValue(await readCartViewer())}>{children}</ViewerBoundary>;
}
