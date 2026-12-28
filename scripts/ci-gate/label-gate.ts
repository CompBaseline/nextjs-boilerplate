import { errorMessage } from "../lib/error-message.ts";
import type { Conclusion } from "./gate.ts";
import {
  judgeMeasurements,
  type LabelChange,
  type MeasurementRequest,
  parseChangesPage,
  parseLabels,
  readRequests,
  wasAsked,
} from "./measurements.ts";
import { CONFIRM_INTERVAL, MEASUREMENT_DEADLINE, pollInterval } from "./pace.ts";
import {
  describeRuns,
  ensureInTime,
  fingerprint,
  PAGE_SIZE,
  type Ports,
  pause,
  readCompleteListing,
  readMismatches,
  readPage,
  type Session,
  type Subject,
  untilRead,
} from "./reader.ts";

/**
 * ラベルが始めた計測を待ち、結論を出す。
 *
 * @remarks
 * 防ぐのは、頼んだ計測が落ちたのに、気づかずに merge することまでです。書き込みのできる人が、
 * ラベルや PR を操作して計測を避けることは防ぎません。
 *
 * どのラベルで起動しても、いまのラベルと head から決め直します。前の起動が待っていたものを、
 * それを取り消した次の起動が引き継ぐためです。
 *
 * @param subject - 答える対象
 * @param ports - 外との受け渡し
 * @returns 計測の結論
 */
export async function runLabelGate(subject: Subject, ports: Ports): Promise<Conclusion> {
  const deadline = ports.now() + MEASUREMENT_DEADLINE;
  try {
    return await waitForMeasurements(subject, { ports, deadline, resumeAt: 0, pauses: 0 });
  } catch (error) {
    return { passed: false, reason: `結論を出せません: ${errorMessage(error)}` };
  }
}

/**
 * 1 回分の読み取りから分かったこと。
 *
 * - `stale`: 途中で待ったので、読んだラベルが古いかもしれない
 * - `answered`: 結論が出た
 * - `waiting`: 終わりを待つものがある
 * - `settled`: 全部通っている。同じ `snapshot` が続けば `conclusion` が答えになる
 */
type Reading =
  | { readonly kind: "stale" }
  | { readonly kind: "answered"; readonly conclusion: Conclusion }
  | { readonly kind: "waiting"; readonly unsettled: readonly string[] }
  | { readonly kind: "settled"; readonly snapshot: string; readonly conclusion: Conclusion };

/**
 * 計測が終わるまで読み直し、結論を出す。
 *
 * @param subject - 答える対象
 * @param session - 読み続ける間に持ち回るもの
 * @returns 計測の結論
 * @throws 時間切れのとき、読めないとき
 */
async function waitForMeasurements(subject: Subject, session: Session): Promise<Conclusion> {
  const { ports } = session;
  const startedAt = ports.now();
  let settled: string | null = null;

  for (;;) {
    const reading = await readMeasurements(subject, session);
    if (reading.kind === "answered") return reading.conclusion;

    if (reading.kind === "stale") {
      settled = null;
      continue;
    }
    if (reading.kind === "waiting") {
      settled = null;
      ports.log(`待っています: ${reading.unsettled.join("、")}`);
      await pause(pollInterval(ports.now() - startedAt), session);
      continue;
    }

    if (reading.snapshot === settled) {
      ensureInTime(session);
      return reading.conclusion;
    }
    settled = reading.snapshot;
    await pause(CONFIRM_INTERVAL, session);
  }
}

/**
 * ラベルと実行を 1 回読み、分かったことを返す。
 *
 * @param subject - 答える対象
 * @param session - 読み続ける間に持ち回るもの
 * @returns 1 回分の読み取りから分かったこと
 * @throws 時間切れのとき、読めないとき
 */
async function readMeasurements(subject: Subject, session: Session): Promise<Reading> {
  const requests = await untilRead(() => readLabels(subject.pullRequest, session));
  const { pauses } = session;
  const listing = await readCompleteListing(subject, session);
  // 途中で待つと、その間に付いたラベルを知らないまま結論を出してしまう。
  if (session.pauses !== pauses) return { kind: "stale" };

  const { failed, pending, missing, judged } = judgeMeasurements(
    listing.runs,
    listing.self,
    subject.pullRequest,
    requests,
  );
  if (failed.length > 0) {
    const reason = `通っていない計測: ${describeRuns(failed)}。再実行して直したら、この検査も再実行してください`;
    return { kind: "answered", conclusion: { passed: false, reason } };
  }

  const unanswered = [describeRuns(pending), ...missing].filter(Boolean);
  if (unanswered.length > 0) return { kind: "waiting", unsettled: unanswered };

  const mismatches = await readMismatches(subject.headSha, listing, judged, session);
  if (session.pauses !== pauses) return { kind: "stale" };
  if (mismatches.length > 0) return { kind: "waiting", unsettled: mismatches };

  const asked = requests.filter(wasAsked).map(({ label }) => label);
  if (asked.length === 0) {
    ensureInTime(session);
    const reason = "計測を頼むラベルはありません";
    return { kind: "answered", conclusion: { passed: true, reason } };
  }

  const reason = `頼まれた計測は通っています: ${asked.join("、")}`;
  return {
    kind: "settled",
    snapshot: fingerprint(judged),
    conclusion: { passed: true, reason },
  };
}

/**
 * いまのラベルと付け外しの記録を読む。
 *
 * @param pullRequest - PR の番号
 * @param session - 読み続ける間に持ち回るもの
 * @returns 計測の頼み。途中で待ったときは null
 * @throws 時間切れのとき、読み直しても直らない失敗のとき、応答が読めないとき
 */
async function readLabels(
  pullRequest: number,
  session: Session,
): Promise<MeasurementRequest[] | null> {
  const issue = `/issues/${pullRequest}`;
  const labels = await readPage(`${issue}/labels?per_page=${PAGE_SIZE}`, parseLabels, session);
  if (labels === null) return null;

  const changes: LabelChange[] = [];
  for (let page = 1; ; page += 1) {
    const path = `${issue}/events?per_page=${PAGE_SIZE}&page=${page}`;
    const read = await readPage(path, parseChangesPage, session);
    if (read === null) return null;
    changes.push(...read.changes);
    if (read.size < PAGE_SIZE) return readRequests(labels, changes);
  }
}
