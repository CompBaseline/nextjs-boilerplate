import type { ReactNode } from "react";

import { VIEWER_FIELD } from "@/model/viewer";
import { SCREEN_PERSON } from "@/model/viewer.fixture";

import { ViewerBoundary } from "./viewer-boundary";

/**
 * 画面を開いた人の画面として、中身を描く。
 */
export function ScreenPersonBoundary({ children }: { readonly children: ReactNode }) {
  return <ViewerBoundary viewer={SCREEN_PERSON.reference}>{children}</ViewerBoundary>;
}

/**
 * いま描かれているフォームが、それぞれ送る画面を開いた人の値を読む。
 *
 * @returns フォームの並び順の値。載せないフォームは null
 */
export function viewersToSend(): (FormDataEntryValue | null)[] {
  return [...document.forms].map((form) => new FormData(form).get(VIEWER_FIELD));
}
