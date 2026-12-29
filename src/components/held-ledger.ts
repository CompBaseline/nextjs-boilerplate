const settled = new Set<string>();
const untold = new Map<string, readonly string[]>();
const turns = new Set<string>();
const waiting = new Map<string, number>();

/** 預けた送信について、このタブが覚えていること。画面が作り直されても残り、読み込み直すと消える。 */
export const heldLedger = {
  /** その封の送信が、成立したと分かっているか。 */
  isSettled: (seal: string): boolean => settled.has(seal),
  /** その封の送信が成立したことを覚える。 */
  settle: (seal: string): void => {
    settled.add(seal);
  },
  /** 成立したのに、まだ本人に知らせていない封を並べる。 */
  untoldOf: (heldKey: string): readonly string[] => untold.get(heldKey) ?? [],
  /** 成立を、次に開いた本人の画面で知らせるように残す。 */
  keepUntold: (heldKey: string, seal: string): void => {
    untold.set(heldKey, [...heldLedger.untoldOf(heldKey).filter((kept) => kept !== seal), seal]);
  },
  /** 成立を知らせ終えたことにする。 */
  tell: (heldKey: string, seal: string): void => {
    untold.set(
      heldKey,
      heldLedger.untoldOf(heldKey).filter((kept) => kept !== seal),
    );
  },
  /** その控えへ、新しい送信を始めてよいか。 */
  isTurnFree: (heldKey: string): boolean => !turns.has(heldKey),
  /** 送信を始める番を取る。 */
  takeTurn: (heldKey: string): void => {
    turns.add(heldKey);
  },
  /** 送信を始める番を返す。 */
  returnTurn: (heldKey: string): void => {
    turns.delete(heldKey);
  },
  /** その封の送信の答えを、どこかの画面が待っているか。 */
  isWaiting: (seal: string): boolean => (waiting.get(seal) ?? 0) > 0,
  /** 送信の答えを待ち始める。 */
  startWaiting: (seal: string): void => {
    waiting.set(seal, (waiting.get(seal) ?? 0) + 1);
  },
  /** 送信の答えを待ち終える。 */
  stopWaiting: (seal: string): void => {
    waiting.set(seal, (waiting.get(seal) ?? 0) - 1);
  },
};
