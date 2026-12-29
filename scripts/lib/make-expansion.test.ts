import { describe, expect, it } from "vitest";

import { findBareExpansions, formatBareExpansions, readDeclarations } from "./make-expansion";

const FILE = "a.mk";

function find(recipe: string, declarations = "") {
  return findBareExpansions(FILE, recipe, readDeclarations([declarations]));
}

describe("readDeclarations", () => {
  // ----- 正常系 -----
  it("代入の形を問わず名前を集める", () => {
    const { assigned } = readDeclarations(["A := 1\nB ?= 2\nC = 3\nD += 4\nexport E := 5"]);

    expect([...assigned]).toEqual(["A", "B", "C", "D", "E"]);
  });

  it("ターゲットを名指した代入からも、名前と右辺の展開を集める", () => {
    const { assigned, expanded } = readDeclarations(["e2e: FLAG :=\ne2e-update: FLAG := $(A)"]);

    expect([...assigned]).toEqual(["FLAG"]);
    expect(expanded.get("FLAG")).toEqual(["A"]);
  });

  it("複数のファイルをまたいで集める", () => {
    const { assigned, exported } = readDeclarations(["A := 1\nexport A", "B := 2\nexport B"]);

    expect([...assigned]).toEqual(["A", "B"]);
    expect([...exported]).toEqual(["A", "B"]);
  });

  it("`export` は、名前を並べる形と、値を決める形の両方から集める", () => {
    const { exported } = readDeclarations(["export A B\nexport C := $(D)\nexport E ?= 1"]);

    expect([...exported]).toEqual(["A", "B", "C", "E"]);
  });

  it("定義の右辺の展開を、行の継続と追記をまたいで集める", () => {
    const { expanded } = readDeclarations(["FLAG = --a=$(A) \\\n\t--b=$(B)\nFLAG += $(C)"]);

    expect(expanded.get("FLAG")).toEqual(["A", "B", "C"]);
  });

  it("ターゲットを名指した `export` からも集める", () => {
    const { assigned, exported } = readDeclarations(["e2e: export A := 1"]);

    expect([...assigned]).toEqual(["A"]);
    expect([...exported]).toEqual(["A"]);
  });

  it("行末のコメントは読まず、`\\#` の後は読む", () => {
    const { exported, expanded } = readDeclarations([
      "A := 1 # $(X)\nB := \\#$(Y)\nexport A # note",
    ]);

    expect(expanded.get("A")).toEqual([]);
    expect(expanded.get("B")).toEqual(["Y"]);
    expect([...exported]).toEqual(["A"]);
  });

  it("関数呼び出しの中の `#` は、コメントの始まりと読まない", () => {
    const { expanded } = readDeclarations([
      "A := $(subst #,,$(X)) # $(Y)\nB := $(strip $(subst #,,$(Z)))\nC := $(shell (echo a) #$(W)) # $(V)",
    ]);

    expect(expanded.get("A")).toEqual(["X"]);
    expect(expanded.get("B")).toEqual(["Z"]);
    expect(expanded.get("C")).toEqual(["W"]);
  });

  it("括弧は、開いたものと同じ種類だけで閉じる", () => {
    const { expanded } = readDeclarations([
      `A := $(subst },#,$(X))\nB := \${subst ),#,\${Y}} # $(V)\nC := $(NAME})\nD := \${NAME)}`,
    ]);

    expect(expanded.get("A")).toEqual(["X"]);
    expect(expanded.get("B")).toEqual(["Y"]);
    expect(expanded.get("C")).toEqual([]);
    expect(expanded.get("D")).toEqual([]);
  });

  it("`$$` は 1 組で読み、その後の展開だけを拾う", () => {
    const { expanded } = readDeclarations([
      "A := $$(X) $$$(Y) $$(echo # $(V))\nB := $(shell echo $$(date) #$(Z)) # $(V)",
    ]);

    expect(expanded.get("A")).toEqual(["Y"]);
    expect(expanded.get("B")).toEqual(["Z"]);
  });

  // ----- 異常系 -----
  it("代入でない行から名前を取らない", () => {
    const { assigned, exported, expanded } = readDeclarations(["\t@echo $(A)\n.PHONY: build"]);

    expect([...assigned, ...exported, ...expanded.keys()]).toEqual([]);
  });
});

