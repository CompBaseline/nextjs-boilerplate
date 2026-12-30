import { z } from "zod";

import { isMirror } from "../lib/mirror";

import { META_KEY, portalManifestSchema } from "./portal-manifest";
import type { SourceRepository } from "./source-repository";

/** ルート直下の `*.md` をまとめる section id。 */
const ROOT_MD_SECTION_ID = "overview";

const subgroupConfigSchema = z.object({
  title: z.string(),
  items: z.array(z.string()).default([]),
});

const groupConfigSchema = z.object({
  title: z.string(),
  sections: z.array(z.string()).default([]),
});

/**
 * サイドバー下部の常設リンク。
 *
 * section id を書くと、その section の代表項目へのリンクになる。加えて
 * `{title, path}` を直接書ける。Storybook のように portal と同じサイトへ並ぶが `docs/`
 * 配下には存在しない生成物は、section として発見されないため id では指せない。
 */
const referenceLinkConfigSchema = z.union([
  z.string(),
  z.object({ title: z.string(), path: z.string() }),
]);

// 各フィールドが既定値を持つため、`{}` を渡せば全項目が埋まる。外側の既定は置かない。
const metaSchema = z.object({
  title: z.string().default("Documentation"),
  subtitle: z.string().default(""),
  groups: z.array(groupConfigSchema).default([]),
  section_titles: z.record(z.string(), z.string()).default({}),
  reference_links: z.array(referenceLinkConfigSchema).default([]),
  subgroups: z.record(z.string(), z.array(subgroupConfigSchema)).default({}),
});

/** `docs/` を走査して得た内容。FS へ触るのは呼び出し元の責務にする。 */
export type DiscoveredDirectory = {
  name: string;
  hasIndexHtml: boolean;
  enFiles: readonly string[];
  jaFiles: readonly string[];
};

export type DiscoveredDocs = {
  directories: readonly DiscoveredDirectory[];
  rootEnFiles: readonly string[];
  rootJaFiles: readonly string[];
};

type DocItem = {
  name: string;
  path: string;
  source: string;
  lang: "en" | "ja" | "all";
};

type WorkingSection = {
  id: string;
  title: string;
  items: WorkingItem[];
  seenPaths: Set<string>;
};

type WorkingItem = DocItem & { guideId: string };

type Meta = z.infer<typeof metaSchema>;

type SubgroupConfig = z.infer<typeof subgroupConfigSchema>;

type WorkingSubgroup = { title: string; items: WorkingItem[] };

type OutputSection = {
  id: string;
  slug: string;
  title: string;
  items: DocItem[];
  subgroups?: { title: string; items: DocItem[] }[];
};

type OutputGroup = { title: string; slug: string; sections: OutputSection[] };

type ReferenceLink = { sectionId: string; title: string; path: string; source?: string };

/**
 * ファイル名やディレクトリ名から表示用の題を作る。
 *
 * @param value - 元の名前
 * @returns 拡張子を落とし、区切りを空白にして語頭を大文字にした題
 */
export function autoTitle(value: string): string {
  return value
    .replace(/\.md$/, "")
    .replace(/\.ja$/, "")
    .replace(/[-_]/g, " ")
    .replace(/\b\w/g, (character) => character.toUpperCase());
}

/**
 * URL に使える slug へ変える。
 *
 * @param value - 元の文字列
 * @returns 小文字の英数字とハイフンだけの文字列
 */
export function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/**
 * 経路の末尾要素。`split().pop()` と違い、常に文字列になる。
 *
 * @param filePath - `/` 区切りの経路
 * @returns 最後の `/` より後ろ
 */
function basename(filePath: string): string {
  return filePath.slice(filePath.lastIndexOf("/") + 1);
}

/**
 * 複製先の名前から言語を決める。
 *
 * @param destination - 複製先の経路
 * @returns ミラーなら `ja`、それ以外は `en`
 */
