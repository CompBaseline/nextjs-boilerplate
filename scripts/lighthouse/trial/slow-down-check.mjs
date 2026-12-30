// 検証の枝だけの道具。重くした分が、全部の試行の計測に入ったかを確かめる。

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const RUNS = 3;
const [dir] = process.argv.slice(2);
const names = readdirSync(dir);

function reports(screen) {
  const files = names.filter((name) => new RegExp(`^${screen}-\\d+\\.json$`).test(name)).toSorted();

  return files.map((name) => ({ name, lhr: JSON.parse(readFileSync(join(dir, name), "utf8")) }));
}

const itemsOf = (lhr, id) => lhr.audits[id]?.details?.items ?? [];

function aboutProblem(lhr) {
  const { observedFirstContentfulPaint: paint, observedLoad: load } =
    itemsOf(lhr, "metrics")[0] ?? {};
  const tasks = itemsOf(lhr, "long-tasks");
  const isAdded = ({ startTime, duration }) =>
    startTime > paint && startTime >= load + 900 && duration >= 250;

  return tasks.some(isAdded)
    ? null
    : `load（${load} ms）の約 1 秒後に、250 ms 以上の処理が無い: ${JSON.stringify(tasks)}`;
}

function termsProblem(lhr) {
  const paint = itemsOf(lhr, "metrics")[0]?.observedFirstContentfulPaint;
  const sheet = itemsOf(lhr, "network-requests").find(({ url }) => url.includes("/trial-slow.css"));

  if (sheet === undefined) return "足した CSS を読んでいない";
  if (!(sheet.transferSize >= 700_000)) return `足した CSS の転送量が ${sheet.transferSize} バイト`;

  return paint > sheet.networkEndTime
    ? null
    : `最初の描画 ${paint} ms が、CSS の読み終わり ${sheet.networkEndTime} ms より前`;
}

for (const [screen, problemOf] of [
  ["about", aboutProblem],
  ["terms", termsProblem],
]) {
  const found = reports(screen);

  if (found.length !== RUNS) {
    console.log(`確かめられない: ${screen} の結果が ${found.length} 件`);
    process.exitCode = 1;
  }

  for (const { name, lhr } of found) {
    const problem = problemOf(lhr);

    console.log(`${problem === null ? "入っている" : "確かめられない"}: ${name} ${problem ?? ""}`);
    if (problem !== null) process.exitCode = 1;
  }
}
