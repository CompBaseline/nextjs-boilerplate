// 許可する宛先の宣言（`.github/egress.yaml`）の読み取り。
import { readFileSync } from "node:fs";
import { parse } from "yaml";
import { z } from "zod";

/** 宣言ファイルの位置。 */
export const DECLARATION_FILE = ".github/egress.yaml";

/**
 * 宛先 1 件。
 *
 * @remarks
 * bullfrog の `allowed-domains` と同じく、ドメイン名だけを書きます。`*.example.com` の形の
 * ワイルドカードを許し、**apex を含みません** —— `example.com` も要るなら別に並べます。
 * bullfrog はドメインを port で絞らないので、`host:port` は書けません。
 */
const domain = z
  .string()
  .regex(
    /^(\*\.)?[A-Za-z0-9][A-Za-z0-9.-]*$/,
    "ドメイン名だけを書く必要があります（port は書けません）",
  );

const reason = z.string().trim().min(1, "理由を空にできません");

/** bullfrog の `allowed-ips` が受ける形のうち、IPv4 だけを通す。 */
const ip = z.union([z.ipv4(), z.cidrv4()], {
  error: "IPv4 のアドレスか CIDR である必要があります",
});

const identifier = z.string();

/**
 * 省いてよい対応表。
 *
 * @remarks
 * **キーだけが残った状態（`audit:` の下に何も無い）も空として受けます。**中身を 1 件ずつ
 * 落とす道具 —— サンプルの剥がしがこれをする —— は、最後の 1 件を落とした時点でキーを
 * 取り残します。そこで落とすと、剥がした木でだけ宣言が読めなくなります。
 *
 * @typeParam T - 値の schema
 * @param key - キーの形
 * @param value - 値の形
 * @returns 省略・`null` を空の対応表へ寄せる schema
 */
function optionalMap<T extends z.ZodType>(key: z.ZodType<string, string>, value: T) {
  return z
    .record(key, value)
    .nullish()
    .transform((entries) => entries ?? {});
}

const sections = z.object({
  baseline: z.array(domain).min(1, "baseline は 1 件以上要ります"),
  ips: optionalMap(ip, reason),
  workflows: optionalMap(identifier, z.array(domain).min(1, "固有分は 1 件以上要ります")),
  jobs: optionalMap(
    identifier,
    z.record(identifier, z.array(domain).min(1, "job の固有分は 1 件以上要ります")),
  ),
  audit: optionalMap(identifier, reason),
  sudo: optionalMap(identifier, z.record(identifier, reason)),
});

// 監査のままの workflow では job の固有分が効かない。残すと、遮断へ移した日に黙って開く。
const declarationSchema = sections.superRefine(({ jobs, audit }, context) => {
  for (const workflow of Object.keys(jobs).filter((name) => Object.hasOwn(audit, name))) {
    context.addIssue({
      code: "custom",
      path: ["jobs", workflow],
      message: "監査のままの workflow に、job の固有分は書けません",
    });
  }
});

/** 許可する宛先の宣言。 */
export type Declaration = z.infer<typeof declarationSchema>;

/**
 * 宣言を読む。
 *
 * @param text - `.github/egress.yaml` の中身
 * @returns 読み取った宣言
 * @throws 形が宣言に合わないとき。**空へ倒しません** —— 読めない宣言を「宛先なし」として
 * 通すと、全 workflow が baseline すら持たない状態で遮断され、CI が丸ごと止まります
 */
export function parseDeclaration(text: string): Declaration {
  return declarationSchema.parse(parse(text));
}

/**
 * 宣言をファイルから読む。
 *
 * @param file - 宣言ファイルのパス
 * @returns 読み取った宣言
 * @throws ファイルを読めないとき、または形が宣言に合わないとき
 */
export function readDeclaration(file: string): Declaration {
  return parseDeclaration(readFileSync(file, "utf8"));
}

/**
 * その job が許すドメイン。
 *
 * @param declaration - 許可する宛先の宣言
 * @param workflow - workflow のファイル名（拡張子を除く）
 * @param job - `jobs:` の下のキー
 * @returns 許すドメインの一覧。**workflow がまだ遮断しないと宣言されていれば `null`**
 *
 * @remarks
 * 並びは baseline、workflow の固有分、job の固有分の順です。宣言に無い job は baseline だけを許します。
 */
export function domainsFor(
  declaration: Declaration,
  workflow: string,
  job: string,
): string[] | null {
  if (isAudited(declaration, workflow)) return null;

  return [
    ...declaration.baseline,
    ...(declaration.workflows[workflow] ?? []),
    ...(declaration.jobs[workflow]?.[job] ?? []),
  ];
}

/**
 * その workflow を、遮断せずに監査のまま残すか。
 *
 * @param declaration - 許可する宛先の宣言
 * @param workflow - workflow のファイル名（拡張子を除く）
 * @returns まだ遮断しないと宣言されていれば `true`
 */
export function isAudited(declaration: Declaration, workflow: string): boolean {
  return Object.hasOwn(declaration.audit, workflow);
}

/**
 * 全 job が許す IP。
 *
 * @param declaration - 許可する宛先の宣言
 * @returns 宣言の `ips` に並ぶ IP か CIDR
 */
export function allowedIps(declaration: Declaration): string[] {
  return Object.keys(declaration.ips);
}

/**
 * その job に sudo を残すか。
 *
 * @param declaration - 許可する宛先の宣言
 * @param workflow - workflow のファイル名（拡張子を除く）
 * @param job - `jobs:` の下のキー
 * @returns 例外として宣言されていれば `true`。宣言に無い job は残さない
 */
export function sudoFor(declaration: Declaration, workflow: string, job: string): boolean {
  return job in (declaration.sudo[workflow] ?? {});
}

/**
 * 宣言にあるが、対応する workflow が存在しないキー。
 *
 * @remarks
 * 消された workflow の宛先が残り続けると、次にその名前が復活したときに誰も見ていない
 * 許可が付いてきます。
 *
 * @param declaration - 許可する宛先の宣言
 * @param names - 存在する workflow のファイル名（拡張子を除く）
 * @returns 対応する workflow が無いキー。名前順
 */
export function orphanKeys(declaration: Declaration, names: readonly string[]): string[] {
  const present = new Set(names);

  return [...Object.keys(declaration.workflows), ...Object.keys(declaration.audit)]
    .filter((key) => !present.has(key))
    .sort((a, b) => a.localeCompare(b));
}

/**
 * job を名指す宣言（sudo の例外と job の固有分）のうち、bullfrog の step を持つ job が見つからないもの。
 *
 * @param declaration - 許可する宛先の宣言
 * @param jobs - bullfrog の step が見つかった job（`<workflow>/<job>`）
 * @returns 見つからなかった宣言（`<節> の <workflow>/<job>`）。節ごとに名前順
 *
 * @remarks
 * workflow ごと消えた場合も、job の名前が変わった場合もここに出ます。残った宣言は、次に
 * 同じ名前の job が現れたときに、誰も見ていない sudo や宛先を渡します。
 */
export function orphanJobs(declaration: Declaration, jobs: readonly string[]): string[] {
  const present = new Set(jobs);

  return (["sudo", "jobs"] as const).flatMap((section) =>
    Object.entries(declaration[section])
      .flatMap(([workflow, entries]) => Object.keys(entries).map((job) => `${workflow}/${job}`))
      .filter((key) => !present.has(key))
      .sort((a, b) => a.localeCompare(b))
      .map((key) => `${section} の ${key}`),
  );
}
