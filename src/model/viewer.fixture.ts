import type { ScreenViewer } from "./viewer";

/** 画面を開いた人。いまログインしている人とも一致する。 */
export const SCREEN_PERSON = {
  kind: "person",
  reference: "person-reference-00001",
} as const satisfies ScreenViewer;

/** 画面を開いた人とは別の人。 */
export const OTHER_PERSON = {
  kind: "person",
  reference: "person-reference-00002",
} as const satisfies ScreenViewer;
