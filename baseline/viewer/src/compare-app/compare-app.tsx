import { useCallback, useEffect, useRef, useState } from "react";

import { Alert, AlertDescription, AlertTitle } from "@/components/design-system/status/alert/alert";

import type { Comparison } from "../../../lib/comparison";
import { rememberPullRequest } from "../access/access";
import type { CompareClient } from "../client/compare-client";
import { usePageKeys } from "../page-keys/page-keys";
import { ScreenHeader } from "../screen-header/screen-header";
import { SearchDialog } from "../search-dialog/search-dialog";
import { ComparisonView } from "./comparison-view";

/** 画面の状態。 */
type Screen =
  | { readonly status: "idle" }
  | { readonly status: "loading"; readonly pullRequest: number }
  | { readonly status: "failed"; readonly message: string }
  | { readonly status: "ready"; readonly comparison: Comparison };

export type CompareAppProps = {
  /** 比較のサーバーの呼び出し。 */
  readonly client: CompareClient;
  /** はじめに開く PR の番号。null なら、入力を待つ。 */
  readonly initialPullRequest: number | null;
};

/** PR の番号を受け取り、その PR の基準画像の前後を見せる画面。 */
export function CompareApp({ client, initialPullRequest }: CompareAppProps) {
  const [screen, setScreen] = useState<Screen>(
    initialPullRequest === null
      ? { status: "idle" }
      : { status: "loading", pullRequest: initialPullRequest },
  );
  const [searching, setSearching] = useState(initialPullRequest === null);
  const requests = useRef(0);

  /**
   * PR を開き、結果を画面に出す。待つ間に別の PR を開いたら、前の結果は使わない。
   *
   * @param pullRequest - 開く PR の番号
   */
  const load = useCallback(
    async (pullRequest: number) => {
      const request = ++requests.current;
      try {
        const comparison = await client.open(pullRequest);
        if (request !== requests.current) return;
        rememberPullRequest(window, pullRequest);
        setScreen({ status: "ready", comparison });
        setSearching(false);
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

  usePageKeys(({ key, withControl }) => {
    if (key !== "f" || !withControl) return false;
    setSearching(true);
    return true;
  });

  /**
   * 番号の PR を読み込み始める。
   *
   * @param pullRequest - 開く PR の番号
   */
  const search = (pullRequest: number) => {
    setScreen({ status: "loading", pullRequest });
    void load(pullRequest);
  };
  /** 番号を入れるダイアログを出す。 */
  const openSearch = () => setSearching(true);

  return (
    <div className="flex h-dvh flex-col">
      {screen.status === "ready" ? (
        <ComparisonView
          client={client}
          comparison={screen.comparison}
          key={screen.comparison.key}
          onSearch={openSearch}
        />
      ) : (
        <>
          <ScreenHeader onSearch={openSearch} pullRequest={null} />
          <ScreenBody screen={screen} />
        </>
      )}
      <SearchDialog
        failure={screen.status === "failed" ? screen.message : null}
        initialPullRequest={initialPullRequest}
        loading={screen.status === "loading"}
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
        <p className="p-6 text-muted-foreground" role="status">
          #{screen.pullRequest} で動いた画像を集めています。
        </p>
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
