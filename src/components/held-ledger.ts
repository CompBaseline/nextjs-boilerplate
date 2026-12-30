const settled = new Set<string>();
const told = new Set<string>();
const turns = new Set<string>();
const answers = new Map<string, Promise<void>>();
const finishers = new Map<string, () => void>();

/** 預けた送信について、このタブが覚えていること。画面が作り直されても残り、読み込み直すと消える。 */
export const heldLedger = {
  /** その封の送信が、成立したと分かっているか。 */
  isSettled: (seal: string): boolean => settled.has(seal),
  /** その封の送信が成立したことを覚える。 */
  settle: (seal: string): void => {
    settled.add(seal);
  },
  /** その封の成立を、本人に知らせたか。 */
  isTold: (seal: string): boolean => told.has(seal),
  /** 成立を知らせたことを覚える。 */
  tell: (seal: string): void => {
    told.add(seal);
  },
  /** その控えへ、新しい送信を始めてよいか。同じ控えを使う form が 1 画面に 2 つあっても、別々のキーで二重に送らないために見る。 */
  isTurnFree: (heldKey: string): boolean => !turns.has(heldKey),
  /** 送信を始める番を取る。 */
  takeTurn: (heldKey: string): void => {
    turns.add(heldKey);
  },
  /** 送信を始める番を返す。 */
  returnTurn: (heldKey: string): void => {
    turns.delete(heldKey);
  },
  /** その封の送信の答えを、どこかの画面が待っていれば、待ち終えると解決する Promise を返す。待っていなければ null。 */
  answerOf: (seal: string): Promise<void> | null => answers.get(seal) ?? null,
  /** 送信の答えを待ち始める。同じ封の答えを待っているあいだは呼ばない。 */
  startWaiting: (seal: string): void => {
    const answered = new Promise<void>((resolve) => {
      finishers.set(seal, resolve);
    });
    answers.set(seal, answered);
  },
  /** 送信の答えを待ち終える。 */
  stopWaiting: (seal: string): void => {
    finishers.get(seal)?.();
    finishers.delete(seal);
    answers.delete(seal);
  },
};
