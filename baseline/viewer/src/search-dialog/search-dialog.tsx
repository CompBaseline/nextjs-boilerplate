import {
  type ChangeEvent,
  type FocusEvent,
  type KeyboardEvent,
  type SubmitEvent,
  useCallback,
  useId,
  useState,
} from "react";

import { Button } from "@/components/design-system/action/button/button";
import { Input } from "@/components/design-system/form/input/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/design-system/overlay/dialog/dialog";
import { Alert, AlertDescription, AlertTitle } from "@/components/design-system/status/alert/alert";

import { parsePullRequest } from "../access/access";
import { KeyLabel } from "../key-label/key-label";
import { isComposing } from "../page-keys/page-keys";
import type { PostNotice } from "../post-dialog/post-dialog";

export type SearchDialogProps = {
  /** 出しているか。 */
  readonly open: boolean;
  /** PR を読み込んでいるか。 */
  readonly loading: boolean;
  /** 読み込めなかった理由。無ければ null。 */
  readonly failure: string | null;
  /** 直前に投稿したものを伝える見出しと文。無ければ null。 */
  readonly notice: PostNotice | null;
  /** はじめから欄に入れておく番号。無ければ null。 */
  readonly initialPullRequest: number | null;
  /** 閉じる操作をしたときに呼ぶ。 */
  readonly onOpenChange: (open: boolean) => void;
  /** 番号と読めたときだけ呼ぶ。 */
  readonly onSearch: (pullRequest: number) => void;
};

/** 開く PR の番号を受け取る。 */
export function SearchDialog({
  open,
  loading,
  failure,
  notice,
  initialPullRequest,
  onOpenChange,
  onSearch,
}: SearchDialogProps) {
  const [input, setInput] = useState(initialPullRequest === null ? "" : String(initialPullRequest));
  const [unreadable, setUnreadable] = useState(false);
  const id = useId();
  const problem = unreadable ? "PR の番号を入れてください。" : failure;

  /**
   * 入れた文字を番号と読めたら渡し、読めなければ伝える。
   *
   * @param event - フォームの送信
   */
  const submit = useCallback(
    (event: SubmitEvent) => {
      event.preventDefault();
      if (loading) return;
      const pullRequest = parsePullRequest(input);
      setUnreadable(pullRequest === null);
      if (pullRequest !== null) onSearch(pullRequest);
    },
    [input, loading, onSearch],
  );
  /** 欄の文字を持つ。 */
  const change = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => setInput(event.target.value),
    [],
  );

  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>PR を開く</DialogTitle>
          <DialogDescription>この PR で動いた基準画像を集めます。</DialogDescription>
        </DialogHeader>
        {notice === null ? null : (
          <Alert>
            <AlertTitle>{notice.title}</AlertTitle>
            <AlertDescription>{notice.message}</AlertDescription>
          </Alert>
        )}
        <form className="flex items-end gap-2" onSubmit={submit}>
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <label className="text-sm" htmlFor={id}>
              PR の番号
            </label>
            <Input
              autoComplete="off"
              id={id}
              inputMode="numeric"
              onChange={change}
              onFocus={selectAll}
              onKeyDown={ignoreComposingEnter}
              readOnly={loading}
              value={input}
            />
          </div>
          <Button
            className="shrink-0 whitespace-nowrap"
            pending={loading}
            pendingLabel="画像を集めています"
            type="submit"
          >
            <KeyLabel label="読み込む" shortcut="Enter" />
          </Button>
        </form>
        <output className="sr-only">{loading ? "画像を集めています。" : ""}</output>
        {problem === null || loading ? null : (
          <Alert variant="destructive">
            <AlertTitle>読み込めませんでした</AlertTitle>
            <AlertDescription>{problem}</AlertDescription>
          </Alert>
        )}
      </DialogContent>
    </Dialog>
  );
}

/**
 * 欄に入ったら、入っている番号を全部選ぶ。
 *
 * @param event - 欄に入ったこと
 */
function selectAll(event: FocusEvent<HTMLInputElement>) {
  event.currentTarget.select();
}

/**
 * 変換を確定する Enter では、読み込みを始めない。
 *
 * @param event - 欄での打鍵
 */
function ignoreComposingEnter(event: KeyboardEvent) {
  if (event.key === "Enter" && isComposing(event.nativeEvent)) event.preventDefault();
}
