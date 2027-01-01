import "server-only";

import { isAdmin } from "@/model/authz";
import type { HeldSeat } from "@/model/held-submission/held-form";
import { toHeldKey } from "@/model/held-submission/held-key";
import {
  createHeldValue,
  type HeldContent,
  type HeldValue,
} from "@/model/held-submission/held-value";
import { type HeldOperationRule, heldOperationRule } from "@/model/held-submission/operations";

import { findRegistration } from "../api/users"; // sample:line
import { deriveReference } from "../auth/reference";
import { identifyPerson, identifyRegistrant, verifySession } from "../auth/session";
import { isPastLimit, type SealedSubmission, sealSubmission, unsealSubmission } from "./seal";

const TARGET_PURPOSE = "held-submission-target";

/** 画面が頼む送信。`person` は、その画面を開いた人の照合値。 */
type Subject = {
  readonly operation: string;
  readonly target: string | null;
  readonly person: string | undefined;
};

/** 封も答えも作らずに断る理由。 */
type Refusal = { readonly kind: "malformed" } | { readonly kind: "person-mismatch" };

/** 封の頼みへの答え。`key` は、値を置く保存キー。 */
export type SealResult =
  | Refusal
  | { readonly kind: "forbidden" }
  | { readonly kind: "sealed"; readonly key: string; readonly value: HeldValue };

/** 開ける頼みへの答え。`forbidden` は、役割を失ったこと。`withheld` は、ほかの開けない理由を分けない。 */
export type OpenResult =
  | Refusal
  | { readonly kind: "forbidden" }
  | { readonly kind: "withheld" }
  | { readonly kind: "expired" }
  | { readonly kind: "settled" } // sample:line
  | { readonly kind: "opened"; readonly key: string; readonly content: HeldContent };

/**
 * 送信に封をし、画面が預ける値を作る。
 *
 * @param subject - 封をする送信
 * @returns 預ける値と保存キー。封をしなければ、その理由
 * @throws 秘密の設定を読めないとき
 */
export async function sealHeld(
  subject: Subject & { readonly key: string; readonly content: HeldContent },
): Promise<SealResult> {
  const rule = ruleFor(subject);
  if (rule === null) return { kind: "malformed" };

  const person = await senderOf(rule);
  if (person === null || person !== subject.person) return { kind: "person-mismatch" };
  if (!(await hasRole(rule))) return { kind: "forbidden" };

  const { operation, target, key, content } = subject;
  const at = Date.now();

  return {
    kind: "sealed",
    key: await heldKeyFor(person, operation, target),
    value: createHeldValue(
      at,
      await sealSubmission({ operation, target, person, key, content, at }),
    ),
  };
}

/**
 * 預けた送信を、送った本人に開ける。
 *
 * @remarks
 * 返す内容は、検証を通ったものとは限りません。送る側が、いつもと同じ検証と権限の確かめをかけます。
 *
 * @param subject - 開ける頼み。`heldKey` は値を置いていた保存キー
 * @returns 送信のキーと内容。渡せなければ、画面が次に取れる動きの分かる答え
 * @throws 秘密の設定を読めないとき
 */
export async function openHeld(
  subject: Subject & { readonly heldKey: string; readonly seal: string },
): Promise<OpenResult> {
  const rule = ruleFor(subject);
  if (rule === null) return { kind: "malformed" };

  const person = (await senderOf(rule)) ?? (await registeredSenderOf(rule));
  if (person === null || person !== subject.person) return { kind: "person-mismatch" };

  const { operation, target, heldKey, seal } = subject;
  if (heldKey !== (await heldKeyFor(person, operation, target))) return { kind: "withheld" };
  if (!(await hasRole(rule))) return { kind: "forbidden" };

  // sample:begin
  if (rule.sender === "registrant") {
    const registration = await findRegistration();
    if (registration === "ready" || registration === "registered") return { kind: "settled" };
    if (registration === "unauthenticated") return { kind: "person-mismatch" };
  }
  // sample:end

  const submission = await unsealSubmission(seal);
  if (
    submission?.person !== person ||
    submission.operation !== operation ||
    submission.target !== target
  ) {
    return { kind: "withheld" };
  }
  if (isPastLimit(submission.at, Date.now())) return { kind: "expired" };

  return { kind: "opened", key: submission.key, content: submission.content };
}

/**
 * 画面が送信を預ける場所を決める。
 *
 * @param operation - 操作の名前
 * @param target - 対象の識別子。対象の無い操作では null
 * @returns 預ける場所。送れる人を言い切れなければ、どこも指さない
 */
