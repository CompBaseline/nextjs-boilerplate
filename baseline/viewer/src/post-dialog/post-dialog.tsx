import { useState } from "react";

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
import type { ReviewComment } from "../../../lib/review-comment";
import type { CompareClient, Verdict } from "../client/compare-client";
import { dropSent, isAccepted, isSeen, outgoingComments, type Review } from "../review/review";
import type { ChangeReview } from "../use-review/use-review";

/** 送れなかったときに出す見出しと理由。 */
type Failure = { readonly title: string; readonly message: string };

export type PostDialogProps = {
  /** 出しているか。 */
  readonly open: boolean;
  /** 見せている比較。 */
  readonly comparison: Comparison;
  /** 送る元になる、書いたもの。 */
  readonly review: Review;
  /** 比較のサーバーの呼び出し。 */
  readonly client: Pick<CompareClient, "approve" | "comment">;
  /** 投稿できない理由。投稿できるなら null。 */
  readonly readOnlyReason: string | null;
  /** 送ったコメントを片付けるために使う。 */
  readonly changeReview: ChangeReview;
  /** 閉じる操作をしたときに呼ぶ。送っている間は呼ばない。 */
  readonly onOpenChange: (open: boolean) => void;
  /** 全部送り終えたときに、送ったものを伝える文を渡して呼ぶ。 */
  readonly onPosted: (summary: string) => void;
};

/**
 * 送るものを見せて、投稿してよいかを確かめる。
 *
 * @remarks
 * コメントを先に送り、送れたときだけ baseline-approve を付ける。途中で失敗したら閉じずに理由を出すので、続きから送り直せる。
 */
export function PostDialog({
  open,
  comparison,
  review,
  client,
  readOnlyReason,
  changeReview,
  onOpenChange,
  onPosted,
}: PostDialogProps) {
  const [sending, setSending] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const { images, key, pullRequest } = comparison;
  const comments = outgoingComments(review, images);
  const accepted = images.filter((image) => isAccepted(review, image)).length;
  const unseen = images.filter((image) => !isSeen(review, image)).length;
  const withheld = labelWithheldBecause(comparison, images.length - accepted);
  const labelling = withheld === null;
  const empty = comments.length === 0 && !labelling;
  const blocked = readOnlyReason !== null || empty;

  /**
   * 閉じる操作を受ける。
   *
   * @param next - 出すか
   */
  const change = (next: boolean) => {
    if (sending) return;
    setFailure(null);
    onOpenChange(next);
  };
  /** 書いたものを送る。 */
  const send = async () => {
    setSending(true);
    setFailure(null);
    const outcome = await sendReview(client, key, comments, labelling, changeReview);
    setSending(false);
    if (outcome.failure === null) {
      onPosted(summaryOf(pullRequest, comments.length, outcome.verdict));
    } else {
      setFailure(outcome.failure);
    }
  };

  return (
    <AlertDialog onOpenChange={change} open={open}>
      <AlertDialogContent
        onKeyDown={(event) => {
          if (event.key === "Enter" && event.repeat) event.preventDefault();
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>GitHub にコメントを投稿しますか？</AlertDialogTitle>
          <AlertDialogDescription>
            {readOnlyReason ??
              (empty
                ? emptyMessage(comparison)
                : `#${pullRequest} に投稿します。投稿すると、手元の画像と一覧を片付けます。`)}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
          <dt>コメント</dt>
          <dd>{comments.length} 件</dd>
          <dt>承認した画像</dt>
          <dd>
            {accepted} / {images.length} 枚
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
            onClick={() => void send()}
            pending={sending}
            pendingLabel="送っています"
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
 * 送るものが無いことと、次にすることを伝える文を作る。
 *
 * @param comparison - 見せている比較
 * @returns 文
 */
function emptyMessage(comparison: Comparison): string {
  const next =
    approvalBarrier(comparison) === null
      ? "コメントを書くか、全部の画像を承認してください。"
      : "コメントを書いてください。";

  return `送るものがありません。${next}`;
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

/** 送った結果。 */
type Outcome = { readonly failure: Failure | null; readonly verdict: Verdict | null };

/**
 * コメントを送り、続けて baseline-approve を付ける。コメントを送れなければ付けない。
 *
 * @param client - 比較のサーバーの呼び出し
 * @param key - 比較の鍵
 * @param comments - 送るコメント
 * @param labelling - baseline-approve を付けるか
 * @param changeReview - 送ったコメントを片付けるために使う
 * @returns 結果
 */
async function sendReview(
  client: Pick<CompareClient, "approve" | "comment">,
  key: string,
  comments: readonly ReviewComment[],
  labelling: boolean,
  changeReview: ChangeReview,
): Promise<Outcome> {
  if (comments.length > 0) {
    try {
      await client.comment(key, comments);
    } catch (error) {
      const label = labelling ? "baseline-approve も付けていません。" : "";

      return failed(
        "コメントを送れませんでした",
        `${messageOf(error)}コメントも画像も、手元に残してあります。${label}`,
      );
    }
    changeReview((review) => dropSent(review, comments));
  }
  if (!labelling) return { failure: null, verdict: null };

  try {
    return { failure: null, verdict: await client.approve(key) };
  } catch (error) {
    const sent = comments.length === 0 ? "" : `コメント ${comments.length} 件は送れています。`;

    return failed("baseline-approve を付けられませんでした", `${messageOf(error)}${sent}`);
  }
}

/**
 * 送れなかった結果を作る。
 *
 * @param title - 見出し
 * @param message - 理由
 * @returns 結果
 */
function failed(title: string, message: string): Outcome {
  return { failure: { title, message }, verdict: null };
}

/**
 * 送ったものを伝える文を作る。
 *
 * @param pullRequest - PR の番号
 * @param sent - 送ったコメントの件数
 * @param verdict - baseline-approve の判定。付けていなければ null
 * @returns 文
 */
function summaryOf(pullRequest: number, sent: number, verdict: Verdict | null): string {
  const parts = [
    ...(sent > 0 ? [`コメントを ${sent} 件送りました。`] : []),
    ...(verdict === null
      ? []
      : ["baseline-approve を付けました。", `承認の判定: ${verdict.message} `]),
  ];

  return `#${pullRequest}: ${parts.join("")}手元の画像と一覧は片付けました。`;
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
