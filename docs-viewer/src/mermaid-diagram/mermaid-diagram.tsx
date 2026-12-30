import { useEffect, useId, useRef, useState } from "react";

import { ScrollArea } from "@/components/design-system/container/scroll-area/scroll-area";

/** {@link MermaidDiagram} が受け取る props です。 */
export type MermaidDiagramProps = {
  /** mermaid のコードフェンスの原文。 */
  source: string;
};

/**
 * mermaid の原文を図として描きます。
 *
 * @remarks
 * mermaid は browser を必要とします。図の実寸をテキストの計測から決めるため、DOM を模した環境では
 * 描けません（`mermaid.parse` は通っても `mermaid.render` は落ちます）。
 *
 * 図を描画するときに Mermaid を読み込み、portal の初期表示に図のライブラリを含めずに済む構成にします。
 *
 * サニタイズ済みの Markdown ツリーからコードブロックの文字列を受け取り、Mermaid の
 * `securityLevel: "strict"` で図にします。
 *
 * 配色は面に合わせます。図は実寸で描き、面に収まらなければ、その中で横に送ります。
 *
 * CI の `mermaid-lint` が構文を検証します。`mermaid.render` は渡した要素の中身を消してから描き、失敗すると
 * 描きかけの図を残すため、原文とは別の要素に描かせ、描けるまで隠します。失敗したときは原文が残ります。
 */
export function MermaidDiagram({ source }: MermaidDiagramProps) {
  return <Drawing key={source} source={source} />;
}

/**
 * 1 つの原文を図として描きます。
 *
 * @remarks
 * 原文が変わったら作り直され、前の原文の図と状態を引き継ぎません。
 */
function Drawing({ source }: MermaidDiagramProps) {
  const figure = useRef<HTMLDivElement>(null);
  const [rendered, setRendered] = useState(false);
  const id = `mermaid-${useId().replaceAll(":", "")}`;

  useEffect(() => {
    const node = figure.current;

    /* istanbul ignore next -- 図の置き場は同じ描画で必ず置かれるため、TS の絞り込みのためだけの分岐。 */
    if (node === null) return;

    let alive = true;

    void import("mermaid")
      .then(async ({ default: mermaid }) => {
        if (!alive) return;

        mermaid.initialize({
          startOnLoad: false,
          securityLevel: "strict",
          // 面の配色に合わせる。portal は切替を持たず OS の設定に従うので、同じ問い合わせを見る。
          theme: window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "default",
        });

        const { svg, bindFunctions } = await mermaid.render(id, source.replace(/^\s*\n/, ""), node);

        if (!alive) return;

        node.replaceChildren(...new DOMParser().parseFromString(svg, "text/html").body.childNodes);
        // Mermaid は面の幅まで縮む形で返し、実寸は `max-width` にだけ書く。
        for (const drawing of node.querySelectorAll<SVGSVGElement>(":scope > svg")) {
          drawing.style.width = drawing.style.maxWidth;
        }
        bindFunctions?.(node);
        setRendered(true);
      })
      .catch(() => node.replaceChildren());

    return () => {
      alive = false;
    };
  }, [id, source]);

  return (
    <ScrollArea
      aria-label="Diagram"
      className="relative my-4 overscroll-auto"
      data-slot="mermaid-diagram"
      data-state={rendered ? "rendered" : "source"}
      orientation="horizontal"
      role="group"
    >
      {rendered ? null : (
        <div className="whitespace-pre-wrap font-mono text-muted-foreground text-xs">{source}</div>
      )}
      <div
        className={
          rendered
            ? "flex w-max min-w-full justify-center *:shrink-0"
            : "invisible absolute inset-x-0 top-0 h-0 overflow-hidden"
        }
        ref={figure}
      />
    </ScrollArea>
  );
}
