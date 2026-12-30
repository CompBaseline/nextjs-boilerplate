import { z } from "zod";

/**
 * カード 1 枚分の項目。
 *
 * 項目言語の扱いは [README](../../README.md#filtering-by-display-language) を参照。
 */
const portalItemSchema = z.object({
  name: z.string(),
  path: z.string(),
  source: z.string().optional(),
  lang: z.enum(["en", "ja", "all"]),
});

/** section 内を役割で再分割したまとまり。 */
const portalSubgroupSchema = z.object({
  title: z.string(),
  items: z.array(portalItemSchema),
});

const portalSectionSchema = z.object({
  id: z.string(),
  slug: z.string(),
  title: z.string(),
  items: z.array(portalItemSchema),
  subgroups: z.array(portalSubgroupSchema).nullish(),
});

const portalGroupSchema = z.object({
  title: z.string(),
  slug: z.string(),
  sections: z.array(portalSectionSchema),
});

/** サイドバー下部に常設する、生成 HTML / 外部ツールへのリンク。 */
const portalReferenceLinkSchema = z.object({
  sectionId: z.string(),
  title: z.string(),
  path: z.string(),
  source: z.string().optional(),
});

const portalRepositorySchema = z.object({
  url: z.url({ protocol: /^https$/ }),
  ref: z.string().min(1),
});

const docsJsonSchema = z.object({
  title: z.string(),
  subtitle: z.string(),
  groups: z.array(portalGroupSchema),
  referenceLinks: z.array(portalReferenceLinkSchema).default([]),
  repository: portalRepositorySchema.optional(),
});

export type PortalItem = z.infer<typeof portalItemSchema>;
export type PortalSection = z.infer<typeof portalSectionSchema>;
export type PortalGroup = z.infer<typeof portalGroupSchema>;
export type PortalReferenceLink = z.infer<typeof portalReferenceLinkSchema>;
/** ポータルに無いファイルを開く先のリポジトリ。`ref` は枝、タグ、commit のどれか。 */
export type PortalRepository = z.infer<typeof portalRepositorySchema>;
export type DocsJson = z.infer<typeof docsJsonSchema>;

/**
 * 生成物 `docs.json` を検証して読み取る。
 *
 * @remarks
 * 配信時の検証と失敗の扱いは [README](../../README.md#startup-and-how-failures-are-shown) を参照。
 *
 * @param input - 読み込んだ `docs.json` の内容。
 * @returns スキーマに適合した文書一覧。参照リンクが省略されている場合は空配列で補います。
 * @throws 入力がスキーマに適合しない場合。
 */
export function parseDocsJson(input: unknown): DocsJson {
  return docsJsonSchema.parse(input);
}

/**
 * 項目のパスが Markdown ファイルを指すかを判定する。
 *
 * @param item - 表示する文書一覧の項目。
 * @returns パスが `.md` で終わる場合は `true`。
 */
export function isDocument(item: PortalItem): boolean {
  return item.path.endsWith(".md");
}
