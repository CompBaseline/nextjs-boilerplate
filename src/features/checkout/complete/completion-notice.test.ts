import { beforeEach, describe, expect, it, vi } from "vitest";

const { openProof } = vi.hoisted(() => ({ openProof: vi.fn() }));

vi.mock("@/adapters/server/submission-record/completion-proof", () => ({ openProof }));

import { COMPLETION_PROOF_PARAM } from "../paths";
import { readCompletionNotice } from "./completion-notice";

const CODE = "PURCHASE-CODE";

beforeEach(() => {
  openProof.mockReset().mockResolvedValue({ operation: "order", ref: "ref", receipt: CODE });
});

describe("readCompletionNotice", () => {
  // ----- 正常系 -----
  it("この購入の証拠から、見せる成立を読む", async () => {
    expect(await readCompletionNotice({ [COMPLETION_PROOF_PARAM]: "sealed" }, CODE)).toEqual({
      operation: "order",
      ref: "ref",
      proof: "sealed",
    });
    expect(openProof).toHaveBeenCalledExactlyOnceWith("sealed");
  });

  // ----- 異常系 -----
  it.each([
    ["証拠が無ければ", {}],
    ["証拠が 2 つあれば", { [COMPLETION_PROOF_PARAM]: ["sealed", "another"] }],
  ])("%s、開かずに null を返す", async (_, searchParams) => {
    expect(await readCompletionNotice(searchParams, CODE)).toBeNull();
    expect(openProof).not.toHaveBeenCalled();
  });

  it.each([
    ["開けなければ", null],
    ["別の購入の証拠なら", { operation: "order", ref: "ref", receipt: "ANOTHER" }],
  ])("証拠を%s、null を返す", async (_, proof) => {
    openProof.mockResolvedValue(proof);

    expect(await readCompletionNotice({ [COMPLETION_PROOF_PARAM]: "sealed" }, CODE)).toBeNull();
  });
});
