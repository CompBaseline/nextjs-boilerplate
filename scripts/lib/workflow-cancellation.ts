// biome-ignore lint/suspicious/noTemplateCurlyInString: workflow の式の綴り
const PER_REF_SUFFIX = "-${{ github.ref }}";
const STATUS_CHECK = /\b(?:always|cancelled)\(\)/;
const STOPS_WITH_RUN = /^!cancelled\(\)(?: && |$)/;
const SCHEDULE_ONLY = /^always\(\) && github\.event_name == 'schedule'(?: |$)/;
const ALWAYS_FIRST = /^always\(\)(?: && |$)/;
const NARROWING = /cancelled\(\)|schedule/;
const TEXT_LITERAL = /'(?:[^']|'')*'/g;
const INNERMOST_GROUP = /\([^()]*\)/g;

/**
 * workflow が pull_request で始まるか。
 *
 * @param on - workflow の `on`
 * @returns 始まるなら true
 */
export function startsOnPullRequest(on: unknown): boolean {
  if (typeof on === "string") return on === "pull_request";
  if (Array.isArray(on)) return on.includes("pull_request");

  return typeof on === "object" && on !== null && "pull_request" in on;
}

/**
 * PR の run が取り消された後も、job が動くか。
 *
 * @param condition - job の `if`
 * @returns 動くなら true
 * @throws 取り消しの後に動くかを、言い切れない書き方のとき
 */
export function outlivesCancellation(condition: unknown): boolean {
  const expression = (typeof condition === "string" ? condition : JSON.stringify(condition ?? null))
    .replace(/^\s*\$\{\{|\}\}\s*$/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const code = expression.replace(TEXT_LITERAL, "");
  if (!STATUS_CHECK.test(code)) return false;
  const branches = hasTopLevelOr(code);
  const rest = code.replace(STOPS_WITH_RUN, "");
  if (!branches && rest !== code && !STATUS_CHECK.test(rest)) return false;
  if (!branches && SCHEDULE_ONLY.test(expression)) return false;
  if (branches || !ALWAYS_FIRST.test(expression) || NARROWING.test(expression)) {
    throw new Error(`取り消しの後に動くかを言い切れない if です: ${expression}`);
  }

  return true;
}

/**
 * concurrency の group を、ほかのブランチの run と共有するか。
 *
 * @param concurrency - workflow か job の `concurrency`
 * @returns 共有するか、分かれていると言い切れなければ true
 */
export function sharesGroup(concurrency: unknown): boolean {
  if (concurrency === undefined) return false;
  const group =
    typeof concurrency === "object" && concurrency !== null && "group" in concurrency
      ? concurrency.group
      : concurrency;

  return typeof group !== "string" || !group.endsWith(PER_REF_SUFFIX);
}

/**
 * 式の、括弧の外に `||` があるか。
 *
 * @param expression - 文字列を除いた式
 * @returns あれば true
 */
function hasTopLevelOr(expression: string): boolean {
  const outer = expression.replace(INNERMOST_GROUP, "");

  return outer === expression ? outer.includes("||") : hasTopLevelOr(outer);
}