function langOf(destination: string): "en" | "ja" {
  return isMirror(destination) ? "ja" : "en";
}

/**
 * 1 つのディレクトリの Markdown 一覧を、canonical（英語）と兄弟のミラー（`*.ja.md`）へ分ける。
 *
 * ミラーは canonical と同じディレクトリに置くので、言語は置き場ではなく接尾辞で決まる。
 *
 * @param files - ディレクトリ直下のファイル名
 * @returns `.md` だけを言語ごとに分けた並び
 */
export function splitByLanguage(files: readonly string[]): {
  enFiles: string[];
  jaFiles: string[];
} {
  const markdown = files.filter((file) => file.endsWith(".md"));

  return {
    enFiles: markdown.filter((file) => !isMirror(file)),
    jaFiles: markdown.filter((file) => isMirror(file)),
  };
}

/**
 * 項目を subgroup へ割り当てるための識別子を導く。
 *
 * `.ja.md` は 2 段、それ以外の拡張子は 1 段だけ落とす。EN と JA の対を同じ識別子へ寄せつつ、
 * `foo.html.md` と `foo.html` を別物として扱うため。
 *
 * @param filePath - 項目の経路
 * @returns 拡張子を落とした末尾要素
 */
export function guideIdOf(filePath: string): string {
  const base = basename(filePath);

  if (/\.ja\.md$/i.test(base)) {
    return base.replace(/\.ja\.md$/i, "");
  }

  if (/\.md$/i.test(base)) {
    return base.replace(/\.md$/i, "");
  }

  if (/\.html$/i.test(base)) {
    return base.replace(/\.html$/i, "");
  }

  return base;
}

/**
 * section を id ごとに 1 つだけ作り、項目と警告を溜める入れ物を作る。
 *
 * @param sectionTitles - manifest が指定した section の題
 * @returns section の取得・項目の追加と、溜めた section と警告
 */
function createSectionStore(sectionTitles: Record<string, string>) {
  const sections = new Map<string, WorkingSection>();
  const warnings: string[] = [];

  /**
   * id の section を返す。無ければ作る。
   *
   * @param id - section id
   * @param fallbackTitle - manifest に題が無いときの題
   * @returns その id の section
   */
  function ensure(id: string, fallbackTitle: string): WorkingSection {
    const existing = sections.get(id);

    if (existing) {
      return existing;
    }

    const created: WorkingSection = {
      id,
      title: sectionTitles[id] ?? fallbackTitle,
      items: [],
      seenPaths: new Set(),
    };

    sections.set(id, created);

    return created;
  }

  /**
   * section へ項目を足す。同じ経路が既にあれば飛ばして警告を残す。
   *
   * @param section - 足す先
   * @param item - 足す項目
   * @param guideId - subgroup へ割り当てるための識別子
   */
  function add(section: WorkingSection, item: DocItem, guideId: string): void {
    if (section.seenPaths.has(item.path)) {
      warnings.push(`重複した項目を飛ばしました: section="${section.id}" path="${item.path}"`);

      return;
    }

    section.seenPaths.add(item.path);
    section.items.push({ ...item, guideId });
  }

  return { add, ensure, sections, warnings };
}

type SectionStore = ReturnType<typeof createSectionStore>;

const LANG_ORDER: Record<DocItem["lang"], number> = { en: 0, ja: 1, all: 2 };

/**
 * manifest が複製を宣言したファイルを、section ごとの項目にする。
 *
 * @param store - 足す先
 * @param manifest - 検証を終えた manifest
 */
