import { type SubmitEvent, useCallback, useEffect, useId, useRef, useState } from "react";

import { Button } from "@/components/design-system/action/button/button";
import { Input } from "@/components/design-system/form/input/input";
import { Alert, AlertDescription, AlertTitle } from "@/components/design-system/status/alert/alert";

import type { Comparison } from "../../../lib/comparison";
import { parsePullRequest, rememberPullRequest } from "../access/access";
import type { CompareClient } from "../client/compare-client";
import { KeyLabel } from "../key-label/key-label";
import { isComposing } from "../page-keys/page-keys";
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
  const [input, setInput] = useState(initialPullRequest === null ? "" : String(initialPullRequest));
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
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

  /**
   * 入力された番号の PR を開く。
   *
   * @param event - フォームの送信
   */
  const submit = (event: SubmitEvent) => {
    event.preventDefault();
    const pullRequest = parsePullRequest(input);
    if (pullRequest === null) {
      setScreen({ status: "failed", message: "PR の番号を入れてください。" });
      return;
    }
    inputRef.current?.blur();
    setScreen({ status: "loading", pullRequest });
    void load(pullRequest);
  };

  return (
    <div className="flex h-dvh flex-col">
      <header className="flex flex-wrap items-center gap-x-4 gap-y-2 border-border border-b px-4 py-3">
        <h1 className="font-semibold text-lg">基準画像の比較</h1>
        <form className="group flex items-center gap-2" onSubmit={submit}>
          <label className="whitespace-nowrap text-sm" htmlFor={inputId}>
            PR の番号
          </label>
          <Input
            autoComplete="off"
            className="w-24"
            id={inputId}
            inputMode="numeric"
            onChange={(event) => setInput(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && isComposing(event.nativeEvent)) event.preventDefault();
            }}
            ref={inputRef}
            value={input}
          />
          <Button className="shrink-0 whitespace-nowrap" size="sm" type="submit" variant="outline">
            <KeyLabel label="読み込む" shortcut="Enter" />
          </Button>
        </form>
        {screen.status === "ready" ? (
          <p className="min-w-60 flex-1 truncate text-muted-foreground text-sm">
            #{screen.comparison.pullRequest} {screen.comparison.title}
          </p>
        ) : null}
      </header>
      <ScreenBody client={client} screen={screen} />
    </div>
  );
}

/** 状態に合わせて、見出しの下を描く。 */
function ScreenBody({
  client,
  screen,
}: {
  readonly client: CompareClient;
  readonly screen: Screen;
}) {
  switch (screen.status) {
    case "idle":
      return <p className="p-6 text-muted-foreground">PR の番号を入れて、読み込んでください。</p>;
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
    case "ready":
      return (
        <ComparisonView
          client={client}
          comparison={screen.comparison}
          key={screen.comparison.key}
        />
      );
  }
}
