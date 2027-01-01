> **このファイルは [`README.md`](README.md) の日本語訳です。**
> 直接編集しないでください。変更は英語の canonical な `README.md` を先に更新し、そのうえでこの日本語訳を同期してください。
> エージェントが読むのは `README.md` だけです。このファイルは人間が読むための翻訳です。

# MessageScroller

## 用途

末尾に追加され続ける一覧の scroll 位置を扱います。末尾にいる間は新着へ追従し、ユーザーが上へ動かしたら追従をやめて過去を読める状態を保ち、末尾へ戻す操作を出します。

## 役割と公開 component

| Component | 役割 |
| --- | --- |
| `MessageScroller` | 状態を持つ root です。`autoFollow` で追従の有無を、`scrollEdgeThreshold` で末尾とみなす範囲を決めます。 |
| `MessageScrollerViewport` | 実際にスクロールする枠です。`region` として公開し、keyboard で到達できます。 |
| `MessageScrollerContent` | 一覧の中身を縦に並べる領域です。追加をライブ通知の対象とする `log` です。 |
| `MessageScrollerButton` | 末尾へ戻す操作です。末尾にいる間は render しません。 |

`MessageScroller` は `data-at-end` に末尾にいるかどうかを出します。

## 利用ケース

- 追記され続けるやり取りを表示し、読んでいる途中に新着が来ても位置を奪わない場合
- 過去を読み返している間だけ「最新へ戻る」導線を出す場合
- 追従が不要で、末尾を初期位置にするだけでよい場合（`autoFollow={false}`）

局所スクロールだけが必要で追従が要らない場合は、client runtime を持たない `ScrollArea` を使います。1 件ぶんの表示は持たないため、`Message` や `Bubble` を子として組みます。

## 責務境界

client island です。scroll 位置の観測と要素の寸法変化の検出に browser API を使うため hydration が必要です。SSR first の選定では、追従そのものが client でしか成立しないため native の対になる実装を置いていません。

一覧の中身・取得・並び順・件数の上限は持ちません。新着の検出も持たず、内容と枠の寸法が変わったことだけを見ます。

最初に末尾を映す動きは、`scroll-initial-target` を持つブラウザでは hydration の前から働き、持たないブラウザでは hydration の後に働きます。`scroll-initial-target` を持つブラウザでは、hydration の前にユーザーが上へ動かしていれば、末尾へ移さず、その位置から始めます。

高さを持たないため、`max-h-*` や `h-*` を `className` で与えます。与えない場合は内容が伸びるだけでスクロールしません。

追従を外す条件は「ユーザーが上へ動かしたこと」だけです。内容が増えて末尾から離れた状態も見かけ上は同じですが、それを条件にすると新着のたびに追従が止まります。

`MessageScrollerViewport` のアクセシブルな名前は呼び出し元が必ず与えます。名前がないと landmark にならず、focus したときに何の領域へ入ったのか判りません。

`MessageScrollerViewport` の focus の線は、`MessageScroller` が描きます。枠自身に描くと、外枠で切れるか、中身の後ろに隠れます。枠は `MessageScroller` の直接の子に置きます。間に要素を挟むと、線が出ません。

`MessageScrollerButton` は末尾にいる間 render しません。見えないまま focus だけ残ると、keyboard ユーザーが行き先の判らない操作へ到達します。focus を持ったまま消えるときは、focus を `MessageScrollerViewport` へ移します。自分が始めたスクロールが末尾へ向かう間は現れず、ユーザーが上へ動かすか、途中で止まると再び現れます。`scrollend` を持たないブラウザーでは、途中で止まったことに気づくのは、次に上へ動かすか末尾に着いたとき、または追従しない構成で中身か枠の大きさが変わったときです。

上に項目が足されたときは、追従している間でも、同時に末尾へ新着が届いても、読んでいた項目の位置を保ちます。利用者の求めで末尾へ動いている間は、代わりに、増えた後の末尾へ着きます。中身は呼び出し元の物で、どれが 1 件かをこの component は判断できないため、`data-scroll-anchor` を付けた項目でだけ働きます。

`MessageScrollerContent` は `aria-relevant="additions"` を使用します。新しい項目が加わる一覧に使います。既存項目の編集や削除を伝える必要がある場合は、別途通知します。

registry の `message-scroller` は `@shadcn/react` を前提とするため copy-in せず、この 4 つを自前で実装しています。上流が持つ項目単位の可視判定と、仮想化のためのレンダリング制御は持ちません。

vendor 依存はありません。アイコンは `components` の [`icon.ts`](../../../icon.ts)、操作に `Button` を使います。

## Storybook とテスト

Storybook は初期表示で末尾を映すこと、末尾にいる間の追従、上へ動かしたときに追従が外れて操作が現れること、`autoFollow` を切った場合、内容が枠に収まりスクロールできない場合、操作へ文言を与える場合を確認します。追従と位置の保持は実際に動かさないと判らないため、発言を追加するボタンを添えています。

テストは `region` と `log` の意味論、初期表示で末尾を映すこと、末尾にいる間は操作を出さないこと、上へ動かすと操作が現れること、操作が末尾への滑らかな移動を求めること、向かう途中では現れず上へ動かすか途中で止まると再び現れること、focus を持ったまま操作が消えると枠へ focus が移ること、末尾にいる間は内容が増えても枠の寸法が変わっても追従すること、追従を外した後は位置を保つこと、上に足されても読んでいた項目の位置を保つこと、末尾へ届かない下方向の移動では追従を戻しも外しもしないこと、自分で末尾まで戻すと追従も戻ること、`autoFollow` を切った場合、`scrollEdgeThreshold` の境、呼び出し元の `onScroll` も呼ぶこと、viewport を持たない構成、`ref` の引き渡し、`MessageScroller` の外で使ったときの通知、a11y 自動検査を確認します。jsdom は layout を持たないため、scroll 量と `ResizeObserver` はテスト側で代替しています。
