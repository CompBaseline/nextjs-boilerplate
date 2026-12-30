import Fuse from "fuse.js";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useState } from "react";
import { SearchFieldClient } from "@/components/design-system/form/search-field-client/search-field-client";
import {
  ToggleGroupNative,
  ToggleGroupNativeItem,
} from "@/components/design-system/form/toggle-group-native/toggle-group-native";
import { overlayHistoryStore } from "@/components/design-system/overlay/overlay-history-store";
import { useOverlayHistoryListener } from "@/components/design-system/overlay/use-overlay-history-listener";

import type { DocsJson, PortalGroup, PortalItem } from "../docs-json/docs-json";
import { createDocumentLinks } from "../document-link/document-link";
import { DocumentSurface } from "../document-surface/document-surface";
import { useDocumentTrail } from "../document-trail/use-document-trail";
import { parseHashRoute, resolveActiveGroupSlug } from "../hash-route/hash-route";
import { applyLangFilter, type PortalLang } from "../lang-filter/lang-filter";
import { PortalCardGrid } from "../portal-card-grid/portal-card-grid";
import { PortalSidebar } from "../portal-sidebar/portal-sidebar";
import { buildSearchCorpus, type SearchEntry, searchKeys } from "../search/search-corpus";

export type PortalAppProps = {
  docs: DocsJson;
};

/**
 * ポータルのビューアー本体。
 *
 * @remarks
 * 共有できる位置はハッシュで表します。検索語、表示言語、開いている文書はコンポーネントの
 * state に持ちます（[README](../../README.md#view-state-and-routing)）。
 */
export function PortalApp({ docs }: PortalAppProps) {
  const [lang, setLang] = useState<PortalLang>("EN");
  const [query, setQuery] = useState("");
  const [hash, setHash] = useState(() => window.location.hash);
  const trail = useDocumentTrail();
  const searchResultsHeadingId = useId();

  const selectEnglish = useCallback(() => setLang("EN"), []);
  const selectJapanese = useCallback(() => setLang("JA"), []);
  // `#` の後ろも画面の区別に使う。通知を受け取り始める前に渡さないと、最初の画面を移動と数える。
  useLayoutEffect(() => {
    overlayHistoryStore.sync(`${window.location.pathname}${hash}`);
  }, [hash]);
  useOverlayHistoryListener();

  useEffect(() => {
    /** hash の変化を state へ反映する。 */
    const onHashChange = () => setHash(window.location.hash);

    window.addEventListener("hashchange", onHashChange);

    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  // ハッシュが section を指していれば、その見出しまで送る。group を切り替えるだけでは
  // 長い group の末尾にある section へ辿り着けず、link が指した先と表示がずれる。
  useEffect(() => {
    const { sectionSlug } = parseHashRoute(hash);

    if (!sectionSlug) {
      return;
    }

    document.getElementById(`section-${sectionSlug}`)?.scrollIntoView({ block: "start" });
  }, [hash]);

  const visibleGroups = useMemo(() => applyLangFilter(docs.groups, lang), [docs.groups, lang]);
  const corpus = useMemo(() => buildSearchCorpus(visibleGroups), [visibleGroups]);
  const fuse = useMemo(() => new Fuse(corpus, { keys: [...searchKeys], threshold: 0.3 }), [corpus]);

  const activeGroupSlug = resolveActiveGroupSlug(visibleGroups, parseHashRoute(hash).groupSlug);
  const activeGroup = visibleGroups.find((group) => group.slug === activeGroupSlug) ?? null;

  const results: SearchEntry[] | null = query.trim()
    ? fuse.search(query).map((hit) => hit.item)
    : null;

  const links = useMemo(() => createDocumentLinks(docs), [docs]);

  return (
    <div className="min-h-dvh">
      <header className="border-border border-b">
        <div className="mx-auto flex max-w-7xl flex-col gap-4 px-6 py-6">
          <div>
            <h1 className="font-semibold text-2xl">{docs.title}</h1>
            <p className="text-muted-foreground text-sm">{docs.subtitle}</p>
          </div>

          <div className="flex flex-wrap items-center gap-4">
            <SearchFieldClient
              className="max-w-md flex-1"
              label="Search documentation"
              onSearch={setQuery}
            />
            <ToggleGroupNative aria-label="Display language">
              <ToggleGroupNativeItem
                checked={lang === "EN"}
                name="lang"
                onChange={selectEnglish}
                value="EN"
              >
                EN
              </ToggleGroupNativeItem>
              <ToggleGroupNativeItem
                checked={lang === "JA"}
                name="lang"
                onChange={selectJapanese}
                value="JA"
              >
                JA
              </ToggleGroupNativeItem>
            </ToggleGroupNative>
          </div>
        </div>
      </header>

      <div className="mx-auto flex max-w-7xl flex-col gap-8 px-6 py-8 md:flex-row">
        <aside className="md:w-64 md:shrink-0">
          <PortalSidebar
            activeGroupSlug={activeGroupSlug}
            groups={visibleGroups}
            referenceLinks={docs.referenceLinks}
          />
        </aside>

        <main className="min-w-0 flex-1">
          <PortalMain
            group={activeGroup}
            onOpenDocument={trail.open}
            results={results}
            searchResultsHeadingId={searchResultsHeadingId}
          />
        </main>
      </div>

      <DocumentSurface links={links} trail={trail} />
    </div>
  );
}

type PortalMainProps = {
  group: PortalGroup | null;
  onOpenDocument: (item: PortalItem) => void;
  results: SearchEntry[] | null;
  searchResultsHeadingId: string;
};

/** 本文の領域。検索語があれば検索結果を、無ければハッシュが指す group を描く。 */
function PortalMain({ group, onOpenDocument, results, searchResultsHeadingId }: PortalMainProps) {
  if (results) {
    return (
      <section aria-labelledby={searchResultsHeadingId} className="flex flex-col gap-4">
        <h2 className="font-semibold text-xl" id={searchResultsHeadingId}>
          Search results ({results.length})
        </h2>
        {results.length === 0 ? (
          <p className="text-muted-foreground">No matching items.</p>
        ) : (
          <PortalCardGrid items={results} onOpenDocument={onOpenDocument} />
        )}
      </section>
    );
  }

  if (!group) {
    return <p className="text-muted-foreground">No items to display.</p>;
  }

  return (
    <div className="flex flex-col gap-8">
      <h2 className="font-semibold text-xl">{group.title}</h2>
      {group.sections.map((section) => (
        <section
          aria-labelledby={`section-${section.slug}-heading`}
          className="flex flex-col gap-4"
          id={`section-${section.slug}`}
          key={section.slug}
        >
          <h3 className="font-medium text-lg" id={`section-${section.slug}-heading`}>
            {section.title}
          </h3>
          <PortalCardGrid items={section.items} onOpenDocument={onOpenDocument} />
          {(section.subgroups ?? []).map((subgroup) => (
            <div className="flex flex-col gap-3" key={subgroup.title}>
              <h4 className="font-medium text-muted-foreground text-sm">{subgroup.title}</h4>
              <PortalCardGrid items={subgroup.items} onOpenDocument={onOpenDocument} />
            </div>
          ))}
        </section>
      ))}
    </div>
  );
}
