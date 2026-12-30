import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const [dir, group, attempt, shard] = process.argv.slice(2);
const names = readdirSync(dir).filter((name) => /^.+-[1-9]\d*\.json$/.test(name));
const counts = new Map();

const columns =
  "group attempt shard screen run method lcp cls tbt fcp observedFcp observedLcp seconds machine error element";
console.log(["TRIAL", ...columns.split(" ")].join("\t"));

for (const name of names.toSorted()) {
  const [, screen, run] = /^(.+)-(\d+)\.json$/.exec(name);

  try {
    const lhr = JSON.parse(readFileSync(join(dir, name), "utf8"));
    if (Array.isArray(lhr)) continue;

    const value = (id) => lhr.audits[id]?.numericValue?.toFixed(4) ?? "-";
    const observed = lhr.audits.metrics?.details?.items?.[0] ?? {};
    const node = lhr.audits["lcp-breakdown-insight"]?.details?.items?.find(
      (item) => item.type === "node",
    );

    console.log(
      [
        "TRIAL",
        group,
        attempt,
        shard,
        screen,
        run,
        lhr.configSettings.throttlingMethod,
        value("largest-contentful-paint"),
        value("cumulative-layout-shift"),
        value("total-blocking-time"),
        value("first-contentful-paint"),
        observed.observedFirstContentfulPaint ?? "-",
        observed.observedLargestContentfulPaint ?? "-",
        (lhr.timing.total / 1000).toFixed(1),
        lhr.environment?.benchmarkIndex ?? "-",
        lhr.runtimeError?.code ?? "-",
        (node?.selector ?? "-").replace(/\s+/g, " "),
      ].join("\t"),
    );
    counts.set(screen, (counts.get(screen) ?? 0) + 1);
  } catch (error) {
    console.log(["TRIAL-UNREADABLE", group, attempt, shard, name, error.message].join("\t"));
  }
}

const runs = [...counts.values()].reduce((sum, count) => sum + count, 0);
console.log(
  ["TRIAL-COUNT", group, attempt, shard, `screens=${counts.size}`, `runs=${runs}`].join("\t"),
);
