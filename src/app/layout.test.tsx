import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/font/google", () => ({
  Geist_Mono: () => ({ variable: "--typeface-geist-mono" }),
  Michroma: () => ({ variable: "--typeface-michroma" }),
}));
vi.mock("@/components/shell/overlay-history-bridge/overlay-history-bridge", () => ({
  OverlayHistoryBridge: () => <div data-slot="overlay-history-bridge" />,
}));
vi.mock("@/observability/trace-context.server", () => ({
  findActiveTraceparent: () => "00-active-trace",
}));
vi.mock("./telemetry", () => ({
  Telemetry: ({ traceparent }: { readonly traceparent?: string }) => (
    <i data-slot="telemetry-island" data-traceparent={traceparent} />
  ),
}));
// どちらの島もサーバ側では何も描かないので、内側か外側かが分かる要素へ差し替える。
vi.mock("./analytics", () => ({ Analytics: () => <i data-slot="analytics-island" /> }));
vi.mock("./consent", () => ({
  Consent: ({ children }: { readonly children?: ReactNode }) => (
    <div data-slot="consent-island">{children}</div>
  ),
}));
vi.mock("./held-sweep", () => ({ HeldSweep: () => <div data-slot="held-sweep" /> }));
vi.mock("./viewer-watch", () => ({
  ViewerWatch: ({ children }: { readonly children: ReactNode }) => (
    <>
      <i data-slot="watch-start" />
      {children}
      <i data-slot="watch-end" />
    </>
  ),
}));

const site = vi.hoisted(() => ({ publicOrigin: "https://www.example.test", isIndexable: false }));

vi.mock("@/config/site/site.server", () => ({ getSiteConfig: () => site }));

import RootLayout, { metadata } from "./layout";
import { SITE_DESCRIPTION, SITE_NAME } from "./site";

/** 土台は module の評価時に決まるため、設定を変えたら読み直す。 */
async function reloadMetadata() {
  vi.resetModules();

  return (await import("./layout")).metadata;
}

/**
 * 器の閉じ tag が終わる位置。
 *
 * @remarks
 * 中に居るか外に居るかは、開始位置との前後では決まらない —— 通知は器の中でも子要素の後に描かれる。
 * div の開閉を数えて閉じ位置を出す。
 */
function appRootClosesAt(markup: string): number {
  const start = markup.indexOf('<div class="flex flex-1 flex-col" data-slot="app-root">');
  let depth = 0;

  for (const tag of markup.slice(start).matchAll(/<(\/?)div\b[^>]*>/g)) {
    depth += tag[1] === "/" ? -1 : 1;

    if (depth === 0) {
      return start + (tag.index ?? 0) + tag[0].length;
    }
  }

  return Number.POSITIVE_INFINITY;
}

