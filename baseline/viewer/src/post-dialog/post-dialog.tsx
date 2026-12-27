import { type KeyboardEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";

import { Button } from "@/components/design-system/action/button/button";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/design-system/overlay/alert-dialog/alert-dialog";
import { Alert, AlertDescription, AlertTitle } from "@/components/design-system/status/alert/alert";

import { approvalBarrier, type Comparison } from "../../../lib/comparison";
import type { PostResult } from "../../../lib/review-comment";
import { isOverlayOnTop } from "../access/access";
import type { CompareClient } from "../client/compare-client";
import { isComposing } from "../page-keys/page-keys";
import { dropSent, isAccepted, isSeen, outgoingComments, type Review } from "../review/review";
import type { ChangeReview } from "../use-review/use-review";

/** 投稿の結果を伝える見出しと文。 */
export type PostNotice = { readonly title: string; readonly message: string };

export type PostDialogProps = {
  /** 出しているか。 */
  readonly open: boolean;
  /** 見せている比較。 */
  readonly comparison: Comparison;
  /** 送る元になる、書いたもの。 */
  readonly review: Review;
  /** 比較のサーバーの呼び出し。 */
  readonly client: Pick<CompareClient, "post">;
  /** 投稿できない理由。投稿できるなら null。 */
  readonly readOnlyReason: string | null;
  /** 前に承認の状況を投稿したか。投稿していれば、何も承認していない状況も送れる。 */
  readonly statusPosted: boolean;
  /** 送ったコメントを片付けるために使う。 */
  readonly changeReview: ChangeReview;
  /** 閉じる操作をしたときに呼ぶ。送っている間は呼ばない。 */
  readonly onOpenChange: (open: boolean) => void;
  /** 全部送り終えたときに、送ったものを伝える見出しと文を渡して呼ぶ。 */
  readonly onPosted: (notice: PostNotice) => void;
};

/**
 * 送るものを見せて、投稿してよいかを確かめる。
 *
 * @remarks
 * 投稿できるときは「はい」に、できないときは「いいえ」にフォーカスを置く。押し続けた Enter では答えたことにしない。途中で失敗したら閉じずに理由を出すので、続きから送り直せる。
 */
export function PostDialog({
  open,
  comparison,
  review,
  client,
  readOnlyReason,
  statusPosted,
  changeReview,
  onOpenChange,
  onPosted,
}: PostDialogProps) {
  const [withdrawable, setWithdrawable] = useState(statusPosted);
  const [sending, setSending] = useState(false);
  const [failure, setFailure] = useState<PostNotice | null>(null);
  const [generation, setGeneration] = useState(0);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const { images, key, pullRequest } = comparison;
  const comments = useMemo(() => outgoingComments(review, images), [review, images]);
  const accepted = useMemo(
    () =>
      images
        .filter((image) => isAccepted(review, image))
        .map(({ path, before, after }) => ({ path, before, after })),
    [review, images],
  );
  const unseen = images.filter((image) => !isSeen(review, image)).length;
  const remaining = images.length - accepted.length;
  const withheld = labelWithheldBecause(comparison, remaining);
  const labelling = withheld === null;
  const withdrawing = withdrawable && images.length > 0;
  const empty = !withdrawing && comments.length === 0 && accepted.length === 0;
  const blocked = readOnlyReason !== null || empty;
  const forgetful = !blocked && remaining > 0 && approvalBarrier(comparison) === null;

  useEffect(() => {
    if (failure !== null) confirmRef.current?.focus();
  }, [failure]);

  /**
   * 閉じる操作を受ける。
   *
   * @param next - 出すか
   */
  const change = useCallback(
    (next: boolean) => {
      if (sending) {
        if (!isOverlayOnTop(window)) setGeneration((current) => current + 1);
        return;
      }
      setFailure(null);
      onOpenChange(next);
    },
    [sending, onOpenChange],
  );
  /** 書いたものを送る。 */
  const send = useCallback(async () => {
    setSending(true);
    setFailure(null);
    const result = await client.post(key, { comments, accepted }).catch((error: unknown) => ({
      commented: false,
      posted: false,
      comments: 0,
      labelled: false,
      verdict: null,
      labelKept: false,
      failure: messageOf(error),
    }));
    if (result.commented) {
      setWithdrawable(true);
      changeReview((current) => dropSent(current, comments));
    }
    setSending(false);
    if (result.failure === null) onPosted(summaryOf(pullRequest, comments.length, result));
    else setFailure(failureOf(result.commented, result.failure, comments.length, labelling));
  }, [client, key, comments, accepted, changeReview, onPosted, pullRequest, labelling]);
  /** 送れるなら、フォーカスを「はい」に置く。 */
  const focusAnswer = useCallback(
    (event: Event) => {
      if (blocked) return;
      event.preventDefault();
      confirmRef.current?.focus();
    },
    [blocked],
  );

  return (
    <AlertDialog key={generation} onOpenChange={change} open={open}>
      <AlertDialogContent onKeyDown={ignoreUnmeantEnter} onOpenAutoFocus={focusAnswer}>
        <AlertDialogHeader>
          <AlertDialogTitle>GitHub にコメントを投稿しますか？</AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="grid gap-3">
              <p>
                {readOnlyReason ??
                  (empty
                    ? "送るものがありません。コメントを書くか、画像を承認してください。"
                    : `#${pullRequest} に投稿します。投稿すると、手元の画像と一覧を片付けます。`)}
              </p>
              {forgetful ? (
                <Alert role="note" variant="warning">
                  <AlertDescription className="text-foreground">
                    {`承認していない画像が ${remaining} 枚あります。このまま送ると、baseline-approve は付きません。`}
                  </AlertDescription>
                </Alert>
              ) : null}
            </div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
          <dt>コメント</dt>
          <dd>{comments.length} 件</dd>
          <dt>承認した画像</dt>
          <dd>
            {accepted.length} / {images.length} 枚
          </dd>
          <dt>まだ見ていない画像</dt>
          <dd>{unseen} 枚</dd>
          <dt>baseline-approve</dt>
          <dd>{withheld ?? "付けます（全部の画像を承認したため）"}</dd>
        </dl>
        {failure === null ? null : (
          <Alert variant="destructive">
            <AlertTitle>{failure.title}</AlertTitle>
            <AlertDescription>{failure.message}</AlertDescription>
          </Alert>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={sending}>いいえ</AlertDialogCancel>
          <Button
            disabled={blocked}
            onClick={send}
            pending={sending}
            pendingLabel="送っています"
            ref={confirmRef}
            type="button"
          >
            はい
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/**
 * 押し続けた Enter と、変換を確定する Enter では、答えたことにしない。
 *
 * @param event - ダイアログでの打鍵
 */
function ignoreUnmeantEnter(event: KeyboardEvent) {
  if (event.key !== "Enter") return;
  if (event.repeat || isComposing(event.nativeEvent)) event.preventDefault();
}

/**
 * baseline-approve を付けないなら、その理由を返す。
 *
 * @param comparison - 見せている比較
 * @param remaining - 承認していない画像の枚数
 * @returns 理由。付けるなら null
 */
function labelWithheldBecause(comparison: Comparison, remaining: number): string | null {
  const barrier = approvalBarrier(comparison);
  if (barrier !== null) return `付けません（${barrier}）`;

  return remaining === 0 ? null : `付けません（承認していない画像が ${remaining} 枚あるため）`;
}

/**
 * 送れなかったことを伝える文を作る。
 *
 * @param commented - コメントは PR に付いているか
 * @param message - 理由
 * @param count - 送ろうとしたコメントの件数
 * @param labelling - ラベルも付けようとしたか
 * @returns 見出しと文
 */
function failureOf(
  commented: boolean,
  message: string,
  count: number,
  labelling: boolean,
): PostNotice {
  const content = count === 0 ? "承認の状況" : `コメント ${count} 件`;
  if (commented) {
    return {
      title: "baseline-approve を付けられませんでした",
      message: `${message}${content}は送れています。`,
    };
  }
  const label = labelling ? "baseline-approve も付けていません。" : "";

  return {
    title: `${count === 0 ? "承認の状況" : "コメント"}を送れませんでした`,
    message: `${message}書いたものも画像も、手元に残してあります。${label}`,
  };
}

/**
 * 何を送ったかの文を作る。
 *
 * @param sent - 送ったコメントの件数
 * @param result - 投稿の結果
 * @returns 文
 */
function describeSent(sent: number, { posted, comments }: PostResult): string {
  if (comments > 0) return `コメントを ${comments} 件送りました。`;
  if (posted) return "承認の状況を送りました。";

  return `${sent > 0 ? "コメントも承認の状況も" : "承認の状況は"}前に送ったものと同じなので、送っていません。`;
}

/**
 * 送ったものを伝える見出しと文を作る。
 *
 * @param pullRequest - PR の番号
 * @param sent - 送ったコメントの件数
 * @param result - 投稿の結果
 * @returns 見出しと文
 */
function summaryOf(pullRequest: number, sent: number, result: PostResult): PostNotice {
  const { posted, labelled, verdict, labelKept } = result;
  const parts = [
    describeSent(sent, result),
    ...(verdict === null
      ? []
      : [
          labelled ? "baseline-approve を付けました。" : "baseline-approve は、もう付いています。",
          `承認の判定: ${verdict.message} `,
        ]),
    ...(labelKept
      ? ["baseline-approve は付いたままです。外すときは、GitHub の画面で外してください。"]
      : []),
    ...(labelKept === null ? ["baseline-approve が付いたままかは、確かめられませんでした。"] : []),
  ];

  return {
    title: posted || labelled ? "投稿しました" : "新しく投稿したものはありません",
    message: `#${pullRequest}: ${parts.join("")}手元の画像と一覧は片付けました。`,
  };
}

/**
 * 失敗の理由を、画面に出す文にする。
 *
 * @param error - 投げられた値
 * @returns 文
 */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : "理由が分かりません。";
}
