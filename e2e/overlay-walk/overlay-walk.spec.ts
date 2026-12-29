import { expect, test } from "@playwright/test";

import { CROSSINGS, KNOWN, rng, STARTS, walk } from "./driver.mjs";
import { MODES } from "./modes";

/** 乱数の列の数と長さ。1 つの試験が 10 本を流す。 */
const GROUPS = 2;
const EACH = 10;
const LENGTH = 12;

/** 割り込みを起こせるまで流す回数。落ちた列をやり直すことはしない。 */
const ATTEMPTS = 6;

/** 流した列の記録を、CI の記録へ 1 行で残す。 */
const print = (line: string) => process.stdout.write(`${line}\n`);

for (const { label, api } of MODES) {
  test.describe(`面と戻る操作（${label}）`, () => {
    test.setTimeout(300_000);

    const known = Object.entries(KNOWN).flatMap(([name, given]) => [
      { name, given, slow: false },
      // 「進み」の間に挟む移動は、進みが速いと間に合わないことがある。遅らせた形でも必ず流す。
      ...(name.startsWith("1-7") ? [{ name: `${name}（進みを遅らせる）`, given, slow: true }] : []),
    ]);

    for (const { name, given, slow } of known) {
      test(`決めた列: ${name}`, async ({ browser, baseURL }, info) => {
        const result = await walk(browser, {
          baseURL,
          api,
          random: rng(7),
          given,
          slow,
          ...STARTS[name.replace("（進みを遅らせる）", "")],
        });
        info.annotations.push({ type: "bfcache", description: String(result.restored) });
        print(
          `[walk] ${info.project.name} / ${label} / ${name}: ${result.bad ?? "ok"}（bfcache ${result.restored} / 組の外でルーターが受けた ${result.outside} / Navigation API ${result.hasNavigation}）`,
        );
        for (const line of result.errors) {
          print(`[error] ${info.project.name} / ${label} / ${name}: ${line}`);
        }
        for (const line of result.trail) {
          print(`[trail] ${info.project.name} / ${label} / ${name}: ${line}`);
        }

        expect(result.bad ?? "", result.done.join(" → ")).toBe("");
        expect(result.errors).toEqual([]);
      });
    }

    for (const [name, given] of Object.entries(CROSSINGS)) {
      test(`割り込み: ${name}`, async ({ browser, baseURL }, info) => {
        const where = `${info.project.name} / ${label} / ${name}`;
        // 積む移動は「進む」側の履歴を捨てる。遅れた進み直しに動く先が残るのは Firefox だけと見込む。
        const isBlocked = name.startsWith("push /") && info.project.name !== "firefox";
        let isReached = false;

        for (let attempt = 1; attempt <= ATTEMPTS && !isReached; attempt++) {
          // 進みを遅らせた形も交互に試す。どちらで届くかは、ブラウザで違う。
          const slow = attempt % 2 === 0;
          const { bad, crossing, done, errors, trail } = await walk(browser, {
            baseURL,
            api,
            random: rng(attempt),
            given,
            slow,
            isBlocked,
          });

          if (bad !== null || errors.length > 0) {
            for (const line of trail) print(`[trail] ${where}: ${line}`);
          }
          expect(bad ?? "", done.join(" → ")).toBe("");
          expect(errors).toEqual([]);

          isReached = crossing?.missed !== true;
          if (isReached) {
            print(
              `[cross] ${where}: ${isBlocked ? "進めすぎは起きず、通った" : "起こせて、通った"}（${attempt} 回目、着いた画面 ${crossing?.landed}）`,
            );
          }
        }

        if (!isReached) print(`[cross] ${where}: 起こせなかった`);
        expect(isReached, "見たい場面を起こせなかった").toBe(true);
      });
    }

    for (let group = 0; group < GROUPS; group++) {
      test(`乱数の列: 種 ${group * EACH + 1}〜${(group + 1) * EACH}`, async ({
        browser,
        baseURL,
      }, info) => {
        const broken: string[] = [];

        for (let seed = group * EACH + 1; seed <= (group + 1) * EACH; seed++) {
          const random = rng(seed * 7919);
          const { bad, done, errors, trail } = await walk(browser, {
            baseURL,
            api,
            random,
            length: LENGTH,
          });

          if (bad !== null || errors.length > 0) {
            broken.push(`種 ${seed}: ${done.join(" → ")} / ${bad ?? ""} ${errors.join(" | ")}`);
            for (const line of trail) {
              print(`[trail] ${info.project.name} / ${label} / 種 ${seed}: ${line}`);
            }
          }
        }

        for (const line of broken) {
          print(`[walk] ${info.project.name} / ${label} / ${line}`);
        }

        expect(broken).toEqual([]);
      });
    }
  });
}
