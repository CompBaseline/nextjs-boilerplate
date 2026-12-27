import type { ResilienceProfile } from "./resilience-profile";

type BreakerState = "closed" | "open" | "half-open";

/** 遮断器が試行 1 回に渡す許可。受け取った側は、送らずに終わったときも、必ず `settle` を呼ぶ。 */
export type AttemptPermit = {
  /**
   * 試行の結果を伝えて、許可を返す。2 度目からの呼び出しは何もしない。
   *
   * @param succeeded - 試行が成功したか。数えない試行は null
   */
  settle(succeeded: boolean | null): void;
};

/** 接続先 1 つ分の遮断器。 */
export type CircuitBreaker = {
  /**
   * 試行 1 回分の許可を求める。
   *
   * @returns 許可。遮断中と、復帰の試行が上限まで出ている間は null
   */
  tryAcquire(): AttemptPermit | null;
  /**
   * いまの遮断状態を返す。
   *
   * @returns 遮断器の現在の状態
   */
  state(): BreakerState;
};

/**
 * 失敗率で接続先を遮断する遮断器を作る。
 *
 * @remarks
 * 接続先が 1 つでも遮断器を持ちます。劣化した接続先を叩き続けると、応答を待つ時間の分だけ
 * こちらのリクエストも滞留し、待つだけの処理で自分の資源を消費するためです。遮断中は即座に
 * 失敗を返し、待たせません。
 *
 * 遮断の解除は時間の経過だけでは決めず、試験的に通した試行の結果で決めます（half-open）。
 * 時間だけで戻すと、復旧していない接続先へ再び全量が流れ込みます。
 *
 * 結果の返らない試行が枠を占めたままだと、遮断が解けません。そのため、復帰の試行の枠は
 * `openMs` が過ぎると空きます。空いた枠を別の試行が取ると、前の試行の結果は数えません。
 *
 * @param config - 失敗率・観測数・遮断時間・復帰試行数
 * @param now - 経過時間をミリ秒で返す時計。呼び出し側が渡す。差だけを見るので単調なものを渡す
 * @returns 作成した遮断器
 */
export function createCircuitBreaker(
  config: ResilienceProfile["breaker"],
  now: () => number,
): CircuitBreaker {
  const window: boolean[] = [];
  const probes = new Map<AttemptPermit, number>();
  let state: BreakerState = "closed";
  let period = 0;
  let openedAt = 0;
  let recovered = 0;

  /**
   * 状態を移し、それまでの観測と、渡した許可を無効にする。
   *
   * @param next - 移る先の状態
   */
  function moveTo(next: BreakerState): void {
    state = next;
    period += 1;
    window.length = 0;
    probes.clear();
    recovered = 0;
  }

  /** 遮断へ移行し、遮断の起点時刻を記録する。 */
  function open(): void {
    moveTo("open");
    openedAt = now();
  }

  /**
   * 復帰の試行の枠を 1 つ空ける。期限の過ぎた許可が占めていれば、その許可を無効にする。
   *
   * @returns 枠を渡せるなら true
   */
  function freeProbe(): boolean {
    if (recovered + probes.size < config.halfOpenProbes) {
      return true;
    }

    const expired = [...probes].find(([, since]) => now() - since >= config.openMs);

    return expired !== undefined && probes.delete(expired[0]);
  }

  /**
   * 試行の成否を数え、遮断するか、遮断を解くかを決める。
   *
   * @param succeeded - 試行が成功したか
   */
  function observe(succeeded: boolean): void {
    if (state === "half-open") {
      if (!succeeded) {
        open();
        return;
      }

      recovered += 1;

      if (recovered >= config.halfOpenProbes) {
        moveTo("closed");
      }

      return;
    }

    window.push(succeeded);

    if (window.length < config.sampleSize) {
      return;
    }

    const failures = window.filter((outcome) => !outcome).length;

    if (failures / window.length >= config.failureRate) {
      open();
      return;
    }

    window.shift();
  }

  /**
   * いまの状態の間だけ有効な許可を作る。
   *
   * @returns 作った許可
   */
  function grant(): AttemptPermit {
    const grantedIn = period;
    let settled = false;
    const permit: AttemptPermit = {
      settle(succeeded) {
        if (settled) {
          return;
        }

        settled = true;

        if (grantedIn !== period) {
          return;
        }

        if (state === "half-open" && !probes.delete(permit)) {
          return;
        }

        if (succeeded !== null) {
          observe(succeeded);
        }
      },
    };

    if (state === "half-open") {
      probes.set(permit, now());
    }

    return permit;
  }

  return {
    tryAcquire(): AttemptPermit | null {
      if (state === "open") {
        if (now() - openedAt < config.openMs) {
          return null;
        }

        moveTo("half-open");
      }

      if (state === "half-open" && !freeProbe()) {
        return null;
      }

      return grant();
    },
    state(): BreakerState {
      return state;
    },
  };
}
