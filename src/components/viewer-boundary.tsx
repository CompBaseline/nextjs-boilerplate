"use client";

import { createContext, Fragment, type ReactNode, useContext, useState } from "react";

import { VIEWER_FIELD } from "@/model/viewer";

/** 囲まれていない場所では空になり、その値での送信は断られる。 */
const ViewerContext = createContext("");

/** `ViewerBoundary` の props。 */
export type ViewerBoundaryProps = {
  /** 画面を開いた人の値。中身と同じ描画で読んだもの。 */
  readonly viewer: string;
  readonly children: ReactNode;
};

/**
 * 画面を開いた人の値を配り、値が変わったら配下をすべて作り直す。
 *
 * @remarks
 * 配下の内容と値は、いつも同じ人のものにする。そのため、入力、確認の途中、前の結果、再送のキーを、
 * 値と一緒に捨てる。外側に置いた状態までは捨てられない。
 *
 * 人の値そのものは `key` にしない。画面がつながる前の送信では、React は `key` を含む位置で結果の返し先を
 * 探すので、人が変わって断ったときに、その理由を出せなくなる。
 */
export function ViewerBoundary({ viewer, children }: ViewerBoundaryProps) {
  const [shown, setShown] = useState({ viewer, generation: 0 });

  if (shown.viewer !== viewer) {
    setShown({ viewer, generation: shown.generation + 1 });
  }

  return (
    <ViewerContext value={viewer}>
      <Fragment key={shown.generation}>{children}</Fragment>
    </ViewerContext>
  );
}

/**
 * 画面を開いた人の値を読む。
 *
 * @returns 送信に載せる値。{@link ViewerBoundary} の外では空
 */
export function useViewerValue(): string {
  return useContext(ViewerContext);
}

/** 画面を開いた人の値を、フォームの送信に載せる隠し項目。 */
export function ViewerField() {
  return <input name={VIEWER_FIELD} readOnly type="hidden" value={useViewerValue()} />;
}
