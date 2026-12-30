import vm from "node:vm";

/** 上限を掛けて動かすコード。固定の呼び出しだけを書き、データは混ぜない。 */
const CALL = new vm.Script("run()");

/**
 * 決めた時間の中で答えを出す。
 *
 * @remarks
 * 正規表現の途中でも打ち切る。`run` は同期の関数に限る。
 *
 * @typeParam Value - 答えの型
 * @param limitMs - 上限のミリ秒
 * @param run - 答えを出す関数
 * @param unsettled - 決まらなかったときの答え
 * @returns `run` の答え。時間を越えたか例外で終われば `unsettled`
 */
export function settle<Value>(limitMs: number, run: () => Value, unsettled: Value): Value {
  let settled = unsettled;
  try {
    CALL.runInNewContext(
      {
        run: () => {
          settled = run();
        },
      },
      { timeout: limitMs },
    );
  } catch {
    return unsettled;
  }

  return settled;
}
