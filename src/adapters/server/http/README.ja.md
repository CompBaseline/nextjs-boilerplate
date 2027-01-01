> **このファイルは [`README.md`](README.md) の日本語訳です。**
> 直接編集しないでください。変更は英語の canonical な `README.md` を先に更新し、そのうえでこの日本語訳を同期してください。
> エージェントが読むのは `README.md` だけです。このファイルは人間が読むための翻訳です。

# http

`server/` の要求境界が共有する、応答と本体の扱いと、接続先ごとの接続ポイントです。

**import の上限はここが宣言しません。** 境界を宣言するのは要素の根で、このディレクトリを含む要素の根は [`adapters/`](../../README.ja.md) です（[0008](../../../../docs/adr/0008-frontend-responsibility.ja.md)）。

## 親と違う点

**検証の要求が親と違います。** `adapters` の宣言は `integration` ですが、それが掛かるのは**外部との
往復を持つモジュール**です（[README](../../README.ja.md) の「運用」）。ここには 2 種類を置きます。要求と
応答の間で値を写すだけのものは `fetch` も注入された `fetchImpl` も持たず、境界を持たないものへ境界の
テストを課しても確かめる相手が居ないので `unit` です。外部 API を叩く client と、それを接続先ごとに
1 つ持つ接続ポイントは外へ出るので `integration` です。

**判定は「そのモジュールが外へ出るか」で行い、ディレクトリの位置では決めません。** 外へ出るものが
ここへ増えたら、そのモジュールだけが `integration` に戻ります。

| モジュール | 検証 | 理由 |
| --- | --- | --- |
| [`data-scope.ts`](data-scope.ts) | `unit` | 取得エンドポイントの分類と、キャッシュ・資格情報ヘッダーの関門 |
| [`error-status.ts`](error-status.ts) | `unit` | 分類から status への表 |
| [`error-response.ts`](error-response.ts) | `unit` | 分類から応答を組む |
| [`path-redirect.ts`](path-redirect.ts) | `unit` | アプリの中へ、パスだけで送る redirect を組む |
| [`json-request.ts`](json-request.ts) | `unit` | 受け取った要求の型と大きさを見る |
| [`public-client.ts`](public-client.ts) | `integration` | 主体を名乗らずに取れるものの接続ポイント |
| [`request.ts`](request.ts) | `integration` | 外部 API を叩く。冪等キーを載せるヘッダー名も持つ |
| [`user-scoped-client.ts`](user-scoped-client.ts) | `integration` | 主体に紐づくものの接続ポイント。同じ client の上に、読み取り用と書き込み用を分けて置く。資格情報の取得口と、画面を開いた人の照合を渡すのはここだけ |
| [`retry-policy.ts`](retry-policy.ts) | `unit` | status から、再試行の可否と、試行の数え方と、試行の結果が定まっていないかを決める |
| [`submission-tally.ts`](submission-tally.ts) | `unit` | 送信 1 回ぶんの試行から、送っていない・断られた・成立した・分からないのどれかを決める |
| [`unsent-failure.ts`](unsent-failure.ts) | `unit` | 冪等キーを載せる要求を送る前の失敗の結果。`kind` を付けずに文言だけを返し、原因はログに残す |
| [`search-params.ts`](search-params.ts) | `unit` | クエリを素の値へ写す |
| [`circuit-breaker.ts`](circuit-breaker.ts) | `unit` | 失敗率で接続先を遮断する。時計は呼び出し側が渡す |
| [`retry-budget.ts`](retry-budget.ts) | `unit` | 再試行の予算。使い切ると再試行しない |
| [`resilience-profile.ts`](resilience-profile.ts) | `unit` | 試行・再試行・遮断のデフォルト値（下の表の値の置き場） |
| [`patch-payload.ts`](patch-payload.ts) | `unit` | 部分更新の「触らない」と「消す」を型で分け、`undefined` のキーを落とす |

## 受け入れるもの

- `server/` の要求境界が共有する、応答と本体の規則

- 接続先ごとに差し替える resilience 設定（劣化の許容度が接続先の性質で変わるため。`ResilienceProfile`）

- 接続先と分類の組ごとに 1 つ置く接続ポイント（遮断器と再試行の予算は client の中に状態として載るため、同じ接続先へ client を分けると劣化の判断が割れる）

## 試行の数え方

試行は、受けた status で数える。サインインを含む、すべての接続ポイントで同じである。2xx は、本文を最後まで受け取ってから数える。

| 試行の結果 | 遮断器 | 再試行の予算 |
| --- | --- | --- |
| 2xx、3xx、429 以外の 4xx | 成功 | 成功 |
| 429 | 数えない | 失敗 |
| 5xx、応答なし、本文が途中で切れた 2xx | 失敗 | 失敗 |
| Next.js が取りやめた通信 | 数えない | 数えない |

