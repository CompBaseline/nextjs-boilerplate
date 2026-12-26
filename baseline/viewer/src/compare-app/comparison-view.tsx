import { useState } from "react";

import type { Comparison } from "../../../lib/comparison";
import type { CompareClient } from "../client/compare-client";
import { ComparisonNotice } from "../comparison-notice/comparison-notice";
import { ImageCompare } from "../image-compare/image-compare";
import { ImageList } from "../image-list/image-list";
import { ScreenHeader } from "../screen-header/screen-header";

export type ComparisonViewProps = {
  /** 比較のサーバーの呼び出し。 */
  readonly client: CompareClient;
  /** 見せる比較。別の比較に替えるときは `key` も替え、選んでいる画像を先頭へ戻す。 */
  readonly comparison: Comparison;
  /** 別の PR を開く操作をしたときに呼ぶ。 */
  readonly onSearch: () => void;
};

/** 比較 1 件の、知らせと一覧と画像を並べる。 */
export function ComparisonView({ client, comparison, onSearch }: ComparisonViewProps) {
  const { images, pullRequest, title } = comparison;
  const [selected, setSelected] = useState(0);
  const image = images[selected];

  return (
    <>
      <ScreenHeader onSearch={onSearch} pullRequest={{ number: pullRequest, title }} />
      <ComparisonNotice comparison={comparison} />
      {image === undefined ? null : (
        <div className="grid min-h-0 flex-1 grid-rows-[30dvh_1fr] md:grid-cols-[20rem_1fr] md:grid-rows-1">
          <ImageList images={images} onSelect={setSelected} selected={selected} />
          <ImageCompare
            client={client}
            comparison={comparison}
            image={image}
            onSelect={setSelected}
            selected={selected}
          />
        </div>
      )}
    </>
  );
}
