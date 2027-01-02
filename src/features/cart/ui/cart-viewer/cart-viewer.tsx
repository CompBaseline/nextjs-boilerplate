import type { ReactNode } from "react";

import { readCartStamp } from "@/adapters/server/api/cart";
import { PersonalContent } from "@/components/personal-content";
import { ViewerBoundary } from "@/components/viewer-boundary";

/**
 * カートを見ている人の値を読み、中身へ配る。
 *
 * @remarks
 * ログインしていない人どうしも見分けます。カートの中身と同じ `Suspense` の内側に置きます。
 */
export async function CartViewer({ children }: { readonly children: ReactNode }) {
  const stamp = await readCartStamp();

  return (
    <PersonalContent {...stamp}>
      <ViewerBoundary viewer={stamp.viewer}>{children}</ViewerBoundary>
    </PersonalContent>
  );
}
