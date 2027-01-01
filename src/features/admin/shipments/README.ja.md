> **このファイルは [`README.md`](README.md) の日本語訳です。**
> 直接編集しないでください。変更は英語の canonical な `README.md` を先に更新し、そのうえでこの日本語訳を同期してください。
> エージェントが読むのは `README.md` だけです。このファイルは人間が読むための翻訳です。

# admin/shipments

支払いを終えてまだ発送していない注文を、まとめて発送してよい便ごとに扱う画面スライスです
（`/admin/shipments`）。

**import の上限はここが宣言しません。** 境界を宣言するのは要素の根で、このディレクトリを含む要素の根は [`admin/`](../README.ja.md) です（[0008](../../../../docs/adr/0008-frontend-responsibility.ja.md)）。

## 受け入れるもの

- 発送待ちの取得の編成と、便ごとの表示
- 発送の送信の組み立て（1 件ずつ / 便をまとめて）と、その結果の表示

## 受け入れないもの

- 便の分け方と並び順（契約が決める）
- 役割の確認（送信の受信エンドポイントである app レイヤーが持つ）
- 購入 1 件の詳細表示（本人向けの購入詳細画面が持ちます）

## Route と契約

| Route | 仕様書 | 認証 |
| --- | --- | --- |
| `/admin/shipments` | [`screen`](../../../../docs/spec/route/admin/shipments/page.screen.ja.md) / [`function`](../../../../docs/spec/route/admin/shipments/page.function.ja.md) | 役割: admin |

親（[`admin`](../README.ja.md)）の「認可」がこの画面にもそのまま掛かります。

使う operationId。

| operationId | 用途 | 呼ぶ側 |
| --- | --- | --- |
| `GetPurchasesShippable` | 発送待ちの便 | feature |
| `GetPurchases` | 発送済みの確認待ち。上限まで、終わりまで読む | feature |
| `PatchPurchasesShip` | 発送。便をまとめても購入 1 件ずつ呼ぶ | app レイヤーの Action |
| `PatchPurchasesDeliver` | 配達の確認 | app レイヤーの Action |

## 状態とデザイン参照

| 画面 | 状態 | story |
| --- | --- | --- |
| 発送 | success | `Page/Admin/Shipments/Default` |
| | empty（どちらの区画も空） | `Page/Admin/Shipments/Empty` |
| | 発送待ちが無い | `Page/Admin/Shipments/ShippedOnly` |
| | loading | `Features/Admin/Shipments/Skeleton/Default` |
| 便 1 つ | 未発送 / 発送済み / 途中まで通った / 拒まれた | `Features/Admin/Shipments/DispatchGroupCard/{Default,Shipped,PartiallyShipped,Refused}` |
| 消えた便 | 途中で止まった・結果が分からない・2 つ以上 | `Page/Admin/Shipments/{DepartedStopped,DepartedUnknown,DepartedSeveral}` |

**途中まで通った送信に専用の story を置いてあります。** まとめて発送する画面の要は
「1 つの成否に畳まない」ことなので、その姿が実物として残っている必要があります。error は親が持つ
`Features/Admin/ErrorState` が受けます（[`admin`](../README.ja.md) の「状態とデザイン参照」）。

## 構成

| ファイル | 役割 |
| --- | --- |
| `form-names.ts` | 送信が持つ項目の名前。発送する注文は繰り返して並べる |
| `form-state.ts` | 送信の結果の器（発送は注文ごとの結果の件数、配達は確認した注文）と、拒まれたときの文言 |
| `use-purchase-submission.ts` | 送信中の注文を送信から除き、同じ注文を応答が返るまで 1 回だけ送る |
| `use-departed-results.ts` | 便ごとに最後に届いた結果を、便が一覧から消えた後も持つ |
| `shipments.fixture.ts` | story とテストが使う固定の便と、配達待ちの注文 |
| `page-content.tsx` | 待機の境界の組み立て |
| `results.tsx` | 発送待ちと発送済みの取得。見た目を持たない |
| `view.tsx` | 便を縦に積み、その下に発送済みを並べる |
| `ui/shipment-results/` | その結果を、一覧の取得の待機より外で持ち、配る |
| `ui/shipment-queue/` | 消えた便の結果と、いまの便の並び。届いた結果の記録と focus の移動 |
| `ui/departed-group/` | 消えた便 1 つ分。宛先と結果 |
| `ui/shipment-notice/` と `ui/recipient-title/` | 結果の知らせと宛先の見出し。便と、消えた便で共用する |
| `ui/dispatch-group/` | 便 1 つ分。宛先・注文の並び・発送の操作・結果 |
| `ui/delivery-list/` | 発送済みの並び。配達を確認する操作と結果 |
| `ui/empty/` | どちらの区画も空のときの表示 |
| `ui/skeleton/` | 便のローディング表示 |

