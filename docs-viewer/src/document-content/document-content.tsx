import type { Element } from "hast";
import { toJsxRuntime } from "hast-util-to-jsx-runtime";
import { type ComponentProps, type MouseEvent, type ReactNode, useCallback, useMemo } from "react";
import { Fragment, jsx, jsxs } from "react/jsx-runtime";

import { cn } from "@/components/cn";
import { ScrollArea } from "@/components/design-system/container/scroll-area/scroll-area";
import { ExternalLinkIcon } from "@/components/icon";

import type { DocumentLink } from "../document-link/document-link";
import { MermaidDiagram } from "../mermaid-diagram/mermaid-diagram";
import { mermaidSourceOf } from "../mermaid-diagram/mermaid-source";
import type { SanitizedDocument } from "../sanitize/sanitized-document";
import { resolveImages } from "./resolve-images";

/** ポータルの中で移るリンク。 */
export type FollowableLink = Extract<DocumentLink, { kind: "document" | "heading" }>;

/** 本文のリンクと画像の行き先と、移るときの動き。 */
export type DocumentNavigation = {
  /**
   * リンクの行き先を決める。
   *
   * @param href - 文書に書かれたままの行き先
   * @returns 行き先
   */
  linkOf: (href: string) => DocumentLink;
  /**
   * 画像を読み込む場所を決める。
   *
   * @param src - 文書に書かれたままの場所
   * @returns 読み込む場所。決まらなければ `null`
   */
  imageOf: (src: string) => string | null;
  /**
   * ポータルの中で移るリンクが押されたときに呼ぶ。
   *
   * @param link - 行き先
   * @param element - 押されたリンクの要素
   */
  onFollow: (link: FollowableLink, element: HTMLElement) => void;
};

type ElementProps<Tag extends "a" | "pre" | "table"> = ComponentProps<Tag> & { node?: Element };

type FollowableAnchorProps = ComponentProps<"a"> &
  Pick<DocumentNavigation, "onFollow"> & { link: FollowableLink };

/**
 * ポータルの中で移るリンク。
 *
 * @remarks
 * 修飾キーを押しながらの操作は止めず、`href` を開く動きを browser に任せる。
 */
function FollowableAnchor({ link, onFollow, ...props }: FollowableAnchorProps) {
  const onClick = useCallback(
    (event: MouseEvent<HTMLAnchorElement>) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
        return;
      }

      event.preventDefault();
      onFollow(link, event.currentTarget);
    },
    [link, onFollow],
  );

  return <a {...props} data-document-link="" href={link.href} onClick={onClick} />;
}

type DocumentAnchorProps = ElementProps<"a"> & { navigation: DocumentNavigation };

/** 行き先の種類に合わせて、本文の `a` を描く。 */
function DocumentAnchor({
  node: _node,
  navigation,
  href,
  children,
  ...props
}: DocumentAnchorProps) {
  const link: DocumentLink = href === undefined ? { kind: "unavailable" } : navigation.linkOf(href);

  switch (link.kind) {
    case "document":
    case "heading":
      return (
        <FollowableAnchor {...props} link={link} onFollow={navigation.onFollow}>
          {children}
        </FollowableAnchor>
      );
    case "page":
      return (
        <a {...props} href={link.href} rel="noopener noreferrer" target="_blank">
          {children}
          <ExternalLinkIcon aria-hidden className="ml-0.5 inline size-3.5 align-baseline" />
        </a>
      );
    case "external":
      return (
        <a {...props} href={link.href}>
          {children}
        </a>
      );
    case "unavailable":
      return <span>{children}</span>;
  }
}

/**
 * 横に長い内容を、その中だけで横に送れる領域に入れる。
 *
 * @remarks
 * `figure` で包むのは、`typeset` の余白が決まった要素にだけ付くため。
 */
function WideContent({ children, label }: { children: ReactNode; label: string }) {
  return (
    <figure>
      <ScrollArea
        aria-label={label}
        className="overscroll-auto"
        orientation="horizontal"
        role="group"
      >
        {children}
      </ScrollArea>
    </figure>
  );
}

/**
 * mermaid のコードフェンスは図に、ほかのコードは横に送れる領域に入れます。
 */
function DocumentPre({ node, ...props }: ElementProps<"pre">) {
  /* istanbul ignore next -- `passNode` が木の節を必ず渡すため、TS の絞り込みのためだけの分岐。 */
  const source = node === undefined ? undefined : mermaidSourceOf(node);

  return source === undefined ? (
    <WideContent label="Code">
      <pre {...props} className="w-max min-w-full overflow-visible!" />
    </WideContent>
  ) : (
    <MermaidDiagram source={source} />
  );
}

/** 本文の表を、横に送れる領域に入れる。 */
function DocumentTable({ node: _node, ...props }: ElementProps<"table">) {
  return (
    <WideContent label="Table">
      <table {...props} />
    </WideContent>
  );
}

/**
 * 本文の要素のうち、差し替えるものを決める。
 *
 * @param navigation - 本文のリンクと画像の行き先と、移るときの動き
 * @returns 要素の名前ごとの、描く部品
 */
function createComponents(navigation: DocumentNavigation) {
  return {
    a: (props: ElementProps<"a">) => <DocumentAnchor {...props} navigation={navigation} />,
    pre: DocumentPre,
    table: DocumentTable,
  };
}

/**
 * {@link DocumentContent} が受け取る props です。
 *
 * `children` と `dangerouslySetInnerHTML` は受け取りません。本文は `content` だけが決めます。
 */
export type DocumentContentProps = Omit<
  ComponentProps<"div">,
  "children" | "content" | "dangerouslySetInnerHTML"
> & {
  /** 表示する文書。sanitize を通した値だけがこの型を持ちます。 */
  content: SanitizedDocument;
  /** 本文のリンクと画像の行き先と、移るときの動き。描くたびに作り直すと、リンクの要素も作り直され、focus が外れる。 */
  navigation: DocumentNavigation;
};

/**
 * sanitize 済みのドキュメントを本文として表示する。
 *
 * @remarks
 * アプリ本体の `RichTextContent` と同じ形を採りますが、受け取る型が違います。ドキュメントは
 * 表・コードブロック・図を含み、利用者の投稿内容より広い allowlist を通っているため、
 * 両者の型を混ぜられない状態にしています。
 *
 * 描画は HTML 文字列を経由せず、木から React 要素を直接作ります。組版は `typeset` の CSS 基盤が
 * 持ち、ドキュメント用の preset を既定で当てます。
 *
 * 見出しは文書自身の `h1` から始まります。本文を開いた面の title は manifest の項目名であって
 * 文書の題ではないため、競合しません（`sanitize/document.definition.ts`）。
 *
 * リンク、画像、コード、表だけを差し替えます。木のほかの部分は sanitize が通した形のまま描かれます。
 */
export function DocumentContent({
  content,
  navigation,
  className,
  ...props
}: DocumentContentProps) {
  const components = useMemo(() => createComponents(navigation), [navigation]);
  const root = useMemo(
    () => resolveImages(content.root, navigation.imageOf),
    [content, navigation.imageOf],
  );

  return (
    <div
      className={cn("typeset typeset-docs min-w-0 wrap-break-word", className)}
      data-slot="document-content"
      {...props}
    >
      {toJsxRuntime(root, {
        Fragment,
        jsx,
        jsxs,
        components,
        passNode: true,
      })}
    </div>
  );
}
