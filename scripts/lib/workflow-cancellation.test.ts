import { describe, expect, it } from "vitest";

import { outlivesCancellation, sharesGroup, startsOnPullRequest } from "./workflow-cancellation";

describe("startsOnPullRequest", () => {
  // ----- 正常系 -----
  it.each([
    ["文字列", "pull_request", true],
    ["並び", ["push", "pull_request"], true],
    ["設定の無い項目", { pull_request: null }, true],
    ["ほかの event の文字列", "push", false],
    ["ほかの event の並び", ["push"], false],
    ["名前が似た event", { pull_request_target: {} }, false],
    ["指定なし", null, false],
  ])("on が%sのとき、pull_request で始まるかを答える", (_, on, expected) => {
    expect(startsOnPullRequest(on)).toBe(expected);
  });
});

describe("outlivesCancellation", () => {
  // ----- 正常系 -----
  it.each([
    ["always()", true],
    ["always() && github.event_name == 'pull_request'", true],
    // biome-ignore lint/suspicious/noTemplateCurlyInString: workflow の式の綴り
    ["${{ always() && needs.preflight.outputs.configured == 'true' }}", true],
    // biome-ignore lint/suspicious/noTemplateCurlyInString: workflow の式の綴り
    ["${{ always() && github.event_name == 'schedule'\n  && needs.a.result }}", false],
    ["always() && github.event_name == 'schedule' && (contains(a, b) || contains(c, d))", false],
    ["always() && (needs.a.result == 'x' || needs.b.result == 'x')", true],
    ["!cancelled()", false],
    ["contains(inputs.label, '!cancelled()')", false],
    ["!cancelled() && github.event_name == 'pull_request'", false],
    ["github.event_name == 'push'", false],
    [undefined, false],
  ])("%j の job が取り消しの後も動くかを答える", (condition, expected) => {
    expect(outlivesCancellation(condition)).toBe(expected);
  });

  // ----- 異常系 -----
  it.each([
    "always() && !cancelled()",
    "always() && github.event_name != 'schedule'",
    "github.event_name == 'push' || always()",
    "always() || github.event_name == 'push'",
    "cancelled()",
    "!cancelled() || github.event_name == 'pull_request'",
    "!cancelled() && (github.event_name == 'push' || always())",
    "!(cancelled())",
    "always() && github.event_name == 'schedule' || github.event_name == 'pull_request'",
    "always() && needs.a.result == 'x' || needs.b.result == 'x'",
    "always() && github.event_name == 'schedule' && a == '(' || b == ')'",
  ])("動くかを言い切れない %j を断る", (condition) => {
    expect(() => outlivesCancellation(condition)).toThrow("言い切れない if");
  });
});

describe("sharesGroup", () => {
  // ----- 正常系 -----
  it.each([
    ["指定なし", undefined, false],
    // biome-ignore lint/suspicious/noTemplateCurlyInString: workflow の式の綴り
    ["ブランチごとの group", { group: "${{ github.workflow }}-${{ github.ref }}" }, false],
    // biome-ignore lint/suspicious/noTemplateCurlyInString: workflow の式の綴り
    ["文字列で書いたブランチごとの group", "a-${{ github.ref }}", false],
    ["固定の group", { group: "pages" }, true],
    // biome-ignore lint/suspicious/noTemplateCurlyInString: workflow の式の綴り
    ["ブランチの種類の group", { group: "a-${{ github.ref_type }}" }, true],
    ["group の無い指定", { "cancel-in-progress": true }, true],
    ["空の指定", null, true],
  ])("%sを、ほかのブランチと共有するかを答える", (_, concurrency, expected) => {
    expect(sharesGroup(concurrency)).toBe(expected);
  });
});