- **拒否も応答である。** 遮断器が見るのは接続先が応答できるかで、4xx は応答できていることを示す。失敗に数えると、
  存在しないものへの 1 人のユーザーの要求が、遮断器を共有する全員を遮断しうる
- **429 は、誰の上限に達したかを示さない。** 1 人のユーザーへの制限か、接続先全体の制限かは、status だけでは分からない。
  そのため、全員を遮断する根拠にも、half-open での回復の証拠にもしない。予算は減るので、絞り込みが続けば再試行は止まる。
  接続先の契約が 429 を接続先全体の過負荷と定めているなら、遮断器の失敗にも数える
- **Next.js が取りやめた通信は、接続先について何も示さない。** Next.js は静的なシェルをプリレンダーする間、キャッシュ
  しない `fetch` を送らずに待たせ、シェルができると専用のエラーで落とす。要求は送られていない。数えると、カートの更新が
  続くなどでシェルの作り直しが重なっただけで、健全な接続先を遮断する。このエラーは `unstable_rethrow` で見分け、
  再試行せずにそのまま投げる
- **half-open の間に同時に送るのは、`halfOpenProbes` 件までである。** 遮断器は試行 1 回ごとに許可を 1 つ渡し、許可を
  受けられない要求は、すぐに `unavailable` で失敗する。数えない試行は許可を返し、遮断の前に送った試行の結果は数えない。
  `openMs` の間に結果の返らない試行は、別の試行に枠を取られうる。取られるまでは結果を数え、取られた後は数えない
- **再試行するかは、待った後にもう一度決める。** 待つ間に、遮断が始まることも、予算が尽きることもある。そのときは
  再送せずに、すでに受けた失敗を伝える
- **呼び出し側へ何を伝えるかは、数え方を変えない。** `classifyRejectedResponse` が応答を独自のエラーに変えるときも、
  409 を受けた再送を、前の試行の定まらない結果として伝えるときも同じである

## 受け入れないもの

- 業務ロジック、特定のエンドポイントに固有の契約

- レート制限・大域的な遮断（edge / WAF の責務。`json-request.ts` は宣言された型と本体の大きさだけを見る）

## boilerplate 導入時の変更点

**外向きの往復に許す時間と試行回数は、環境変数ではなくコードが持ちます**（`resilience-profile.ts` の
`DEFAULT_PROFILE`）。相手の性質で決まる値なので、接続先を差し替えたら測り直す箇所です。

| 何を | デフォルト | 変更する箇所 |
| --- | --- | --- |
| 1 回の試行と全体の上限 | `perAttemptTimeoutMs` 3 秒 / `overallTimeoutMs` 10 秒 | `resilience-profile.ts`。上限は相手の応答時間の分布から取る |
| 試行回数と再試行の予算 | `maxAttempts` 3 / `retryBudgetRatio` 0.1 | 同上。全体の上限が per-attempt の 3 倍を少し超える値なので、回数だけ増やしても overall に阻まれる |
| 遮断の条件 | `failureRate` 0.5 / `sampleSize` 20 / `openMs` 5 秒 / `halfOpenProbes` 3 | 同上 |

**接続先ごとに別の値を与えられます**（`ResilienceProfile` を差し替える形）。劣化の許容度が接続先の
性質で変わるためで、1 本のデフォルトで足りないときはプロファイルを増やします。

値を選ぶ根拠は [0037](../../../../docs/adr/0037-bff-api-integration.ja.md) が持ちます。

## 関連する ADR

この区画のコードが依存する決定です。**コメントからは ADR を直接指さず、このセクションを辿ります**
（[docs/rules.ja.md](../../../../docs/rules.ja.md#comments)）。レイヤー全体の一覧は
[親の README](../../README.ja.md) が持ちます。

- [0046](../../../../docs/adr/0046-error-handling.ja.md) — 失敗の分類と status の対応表、応答に出す文言
- [0037](../../../../docs/adr/0037-bff-api-integration.ja.md) — fetch wrapper の責務と、timeout / retry / breaker の値
- [0056](../../../../docs/adr/0056-data-classification-cache-boundary.ja.md) — 取得エンドポイントの分類（`public` / `user-scoped`）と、キャッシュ・資格情報の関所
- [0045](../../../../docs/adr/0045-auth-frontend-seam.ja.md) — 資格情報を組むのは要求境界だけであること
- [0043](../../../../docs/adr/0043-bff-abuse-protection-boundary.ja.md) — 認証を要求しないエンドポイントの最小の防御（型と大きさ）
- [0041](../../../../docs/adr/0041-file-upload-seam.ja.md) — 本体がバイト列になる要求の扱い
- [0049](../../../../docs/adr/0049-testing-strategy.ja.md) — レイヤー別の検証責務（`integration` が掛かる範囲）
