/** 成立した送信。`pair` は、送った時のログインの印の組。 */
export type HeldCompletion = {
  readonly seal: string;
  readonly round: number;
  readonly pair: string;
};

/** 離れていない画面が、ほかの画面で届いた成立を受ける関数。 */
export type ReceiveCompletion = (completion: HeldCompletion) => void;

const settled = new Set<string>();
const told = new Set<string>();
const turns = new Set<string>();
const receivers = new Map<ReceiveCompletion, string>();
const waiting = new Map<
  string,
  { readonly answered: Promise<void>; readonly finish: () => void }
>();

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
  /** その保存キーを使う画面で、ほかの画面に届いた成立を受け始める。受けると本人に知らせるので、画面が見えなくなるときは {@link heldLedger.stopReceiving} を呼ぶ。 */
  startReceiving: (heldKey: string, receive: ReceiveCompletion): void => {
    receivers.set(receive, heldKey);
  },
  /** 成立を受けるのをやめる。 */
  stopReceiving: (receive: ReceiveCompletion): void => {
    receivers.delete(receive);
  },
  /** 届いた成立を、同じ保存キーで受けている、ほかの画面へ渡す。 */
  passOn: (heldKey: string, completion: HeldCompletion, sender: ReceiveCompletion): void => {
    for (const [receive, receivedKey] of [...receivers]) {
      if (receivedKey === heldKey && receive !== sender) {
        receive(completion);
      }
    }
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
  /** その封の送信の答えを、どこかの画面が待っていれば、待ち終えると解決する Promise を返す。待っていなければ null。 */
  answerOf: (seal: string): Promise<void> | null => waiting.get(seal)?.answered ?? null,
  /** 送信の答えを待ち始める。同じ封の答えを待っているあいだは呼ばない。 */
  startWaiting: (seal: string): void => {
    let finish = () => {};
    const answered = new Promise<void>((resolve) => {
      finish = resolve;
    });
    waiting.set(seal, { answered, finish });
  },
  /** 送信の答えを待ち終える。 */
  stopWaiting: (seal: string): void => {
    waiting.get(seal)?.finish();
    waiting.delete(seal);
  },
};
