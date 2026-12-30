import { useMemo } from "react";

import { cn } from "@/components/cn";

import { DocumentContent, type DocumentNavigation } from "../document-content/document-content";
import type { DocumentLinks } from "../document-link/document-link";
import type { DocumentVisit } from "../document-trail/use-document-trail";

/** {@link VisitedDocument} が受け取る props です。 */
export type VisitedDocumentProps = {
  /** 開いた文書。 */
  visit: DocumentVisit;
  /** いま表示している文書か。 */
  isCurrent: boolean;
  /** 文書の中のリンクと画像の行き先を引く関数の組。 */
  links: DocumentLinks;
  /** ポータルの中で移るリンクが押されたときに呼ぶ関数。描くたびに作り直さない。 */
  onFollow: DocumentNavigation["onFollow"];
};

/**
 * 面の中の、開いた文書の 1 つ。
 *
 * @remarks
 * 移った後も、戻るときのために隠して残す。図は幅を測って描かれるので、隠している間も幅を保つ。
 */
export function VisitedDocument({ visit, isCurrent, links, onFollow }: VisitedDocumentProps) {
  const { source } = visit.item;
  const navigation = useMemo(
    () => ({
      linkOf: (href: string) => links.linkOf(source, href),
      imageOf: (src: string) => links.imageOf(source, src),
      onFollow,
    }),
    [links, source, onFollow],
  );

  return (
    <div
      aria-hidden={isCurrent ? undefined : true}
      className={cn(
        "min-w-0",
        !isCurrent && "invisible absolute inset-x-0 top-0 h-0 overflow-hidden",
      )}
      data-slot="visited-document"
      inert={!isCurrent}
    >
      {visit.content ? (
        <DocumentContent content={visit.content} navigation={navigation} />
      ) : (
        <p className="text-muted-foreground">Loading...</p>
      )}
    </div>
  );
}
