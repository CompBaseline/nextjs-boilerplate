const settled = new Set<string>();
const untold = new Map<string, readonly string[]>();
const turns = new Set<string>();
const waiting = new Map<string, number>();

/** 預けた送信について、このタブが覚えていること。画面が作り直されても残り、読み込み直すと消える。 */
export const heldLedger = {
  isSettled: (seal: string): boolean => settled.has(seal),
  settle: (seal: string): void => {
    settled.add(seal);
  },
  untoldOf: (heldKey: string): readonly string[] => untold.get(heldKey) ?? [],
  keepUntold: (heldKey: string, seal: string): void => {
    untold.set(heldKey, [...heldLedger.untoldOf(heldKey).filter((kept) => kept !== seal), seal]);
  },
  tell: (heldKey: string, seal: string): void => {
    untold.set(
      heldKey,
      heldLedger.untoldOf(heldKey).filter((kept) => kept !== seal),
    );
  },
  isTurnFree: (heldKey: string): boolean => !turns.has(heldKey),
  takeTurn: (heldKey: string): void => {
    turns.add(heldKey);
  },
  returnTurn: (heldKey: string): void => {
    turns.delete(heldKey);
  },
  isWaiting: (seal: string): boolean => (waiting.get(seal) ?? 0) > 0,
  startWaiting: (seal: string): void => {
    waiting.set(seal, (waiting.get(seal) ?? 0) + 1);
  },
  stopWaiting: (seal: string): void => {
    waiting.set(seal, (waiting.get(seal) ?? 0) - 1);
  },
};