describe("RootLayout", () => {
  it("HTML の言語と子要素を設定する", () => {
    const markup = renderToStaticMarkup(
      <RootLayout>
        <p>テスト用コンテンツ</p>
      </RootLayout>,
    );

    expect(markup).toContain('<html lang="ja"');
    expect(markup).toContain("テスト用コンテンツ");
  });

  it("書体の変数を配る class を html へ載せる", () => {
    const markup = renderToStaticMarkup(
      <RootLayout>
        <p>テスト用コンテンツ</p>
      </RootLayout>,
    );

    const htmlClass = /<html[^>]*class="([^"]*)"/.exec(markup)?.[1] ?? "";

    for (const variable of ["--typeface-michroma", "--typeface-geist-mono"]) {
      expect(htmlClass).toContain(variable);
    }
  });

  it("配る書体はラテンの 2 つだけで、和文の Web フォントは持たない", () => {
    // 和文書体を `next/font` で読むと、番号付きスライスの @font-face が全て、描画をブロックする
    // CSS として載る。増やすならその費用を測り直すこと（関連は README「Related ADRs」）。
    const markup = renderToStaticMarkup(
      <RootLayout>
        <p>テスト用コンテンツ</p>
      </RootLayout>,
    );

    const htmlClass = /<html[^>]*class="([^"]*)"/.exec(markup)?.[1] ?? "";

    expect(htmlClass.match(/--typeface-[a-z-]+/g)).toEqual([
      "--typeface-michroma",
      "--typeface-geist-mono",
    ]);
  });

  it("戻る操作の橋渡しを、本文の先頭に置く", () => {
    const markup = renderToStaticMarkup(
      <RootLayout>
        <p>テスト用コンテンツ</p>
      </RootLayout>,
    );

    expect(markup).toMatch(/<body[^>]*><div data-slot="overlay-history-bridge">/);
  });

  it("期限の掃除を、どの画面にも置く", () => {
    const markup = renderToStaticMarkup(
      <RootLayout>
        <p>テスト用コンテンツ</p>
      </RootLayout>,
    );

    expect(markup).toContain("held-sweep");
  });

  it("画面と横断通知の両方を、見ている人の見張りの内側に置く", () => {
    const markup = renderToStaticMarkup(
      <RootLayout>
        <p>テスト用コンテンツ</p>
      </RootLayout>,
    );
    const start = markup.indexOf("watch-start");
    const end = markup.indexOf("watch-end");

    expect(start).toBeGreaterThan(-1);
    for (const inside of ["テスト用コンテンツ", 'aria-live="polite"']) {
      expect(markup.indexOf(inside)).toBeGreaterThan(start);
      expect(markup.indexOf(inside)).toBeLessThan(end);
    }
  });

  it("計測の島は、同意の島の内側にだけ置く", () => {
    const markup = renderToStaticMarkup(
      <RootLayout>
        <p>テスト用コンテンツ</p>
      </RootLayout>,
    );

    expect(markup).toContain(
      '<div data-slot="consent-island"><i data-slot="analytics-island"></i></div>',
    );
    expect(markup.match(/analytics-island/g)).toHaveLength(1);
  });

  it("計装の島を 1 つ置き、画面を組んだ要求の trace を渡す", () => {
    const markup = renderToStaticMarkup(
      <RootLayout>
        <p>テスト用コンテンツ</p>
      </RootLayout>,
    );

    expect(markup.match(/data-slot="telemetry-island"[^>]*/g)).toEqual([
      'data-slot="telemetry-island" data-traceparent="00-active-trace"',
    ]);
  });

  it("画面を 1 つの器で包む", () => {
    const markup = renderToStaticMarkup(
      <RootLayout>
        <p>テスト用コンテンツ</p>
      </RootLayout>,
    );

    expect(markup).toMatch(
      /<div class="flex flex-1 flex-col" data-slot="app-root">[\s\S]*?テスト用コンテンツ/,
    );
  });

  it("横断通知は器の外へ出す。中へ入れると印が器を素通りする", () => {
    const markup = renderToStaticMarkup(
      <RootLayout>
        <p>テスト用コンテンツ</p>
      </RootLayout>,
    );

    expect(markup.indexOf('aria-live="polite"')).toBeGreaterThan(appRootClosesAt(markup));
  });

  it("読み込みを告げる領域を、空のまま器の外へ先に置く", () => {
    const markup = renderToStaticMarkup(
      <RootLayout>
        <p>テスト用コンテンツ</p>
      </RootLayout>,
    );

    expect(markup).toContain('<p class="sr-only" role="status"></p>');
    expect(markup.indexOf('<p class="sr-only" role="status">')).toBeGreaterThanOrEqual(
      appRootClosesAt(markup),
    );
  });

  it("横断通知の Provider を配下へ供給する", () => {
    const markup = renderToStaticMarkup(
      <RootLayout>
        <p>テスト用コンテンツ</p>
      </RootLayout>,
    );

    expect(markup).toContain('aria-live="polite"');
  });
});

describe("metadata", () => {
  beforeEach(() => {
    site.publicOrigin = "https://www.example.test";
    site.isIndexable = false;
  });

  // ----- 正常系 -----
  it("各 route が差分だけを宣言できるよう、タイトルの雛形を置く", () => {
    expect(metadata.title).toMatchObject({
      default: SITE_NAME,
      template: `%s | ${SITE_NAME}`,
    });
    expect(metadata.description).toBe(SITE_DESCRIPTION);
  });

  it("絶対 URL の土台に、外から見た origin を置く", () => {
    expect(metadata.metadataBase).toEqual(new URL("https://www.example.test"));
  });

  it("正規 URL は土台に置かない", () => {
    expect(metadata.alternates).toBeUndefined();
  });

  it("索引させない環境では noindex を土台に置く", async () => {
    expect((await reloadMetadata()).robots).toEqual({ index: false, follow: false });
  });

  it("索引させる環境では robots を宣言せず、画面ごとの宣言に委ねる", async () => {
    site.isIndexable = true;

    expect((await reloadMetadata()).robots).toBeUndefined();
  });
});
