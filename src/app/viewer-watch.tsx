"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { type ReactNode, Suspense, useEffect, useRef, useState } from "react";

import { ViewerNotice } from "@/components/app-starter/viewer-notice/viewer-notice";
import { PersonalWatch, useDiscardReasons } from "@/components/personal-content";
import { ContentContainer } from "@/components/shell/content-container/content-container";
import { closeShellMenus } from "@/components/shell/shell-menu";
import { loginPath } from "@/features/auth/facade/paths";
import { toSignInReturnUrl } from "@/model/return-url";
import type { DiscardReason, PersonalViews } from "@/model/viewer";

import { ViewerWatcher } from "./viewer-watcher";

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
  if (reason === undefined) return null;

  const { pathname, search } = window.location;

  return (
    <ContentContainer className="pt-6">
      <ViewerNotice
        onAppear={closeShellMenus}
        onReload={reload}
        reason={reason}
        signInHref={loginPath(toSignInReturnUrl(`${pathname}${search}`))}
      />
    </ContentContainer>
  );
}
