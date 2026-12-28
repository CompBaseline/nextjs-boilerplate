import { describe, expect, it } from "vitest";

import { formDataOf, recordedFieldsOf } from "./recorded-fields";

describe("recordedFieldsOf", () => {
  it("名指しした項目を、名指しした順に取り出す", () => {
    const formData = formDataOf([
      ["b", "2"],
      ["a", "1"],
      ["c", "3"],
    ]);

    expect(recordedFieldsOf(formData, ["a", "b"])).toEqual([
      ["a", "1"],
      ["b", "2"],
    ]);
  });

  it("空の項目、無い項目、ファイルは除く", () => {
    const formData = formDataOf([["empty", ""]]);
    formData.append("file", new File(["x"], "x.txt"));

    expect(recordedFieldsOf(formData, ["empty", "missing", "file"])).toEqual([]);
  });
});

describe("formDataOf", () => {
  it("記録した項目を、同じ名前と値で載せる", () => {
    const content = [
      ["a", "1"],
      ["b", "2"],
    ] as const;

    expect([...formDataOf(content)]).toEqual(content);
  });
});
