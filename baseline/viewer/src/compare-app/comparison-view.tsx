import { useCallback, useState } from "react";

import type { OpenedComparison } from "../../../lib/comparison";
import type { CompareClient } from "../client/compare-client";
import { ComparisonNotice } from "../comparison-notice/comparison-notice";
import { ImageCompare } from "../image-compare/image-compare";
import { ImageList } from "../image-list/image-list";
import { PostDialog, type PostNotice } from "../post-dialog/post-dialog";
import { useReview } from "../use-review/use-review";

export type ComparisonViewProps = {
  /** 比較のサーバーの呼び出し。 */
  readonly client: Pick<CompareClient, "image" | "post">;
  /** 見せる比較。別の比較に替えるときは `key` も替え、選んでいる画像を先頭へ戻す。 */
  readonly opened: OpenedComparison;
  /** 投稿の確認を出しているか。 */
  readonly posting: boolean;
  /** 投稿の確認を閉じるときに呼ぶ。 */
  readonly onPostingChange: (open: boolean) => void;
  /** 投稿し終えたときに、送ったものを伝える見出しと文と、投稿した比較を開いた回を渡して呼ぶ。 */
  readonly onPosted: (notice: PostNotice, opening: number) => void;
  /** ヘルプを出す操作をしたときに呼ぶ。 */
  readonly onHelp: () => void;
};

/** 比較 1 件の、知らせと一覧と画像を並べる。 */
export function ComparisonView({
  client,
  opened,
  posting,
  onPostingChange,
  onPosted,
  onHelp,
}: ComparisonViewProps) {
  const { comparison, opening, repository, readOnlyReason, statusPosted } = opened;
  const { images, pullRequest } = comparison;
  const [selected, setSelected] = useState(0);
  const state = useReview(repository, pullRequest);
  const { review, changeReview } = state;
  const image = images[selected];
  /** 投稿し終えたことを、開いた回と一緒に伝える。 */
  const finish = useCallback(
    (notice: PostNotice) => onPosted(notice, opening),
    [onPosted, opening],
  );

  return (
    <>
      <ComparisonNotice comparison={comparison} />
      {image === undefined ? null : (
        <div className="grid min-h-0 flex-1 grid-rows-[30dvh_1fr] md:grid-cols-[20rem_1fr] md:grid-rows-1">
          <ImageList images={images} onSelect={setSelected} review={review} selected={selected} />
          <ImageCompare
            {...state}
            client={client}
            comparison={comparison}
            image={image}
            onHelp={onHelp}
            onSelect={setSelected}
            selected={selected}
          />
        </div>
      )}
      <PostDialog
        changeReview={changeReview}
        client={client}
        comparison={comparison}
        onOpenChange={onPostingChange}
        onPosted={finish}
        open={posting}
        readOnlyReason={readOnlyReason}
        review={review}
        statusPosted={statusPosted}
      />
    </>
  );
}