function addManifestItems(
  store: SectionStore,
  manifest: z.infer<typeof portalManifestSchema>,
): void {
  for (const [sectionId, value] of Object.entries(manifest)) {
    if (sectionId === META_KEY || !Array.isArray(value)) {
      continue;
    }

    const section = store.ensure(sectionId, autoTitle(sectionId));

    for (const entry of value) {
      store.add(
        section,
        {
          name: autoTitle(basename(entry.dst)),
          path: entry.dst.replace(/^docs\/portal\//, "./"),
          source: entry.src,
          lang: langOf(entry.dst),
        },
        guideIdOf(entry.dst),
      );
    }
  }
}

/**
 * 1 つの置き場の Markdown を、英語、日本語の順に足す。
 *
 * @param store - 足す先
 * @param section - 足す先の section
 * @param prefix - `docs/` から置き場までの経路。直下なら空文字、それ以外は `/` で終える
 * @param files - 置き場の中のファイル名
 */
function addMarkdownFiles(
  store: SectionStore,
  section: WorkingSection,
  prefix: string,
  files: Record<"en" | "ja", readonly string[]>,
): void {
  for (const lang of ["en", "ja"] as const) {
    for (const file of files[lang]) {
      store.add(
        section,
        {
          name: autoTitle(file),
          path: `../${prefix}${file}`,
          source: `docs/${prefix}${file}`,
          lang,
        },
        guideIdOf(file),
      );
    }
  }
}

/**
 * `docs/` の直下のディレクトリを、同じ名前の section にする。中身が無ければ作らない。
 *
 * @param store - 足す先
 * @param directory - 走査で見つけたディレクトリ
 */
function addDirectory(
  store: SectionStore,
  { name, hasIndexHtml, enFiles, jaFiles }: DiscoveredDirectory,
): void {
  if (!hasIndexHtml && !enFiles.length && !jaFiles.length) {
    return;
  }

  const section = store.ensure(name, autoTitle(name));

  if (hasIndexHtml) {
    store.add(
      section,
      {
        name: section.title,
        path: `../${name}/index.html`,
        source: `docs/${name}/index.html`,
        lang: "all",
      },
      name,
    );
  }

  addMarkdownFiles(store, section, `${name}/`, { en: enFiles, ja: jaFiles });
}

/**
 * `docs/` の走査で見つけたものを、section ごとの項目にする。
 *
 * @param store - 足す先
 * @param discovered - `docs/` の走査結果
 */
function addDiscoveredItems(
  store: SectionStore,
  { directories, rootEnFiles, rootJaFiles }: DiscoveredDocs,
): void {
  for (const directory of directories) {
    addDirectory(store, directory);
  }

  if (rootEnFiles.length || rootJaFiles.length) {
    const section = store.ensure(ROOT_MD_SECTION_ID, autoTitle(ROOT_MD_SECTION_ID));

    addMarkdownFiles(store, section, "", { en: rootEnFiles, ja: rootJaFiles });
  }
}

/**
 * 項目の並びを決める。言語を先に比べ、同じ言語の中は名前で比べる。
 *
 * @param left - 比べる項目
 * @param right - 比べる相手
 * @returns `left` が先なら負、後なら正、言語も名前も同じなら 0
 */
function compareItems(left: DocItem, right: DocItem): number {
  return LANG_ORDER[left.lang] === LANG_ORDER[right.lang]
    ? left.name.localeCompare(right.name)
    : LANG_ORDER[left.lang] - LANG_ORDER[right.lang];
}

/**
 * 1 つの section の項目を、manifest が指定した subgroup へ分ける。
 *
 * @param section - 分ける section
 * @param configs - manifest が指定した subgroup
 * @param warnings - 存在しない guide id の警告を足す先
 * @returns 項目を持つ subgroup。どこにも入らなかった項目は、最後の `Other` に入る
 */
function splitIntoSubgroups(
  section: WorkingSection,
  configs: readonly SubgroupConfig[],
  warnings: string[],
): WorkingSubgroup[] {
  const byGuideId = new Map<string, WorkingItem[]>();

  for (const item of section.items) {
    byGuideId.set(item.guideId, [...(byGuideId.get(item.guideId) ?? []), item]);
  }

  const placed = new Set<string>();

  /**
   * guide id が指す項目を、置き終えたものとして引く。無ければ警告を残す。
   *
   * @param title - 指定が書かれた subgroup の題
   * @param guideId - 引く guide id
   * @returns 同じ guide id を持つすべての項目。存在しなければ空
   */
  function take(title: string, guideId: string): WorkingItem[] {
    const matched = byGuideId.get(guideId);

    if (!matched) {
      warnings.push(
        `meta.subgroups[${section.id}][${title}]: guide id "${guideId}" は存在しません`,
      );

      return [];
    }

    placed.add(guideId);

    return matched;
  }

  const subgroups = configs.map(({ title, items }) => ({
    title,
    items: items.flatMap((guideId) => take(title, guideId)),
  }));
  const others = section.items.filter((item) => !placed.has(item.guideId));

  return [...subgroups, { title: "Other", items: others }].filter(({ items }) => items.length);
}

/**
 * manifest が subgroup を指定した section を、すべて分ける。
 *
 * @param store - 項目を並べ終えた section
 * @param configs - section id ごとの subgroup の指定
 * @returns section id から subgroup を引く表。分けた結果が空の section は載せない
 */
function resolveSubgroups(
  store: SectionStore,
  configs: Meta["subgroups"],
): Map<string, WorkingSubgroup[]> {
  const resolved = new Map<string, WorkingSubgroup[]>();

  for (const [sectionId, subgroupConfigs] of Object.entries(configs)) {
    const section = store.sections.get(sectionId);

    if (!section) {
      store.warnings.push(`meta.subgroups: section id "${sectionId}" は存在しません`);

      continue;
    }

    const subgroups = splitIntoSubgroups(section, subgroupConfigs, store.warnings);

    if (subgroups.length) {
      resolved.set(sectionId, subgroups);
    }
  }

  return resolved;
}

/**
 * 出力する項目の形へ戻す。guideId は subgroup へ割り当てるための内部の鍵で、ビューアーは使わない。
 *
 * @param item - 組み立て中の項目
 * @returns `docs.json` に載せる項目
 */
function toOutputItem({ guideId: _guideId, ...item }: WorkingItem): DocItem {
  return item;
}

/**
 * 出力する section の形へ組む。subgroup があれば添える。
 *
 * @param section - 組み立て中の section
 * @param subgroups - その section の subgroup
 * @returns `docs.json` に載せる section
 */
function toOutputSection(section: WorkingSection, subgroups?: WorkingSubgroup[]): OutputSection {
  return {
    id: section.id,
    slug: slugify(section.id),
    title: section.title,
    items: section.items.map(toOutputItem),
    ...(subgroups
      ? {
          subgroups: subgroups.map(({ title, items }) => ({
            title,
            items: items.map(toOutputItem),
          })),
        }
      : {}),
  };
}

/**
 * manifest の group へ section を並べる。同じ section は、先に書かれた group にだけ入れる。
 *
 * @param store - 組み立て中の section
 * @param configs - manifest が指定した group
 * @param placed - 置き終えた section id を足す先
 * @returns group の題と、そこに入る section。section が 1 つも無い group は含めない
 */
function placeInGroups(
  store: SectionStore,
  configs: Meta["groups"],
  placed: Set<string>,
): { title: string; sections: WorkingSection[] }[] {
  /**
   * group に書かれた section を、置き終えたものとして引く。引けなければ警告を残す。
   *
   * @param title - 指定が書かれた group の題
   * @param id - 引く section id
   * @returns 引いた section。存在しないか、置き終えていれば空
   */
  function take(title: string, id: string): WorkingSection[] {
    const section = store.sections.get(id);

    if (!section) {
      store.warnings.push(`meta.groups: section id "${id}" は存在しません（group: ${title}）`);

      return [];
    }

    if (placed.has(id)) {
      store.warnings.push(
        `meta.groups: section id "${id}" が複数の group にあります（"${title}" 側を飛ばしました）`,
      );

      return [];
    }

    placed.add(id);

    return [section];
  }

  return configs
    .map(({ title, sections }) => ({ title, sections: sections.flatMap((id) => take(title, id)) }))
    .filter(({ sections }) => sections.length);
}

/**
 * サイドバー下部の常設リンクを組む。
 *
 * @param store - 組み立て中の section
 * @param configs - manifest が指定した常設リンク
 * @param placed - 常設リンクが指した section id を足す先
 * @returns `docs.json` に載せる常設リンク
 */
function buildReferenceLinks(
  store: SectionStore,
  configs: Meta["reference_links"],
  placed: Set<string>,
): ReferenceLink[] {
  return configs.flatMap((config): ReferenceLink[] => {
    if (typeof config !== "string") {
      return [{ sectionId: slugify(config.title), ...config }];
    }

    placed.add(config);

    const section = store.sections.get(config);

    if (!section) {
      store.warnings.push(`meta.reference_links: section id "${config}" は存在しません`);

      return [];
    }

    return section.items
      .slice(0, 1)
      .map(({ path, source }) => ({ sectionId: config, title: section.title, path, source }));
  });
}

/**
 * group にも常設リンクにも入らなかった section を、題の順に集める。
 *
 * @param store - 組み立て中の section
 * @param placed - 置き終えた section id
 * @returns 残った section
 */
function collectOrphans(store: SectionStore, placed: ReadonlySet<string>): WorkingSection[] {
  const orphans = [...store.sections.values()]
    .filter((section) => !placed.has(section.id))
    .sort((left, right) => left.title.localeCompare(right.title));

  if (orphans.length) {
    store.warnings.push(
      `どの group にも入っていない section (${orphans.map((section) => section.id).join(", ")}) を "Uncategorized" へまとめました`,
    );
  }

  return orphans;
}

/**
 * manifest と走査結果から `docs.json` を組む。
 *
 * @remarks
 * FS へは触りません。走査結果を受け取る形にして、経路の組み立てと分類の規則だけをここに
 * 閉じ込めています。
 *
 * 警告は投げずに返します。manifest の記述漏れは配信を止めるほどではない一方、黙って
 * 消えると気付けないためです。
 *
 * @param manifest - 読み込んだ manifest の値
 * @param discovered - `docs/` の走査結果
 * @param repository - 元のファイルを開けるリポジトリ。分からなければ省く
 * @returns `docs.json` の中身と、記述漏れの警告
 * @throws manifest が形に合わないとき
 */
export function buildDocsJson(
  manifest: unknown,
  discovered: DiscoveredDocs,
  repository?: SourceRepository,
) {
  const parsed = portalManifestSchema.parse(manifest);
  const meta = metaSchema.parse(parsed[META_KEY] ?? {});
  const store = createSectionStore(meta.section_titles);

  addManifestItems(store, parsed);
  addDiscoveredItems(store, discovered);

  for (const section of store.sections.values()) {
    section.items.sort(compareItems);
  }

  const subgroups = resolveSubgroups(store, meta.subgroups);
  const placed = new Set<string>();
  const placedGroups = placeInGroups(store, meta.groups, placed);
  const referenceLinks = buildReferenceLinks(store, meta.reference_links, placed);
  const orphans = collectOrphans(store, placed);
  const groups: OutputGroup[] = [
    ...placedGroups,
    ...(orphans.length ? [{ title: "Uncategorized", sections: orphans }] : []),
  ].map(({ title, sections }) => ({
    title,
    slug: slugify(title),
    sections: sections.map((section) => toOutputSection(section, subgroups.get(section.id))),
  }));

  return {
    docs: {
      title: meta.title,
      subtitle: meta.subtitle,
      groups,
      referenceLinks,
      ...(repository ? { repository } : {}),
    },
    warnings: store.warnings,
  };
}
