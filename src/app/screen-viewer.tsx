import type { ReactNode } from "react";

import { readViewer } from "@/adapters/server/auth/viewer";
import { ViewerBoundary } from "@/components/viewer-boundary";
import { toViewerValue } from "@/model/viewer";

/**
 * 画面を開いた人の値を読み、中身へ配る。
 *
 * @remarks
 * 中身と同じ `Suspense` の内側に置く。外側に置くと、値と中身が別々に描き直され、別の人のものが並び得る。
 */
export async function ScreenViewer({ children }: { readonly children: ReactNode }) {
  return <ViewerBoundary viewer={toViewerValue(await readViewer())}>{children}</ViewerBoundary>;
}
