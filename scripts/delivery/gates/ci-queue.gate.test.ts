import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { isMap } from "yaml";
import {
  outlivesCancellation,
  sharesGroup,
  startsOnPullRequest,
} from "../../lib/workflow-cancellation";
import {
  listWorkflowFiles,
  parseWorkflowDocument,
  readJobId,
  readWorkflowMaps,
} from "../../lib/workflow-files";
import { LINGERING_JOBS, UNTOUCHED_WORKFLOWS } from "../ci-queue/runs";

const ROOT = resolve(import.meta.dirname, "../../..");
const MINIMUM_WORKFLOWS = 10;

type Settings = Readonly<Record<string, unknown>>;

const definitions = new Map(
  listWorkflowFiles(ROOT).map((file) => {
    const doc = parseWorkflowDocument(file, readFileSync(join(ROOT, file), "utf8"));
    const { root, jobs } = readWorkflowMaps(file, doc);
    const settings: Settings = root.toJS(doc);

    return [
      file,
      {
        settings,
        jobs: jobs.items.map(({ key, value }) => {
          const job: Settings = isMap(value) ? value.toJS(doc) : {};

          return { id: readJobId(file, key), job };
        }),
      },
    ];
  }),
);

/** 実行の一覧に載る名前で job を並べる。呼び出す job は、呼ばれた側の job に置き換える。 */
const jobsIn = (file: string, prefix = ""): { name: string; job: Settings }[] => {
  const definition = definitions.get(file);
  if (definition === undefined) throw new Error(`${file} がありません`);

  return definition.jobs.flatMap(({ id, job }) => {
    const called = calledFile(job);

    return called === undefined
      ? [{ name: `${prefix}${id}`, job }]
      : jobsIn(called, `${prefix}${id} / `);
  });
};

/** 同じ実行の中で効く concurrency を、呼ばれた側の分まで並べる。 */
const concurrenciesIn = (file: string): unknown[] => {
  const definition = definitions.get(file);
  if (definition === undefined) throw new Error(`${file} がありません`);

  return [
    definition.settings["concurrency"],
    ...definition.jobs.flatMap(({ job }) => {
      const called = calledFile(job);

      return [job["concurrency"], ...(called === undefined ? [] : concurrenciesIn(called))];
    }),
  ];
};

const calledFile = ({ uses }: Settings): string | undefined =>
  typeof uses === "string" ? uses.replace(/^\.\//, "") : undefined;

const workflows = [...definitions]
  .filter(([, { settings }]) => startsOnPullRequest(settings["on"]))
  .map(([file]) => ({ file, jobs: jobsIn(file), concurrencies: concurrenciesIn(file) }));

describe("ci-queue が前提にする workflow", () => {
  // ----- 正常系 -----
  it("PR で動く workflow を読めている", () => {
    expect(workflows.length).toBeGreaterThanOrEqual(MINIMUM_WORKFLOWS);
  });

  it("呼び出す workflow の job まで読めている", () => {
    expect(jobsIn(".github/workflows/ci.yaml").map(({ name }) => name)).toEqual(
      expect.arrayContaining(["static", "vrt / vrt", "dast / notify-failure / notify"]),
    );
  });

  it("取り消しの後も残る job の一覧が、PR で動く always() の job と一致する", () => {
    const lingering = workflows.flatMap(({ file, jobs }) =>
      jobs.filter(({ job }) => outlivesCancellation(job["if"])).map(({ name }) => [file, name]),
    );

    expect([...LINGERING_JOBS].sort()).toEqual(lingering.sort());
  });

  it("取り消しの後も残る job は表示名を変えておらず、ID で見分けられる", () => {
    const renamed = workflows.flatMap(({ jobs }) =>
      jobs.filter(({ job }) => outlivesCancellation(job["if"]) && job["name"] !== undefined),
    );

    expect(renamed).toEqual([]);
  });

  it("触れない workflow の一覧が、ほかのブランチと group を共有する workflow と一致する", () => {
    const shared = workflows.filter(({ concurrencies }) => concurrencies.some(sharesGroup));

    expect([...UNTOUCHED_WORKFLOWS]).toEqual(shared.map(({ file }) => file));
  });
});
