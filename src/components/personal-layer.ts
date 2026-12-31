"use client";

import { createContext, useContext } from "react";

/** 人ごとの中身から開いた層の描き先。囲まれていない場所では null。 */
export const PersonalLayer = createContext<HTMLElement | null>(null);

/**
 * 層を描く先を読む。`Portal` の `container` に渡す。
 *
 * @returns 人ごとの中身の中なら、その中身と一緒に隠れる要素。外なら undefined で、`Portal` の既定に任せる
 */
export function usePersonalLayer(): HTMLElement | undefined {
  return useContext(PersonalLayer) ?? undefined;
}
