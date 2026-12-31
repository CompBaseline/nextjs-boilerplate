import { describe, expect, it, vi } from "vitest";

import { createEventHold } from "./event-hold";

/** 渡した物と、訊いた回数を見られる置き場。 */
function open() {
  const deliver = vi.fn();
  const ask = vi.fn();

  const limit = { max: 3, sizeOf: (event: string) => event.length, overflow: "あふれた" };

  const hold = createEventHold<string>(deliver, ask, limit);

  return {
    deliver,
    ask,
    ...hold,
    /** 届いた物をため、訊く。 */
    push: (events: readonly string[]) => {
      hold.push(events);
      hold.askUnlessWaiting();
    },
    keep: hold.push,
  };
}

describe("createEventHold", () => {
  // ----- 届いたとき -----
  it("届いた物は、渡さずにためて訊く", () => {
    const { ask, deliver, push } = open();
    push(["1"]);

    expect(ask).toHaveBeenCalledOnce();
    expect(deliver).not.toHaveBeenCalled();
  });

  it("ためるだけでは訊かず、その前に訊いた答えでは渡さない", () => {
    const { ask, deliver, keep, onAsked, onConfirmed } = open();
    onAsked(1);
    keep(["1"]);
    expect(ask).not.toHaveBeenCalled();

    onConfirmed(1);

    expect(deliver).not.toHaveBeenCalled();
    expect(ask).toHaveBeenCalledOnce();
  });

  it("何も届いていなければ、訊かない", () => {
    const { ask, push } = open();
    push([]);

    expect(ask).not.toHaveBeenCalled();
  });

  it("答えを待つ間に届いても、重ねて訊かない", () => {
    const { ask, onAsked, push } = open();
    push(["1"]);
    onAsked(1);
    push(["2"]);

    expect(ask).toHaveBeenCalledOnce();
  });

  it("もう一度訊くのは、ためた物があり、答えを待っていないときだけ", () => {
    const { ask, askUnlessWaiting, deliver, onAsked, onConfirmed, onDropped, push } = open();
    askUnlessWaiting();
    expect(ask).not.toHaveBeenCalled();

    push(["1"]);
    onAsked(1);
    askUnlessWaiting();
    expect(ask).toHaveBeenCalledOnce();

    onDropped(1);
    askUnlessWaiting();
    expect(ask).toHaveBeenCalledTimes(2);

    onAsked(2);
    onConfirmed(2);
    askUnlessWaiting();

    expect(deliver).toHaveBeenCalledExactlyOnceWith(["1"]);
    expect(ask).toHaveBeenCalledTimes(2);
  });

  // ----- 確かめられたとき -----
  it("訊くまでに届いていた物だけを渡し、残りはもう 1 度だけ訊いてから渡す", () => {
    const { ask, deliver, onAsked, onConfirmed, push } = open();
    push(["1"]);
    onAsked(1);
    push(["2"]);
    onConfirmed(1);

    expect(deliver.mock.calls).toEqual([[["1"]]]);
    expect(ask).toHaveBeenCalledTimes(2);

    onAsked(2);
    onConfirmed(2);

    expect(deliver.mock.calls).toEqual([[["1"]], [["2"]]]);
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it("後から訊いた答えが先に届いたら、そこまでをまとめて渡し、前の答えでは渡し直さない", () => {
    const { deliver, onAsked, onConfirmed, push } = open();
    push(["1"]);
    onAsked(1);
    push(["2"]);
    onAsked(2);
    onConfirmed(2);
    onConfirmed(1);

    expect(deliver.mock.calls).toEqual([[["1", "2"]]]);
  });

  it("前の答えだけが届いたら、後から訊いた答えを待ち、重ねて訊かない", () => {
    const { ask, deliver, onAsked, onConfirmed, push } = open();
    push(["1"]);
    onAsked(1);
    push(["2"]);
    onAsked(2);
    onConfirmed(1);

    expect(deliver.mock.calls).toEqual([[["1"]]]);
    expect(ask).toHaveBeenCalledOnce();
  });

  it("何も届いていないときの答えでは、何も渡さない", () => {
    const { ask, deliver, onAsked, onConfirmed } = open();
    onAsked(1);
    onConfirmed(1);

    expect(deliver).not.toHaveBeenCalled();
    expect(ask).not.toHaveBeenCalled();
  });

  it("知らない照会の答えでは、渡さない", () => {
    const { deliver, onConfirmed, push } = open();
    push(["1"]);
    onConfirmed(1);

    expect(deliver).not.toHaveBeenCalled();
  });

  // ----- 答えが無かったとき -----
  it("ためたまま待ち、次に訊いた答えで渡す", () => {
    const { deliver, onAsked, onConfirmed, onDropped, push } = open();
    push(["1"]);
    onAsked(1);
    onDropped(1);

    expect(deliver).not.toHaveBeenCalled();

    onAsked(2);
    onConfirmed(2);

    expect(deliver.mock.calls).toEqual([[["1"]]]);
  });

  it("次の物が届いたら、もう 1 度訊く", () => {
    const { ask, onAsked, onDropped, push } = open();
    push(["1"]);
    onAsked(1);
    onDropped(1);
    push(["2"]);

    expect(ask).toHaveBeenCalledTimes(2);
  });

  // ----- 上限を越えたとき -----
  it("越える前の分と、越えた印を届いた順に渡し、印の後に届いた物はためない", () => {
    const { deliver, onAsked, onConfirmed, push } = open();
    push(["1", "2", "3"]);
    push(["4", "5"]);
    push(["6"]);
    onAsked(1);
    onConfirmed(1);

    expect(deliver.mock.calls).toEqual([[["1", "2", "3", "あふれた"]]]);
  });

  it("越えた印も、越えた後に訊いた答えを得てから渡す", () => {
    const { ask, deliver, onAsked, onConfirmed, push } = open();
    push(["1", "2", "3"]);
    onAsked(1);
    push(["4"]);
    onConfirmed(1);
    expect(deliver.mock.calls).toEqual([[["1", "2", "3"]]]);
    expect(ask).toHaveBeenCalledTimes(2);

    onAsked(2);
    onConfirmed(2);

    expect(deliver.mock.calls).toEqual([[["1", "2", "3"]], [["あふれた"]]]);
  });

  it("印を渡し終えたら、またためる", () => {
    const { deliver, onAsked, onConfirmed, push } = open();
    push(["1", "2", "3", "4"]);
    onAsked(1);
    onConfirmed(1);
    push(["5"]);
    onAsked(2);
    onConfirmed(2);

    expect(deliver).toHaveBeenLastCalledWith(["5"]);
  });

  it("大きさの無い物は、越えた後でも 1 つだけため、続けて届いた物はためない", () => {
    const { deliver, onAsked, onConfirmed, push } = open();
    push(["123", "4", "", "", "5"]);
    onAsked(1);
    onConfirmed(1);

    expect(deliver).toHaveBeenCalledExactlyOnceWith(["123", "あふれた", ""]);

    push([""]);
    onAsked(2);
    onConfirmed(2);

    expect(deliver).toHaveBeenLastCalledWith([""]);
  });

  it("大きさの無い物は、訊いた後に別の物を挟んで届いても、渡すまで 1 つだけためる", () => {
    const { deliver, onAsked, onConfirmed, push } = open();
    push([""]);
    onAsked(1);
    push(["1", ""]);
    onConfirmed(1);
    onAsked(2);
    onConfirmed(2);

    expect(deliver.mock.calls).toEqual([[[""]], [["1"]]]);
  });

  it("1 つで上限を越える物は、ほかに無ければ渡す", () => {
    const { deliver, onAsked, onConfirmed, push } = open();
    push(["1234"]);
    onAsked(1);
    onConfirmed(1);

    expect(deliver.mock.calls).toEqual([[["1234"]]]);
  });

  // ----- 捨てたとき -----
  it("捨てる前に訊いた答えでは渡さず、後から届いた物は訊き直してから渡す", () => {
    const { ask, clear, deliver, onAsked, onConfirmed, push } = open();
    push(["1", "2"]);
    onAsked(1);
    clear();
    onConfirmed(1);
    expect(deliver).not.toHaveBeenCalled();

    push(["3"]);
    expect(ask).toHaveBeenCalledTimes(2);

    onAsked(2);
    onConfirmed(2);

    expect(deliver.mock.calls).toEqual([[["3"]]]);
  });
});
