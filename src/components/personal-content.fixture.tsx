import type { ReactNode } from "react";

import { ErrorKind } from "@/errors/error-kind";
import { type ActionState, failedActionState } from "@/model/action-state";

import { PersonalContent, PersonalWatch } from "./personal-content";

/** 画面を開いた人と違う人として断られた、送信の結果。 */
export const REFUSED_FOR_VIEWER: ActionState<never, never> = failedActionState({
  formError: "ログインしている人が変わったため、送っていません。",
  kind: ErrorKind.VIEWER_CHANGED,
});

const NO_VIEWS = { views: new Map(), reasons: new Set<never>() };

/** 何もしない。 */
const ignore = () => undefined;

/** いつも見せる。 */
const always = () => true;

/**
 * 中身が断られたことを数える区画を作る。
 *
 * @returns 中身を囲む区画と、見張りだけがあって区画の無い画面と、断られたと伝えられた回数を読む関数
 */
export function createRefusalRegion(): {
  readonly wrapper: (props: { readonly children: ReactNode }) => ReactNode;
  readonly screen: (props: { readonly children: ReactNode }) => ReactNode;
  readonly countRefusals: () => number;
} {
  let count = 0;
  const watcher = {
    arrive: ignore,
    leave: ignore,
    reveal: always,
    isShown: always,
    isConfirmed: always,
    hear: () => ({
      ask: ignore,
      refuse: () => {
        count += 1;
      },
      look: ignore,
      stop: ignore,
    }),
  };

  return {
    wrapper: ({ children }) => (
      <PersonalWatch views={NO_VIEWS} watcher={watcher}>
        <PersonalContent attempt={null} pair="x" viewedAs="person" viewer="a">
          {children}
        </PersonalContent>
      </PersonalWatch>
    ),
    screen: ({ children }) => (
      <PersonalWatch views={NO_VIEWS} watcher={watcher}>
        {children}
      </PersonalWatch>
    ),
    countRefusals: () => count,
  };
}
