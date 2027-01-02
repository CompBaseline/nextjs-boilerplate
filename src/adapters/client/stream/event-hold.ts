/** 届いた物を、本人と確かめるまで届いた順にためる置き場。 */
export type EventHold<T> = {
  /** 届いた物を加える。訊くのは {@link EventHold.askUnlessWaiting}。 */
  readonly push: (events: readonly T[]) => void;
  /** ためた物が残っていて、答えを待っていなければ訊く。 */
  readonly askUnlessWaiting: () => void;
  /** 照会を送った。いまある分までを、その答えで確かめる。 */
  readonly onAsked: (askId: number) => void;
  /** 本人だった。その照会より前に届いていた分を渡す。 */
  readonly onConfirmed: (askId: number) => void;
  /** 答えが得られなかった。ためたまま、次の答えを待つ。 */
  readonly onDropped: (askId: number) => void;
  /** ためた物を捨てる。前に送った照会の答えでは、もう何も渡さない。 */
  readonly clear: () => void;
};

/** ためる上限。 */
export type EventHoldLimit<T> = {
  /** ためる大きさの上限。1 つで越える物も、ほかに無ければためる。 */
  readonly max: number;
  /** 1 つの大きさを数える。0 の物は、上限に関わらずためる。同じ物は、渡すまで 1 つだけ持つ。 */
  readonly sizeOf: (event: T) => number;
  /** 越えた所に置く印。印を渡すまで、後から届いた物は、大きさの無い物を除いて捨てる。受け取る側が抜けを埋める。 */
  readonly overflow: T;
};

/**
 * 届いた物をためる置き場を作る。
 *
 * @typeParam T - ためる物の型
 * @param deliver - 確かめた分を、届いた順に受け取る関数
 * @param ask - 本人かを訊く関数
 * @param limit - ためる上限
 * @returns 置き場
 */
export function createEventHold<T>(
  deliver: (events: readonly T[]) => void,
  ask: () => void,
  { max, sizeOf, overflow }: EventHoldLimit<T>,
): EventHold<T> {
  const ends = new Map<number, number>();
  let held: readonly T[] = [];
  let delivered = 0;

  /** ためた物があり、答えを待っていなければ訊く。 */
  const askUnlessWaiting = () => {
    if (held.length > 0 && ends.size === 0) ask();
  };

  /**
   * 1 つを後ろに加える。ほかにためた物があって上限を越えるなら、代わりに印を置く。印の後に加えるのは、
   * 大きさの無い物だけ。
   *
   * @param event - 届いた物
   */
  const add = (event: T) => {
    const own = sizeOf(event);
    if (held.includes(own === 0 ? event : overflow)) return;
    if (own === 0) {
      held = [...held, event];

      return;
    }

    const size = held.reduce((total, other) => total + sizeOf(other), own);
    held = [...held, held.length > 0 && size > max ? overflow : event];
  };

  return {
    push(events) {
      for (const event of events) add(event);
    },
    askUnlessWaiting,
    onAsked(askId) {
      ends.set(askId, delivered + held.length);
    },
    onConfirmed(askId) {
      const end = ends.get(askId);
      if (end === undefined) return;

      for (const earlier of ends.keys()) if (earlier <= askId) ends.delete(earlier);
      const ready = held.slice(0, end - delivered);
      held = held.slice(ready.length);
      delivered = end;
      if (ready.length > 0) deliver(ready);
      askUnlessWaiting();
    },
    onDropped(askId) {
      ends.delete(askId);
    },
    clear() {
      ends.clear();
      held = [];
      delivered = 0;
    },
  };
}
