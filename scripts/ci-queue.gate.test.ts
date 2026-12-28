import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { isMap } from "yaml";

import { LINGERING_JOBS, UNTOUCHED_WORKFLOWS } from "./ci-queue/runs";
import {
  outlivesCancellation,
  sharesGroup,
  startsOnPullRequest,
} from "./lib/workflow-cancellation";
import {
  listWorkflowFiles,
  parseWorkflowDocument,
  readJobId,
  readWorkflowMaps,
} from "./lib/workflow-files";

const ROOT = resolve(import.meta.dirname, "..");
const MINIMUM_WORKFLOWS = 10;

const workflows = listWorkflowFiles(ROOT)
  .map((file) => {
    const doc = parseWorkflowDocument(file, readFileSync(join(ROOT, file), "utf8"));
    const { root, jobs } = readWorkflowMaps(file, doc);
    const settings = root.toJS(doc);

    return {
      file,
      onPullRequest: startsOnPullRequest(settings.on),
      concurrency: settings.concurrency,
      jobs: jobs.items.map(({ key, value }) => {
        const job = isMap(value) ? value.toJS(doc) : {};

        return { id: readJobId(file, key), ...job };
      }),
    };
  })
  .filter(({ onPullRequest }) => onPullRequest);

describe("ci-queue が前提にする workflow", () => {
  // ----- 正常系 -----
  it("PR で動く workflow を読めている", () => {
    expect(workflows.length).toBeGreaterThanOrEqual(MINIMUM_WORKFLOWS);
  });

  it("取り消しの後も残る job の一覧が、PR で動く always() の job と一致する", () => {
    const lingering = workflows.flatMap(({ file, jobs }) =>
      jobs.filter((job) => outlivesCancellation(job.if)).map((job) => [file, job.id]),
    );

    expect([...LINGERING_JOBS].sort()).toEqual(lingering.sort());
  });

  it("取り消しの後も残る job は表示名を変えておらず、ID で見分けられる", () => {
    const renamed = workflows.flatMap(({ jobs }) =>
      jobs.filter((job) => outlivesCancellation(job.if) && job.name !== undefined),
    );

    expect(renamed).toEqual([]);
  });

  it("触れない workflow の一覧が、ほかのブランチと group を共有する workflow と一致する", () => {
    const shared = workflows.filter(({ concurrency, jobs }) =>
      [concurrency, ...jobs.map((job) => job.concurrency)].some(sharesGroup),
    );

    expect([...UNTOUCHED_WORKFLOWS]).toEqual(shared.map(({ file }) => file));
  });
});
