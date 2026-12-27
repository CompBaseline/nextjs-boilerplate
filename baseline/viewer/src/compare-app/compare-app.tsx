import { useCallback, useEffect, useRef, useState } from "react";

import { Button } from "@/components/design-system/action/button/button";
import { Alert, AlertDescription, AlertTitle } from "@/components/design-system/status/alert/alert";

import type { OpenedComparison } from "../../../lib/comparison";
import { forgetPullRequest, isOverlayOnTop, rememberPullRequest } from "../access/access";
import type { CompareClient } from "../client/compare-client";
import { HelpDialog } from "../help-dialog/help-dialog";
import { KeyLabel } from "../key-label/key-label";
import { releasePointerFocus, usePageKeys } from "../page-keys/page-keys";
import type { PostNotice } from "../post-dialog/post-dialog";
import { ScreenHeader } from "../screen-header/screen-header";
import { SearchDialog } from "../search-dialog/search-dialog";
import { ComparisonView } from "./comparison-view";

/** 画面の状態。 */
type Screen =
  | { readonly status: "idle" }
  | { readonly status: "loading"; readonly pullRequest: number }
  | { readonly status: "failed"; readonly message: string }
  | { readonly status: "ready"; readonly opened: OpenedComparison };

export type CompareAppProps = {
  /** 起動したフォルダーの名前。 */
  readonly folder: string;
  /** 比較のサーバーの呼び出し。 */
  readonly client: CompareClient;
  /** はじめに開く PR の番号。null なら、入力を待つ。 */
  readonly initialPullRequest: number | null;
};

/** PR の番号を受け取り、その PR の基準画像の前後を見せる画面。 */
export function CompareApp({ folder, client, initialPullRequest }: CompareAppProps) {
  const [screen, setScreen] = useState<Screen>(
    initialPullRequest === null
      ? { status: "idle" }
      : { status: "loading", pullRequest: initialPullRequest },
  );
  const [searching, setSearching] = useState(initialPullRequest === null);
  const [posting, setPosting] = useState(false);
  const [helping, setHelping] = useState(false);
  const [notice, setNotice] = useState<PostNotice | null>(null);
  const requests = useRef(0);
  const opened = screen.status === "ready" ? screen.opened : null;
  const postable = opened !== null && opened.comparison.images.length > 0;

  /**
   * PR を開き、結果を画面に出す。待つ間に別の PR を開いたら、前の結果は使わない。
   *
   * @param pullRequest - 開く PR の番号
   */
  const load = useCallback(
    async (pullRequest: number) => {
      const request = ++requests.current;
      try {
        const result = await client.open(pullRequest);
        if (request !== requests.current) return;
        rememberPullRequest(window, pullRequest);
        setScreen({ status: "ready", opened: result });
        setSearching(false);
        setNotice(null);
      } catch (error) {
        if (request !== requests.current) return;
        const message = error instanceof Error ? error.message : "読み込めませんでした。";
        setScreen({ status: "failed", message });
      }
    },
    [client],
  );

  useEffect(() => {
    if (initialPullRequest !== null) void load(initialPullRequest);
  }, [initialPullRequest, load]);

  useEffect(() => {
    window.addEventListener("click", releasePointerFocus, { capture: true });

    return () => window.removeEventListener("click", releasePointerFocus, { capture: true });
  }, []);

  usePageKeys(({ key, withControl, repeated }) => {
    if (withControl && key === "f") setSearching(true);
    else if (withControl && key === "Enter" && postable) setPosting((shown) => shown || !repeated);
    else if (!withControl && key === "h") setHelping((shown) => shown || !repeated);
    else return false;
    return true;
  });

  /**
   * 番号の PR を読み込み始める。
   *
   * @param pullRequest - 開く PR の番号
   */
  const search = useCallback(
    (pullRequest: number) => {
      setScreen({ status: "loading", pullRequest });
      void load(pullRequest);
    },
    [load],
  );
  /**
   * 投稿し終えた PR を片付け、次の番号を待つ。
   *
   * @param posted - 送ったものを伝える見出しと文
   * @param opening - 投稿した比較を開いた回
   */
  const finish = useCallback(
    (posted: PostNotice, opening: number) => {
      client.release(opening);
      setPosting(false);
      setScreen({ status: "idle" });
      setNotice(posted);
      /** ダイアログの積んだ履歴が戻り終えてから、番号を消して次を待つ。先に消すと、戻ったときに番号が復活する。 */
      const settle = () => {
        forgetPullRequest(window);
        setSearching(true);
      };
      if (isOverlayOnTop(window)) window.addEventListener("popstate", settle, { once: true });
      else settle();
    },
    [client],
  );
  /** 番号を入れるダイアログを出す。 */
  const openSearch = useCallback(() => setSearching(true), []);
  /** 投稿の確認を出す。 */
  const openPosting = useCallback(() => setPosting(true), []);
  /** ヘルプを出す。 */
  const openHelp = useCallback(() => setHelping(true), []);

  return (
    <div className="flex h-dvh flex-col">
      <ScreenHeader
        folder={folder}
        onSearch={openSearch}
        pullRequest={
          opened === null
            ? null
            : { number: opened.comparison.pullRequest, title: opened.comparison.title }
        }
      >
        <Button
          aria-keyshortcuts="Control+Enter"
          disabled={!postable}
          onClick={openPosting}
          pending={screen.status === "loading"}
          pendingLabel="画像を集めています"
          size="sm"
          type="button"
        >
          <KeyLabel label="全て投稿" shortcut="Ctrl+Enter" />
        </Button>
      </ScreenHeader>
      {screen.status === "ready" ? (
        <ComparisonView
          client={client}
          key={screen.opened.comparison.key}
          onHelp={openHelp}
          onPosted={finish}
          onPostingChange={setPosting}
          opened={screen.opened}
          posting={posting}
        />
      ) : (
        <ScreenBody screen={screen} />
      )}
      <HelpDialog onOpenChange={setHelping} open={helping} />
      <SearchDialog
        failure={screen.status === "failed" ? screen.message : null}
        initialPullRequest={initialPullRequest}
        loading={screen.status === "loading"}
        notice={notice}
        onOpenChange={setSearching}
        onSearch={search}
        open={searching}
      />
    </div>
  );
}

/** 状態に合わせて、見出しの下を描く。 */
function ScreenBody({
  screen,
}: {
  readonly screen: Exclude<Screen, { readonly status: "ready" }>;
}) {
  switch (screen.status) {
    case "idle":
      return (
        <p className="p-6 text-muted-foreground">
          PR を開いていません。Ctrl+F で番号を入れてください。
        </p>
      );
    case "loading":
      return (
        <output className="block p-6 text-muted-foreground">
          #{screen.pullRequest} で動いた画像を集めています。
        </output>
      );
    case "failed":
      return (
        <div className="p-6">
          <Alert variant="destructive">
            <AlertTitle>読み込めませんでした</AlertTitle>
            <AlertDescription>{screen.message}</AlertDescription>
          </Alert>
        </div>
      );
  }
}
