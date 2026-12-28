import { expect, test } from "@playwright/test";

import { KNOWN, rng, walk } from "./driver.mjs";
import { MODES } from "./modes";

/** 乱数の列の数と長さ。1 つの試験が 10 本を流す。 */
const GROUPS = 8;
const EACH = 10;
const LENGTH = 12;

for (const { label, api } of MODES) {
  test.describe(`面と戻る操作（${label}）`, () => {
    test.setTimeout(300_000);

    for (const [name, given] of Object.entries(KNOWN)) {
      test(`決めた列: ${name}`, async ({ browser, baseURL }, info) => {
        const result = await walk(browser, { baseURL, api, random: rng(7), given });
        info.annotations.push({ type: "bfcache", description: String(result.restored) });
        expect(result.bad ?? "", result.done.join(" → ")).toBe("");
        expect(result.errors).toEqual([]);
      });
    }

    for (let group = 0; group < GROUPS; group++) {
      test(`乱数の列: 種 ${group * EACH + 1}〜${(group + 1) * EACH}`, async ({
        browser,
        baseURL,
      }) => {
        const broken: string[] = [];

        for (let seed = group * EACH + 1; seed <= (group + 1) * EACH; seed++) {
          const random = rng(seed * 7919);
          const { bad, done, errors } = await walk(browser, {
            baseURL,
            api,
            random,
            length: LENGTH,
          });

          if (bad !== null || errors.length > 0) {
            broken.push(`種 ${seed}: ${done.join(" → ")} / ${bad ?? ""} ${errors.join(" | ")}`);
          }
        }

        expect(broken).toEqual([]);
      });
    }
  });
}
