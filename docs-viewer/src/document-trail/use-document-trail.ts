import { useCallback, useRef, useState } from "react";

import type { PortalItem } from "../docs-json/docs-json";
import { parseMarkdownDocument } from "../markdown/markdown-document";
import type { SanitizedDocument } from "../sanitize/sanitized-document";

/** 文書を離れたときに読んでいた位置。 */
export type ReadingPlace = {
  /** 面を縦に送った量。 */
  scrollTop: number;
  /** 押したリンクが、ポータルの中で移るリンクの何番目か。 */
  linkIndex: number;
};

/** 開いた文書の 1 つ。 */
export type DocumentVisit = {
  /** 文書の項目。 */
  item: PortalItem;
  /** 本文。取得中は `null`。 */
  content: SanitizedDocument | null;
  /** 開いたときに送る見出しの錨。指定が無ければ空文字。 */
  fragment: string;
  /** この文書から移ったときの位置。まだ移っていなければ `null`。 */
  place: ReadingPlace | null;
};

/** 開いている文書の並びと、その操作。 */
export type DocumentTrail = {
  /** たどった順の文書。最後が、いま表示しているもの。空なら閉じている。 */
  visits: readonly DocumentVisit[];
  /**
   * 並びを捨てて、文書を開く。
   *
   * @param item - 開く文書
   */
  open: (item: PortalItem) => void;
  /**
   * いまの文書を残して、次の文書へ移る。
   *
   * @param item - 移る先の文書
   * @param fragment - 送る見出しの錨。無ければ空文字
   * @param place - いまの文書で読んでいた位置
   */
  follow: (item: PortalItem, fragment: string, place: ReadingPlace) => void;
  /** 1 つ前の文書へ戻る。 */
  back: () => void;
  /** 並びを捨てて、閉じる。 */
  close: () => void;
};

/**
 * 文書を取得し、表示できる形へ変換する。
 *
 * @param path - 配信される文書の場所
 * @returns 表示できる本文
 * @throws 取得できなかったとき
 */
async function fetchDocument(path: string): Promise<SanitizedDocument> {
  const response = await fetch(path);

  if (!response.ok) {
    throw new Error(`Could not fetch the document: ${response.status}`);
  }

  return parseMarkdownDocument(await response.text());
}

/**
 * 開いている文書と、リンクでたどった文書を持つ。
 *
 * @remarks
 * 取得に失敗したら、たどった文書ごと閉じる。
 *
 * @returns 文書の並びと、その操作
 */
export function useDocumentTrail(): DocumentTrail {
  const [visits, setVisits] = useState<readonly DocumentVisit[]>([]);
  // 文書の取得の世代。開く・閉じるたびに進め、応答が届いた時点で世代が変わっていれば捨てる。
  // 捨てないと、閉じた面が遅れた応答で開き直り、後から開いた文書が先の応答で上書きされる。
  const generation = useRef(0);

  const load = useCallback((item: PortalItem, fragment: string) => {
    generation.current += 1;
    const request = generation.current;

    void fetchDocument(item.path)
      .catch(() => null)
      .then((content) => {
        if (request !== generation.current) return;

        setVisits((current) =>
          content === null
            ? []
            : [...current.slice(0, -1), { item, content, fragment, place: null }],
        );
      });
  }, []);

  const open = useCallback(
    (item: PortalItem) => {
      setVisits([{ item, content: null, fragment: "", place: null }]);
      load(item, "");
    },
    [load],
  );

  const follow = useCallback(
    (item: PortalItem, fragment: string, place: ReadingPlace) => {
      setVisits((current) => [
        ...current.slice(0, -1),
        ...current.slice(-1).map((visit) => ({ ...visit, place })),
        { item, content: null, fragment, place: null },
      ]);
      load(item, fragment);
    },
    [load],
  );

  const back = useCallback(() => {
    generation.current += 1;
    setVisits((current) => current.slice(0, -1));
  }, []);

  const close = useCallback(() => {
    generation.current += 1;
    setVisits([]);
  }, []);

  return { visits, open, follow, back, close };
}
