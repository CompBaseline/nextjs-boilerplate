import { describe, expect, it, vi } from "vitest";

import { renderWorkerObservation, WORKER_SINK_LABEL, WORKER_SINK_MARKER } from "./worker-feedback";
import { fetchWorkerObservations, findWorkerSink } from "./worker-issue";

const origin = "example/repo";
const sink = { number: 3, body: WORKER_SINK_MARKER + "\n\n担当窓" };

function issuePage(nodes: readonly unknown[], cursor: string | null = null): string {
  return JSON.stringify({
    data: {
      repository: {
        nameWithOwner: origin,
        issues: { nodes, pageInfo: { hasNextPage: cursor !== null, endCursor: cursor } },
      },
    },
  });
}

function commentPage(
  nodes: readonly unknown[],
  cursor: string | null = null,
  name = origin,
): string {
  return JSON.stringify({
    data: {
      repository: {
        nameWithOwner: name,
        issue: {
          ...sink,
          state: "OPEN",
          labels: { nodes: [{ name: WORKER_SINK_LABEL }], pageInfo: { hasNextPage: false } },
          comments: { nodes, pageInfo: { hasNextPage: cursor !== null, endCursor: cursor } },
        },
      },
    },
  });
}

const observation = { windowId: "w10-a", openedAt: 10, closedAt: 20, phases: [] };
const item = { id: "c1", authorAssociation: "OWNER", body: renderWorkerObservation(observation) };

describe("findWorkerSink", () => {
  it("全ページを読み、本文のマーカーも一致する Issue を選ぶ", () => {
    const gh = vi
      .fn()
      .mockReturnValueOnce(issuePage([{ ...sink, body: "別目的" }], "next"))
      .mockReturnValueOnce(issuePage([sink]));
    expect(findWorkerSink(origin, gh)).toEqual({ kind: "found", issue: 3 });
    expect(gh).toHaveBeenCalledTimes(2);
  });

  it.each([
    [issuePage([]), "missing"],
    [issuePage([sink, { ...sink, number: 4 }]), "ambiguous"],
    ["{", "unavailable"],
  ])("書き込み先が確定しなければ保留理由を返す %#", (response, kind) => {
    expect(findWorkerSink(origin, () => response)).toEqual({ kind });
  });
});

describe("fetchWorkerObservations", () => {
  it("全ページを読み、同一コメントと信頼対象外のコメントを除く", () => {
    const gh = vi
      .fn()
      .mockReturnValueOnce(commentPage([item], "next"))
      .mockReturnValueOnce(commentPage([item, { ...item, id: "c2", authorAssociation: "NONE" }]));
    expect(fetchWorkerObservations(origin, 3, gh)).toEqual([observation]);
    expect(gh.mock.calls[1]?.[0]).toContain("cursor=next");
  });

  it("ページの循環を検出して途中結果を返さない", () => {
    expect(() => fetchWorkerObservations(origin, 3, () => commentPage([item], "same"))).toThrow();
  });

  it("送出先が別のリポジトリなら読み取りを止める", () => {
    expect(() =>
      fetchWorkerObservations(origin, 3, () => commentPage([], null, "another/repo")),
    ).toThrow();
  });
});
