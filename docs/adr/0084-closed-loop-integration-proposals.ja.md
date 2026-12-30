> **このファイルは [`0084-closed-loop-integration-proposals.md`](0084-closed-loop-integration-proposals.md) の日本語訳です。**
> 直接編集しないでください。変更は英語の canonical な `0084-closed-loop-integration-proposals.md` を先に更新し、そのうえでこの日本語訳を同期してください。
> エージェントが読むのは `0084-closed-loop-integration-proposals.md` だけです。このファイルは人間が読むための翻訳です。

# Closed Loop の統合案

週次の Closed Loop が実行できる Issue への書き込みを定める。[0080](0080-agent-environment-loop.ja.md) はフィードバックの周期を、[0081](0081-development-window-as-feedback-unit.ja.md) は観測単位を引き続き統べる。

## Status

Accepted

## Context

定期の再計測では、手動で畳み込みを依頼する前に関連する改善を見つけられる。提案を取り入れることと、元の観測を閉じることには人の判断が必要である。

## Decision

週次ワークフローは決定論的なレポートを作り、統合案の Issue を自動起票できる。定期実行では両方を行える。手動実行の既定はレポートとし、提案を行うには `create_drafts` を指定する。モデルへの入力は公開済みの未処理 Feedback Issue から確認した材料に限る。起票側は元 Issue の現在の状態、分類、出力の制限と公開フィルターを再確認する。公開済みの統合案で使った根拠はその案に割り当て、同じ案の再試行ではその Issue を再利用する。

統合案の起票に限り、[0080](0080-agent-environment-loop.ja.md) の明示要求の範囲を狭める。元 Issue は開いたままとする。元 Issue を閉じる畳み込みには人の明示操作が引き続き必要である。レポートとアプリはモデルの可用性に依存しない。

## Prohibitions

- ❌ モデルのジョブに Issue の書き込み権限を与える（強制: `propose` ジョブが GitHub の読み取り専用権限を宣言する）。
- ❌ 定期実行の起票から元 Issue を閉じる（強制: `--publish-drafts` の入口とワークフローのゲートテスト）。

## Related ADRs

- [0072](0072-ci-configuration.ja.md) — ワークフローの最小権限と信頼できない入力の扱い。
- [0080](0080-agent-environment-loop.ja.md) — 決定論的な計測、根拠、人による採用判断。
- [0081](0081-development-window-as-feedback-unit.ja.md) — 計測に使う開発窓。
