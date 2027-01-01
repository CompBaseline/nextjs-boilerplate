> **このファイルは [`README.md`](README.md) の日本語訳です。**
> 直接編集しないでください。変更は英語の canonical な `README.md` を先に更新し、そのうえでこの日本語訳を同期してください。
> エージェントが読むのは `README.md` だけです。このファイルは人間が読むための翻訳です。

# submission-record

二重に成立してはいけない送信の記録を、封をした cookie に持ちます。どの操作が当たるかと、記録がなぜこの形で働くかは
[0083](../../../../docs/adr/0083-submission-record.ja.md) が決めます。

**このディレクトリは import の上限を宣言しません。** 境界を宣言するのは要素の根で、このディレクトリを含む要素の根は
[`adapters/`](../../README.ja.md) です（[0008](../../../../docs/adr/0008-frontend-responsibility.ja.md)）。

## 親との違い

`adapters` は `integration` を宣言していますが、ここには外へ出るものがありません。cookie を読み書きし、送信は操作の
エンドポイントへ渡します。そのため、検証の要求は `unit` です。

## モジュール

| モジュール | 役割 |
| --- | --- |
| [`record-state.ts`](record-state.ts) | 決まり。いまある記録から、送るかどうかと、どの記録を足してどれを消すかを決める。cookie も時計も知らない |
| [`record-cookie.ts`](record-cookie.ts) | 記録と、一緒に残す名前を、封をして Cookie に書き、読み戻す |
| [`completion-proof.ts`](completion-proof.ts) | 成立の証拠に封をし、開く。成立を別のページで見せるため |
| [`submission-record.ts`](submission-record.ts) | エントリポイント。3 つとログインしている人をつなぎ、エンドポイントが求める `RecordedSend` を作る |

## 操作を記録に載せる手順

1. app レイヤーで、操作の名前と、別のタブでの成立で古い画面を止めるか（`stopsOutdated`）を宣言します。送った内容を画面に見せるなら、`disclosure` も渡す。
   内容を読めるかと、2 つの内容が同じかの判定です。
2. `server/api` のエンドポイントが、キーの代わりに `RecordedSend` を受け取るようにし、その `onAttempt` を要求へ渡します。
3. Server Action を 3 つ書きます。`reserve`（または `reserveResend`）を呼ぶもの、`sendRecorded` を呼ぶもの、`endRecord` を呼ぶものです。
   それぞれが自分で認可を確かめます。
4. route で `readView` を使って記録を読み、画面の provider へ渡します（[components](../../../components/README.ja.md#運用)）。

## 守ること

- **操作の名前は cookie の一部です。** 変えると、すでにブラウザーにある記録を読めなくなり、その送信を片付けられなくなります
- **記録は 1 つ 1,000 バイト、全部で 3,500 バイトまでです。** 封をした cookie の大きさで数えます。ブラウザーは 1 つの cookie を
  4,096 バイトまでに、サーバーはヘッダー全体を制限します。大きくなり得る中身は、照合値に置き換えます。名前は合計に数え、
  1,000 バイトには数えない。合計を超えたら、最初に捨てる
- **記録の中身は封をしてありますが、最長 30 日ブラウザーに残ります。** 秘密は記録しない。送り直しに要らない物も記録しない。
  例外は、内容をもう一度見せるための名前（`labels`）だけ
- **記録を載せてよいのは、その記録を作った人への返事だけです**

## 関連する ADR

- [0083](../../../../docs/adr/0083-submission-record.ja.md) — 何を記録し、いつ終わり、どの 2 件目が残るか
- [0037](../../../../docs/adr/0037-bff-api-integration.ja.md) — 冪等キーと、1 つの要求の自動の再試行
- [0056](../../../../docs/adr/0056-data-classification-cache-boundary.ja.md) — 何をどこに置いてよいか
