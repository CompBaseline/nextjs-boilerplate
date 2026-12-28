/** 検査が降りてよいと答える step と、その答え。 */
type StandDown = { readonly step: string; readonly output: string; readonly value: string };

/** 検査 1 つの宣言。 */
type Check = {
  /** `ci.yaml` の step の id。 */
  readonly id: string;
  /** 検査が降りてよい場合。どれか 1 つに当たればよい。持たない検査は降りない。 */
  readonly standsDown?: readonly StandDown[];
  /** 助言だけの検査か。結論に数えない。 */
  readonly advisory?: true;
};

/** 結論を照合する `ci.yaml` の job。 */
export type JobId = "static" | "app-build";

/** job ごとの、走らせる検査。並びは `ci.yaml` の step の並びと同じ。 */
export const CHECKS: Readonly<Record<JobId, readonly Check[]>> = {
  static: [
    { id: "lockfile-drift" },
    { id: "tokens-drift" },
    { id: "package-version" },
    { id: "component-classes" },
    { id: "shadcn-manifest" },
    { id: "actions-pin" },
    { id: "images-pin" },
    {
      id: "deferred-checks",
      advisory: true,
      standsDown: [
        { step: "deferred-checks-cadence", output: "run", value: "true" },
        { step: "deferred-checks-scope", output: "relevant", value: "false" },
      ],
    },
    { id: "actions-lint" },
    { id: "md-lint" },
    {
      id: "dead-code",
      standsDown: [{ step: "dead-code-scope", output: "relevant", value: "false" }],
    },
    { id: "typecheck" },
    { id: "lint" },
    {
      id: "gen-drift",
      standsDown: [{ step: "gen-drift-scope", output: "relevant", value: "false" }],
    },
  ],
  // 差分が build に届かないときは job が準備の前に降りるので、降りてよい検査は容量の計測だけ。
  "app-build": [
    { id: "build" },
    { id: "render-mode" },
    {
      id: "bundle-budget",
      standsDown: [{ step: "bundle-budget-scope", output: "relevant", value: "false" }],
    },
    { id: "smoke" },
  ],
};

/**
 * 結論を照合する job の名前かを判定する。
 *
 * @param value - 渡された名前
 * @returns {@link CHECKS} が検査を持つ job なら `true`
 */
export function isJobId(value: string | undefined): value is JobId {
  return value !== undefined && Object.hasOwn(CHECKS, value);
}

/** 検査 1 つの結論。 */
export type Verdict =
  | "success"
  | "failure"
  | "out-of-scope"
  /** 結論が無い。走るはずの step が無い、理由なく降りた、打ち切られた。 */
  | "missing";

/** 検査 1 つと、その結論。 */
export type CheckResult = {
  readonly id: string;
  readonly verdict: Verdict;
  readonly advisory: boolean;
};

type StepRecord = {
  readonly outcome?: unknown;
  readonly outputs?: Readonly<Record<string, unknown>>;
};

/**
 * `toJSON(steps)` を、検査ごとの結論にする。
 *
 * @remarks
 * 起点は {@link CHECKS} の、その job の一覧です。`steps` に無い検査は、走らなかったのであって、通ったのではありません。
 *
 * @param job - 検査を走らせた job
 * @param source - `toJSON(steps)` の文字列
 * @returns 宣言の順に並べた結論
 * @throws JSON の object として読めないとき
 */
export function readOutcomes(job: JobId, source: string): CheckResult[] {
  const steps: unknown = JSON.parse(source);
  if (typeof steps !== "object" || steps === null || Array.isArray(steps)) {
    throw new TypeError("steps が object として読めません");
  }

  const records = steps as Readonly<Record<string, StepRecord | undefined>>;
  return CHECKS[job].map((check) => ({
    id: check.id,
    verdict: judge(check, records),
    advisory: check.advisory === true,
  }));
}

/**
 * 検査 1 つの結論を決める。
 *
 * @param check - 検査の宣言
 * @param steps - step の id から記録への対応
 * @returns 結論
 */
function judge(check: Check, steps: Readonly<Record<string, StepRecord | undefined>>): Verdict {
  const outcome = steps[check.id]?.outcome;
  if (outcome === "success" || outcome === "failure") return outcome;
  if (outcome !== "skipped") return "missing";

  const stoodDown = check.standsDown?.some(({ step, output, value }) => {
    const answer = steps[step];
    return answer?.outcome === "success" && answer.outputs?.[output] === value;
  });
  return stoodDown === true ? "out-of-scope" : "missing";
}

/**
 * job を落とすべき検査を選ぶ。
 *
 * @param results - 検査ごとの結論
 * @returns 失敗したか、結論の無い検査。助言だけの検査は含まない
 */
export function findBroken(results: readonly CheckResult[]): CheckResult[] {
  return results.filter(
    ({ verdict, advisory }) => !advisory && (verdict === "failure" || verdict === "missing"),
  );
}

/** 結論の、人へ見せる書き方。 */
export const LABELS: Readonly<Record<Verdict, string>> = {
  success: "✅ 通過",
  failure: "❌ 失敗",
  "out-of-scope": "⏭️ 対象外",
  missing: "❌ 結論なし（走っていない）",
};

/**
 * 検査ごとの結論を、job summary に載せる表にする。
 *
 * @param results - 検査ごとの結論
 * @returns Markdown の表。末尾に改行を付ける
 */
export function formatSummary(results: readonly CheckResult[]): string {
  const rows = results.map(
    ({ id, verdict, advisory }) => `| ${id}${advisory ? "（助言）" : ""} | ${LABELS[verdict]} |`,
  );
  return ["| 検査 | 結論 |", "| --- | --- |", ...rows, ""].join("\n");
}
