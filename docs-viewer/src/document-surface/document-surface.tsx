import { useCallback, useLayoutEffect, useMemo, useRef } from "react";
import { Button } from "@/components/design-system/action/button/button";
import {
  BUTTON_SIZE,
  BUTTON_VARIANT,
} from "@/components/design-system/action/button/button.definition";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/design-system/overlay/dialog/dialog";

import { DocumentContent, type FollowableLink } from "../document-content/document-content";
import type { DocumentLinks } from "../document-link/document-link";
import type { DocumentTrail } from "../document-trail/use-document-trail";
import { goToHeading, goToTop, readPlace, restorePlace } from "./reading-place";

/** {@link DocumentSurface} が受け取る props です。 */
export type DocumentSurfaceProps = {
  /** 文書の中のリンクと画像の行き先を引く関数の組。 */
  links: DocumentLinks;
  /** 開いている文書の並びと、その操作。 */
  trail: DocumentTrail;
};

/**
 * 文書を開く面。
 *
 * @remarks
 * trigger を持たない。`trail` に文書が在る間だけ開く。移ったときと戻ったときの、位置と focus の動きは
 * README を参照。
 */
export function DocumentSurface({ links, trail }: DocumentSurfaceProps) {
  const { visits, follow, back, close } = trail;
  const surface = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const current = visits.at(-1);
  const previous = visits.at(-2);
  const source = current?.item.source;

  useLayoutEffect(() => {
    if (surface.current === null || current === undefined) {
      return;
    }

    if (current.place) {
      restorePlace(surface.current, current.place);
    } else if (current.content === null) {
      goToTop(surface.current, title.current);
    } else if (current.fragment !== "") {
      goToHeading(surface.current, current.fragment);
    }
  }, [current]);

  const onFollow = useCallback(
    (link: FollowableLink, element: HTMLElement) => {
      if (link.kind === "heading") {
        goToHeading(surface.current, link.fragment);
      } else {
        follow(link.item, link.fragment, readPlace(surface.current, element));
      }
    },
    [follow],
  );

  const navigation = useMemo(
    () => ({
      linkOf: (href: string) => links.linkOf(source, href),
      imageOf: (src: string) => links.imageOf(source, src),
      onFollow,
    }),
    [links, source, onFollow],
  );

  return (
    <Dialog onOpenChange={close} open={current !== undefined}>
      <DialogContent
        className="max-h-[85dvh] grid-cols-[minmax(0,1fr)] overflow-y-auto sm:max-w-3xl"
        ref={surface}
      >
        <DialogHeader>
          {previous ? (
            <Button
              className="mr-8 h-auto min-h-8 max-w-[calc(100%-2rem)] self-start text-left wrap-break-word"
              onClick={back}
              size={BUTTON_SIZE.SMALL}
              variant={BUTTON_VARIANT.OUTLINE}
            >
              Back to {previous.item.name}
            </Button>
          ) : null}
          <DialogTitle className="wrap-break-word max-w-full" ref={title} tabIndex={-1}>
            {current?.item.name ?? ""}
          </DialogTitle>
        </DialogHeader>
        {current?.content ? (
          <DocumentContent content={current.content} navigation={navigation} />
        ) : (
          <p className="text-muted-foreground">Loading...</p>
        )}
      </DialogContent>
    </Dialog>
  );
}