describe("findBareExpansions", () => {
  // ----- 正常系 -----
  it("代入を持つ変数の展開は、外から来る値ではない", () => {
    expect(find("\t@run $(TOOL)", "TOOL := tool")).toEqual([]);
  });

  it("内側の変数だけを挟んだ展開は、外から来る値ではない", () => {
    expect(find("\t@run $(TOOL)", "TOOL := $(NAME)\nNAME := tool")).toEqual([]);
  });

  it("レシピ行でない行は見ない", () => {
    expect(find("TOOL := $(ARGS)")).toEqual([]);
  });

  it("`define` の本体は recipe ではない", () => {
    expect(find(["define run", "\t@echo $(ARGS)", "endef"].join("\n"))).toEqual([]);
  });

  it("シェルの実行置換を、make の展開と読み違えない", () => {
    expect(find("\tREPO=$$(gh repo view)")).toEqual([]);
    expect(find(`\t@echo $$(ARGS) $\${ARGS}`)).toEqual([]);
  });

  it("リテラルだけで絞った `filter` は、値を 2 通りへ有界化する", () => {
    expect(find('\t@if [ -n "$(filter 1,$(DRY_RUN))" ]; then')).toEqual([]);
  });

  it("make 自身の変数は外から来る値ではない", () => {
    expect(find("\t@$(MAKE) build")).toEqual([]);
  });

  it("関数呼び出しそのものを変数と読み違えない", () => {
    expect(find("\t@run $(strip x)")).toEqual([]);
  });

  it.each([
    "$(if $(ARGS),--all)",
    "$(if $(strip $(ARGS)),--all)",
    "$(if $(ARGS),$(if $(filter 1/%,$(ARGS)),lead),lead)",
  ])("`if` の条件に使うだけなら、値は残らない（%s）", (expansion) => {
    expect(find(`\t@run ${expansion}`, "export ARGS")).toEqual([]);
    expect(find("\t@run $(FLAG)", `FLAG := ${expansion}`)).toEqual([]);
  });

  it("export した変数をシェルの変数として読む形は、展開ではない", () => {
    expect(find('\t@run "$$ARGS"', "ARGS ?=\nexport ARGS")).toEqual([]);
    expect(find("\t@run $(FLAG)", 'ARGS ?=\nexport ARGS\nFLAG := --args="$$ARGS"')).toEqual([]);
  });

  // ----- 異常系 -----
  it("代入を持たない変数の展開を、行とともに返す", () => {
    expect(find("\t@run $(ARGS)")).toEqual([{ file: FILE, line: 1, variable: "ARGS" }]);
  });

  it("export した変数の展開は、代入があっても返す", () => {
    expect(find("\t@run $(ARGS)", "ARGS ?=\nexport ARGS")).toEqual([
      { file: FILE, line: 1, variable: "ARGS" },
    ]);
  });

  it.each([
    ["代入を持たない変数", ""],
    ["export した変数", "ARGS ?=\nexport ARGS\n"],
  ])("%sを 1 段挟んだ展開は、元の名前で返す", (_, declaration) => {
    expect(find("\t@run $(FLAG)", `${declaration}FLAG := $(if $(ARGS),--args=$(ARGS),)`)).toEqual([
      { file: FILE, line: 1, variable: "ARGS" },
    ]);
  });

  it("`if` の条件ではなく、選ばれる側に残る展開を返す", () => {
    expect(find("\t@run $(if $(strip $(A)),$(A),$(B))")).toEqual([
      { file: FILE, line: 1, variable: "A" },
      { file: FILE, line: 1, variable: "B" },
    ]);
  });

  it("波括弧の展開も、直接でも 1 段挟んでも返す", () => {
    const violation = [{ file: FILE, line: 1, variable: "ARGS" }];

    expect(find(`\t@run \${ARGS}`, "export ARGS ?=")).toEqual(violation);
    expect(find(`\t@run \${FLAG}`, `export ARGS ?=\nFLAG := --args=\${ARGS}`)).toEqual(violation);
  });

  it("`$$` の直後の展開を返す", () => {
    expect(find("\t@echo $$$(ARGS)")).toEqual([{ file: FILE, line: 1, variable: "ARGS" }]);
  });

  it("1 行に 2 つあれば 2 件返す", () => {
    expect(find("\t@run $(A) $(B)")).toEqual([
      { file: FILE, line: 1, variable: "A" },
      { file: FILE, line: 1, variable: "B" },
    ]);
  });

  it("`%` を持つ `filter` は有界化と見なさない", () => {
    expect(find("\t@run $(filter 1/%,$(SHARD))")).toEqual([
      { file: FILE, line: 1, variable: "SHARD" },
    ]);
  });

  it("`endef` の後は、また recipe を見る", () => {
    const source = ["define run", "\t@echo x", "endef", "build:", "\t@run $(ARGS)"].join("\n");

    expect(find(source)).toEqual([{ file: FILE, line: 5, variable: "ARGS" }]);
  });
});

describe("formatBareExpansions", () => {
  // ----- 正常系 -----
  it("1 行 1 件で組む", () => {
    expect(
      formatBareExpansions([
        { file: "a.mk", line: 2, variable: "ARGS" },
        { file: "b.mk", line: 9, variable: "SHARD" },
      ]),
    ).toBe("a.mk:2 — ARGS を export で渡す\nb.mk:9 — SHARD を export で渡す");
  });

  // ----- 異常系 -----
  it("0 件なら空文字を返す", () => {
    expect(formatBareExpansions([])).toBe("");
  });
});
