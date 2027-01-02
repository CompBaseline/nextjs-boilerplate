import type { ScreenSession } from "../../../e2e/lib/dev-session";
import type { Screen } from "../../../e2e/lib/screens";
import { type Shard, selectShard } from "./shard";

/**
 * 何を計測するかの組み立て。
 *
 * @remarks
 * 開く画面は [`e2e/lib/screens.ts`](../../../e2e/lib/screens.ts) の宣言をそのまま使い、一覧をここで
 * 持ち直しません。
 */

/** 計測 1 件ぶんの指示。 */
export type Target = {
  /** 画面の名前。判定と表に出る。 */
  readonly name: string;
  /** 実際に開く URL。 */
  readonly url: string;
  /** 開く前に作る session。要らない画面では `undefined`。 */
  readonly session: ScreenSession | undefined;
};

/**
 * 画面の宣言から計測の指示を組み立てる。
 *
 * @param screens - `resolveScreens` が返した画面。
 * @param baseUrl - アプリの待ち受け先。
 *
 * @remarks
 * URL の組み立てを `URL` に任せるのは、宣言のパスが query を持つことと、ASCII の外の文字を
 * 持つことがあるためです（`/この経路は存在しない`）。パスを基準 URL から解決し、クエリと
 * エンコードを URL の規則に従って扱います。
 *
 * @returns 画面ごとの計測の指示
 */
export function planTargets(screens: readonly Screen[], baseUrl: string): Target[] {
  return screens.map((screen) => ({
    name: screen.name,
    url: new URL(screen.path, baseUrl).toString(),
    session: screen.signedIn,
  }));
}

/** この台が測る画面の組み立て。 */
export type ScreenPlan = {
  /** 測る画面。担当ぶんに、足すなら床が続く。 */
  readonly screens: readonly Screen[];
  /** 担当ではないのに測る床の画面。足さないときは `undefined`。 */
  readonly control: Screen | undefined;
};

/**
 * この台が測る画面を決める。
 *
 * @remarks
 * **担当ぶんに床が居なければ、必ず足します。** TBT は同じ機械の床を引いて判定するので、床の無い
 * 台では判定できません（`performance-budget.yaml` の `floor.reason`）。画面を絞った実行も同じです。
 *
 * @param all - 絞る前の全画面。床はここから引く。
 * @param selected - 絞りを通した後の画面。
 * @param shard - 何台目か / 何台に割ったか。
 * @param floorScreen - 床の画面の名前。
 * @returns この台が測る画面と、足した床の画面
 * @throws 床の画面が宣言に無いとき
 */
export function planScreens(
  all: readonly Screen[],
  selected: readonly Screen[],
  shard: Shard,
  floorScreen: string,
): ScreenPlan {
  const screens = selectShard(selected, shard);
  const floor = all.find((screen) => screen.name === floorScreen);

  if (floor === undefined) {
    throw new Error(`床の画面が宣言にありません: ${floorScreen}`);
  }

  if (screens.includes(floor)) {
    return { screens, control: undefined };
  }

  return { screens: [...screens, floor], control: floor };
}