## 依存カーネル

| カーネル | 用途 |
| --- | --- |
| `adapters` | 発送待ちと発送済みの取得 |
| `model` | 表示モデル（便・購入・ステータス）と `ActionState` |
| `components` | 面を組む器（カード・表・送信の操作） |
| `observability` | レンダリングを span に載せる |

## Action 戻り値契約

**Server Action は app レイヤーにあります**（理由は親の「Action 戻り値契約」）。

| Action | 置き場 | 戻り値 | 成功後 | 失敗時 |
| --- | --- | --- | --- | --- |
| `shipPurchasesAction` | `src/app/admin/shipments/actions.ts` | `ShipmentState` | 1 件でも通るか、結果の分からない注文があれば、一覧を取り直す。注文ごとの結果の件数を返す | 1 件も通らなければ失敗として返す。競合以外はその場で打ち切り、分類に件数を添えて返す |
| `deliverPurchaseAction` | 同上 | `DeliveryState` | 一覧を取り直し、確認した注文を返す | 競合とそれ以外を言い分け、その操作の隣に出す |

**件数は、打ち切った送信にも載ります。** 理由だけを返すと、そこまでに通った発送がなかったように
読めるためです。

## テスト観点

- [ ] まとめる操作が、同じ送信に注文を並べて送る形になっている
- [ ] 途中で打ち切られた送信でも、そこまでに通った発送が一覧へ反映される
- [ ] 1 件でも通るか、結果の分からない注文があれば、一覧が取り直される
- [ ] 通っていない注文を残して便が消えたら、結果が一覧の上に出る。全部通った便では出ない
- [ ] 配達の確認がまとめられない
- [ ] 便と便の中の順序を画面が並べ直さない

## 設計

- **配達の確認はまとめません。** 届いたかどうかは注文ごとに分かれるので、まとめて確認できる形に
  すると、確かめていないものまで確認済みにする経路ができます
- **便を並べ直しません。** 便の分け方も、便の中の順序も、便同士の順序も契約が決めています。画面が
  並べ直すと、「まとめて発送してよい単位」という契約の判断に画面の判断が重なります。
  発送済みの注文は、古い順に並べます
- **まとめる操作は、同じ送信に注文を並べて送るだけです。** 契約の発送は購入 1 件ずつで、まとめて
  指示するエンドポイントがありません。まとめる単位を送信の形の違いで表すと、受け取る側が 2 通りになります
- **競合は件数に加え、残りの購入の発送を続けます。** 注文ごとの結果は、
  発送した・通らなかった・結果が分からない・送っていない、の 4 つに分けて返します。競合以外のエラーではその場で打ち切ります
- **1 件でも通ったら一覧を取り直させます。** 発送した注文は発送待ちではなくなるので、残したままに
  すると押せば必ず競合になる操作が並び続けます。途中で打ち切ったときも同じで、打ち切りの理由を
  伝えることと、そこまでに成立した発送を反映することは別の話です。
  結果の分からない注文があるときも取り直させます。発送されていれば、一覧から消えます
- **消えた便の結果は、便より外で持ちます。** 便のカードは一覧の取り直しで消えるので、カードだけが持つと、
  発送できなかったことが伝わりません。送信の状態は便ごとのままにします。まとめると、別の便の応答を待つ間も、
  この便が送信中として扱われるためです
- **確認を挟みません。** 発送は流れ作業で、一つずつ確認を挟むと確認を読まずに押す習慣を作ります。
  対象は押す前から画面に出ています
- **購入者は識別子のまま出します。** 契約が呼び名を載せません。便を見分けるのが目的なので識別子で
  足ります

## 関連する ADR

- [0008](../../../../docs/adr/0008-frontend-responsibility.ja.md) — レイヤーの責務と import 境界。他 feature へ貸すものを `facade/` に出す
- [0012](../../../../docs/adr/0012-app-layer-elements.ja.md) — app レイヤーの構成要素。送信の受信エンドポイントが役割の確認を持つ
- [0019](../../../../docs/adr/0019-routing-rendering-strategy.ja.md) — レンダリング戦略。取得と client アイランドの分界
- [0033](../../../../docs/adr/0033-form-mutation-ux.ja.md) — `<form action>` + Server Action の正機構
- [0036](../../../../docs/adr/0036-backend-role-separation.ja.md) — バックエンドとの責務線。便の分け方と並び順は契約が決める
- [0039](../../../../docs/adr/0039-pagination-fetch-boundary.ja.md) — ページ送り / 増分取得の境界。一覧に送りを持たせる条件