export async function findHeldSeat(
  operation: string,
  target: string | null = null,
): Promise<HeldSeat> {
  const rule = ruleFor({ operation, target });
  const person = rule === null ? null : await senderOf(rule);

  return person === null
    ? { person: "", heldKey: "" }
    : { person, heldKey: await heldKeyFor(person, operation, target) };
}

/**
 * 送信の直前に封を開けた結果。
 *
 * @remarks
 * `mismatched` は、封が開かないか、この送信の物でないこと。`person-mismatch` は、この送信の物だが、封をした人と
 * いまの人が違うこと。
 */
export type CheckedHeld =
  | { readonly kind: "sendable"; readonly content: HeldContent }
  | { readonly kind: "expired" }
  | { readonly kind: "mismatched" }
  | { readonly kind: "person-mismatch" };

/**
 * 封をした送信を、いま送ってよいかを確かめ、送る内容を取り出す。
 *
 * @remarks
 * 受け手へ送る前に呼び、返した内容だけを送ります。封があっても、内容の検証と権限の確かめは送る側がかけます。
 *
 * @param submission - 送ろうとしている操作、対象、送信のキーと、付いてきた封
 * @returns 送ってよければ、封の中の内容
 * @throws 秘密の設定を読めないとき
 */
export async function checkHeld({
  operation,
  target,
  key,
  seal,
}: Pick<SealedSubmission, "operation" | "target"> & {
  readonly key: unknown;
  readonly seal: string;
}): Promise<CheckedHeld> {
  const rule = ruleFor({ operation, target });
  const submission = await unsealSubmission(seal);
  if (
    rule === null ||
    submission?.operation !== operation ||
    submission.target !== target ||
    submission.key !== key
  ) {
    return { kind: "mismatched" };
  }
  if (submission.person !== (await senderOf(rule))) return { kind: "person-mismatch" };

  return isPastLimit(submission.at, Date.now())
    ? { kind: "expired" }
    : { kind: "sendable", content: submission.content };
}

/**
 * 預けた送信を、期限で消してよいかを答える。
 *
 * @remarks
 * 時刻だけで決めます。人も鍵も確かめない理由は `src/app/api/README.md` が持ちます。
 *
 * @param times - 封をした時刻（ミリ秒）の並び
 * @returns 同じ順の、消してよいか
 */
export function sweepHeld(times: readonly number[]): readonly boolean[] {
  const now = Date.now();

  return times.map((at) => isPastLimit(at, now));
}

/**
 * 送信を預ける保存キーを作る。
 *
 * @param person - 人の照合値
 * @param operation - 操作の名前
 * @param target - 対象の識別子。対象の無い操作では null
 * @returns 保存キー。対象は照合値にして入れる
 */
export async function heldKeyFor(
  person: string,
  operation: string,
  target: string | null,
): Promise<string> {
  return toHeldKey({
    person,
    operation,
    target: target === null ? null : await deriveReference(TARGET_PURPOSE, [operation, target]),
  });
}

/**
 * 頼まれた操作と対象の組を確かめ、操作の決まりを引く。
 *
 * @param subject - 頼まれた送信
 * @returns 操作の決まり。組が合わなければ null
 */
function ruleFor({
  operation,
  target,
}: Pick<Subject, "operation" | "target">): HeldOperationRule | null {
  const rule = heldOperationRule(operation);

  return rule !== null && rule.hasTarget === (target !== null) ? rule : null;
}

/**
 * いま送れる人の照合値を読む。
 *
 * @param rule - 操作の決まり
 * @returns 人の照合値。送れる人がいなければ null
 */
async function senderOf(rule: HeldOperationRule): Promise<string | null> {
  const signedIn =
    rule.sender === "registrant" ? await identifyRegistrant() : await identifyPerson();

  return signedIn.kind === "identified" ? signedIn.reference : null;
}

/**
 * 会員登録の送信を、登録を終えた後のログインで尋ねた人の照合値を読む。
 *
 * @param rule - 操作の決まり
 * @returns 人の照合値。会員登録でないか、ログインしていなければ null
 */
async function registeredSenderOf(rule: HeldOperationRule): Promise<string | null> {
  if (rule.sender !== "registrant") return null;
  const signedIn = await identifyPerson();

  return signedIn.kind === "identified" ? signedIn.reference : null;
}

/**
 * いまのログインが、操作に要る役割を持つかを答える。
 *
 * @param rule - 操作の決まり
 * @returns 持つか、役割の要らない操作なら true
 */
async function hasRole(rule: HeldOperationRule): Promise<boolean> {
  return rule.sender !== "admin" || isAdmin(await verifySession());
}
