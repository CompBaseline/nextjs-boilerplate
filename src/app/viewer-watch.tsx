"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { type ReactNode, Suspense, useEffect, useRef, useState } from "react";

import { ViewerNotice } from "@/components/app-starter/viewer-notice/viewer-notice";
import { PersonalWatch, useDiscardReasons } from "@/components/personal-content";
import { ContentContainer } from "@/components/shell/content-container/content-container";
import { closeShellMenus } from "@/components/shell/shell-menu";
import type { DiscardReason, PersonalViews } from "@/model/viewer";

import { ViewerWatcher } from "./viewer-watcher";

/** 認証をやり直させる先。 */
const LOGIN_PATH = "/login";

/** 伝える理由を選ぶ順。強い物から並べる。 */
const BY_STRENGTH: readonly DiscardReason[] = ["changed", "signed-out", "lapsed", "unconfirmed"];

/** 画面を移ったことを、見張りへ知らせる。移っても残る区画は、自分では知らせない。 */
function MoveSync({ watcher }: { readonly watcher: ViewerWatcher }) {
  const screen = `${usePathname()}?${useSearchParams()}`;
  const shown = useRef(screen);

  useEffect(() => {
    if (shown.current === screen) return;
    shown.current = screen;
    watcher.move();
  }, [screen, watcher]);

  return null;
}

/**
 * 全画面の、人ごとの中身を見張る。
 *
 * @remarks
 * **横断通知の Provider の外側に置きます。** 通知も、出した所の中身と一緒に隠し、捨てるためです。
 */
export function ViewerWatch({ children }: { readonly children: ReactNode }) {
  const [views, setViews] = useState<PersonalViews>({ views: new Map(), reasons: new Set() });
  const [watcher] = useState(() => new ViewerWatcher(setViews));

  useEffect(() => watcher.listen(), [watcher]);

  return (
    <PersonalWatch views={views} watcher={watcher}>
      <Suspense fallback={null}>
        <MoveSync watcher={watcher} />
      </Suspense>
      {children}
    </PersonalWatch>
  );
}

/** 画面を読み込み直す。 */
function reload(): void {
  window.location.reload();
}

/** いまの画面の URL から、ログインの後にそこへ戻る行き先を組む関数。 */
type ToSignInHref = (current: string) => string;

/**
 * ログインの後に戻る先を付ける部品を読み込む。
 *
 * @returns 行き先を組む関数。読み込めなければ null
 */
async function loadToSignInHref(): Promise<ToSignInHref | null> {
  try {
    const [{ loginPath }, { toSignInReturnUrl }] = await Promise.all([
      import("@/features/auth/facade/paths"),
      import("@/model/return-url"),
    ]);

    return (current) => loginPath(toSignInReturnUrl(current));
  } catch {
    return null;
  }
}

/**
 * ログインの画面への行き先を決める。
 *
 * @remarks
 * 戻る先を検証する部品は、要るときだけ読み込みます。どの画面にも置く物なので、最初の読み込みには含めません。
 *
 * @param isNeeded - ログインへ進む操作を出すか
 * @returns 行き先を組む関数。部品を読み終えるまでと、読み込めなかったときは、戻る先を付けない
 */
function useToSignInHref(isNeeded: boolean): ToSignInHref {
  const [toHref, setToHref] = useState<ToSignInHref | null>(null);

  useEffect(() => {
    if (!isNeeded) return;
    void loadToSignInHref().then((loaded) => setToHref(() => loaded));
  }, [isNeeded]);

  return toHref ?? (() => LOGIN_PATH);
}

/** {@link ViewerChangeNotice} の props。 */
export type ViewerChangeNoticeProps = {
  /**
   * 立場を失っただけのときは伝えないか。人ごとの中身が、管理への入口だけの画面で使う。
   *
   * @defaultValue `false`
   */
  readonly ignoresLapse?: boolean;
};

/**
 * 中身を捨てた理由を、いちばん強い 1 つだけ伝える。
 *
 * @remarks
 * 本文のいちばん上に 1 つだけ、どの {@link PersonalContent} からも外して置きます。
 */
export function ViewerChangeNotice({ ignoresLapse = false }: ViewerChangeNoticeProps) {
  const reasons = useDiscardReasons();
  const reason = BY_STRENGTH.find(
    (candidate) => reasons.has(candidate) && !(ignoresLapse && candidate === "lapsed"),
  );
  const toSignInHref = useToSignInHref(reason === "signed-out");
  if (reason === undefined) return null;

  const { pathname, search } = window.location;

  return (
    <ContentContainer className="pt-6">
      <ViewerNotice
        onAppear={closeShellMenus}
        onReload={reload}
        reason={reason}
        signInHref={toSignInHref(`${pathname}${search}`)}
      />
    </ContentContainer>
  );
}
