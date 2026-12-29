import { describe, expect, it } from "vitest";
import { type AttemptPermit, createCircuitBreaker } from "./circuit-breaker";

const config = { failureRate: 0.5, sampleSize: 4, openMs: 5_000, halfOpenProbes: 2 };

function createClock(): { now: () => number; advance: (ms: number) => void } {
  let current = 0;

  return {
    now: () => current,
    advance: (ms: number) => {
      current += ms;
    },
  };
}

type Breaker = ReturnType<typeof createCircuitBreaker>;

function acquire(breaker: Breaker): AttemptPermit {
  const permit = breaker.tryAcquire();

  if (permit === null) {
    throw new Error("許可を受け取れません");
  }

  return permit;
}

function settle(breaker: Breaker, ...results: readonly (boolean | null)[]): void {
  for (const result of results) {
    acquire(breaker).settle(result);
  }
}

function createHalfOpen() {
  const clock = createClock();
  const breaker = createCircuitBreaker(config, clock.now);

  settle(breaker, false, false, false, false);
  clock.advance(config.openMs);

  return { breaker, clock };
}

describe("createCircuitBreaker", () => {
  // ----- 正常系 -----
  it("観測が足りないうちは遮断しない", () => {
    const breaker = createCircuitBreaker(config, createClock().now);

    settle(breaker, false, false, false);

    expect(breaker.tryAcquire()).not.toBeNull();
  });

  it("失敗率が閾値未満なら遮断しない", () => {
    const breaker = createCircuitBreaker(config, createClock().now);

    settle(breaker, false, true, true, true);

    expect(breaker.state()).toBe("closed");
  });

  it("押し出された古い失敗は数えず、遮断しない", () => {
    const breaker = createCircuitBreaker({ ...config, failureRate: 0.4 }, createClock().now);

    settle(breaker, false, true, true, true, false);

    expect(breaker.state()).toBe("closed");
  });

  it("閉じている間は、結果を待たずに何件でも許可する", () => {
    const breaker = createCircuitBreaker(config, createClock().now);
    const permits = Array.from({ length: 10 }, () => breaker.tryAcquire());

    expect(permits).not.toContain(null);
  });

  it("遮断時間が過ぎたら、復帰の試行の数だけ許可する", () => {
    const { breaker } = createHalfOpen();

    expect(breaker.tryAcquire()).not.toBeNull();
    expect(breaker.state()).toBe("half-open");
    expect(breaker.tryAcquire()).not.toBeNull();
    expect(breaker.tryAcquire()).toBeNull();
  });

  it("試験的な試行が続けて成功したら遮断を解く", () => {
    const { breaker } = createHalfOpen();

    settle(breaker, true);
    expect(breaker.state()).toBe("half-open");

    settle(breaker, true);
    expect(breaker.state()).toBe("closed");
  });

  it("成功した試行の分は、次の許可に使わせない", () => {
    const { breaker } = createHalfOpen();

    settle(breaker, true);

    expect(breaker.tryAcquire()).not.toBeNull();
    expect(breaker.tryAcquire()).toBeNull();
  });

  it("数えない結果は、状態を変えずに枠だけを 1 つ空ける", () => {
    const { breaker } = createHalfOpen();
    const first = acquire(breaker);
    acquire(breaker);

    first.settle(null);
    first.settle(null);

    expect(breaker.state()).toBe("half-open");
    expect(breaker.tryAcquire()).not.toBeNull();
    expect(breaker.tryAcquire()).toBeNull();
  });

  it("数えない結果が続いても、許可し続ける", () => {
    const { breaker } = createHalfOpen();

    settle(breaker, null, null, null, null, null);

    expect(breaker.state()).toBe("half-open");
    expect(breaker.tryAcquire()).not.toBeNull();
  });

  it("同じ許可の 2 度目の結果は数えない", () => {
    const { breaker } = createHalfOpen();
    const permit = acquire(breaker);

    permit.settle(true);
    permit.settle(true);
    permit.settle(false);

    expect(breaker.state()).toBe("half-open");
  });

  it("結果が返らない試行の枠は、遮断時間と同じだけ待ってから空ける", () => {
    const { breaker, clock } = createHalfOpen();
    acquire(breaker);
    acquire(breaker);

    clock.advance(config.openMs - 1);
    expect(breaker.tryAcquire()).toBeNull();

    clock.advance(1);
    expect(breaker.tryAcquire()).not.toBeNull();
  });

  it("枠は、許可を渡した時刻ごとに空ける", () => {
    const { breaker, clock } = createHalfOpen();
    acquire(breaker);
    clock.advance(1);
    acquire(breaker);

    clock.advance(config.openMs - 1);

    expect(breaker.tryAcquire()).not.toBeNull();
    expect(breaker.tryAcquire()).toBeNull();
  });

  it.each([
    { name: "成功", late: true },
    { name: "失敗", late: false },
  ])("空いた枠を取った試行の結果で決め、前の試行の遅れた$nameは数えない", ({ late }) => {
    const { breaker, clock } = createHalfOpen();
    const slow = [acquire(breaker), acquire(breaker)];
    clock.advance(config.openMs);
    const replacing = [acquire(breaker), acquire(breaker)];

    for (const permit of slow) permit.settle(late);
    expect(breaker.state()).toBe("half-open");
    expect(breaker.tryAcquire()).toBeNull();

    for (const permit of replacing) permit.settle(true);
    expect(breaker.state()).toBe("closed");
  });

  it("先に空いた枠だけを取ったら、まだ空いていない枠の試行の結果は数える", () => {
    const { breaker, clock } = createHalfOpen();
    const replaced = acquire(breaker);
    clock.advance(1);
    const kept = acquire(breaker);
    clock.advance(config.openMs - 1);
    const replacing = acquire(breaker);

    replaced.settle(false);
    kept.settle(true);
    replacing.settle(true);

    expect(breaker.state()).toBe("closed");
  });

  it("同時に空いた枠の 1 つだけを取ったら、残りの枠の試行の結果は数える", () => {
    const { breaker, clock } = createHalfOpen();
    const slow = [acquire(breaker), acquire(breaker)];
    clock.advance(config.openMs);
    const replacing = acquire(breaker);

    for (const permit of slow) permit.settle(true);
    expect(breaker.state()).toBe("half-open");

    replacing.settle(true);
    expect(breaker.state()).toBe("closed");
  });

  it("空いた枠を別の試行が取るまでは、遅れて届いた結果も数える", () => {
    const { breaker, clock } = createHalfOpen();
    const slow = [acquire(breaker), acquire(breaker)];

    clock.advance(config.openMs);
    for (const permit of slow) permit.settle(true);

    expect(breaker.state()).toBe("closed");
  });

  // ----- 異常系 -----
  it("古い観測を落とし、直近の観測の失敗率で遮断する", () => {
    const breaker = createCircuitBreaker(config, createClock().now);

    settle(breaker, true, true, true, true, false);
    expect(breaker.state()).toBe("closed");

    settle(breaker, false);
    expect(breaker.state()).toBe("open");
  });

  it("失敗率が閾値に達したら遮断する", () => {
    const breaker = createCircuitBreaker(config, createClock().now);

    settle(breaker, false, false, false, false);

    expect(breaker.tryAcquire()).toBeNull();
    expect(breaker.state()).toBe("open");
  });

  it("遮断時間が過ぎるまでは通さない", () => {
    const clock = createClock();
    const breaker = createCircuitBreaker(config, clock.now);

    settle(breaker, false, false, false, false);
    clock.advance(config.openMs - 1);

    expect(breaker.tryAcquire()).toBeNull();
  });

  it("試験的な試行が失敗したら遮断へ戻す", () => {
    const { breaker } = createHalfOpen();

    settle(breaker, true, false);

    expect(breaker.state()).toBe("open");
  });

  it("遮断へ戻した時点から遮断時間を数え直す", () => {
    const { breaker, clock } = createHalfOpen();

    settle(breaker, false);
    clock.advance(config.openMs - 1);

    expect(breaker.tryAcquire()).toBeNull();
  });

  it("遮断の前に渡した許可の成功を、復帰の成功に数えない", () => {
    const clock = createClock();
    const breaker = createCircuitBreaker(config, clock.now);
    const late = [acquire(breaker), acquire(breaker)];

    settle(breaker, false, false, false, false);
    clock.advance(config.openMs);
    const probe = acquire(breaker);
    for (const permit of late) permit.settle(true);

    expect(breaker.state()).toBe("half-open");
    expect(breaker.tryAcquire()).not.toBeNull();
    expect(breaker.tryAcquire()).toBeNull();

    probe.settle(false);
    expect(breaker.state()).toBe("open");
  });

  it("遮断している間に届いた失敗で、遮断を延ばさない", () => {
    const clock = createClock();
    const breaker = createCircuitBreaker(config, clock.now);
    const late = Array.from({ length: config.sampleSize }, () => acquire(breaker));

    settle(breaker, false, false, false, false);
    clock.advance(config.openMs - 1);
    for (const permit of late) permit.settle(false);
    clock.advance(1);

    expect(breaker.tryAcquire()).not.toBeNull();
  });

  it("前の復帰の試行の失敗を、次の復帰の試行に数えない", () => {
    const { breaker, clock } = createHalfOpen();
    const late = acquire(breaker);

    settle(breaker, false);
    clock.advance(config.openMs);
    acquire(breaker);
    late.settle(false);

    expect(breaker.state()).toBe("half-open");
  });

  it("遮断へ戻る前に数えた成功を、次の復帰に持ち越さない", () => {
    const { breaker, clock } = createHalfOpen();
    settle(breaker, true, false);
    clock.advance(config.openMs);

    settle(breaker, true);
    expect(breaker.state()).toBe("half-open");

    settle(breaker, true);
    expect(breaker.state()).toBe("closed");
  });

  it("遮断を解いた後に届いた、前の復帰の試行の失敗を数えない", () => {
    const { breaker, clock } = createHalfOpen();
    const slow = [acquire(breaker), acquire(breaker)];
    clock.advance(config.openMs);
    settle(breaker, true, true);

    for (const permit of slow) permit.settle(false);
    settle(breaker, true, true);

    expect(breaker.state()).toBe("closed");
  });

  it("遮断を解いた後は、前の観測を引き継がない", () => {
    const { breaker } = createHalfOpen();

    settle(breaker, true, true);
    settle(breaker, false, false, false);

    expect(breaker.state()).toBe("closed");
  });
});
