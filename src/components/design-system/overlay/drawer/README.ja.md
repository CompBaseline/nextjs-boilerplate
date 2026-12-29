> **このファイルは [`README.md`](README.md) の日本語訳です。**
> 直接編集しないでください。変更は英語の canonical な `README.md` を先に更新し、そのうえでこの日本語訳を同期してください。
> エージェントが読むのは `README.md` だけです。このファイルは人間が読むための翻訳です。

# Drawer

## 用途

画面端から引き出し、drag でも閉じられる modal panel を開きます。touch での操作を前提にした補助情報や絞り込み面に使います。

## 役割と公開 component

| Component | 役割 |
| --- | --- |
| `Drawer` | 開閉状態と drag、focus trap、Escape を管理する client-side root です。`direction` で引き出す方向を選びます。 |
| `DrawerTrigger` | Drawer を開く trigger です。`Button` や link を使う場合は `asChild` で合成します。 |
| `DrawerContent` | overlay と Portal を伴って drawer 本体をレンダリングします。`bottom` のときだけ上端に掴み手が出ます。 |
| `DrawerClose` | drawer を閉じる操作です。footer のキャンセル・閉じるに使います。 |
| `DrawerHeader` | title と説明をまとめる領域です。`top` / `bottom` では小さい viewport で中央寄せになります。 |
| `DrawerTitle` | drawer のアクセシブルな名前になる title です。 |
| `DrawerDescription` | drawer の目的や内容を説明する本文です。 |
| `DrawerFooter` | 操作を並べる領域です。配置だけを担い、操作自体は持ちません。 |
| `DrawerOverlay` | 背面を覆う overlay です。`DrawerContent` が内部でレンダリングします。 |
| `DrawerPortal` | レンダリング先の Portal です。`DrawerContent` が内部で使います。 |

`DRAWER_DIRECTION` と `DrawerDirection` を `drawer.definition.ts` で公開します。`direction` に指定できる値の owner はこの定義であり、`"bottom"` などの文字列を利用側で直接書きません。

## 利用ケース

- 小さい viewport で、絞り込み条件や補助情報を下端から引き出す場合
- 掴んで閉じる操作が自然に期待される、touch 主体の導線

## 責務境界

drag の追従と慣性、閉じる判定のため hydration が必要な client island です。内容自体に client runtime が要らない場合は、Server Component で組み立てた要素を `children` として渡します。

開いているあいだは履歴を 1 つ持ち、**戻る操作で自分だけを閉じます**（[0028](../../../../../docs/adr/0028-ui-component-interaction-seam.ja.md)）。積むのは同じ URL の履歴 entry だけで、URL 自体は変わりません。閉じた後もその 1 件は残り、同じ画面で次に開く overlay が使います。戻る操作はそれを飛ばします。別の画面へ移るか、検索条件が変わると、呼び出し元が断っても閉じます。

表示する文言、取得、保存、業務判断、開閉を URL へ載せるかの選択は持ちません。`direction` は引き出す方向だけを決め、viewport 幅に応じて drawer と常時表示を切り替える判断は feature 側が持ちます。

内容が高さを超える場合のスクロールは持ちません。必要な場合は呼び出し元が `className` で overflow を指定します。drag と内容のスクロールは競合しうるため、スクロールする領域を作るときは実機で操作を確認します。

`DrawerContent` はアクセシブルな名前として `DrawerTitle` を必ず子に置きます。説明が要る場合は `DrawerDescription` を添え、不要な場合は `aria-describedby={undefined}` を明示します。`bottom` のときに出る掴み手は装飾であり、`aria-hidden` で支援技術から隠しています。

**開くと focus は drawer の中へ移り、閉じると、`DrawerTrigger` の有無にかかわらず、drawer を呼び出した要素へ戻ります。** 開いたときの行き先は `Sheet` と同じく、リンクを除いた最初の操作です。操作が無ければ面そのものへ移り、面に枠は出ません。別の行き先が要る場合は、`DrawerContent` の `onOpenAutoFocus` で `preventDefault()` してから focus を移します。閉じたときの規則は `Dialog`、`Sheet`、`AlertDialog` と共有し、レイヤー README の [本文の上へ重なる面](../../../README.ja.md#本文の上へ重なる面) が持ちます。

### `Sheet` との使い分け

どちらも画面端に固定される modal で、focus trap と Escape は同じように働きます。選ぶ基準は操作方法です。

| | `Drawer` | `Sheet` |
| --- | --- | --- |
| drag で閉じる | できる | できない |
| 掴み手の表示 | `bottom` のとき | なし |
| 想定操作 | touch 主体 | pointer / keyboard |
| 実装 | vaul | Radix Dialog |

drag が要らないなら `Sheet` を使います。同じ画面で両方を使い分けると操作方法が揃わないため、どちらをデフォルトにするかは feature 側で決めます。

### `dismissible={false}` でも、戻る操作では閉じられる

`dismissible` を `false` にすると、ドラッグと背景の操作に加えて、**Escape と `DrawerClose` でも**閉じなくなります。**戻る操作は、それでも閉じるよう求めます。** `open` を制御していれば `onOpenChange(false)` が呼ばれ、閉じるかは呼び出し元が決めます。制御していなければ閉じます。呼び出し元が `open` を true のままにすると、drawer は残り、画面も移りません。

指定するときは、呼び出し元が `open` / `onOpenChange` で開閉を制御し、閉じる条件を決めます。閉じる手段を用意しないと、ユーザーに残るのは戻る操作だけになります。別の画面へ移るか、検索条件が変わると、呼び出し元が断っても閉じます。

vendor は現在 vaul（内部で Radix Dialog）ですが、公開 API に vendor 名は含めません。

## Storybook とテスト

Storybook はデフォルトの開閉、`bottom` / `top` / `left` / `right` の四方向、絞り込み面として form コンポーネントを内容に置く場合、`dismissible={false}` を `open` の制御と組み合わせる場合、説明を持たない場合を確認します。drag の追従は実機での確認が要るため、Storybook では配置・掴み手・開閉の構成までを確認範囲とします。

テストは開くまで内容をレンダリングしないこと、title と説明の関連付け、`alertdialog` ではなく `dialog` の意味論であること、デフォルトと `direction` 指定での引き出し方向、掴み手が支援技術から隠れること、開いている間は trigger を含む背面が隠れること、trigger の `aria-controls` が実在する dialog の id を指すこと、`DrawerClose` と Escape での閉じ、`dismissible={false}` では閉じず `open` の制御でだけ閉じられること、開いたときの focus の行き先と、閉じたときの戻り先、`DrawerPortal` / `DrawerOverlay` の明示指定、a11y 自動検査を確認します。Portal 先は render の `container` の外に出るため、a11y 自動検査には `baseElement` を渡します。

jsdom には vaul が開くときに参照する `matchMedia` が無いため、テスト側で stub しています。実装からその依存を取り除く方向では対処しません。
