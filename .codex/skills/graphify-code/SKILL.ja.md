> **このファイルは [`SKILL.md`](SKILL.md) の日本語訳です。**
> 直接編集しないでください。変更は英語の canonical な `SKILL.md` を先に更新し、そのうえでこの日本語訳を同期してください。
> スキルとして読み込まれるのは `SKILL.md` だけです。このファイルは人間が読むための翻訳です。

# Graphify Code

## グラフを選び鮮度を確認する

`graphify --version` を `mise.toml` の `pipx:graphifyy` の固定版と照合する。
実行ファイルがないか版が違う場合は、観測したエラーまたは両方の版を報告し、現在のソースを直接検索する。
ローカル版は `graphify-out/graph.json` を使う。共有版は
`sh .codex/scripts/make-ai.sh ai-graphify-fetch` を実行し、`tmp/ai-logs/graphify-fetch.txt`
に出た公開元ブランチとパスを読む。公開元がタスクの base と一致することを確認する。
解決できなければ、必要な承認を得て確認済みの base を `GRAPHIFY_BRANCH` に指定する。
どの問い合わせにも取得時に表示された同じパスを使う。

隣の `metadata.json` の `source_attributes.built_at_commit` と `git rev-parse HEAD` を照合する。
`git merge-base --is-ancestor` を両方向で使って先行・遅れ・分岐を区別する。
生成元コミットが確認できなければ来歴不明と報告する。共有版の文書結果については
`source_attributes.semantic_built_at_commit` も確認する。グラフのパス、該当する生成元コミット、
HEAD、未コミット変更を含む範囲を報告する。スナップショットの範囲外は直接確認する。

## 問い合わせてソースで確認する

各問い合わせで `GRAPHIFY_NO_AUTO_REFRESH=1` を設定し、`--graph <path>` を指定する。

| 調べること | コマンド |
| --- | --- |
| 呼び出し元または推移的な影響 | `graphify affected "<symbol>"` |
| 関連するコードや文書 | `graphify query "<question>"` |
| ノード間の経路 | `graphify path "<from>" "<to>"` |
| ノードの詳細と隣接先 | `graphify explain "<node>"` |

開始ノードを確認し、結果が打ち切られたら問い合わせを絞る。名前が曖昧ならノード ID を使う。
メソッドの呼び出し元はインターフェースと具体実装の両方を調べる。有向経路が見つからなければ
`--undirected` で逆方向も確認する。示されたソースを開いて根拠として挙げる。
完全一致や存在しないことの確認には `rg` を使い、検索範囲を示す。グラフや文書レイヤーが
なければ正本を開き、確認できなかった範囲を報告する。

## ローカルグラフを生成して検証する

指定された worktree を使い、抽出前に HEAD と状態を確認する。`make ai-graphify-update`
で固定版を使ってローカルで AST を抽出し、`make ai-graphify-export` で分割 JSON を生成し、
`make ai-graphify-check` で検証する。抽出時の警告、メタデータの件数と生成元コミット、
作業ツリーの変更を含むかを報告する。生成物はローカルに置く。セマンティック抽出、命名、
外部サービス、インストーラーの変更は別の依頼で扱う。

出力ファイルは [Make コマンド一覧](../../../.makefiles/README.md#graphify) を参照する。
