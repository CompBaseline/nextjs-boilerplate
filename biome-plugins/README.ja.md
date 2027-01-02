> **このファイルは [`README.md`](README.md) の日本語訳です。**
> 直接編集しないでください。変更は英語の canonical な `README.md` を先に更新し、そのうえでこの日本語訳を同期してください。
> エージェントが読むのは `README.md` だけです。このファイルは人間が読むための翻訳です。

# biome-plugins

GritQL で書く、自作の biome ルールの置き場。biome の組み込みのルールに無く、plugin で表せる検査をここに置く。
biome で表せない検査は [`eslint-rules/`](../eslint-rules/README.ja.md) に置く
（[0002](../docs/adr/0002-formatter-linter.ja.md) の能力ベース分担）。適用は [`biome.json`](../biome.json) の
`plugins` が行い、`pnpm lint` を含め、biome が動く所ならどこでも走る。

**ルールが持つのは検査だけで、決まりは持たない。** 何をなぜ禁じるかは、`docs/rules.md` の節かレイヤーの README が
持つ。ルールの先頭のコメントがその持ち主を示し、持ち主の側はルールの名前を示す
（[0066](../docs/adr/0066-decision-enforcement-pairing.ja.md)）。

## 置いてあるルール

| ルール | 見るもの |
| --- | --- |
| [`no-space-in-japanese-text`](no-space-in-japanese-text.grit) | JSX のタグの間に直に書いた文の、全角の文字どうしの間の改行と、「、」「。」の後の空き。どちらも、文の途中の空きとして表示される。指摘は文ごとに 1 件で、文の全体を指す（決まりは `src/components/README.md` の「Line Breaks in Japanese Text」） |

## ルールを足す

- **`biome.json` に `includes` を付けて登録する。** 関わるファイルだけで走らせるため
- **`severity="error"` にする。** 文には、指摘の直し方を書く
- **[`scripts/development/gates/biome-plugins.gate.test.ts`](../scripts/development/gates/biome-plugins.gate.test.ts) に、当たる例と通る例の両方を足す。** 登録していない plugin も、biome の版を上げて節の名前が変わった plugin も、指摘が 0 件になるだけで緑のまま残る。このゲートは実物の設定で biome を動かすので、そのとき当たる例が落ちる
- 指摘は構文の節の全体を指す。文の中の 1 行だけを指すことはできない
- JSX の文を 1 つだけ許すときは、要素の中の、その文の直前に `{/* biome-ignore lint/plugin/<ルール名>: <理由> */}` と書く。要素の外に置いても効かない
