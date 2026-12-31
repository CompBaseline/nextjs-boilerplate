import "server-only";

import type { z } from "zod";

import { createAppError, findAppError } from "@/errors/app-error";
import { ErrorKind, type ErrorKind as ErrorKindType } from "@/errors/error-kind";
import type {
  InquiryHistory,
  InquiryId,
  InquiryListPage,
  InquiryMessage,
} from "@/model/inquiry/inquiry";
import { toInquiryId } from "@/model/inquiry/inquiry";
import type { ScreenViewer } from "@/model/viewer";

import {
  GetInquiriesDetailMessagesResponse,
  GetInquiriesMeMessagesResponse,
  GetInquiriesResponse,
  PostInquiriesDetailMessagesResponse,
  PostInquiriesMeMessagesResponse,
} from "../../gen/api/endpoints.zod";
import { getInquiriesMeMessagesQueryFirstMax } from "../../gen/api/limits";
import type { InquiryMessagePostRequest } from "../../gen/api/model";
import { type AttemptObserver, IDEMPOTENCY_KEY_HEADER } from "../http/request";
import { getUserScopedClient, getViewerWriteClient } from "../http/user-scoped-client";

const MY_MESSAGES_PATH = "/v1/inquiries/me/messages";

const INQUIRIES_PATH = "/v1/inquiries";

/** 画面を開いたときと、以前の分を 1 度に読む件数。 */
const READING_COUNT = 50;

/** 以前の分だけの失敗として扱わず、取得の全体を止める分類。 */
const REFUSED_KINDS: ReadonlySet<ErrorKindType | undefined> = new Set([
  ErrorKind.UNAUTHENTICATED,
  ErrorKind.PERMISSION_DENIED,
  ErrorKind.NOT_FOUND,
]);

type WireHistory = z.infer<typeof GetInquiriesMeMessagesResponse>;
type WireMessage = WireHistory["messages"][number];
type WireList = z.infer<typeof GetInquiriesResponse>;

/**
 * 契約のメッセージを表示用の型へ写す。所属する問い合わせは履歴の側が持つため落とす。
 *
 * @param wire - 契約のメッセージ
 * @returns 表示用のメッセージ
 */
function toMessage(wire: WireMessage): InquiryMessage {
  return {
    id: wire.id,
    authorKind: wire.authorKind,
    body: wire.body,
    sequence: wire.sequence,
    createdAt: new Date(wire.createdAt),
  };
}

/** 履歴を 1 ページ読む検索条件。 */
type HistoryQuery = { readonly first: string; readonly afterSequence?: string };

/** 履歴を 1 ページ読む関数。 */
type ReadHistoryPage = (searchParams: HistoryQuery) => Promise<WireHistory>;

/**
 * 決めた範囲の履歴を、終わりの位置に届くまで読む。
 *
 * @param readPage - 1 ページ読む関数
 * @param from - 読み始めの位置
 * @param to - 終わりの位置。読んでいる間に増えた分は含めない
 * @returns 位置の昇順に並んだメッセージ
 * @throws {AppError} 続きを読んでも位置が進まないとき
 */
async function readRange(
  readPage: ReadHistoryPage,
  from: number,
  to: number,
): Promise<readonly InquiryMessage[]> {
  const page = await readPage({
    first: String(Math.min(to - from + 1, getInquiriesMeMessagesQueryFirstMax)),
    afterSequence: String(from - 1),
  });
  const messages = page.messages.map(toMessage);
  const last = messages.at(-1)?.sequence ?? 0;

  if (last < from) {
    throw createAppError(ErrorKind.INTERNAL, {
      cause: new Error(`履歴の続きが進みません: ${from} / ${to}`),
    });
  }

  return last < to ? [...messages, ...(await readRange(readPage, last + 1, to))] : messages;
}

/**
 * 以前の分を、位置の手前から 1 回分読む。
 *
 * @param readPage - 1 ページ読む関数
 * @param before - この位置より前を読む
 * @returns 位置の昇順に並んだメッセージ
 * @throws {AppError} 続きを読んでも位置が進まないとき
 */
async function readEarlier(
  readPage: ReadHistoryPage,
  before: number,
): Promise<readonly InquiryMessage[]> {
  return readRange(readPage, Math.max(1, before - READING_COUNT), before - 1);
}

/**
 * 履歴のうち、最新の分を読む。読み始めの位置があれば、そこからの分も読む。
 *
 * @remarks
 * 契約に末尾から読む指定が無いため、先頭のページが返す現在位置から範囲を決めて読み直します。
 * 計算で決められるのは、問い合わせの中の位置に欠番が無いことを契約が約束しているためです。購読の
 * 封筒の位置には、この約束がありません。
 *
 * 範囲の終わりは 1 回目の位置に固定します。後の応答の位置を使うと、2 回の間に増えた分が、画面にも
 * 購読にも入りません。
 *
 * @param readPage - 1 ページ読む関数
 * @param from - 読み始めの位置。最新の分だけを読むなら undefined
 * @returns 最新の分までを持つ履歴。以前の分だけを読めなければ、最新の分だけを持つ
 * @throws {AppError} 最新の分を読めないか、取得を断られたとき
 */
async function readLatest(
  readPage: ReadHistoryPage,
  from: number | undefined,
): Promise<InquiryHistory> {
  const opening = await readPage({ first: String(READING_COUNT) });
  const openingMessages = opening.messages.map(toMessage);
  const { streamCursor } = opening;
  const isWhole = (opening.nextAfterSequence ?? null) === null;
  const latestFrom = isWhole ? 1 : Math.max(1, streamCursor - READING_COUNT + 1);
  const latest = isWhole ? openingMessages : await readRange(readPage, latestFrom, streamCursor);
  const earlier =
    from === undefined || from >= latestFrom
      ? []
      : await readRange(readPage, from, latestFrom - 1).catch((error: unknown) => {
          if (REFUSED_KINDS.has(findAppError(error)?.kind)) {
            throw error;
          }

          return null;
        });

  return {
    inquiryId:
      opening.inquiryId === undefined || opening.inquiryId === null
        ? null
        : toInquiryId(opening.inquiryId),
    messages: [...(earlier ?? []), ...latest],
    startedAt: openingMessages.at(0)?.createdAt ?? null,
    streamCursor,
    isEarlierUnread: earlier === null,
  };
}

/**
 * 契約の一覧応答を表示用の 1 ページへ写す。
 *
 * @param wire - 契約の一覧応答
 * @returns 表示用の 1 ページ
 */
function toListPage(wire: WireList): InquiryListPage {
  return {
    items: wire.items.map((item) => ({
      id: toInquiryId(item.id),
      userId: item.userId,
      createdAt: new Date(item.createdAt),
      updatedAt: new Date(item.updatedAt),
    })),
    nextCursor: wire.nextCursor ?? null,
  };
}

/**
 * 自分の問い合わせの履歴を 1 ページ読む。
 *
 * @param searchParams - 読む位置と件数
 * @returns 契約の履歴応答
 */
function readMyPage(searchParams: HistoryQuery): Promise<WireHistory> {
  return getUserScopedClient().request({
    path: MY_MESSAGES_PATH,
    searchParams,
    schema: GetInquiriesMeMessagesResponse,
  });
}

/**
 * 任意の問い合わせの履歴を 1 ページ読む関数を作る。
 *
 * @param inquiryId - 対象の問い合わせ
 * @returns 1 ページ読む関数
 */
function detailPageReader(inquiryId: InquiryId): ReadHistoryPage {
  return (searchParams) =>
    getUserScopedClient().request({
      path: `${INQUIRIES_PATH}/${encodeURIComponent(inquiryId)}/messages`,
      searchParams,
      schema: GetInquiriesDetailMessagesResponse,
    });
}

/**
 * 自分の問い合わせの履歴のうち、最新の分までを取得する。
 *
 * @param from - 読み始めの位置。最新の分だけを読むなら省略する
 * @returns 最新の分までを持つ履歴
 */
export async function getMyInquiryHistory(from?: number): Promise<InquiryHistory> {
  return readLatest(readMyPage, from);
}

/**
 * 自分の問い合わせの、以前の分を取得する。
 *
 * @param before - この位置より前を取得する
 * @returns 位置の昇順に並んだメッセージ
 */
export async function getMyEarlierMessages(before: number): Promise<readonly InquiryMessage[]> {
  return readEarlier(readMyPage, before);
}

/**
 * 自分の問い合わせへ 1 通追加する。
 *
 * @param viewer - 画面を開いた人
 * @param body - メッセージの本文
 * @param idempotencyKey - 再送を初回の結果へ畳むための鍵
 * @param onAttempt - 試行ごとに、分かったことを受け取る関数
 * @returns 追加されたメッセージ。位置と識別子が確定しているため、楽観追加した行を置き換えられる
 */
export async function postMyInquiryMessage(
  viewer: ScreenViewer,
  body: string,
  idempotencyKey: string,
  onAttempt: AttemptObserver,
): Promise<InquiryMessage> {
  const wire = await getViewerWriteClient().request({
    path: MY_MESSAGES_PATH,
    method: "POST",
    viewer,
    headers: { [IDEMPOTENCY_KEY_HEADER]: idempotencyKey },
    body: { body } satisfies InquiryMessagePostRequest,
    idempotent: true,
    onAttempt,
    schema: PostInquiriesMeMessagesResponse,
  });

  return toMessage(wire.message);
}

/**
 * 問い合わせの一覧を 1 ページ取得する（運営）。
 *
 * @param after - 前のページが返した cursor。先頭なら省略
 * @returns 問い合わせ一覧の 1 ページ
 */
export async function listInquiries(after?: string): Promise<InquiryListPage> {
  return toListPage(
    await getUserScopedClient().request({
      path: INQUIRIES_PATH,
      searchParams: after === undefined ? undefined : { after },
      schema: GetInquiriesResponse,
    }),
  );
}

/**
 * 任意の問い合わせの履歴のうち、最新の分までを取得する（運営）。形も開始位置の使い方も自分の履歴と同じ。
 *
 * @param inquiryId - 対象の問い合わせ
 * @param from - 読み始めの位置。最新の分だけを読むなら省略する
 * @returns 最新の分までを持つ履歴
 */
export async function getInquiryHistory(
  inquiryId: InquiryId,
  from?: number,
): Promise<InquiryHistory> {
  return readLatest(detailPageReader(inquiryId), from);
}

/**
 * 任意の問い合わせの、以前の分を取得する（運営）。
 *
 * @param inquiryId - 対象の問い合わせ
 * @param before - この位置より前を取得する
 * @returns 位置の昇順に並んだメッセージ
 */
export async function getEarlierMessages(
  inquiryId: InquiryId,
  before: number,
): Promise<readonly InquiryMessage[]> {
  return readEarlier(detailPageReader(inquiryId), before);
}

/**
 * 問い合わせへ回答を 1 通追加する（運営）。送り手は運営として記録される。
 *
 * @param viewer - 画面を開いた人
 * @param inquiryId - 対象の問い合わせ
 * @param body - 回答の本文
 * @param idempotencyKey - 再送を初回の結果へ畳むための鍵
 * @param onAttempt - 試行ごとに、分かったことを受け取る関数
 * @returns 追加された回答
 */
export async function postInquiryReply(
  viewer: ScreenViewer,
  inquiryId: InquiryId,
  body: string,
  idempotencyKey: string,
  onAttempt: AttemptObserver,
): Promise<InquiryMessage> {
  const wire = await getViewerWriteClient().request({
    path: `${INQUIRIES_PATH}/${encodeURIComponent(inquiryId)}/messages`,
    method: "POST",
    viewer,
    headers: { [IDEMPOTENCY_KEY_HEADER]: idempotencyKey },
    body: { body } satisfies InquiryMessagePostRequest,
    idempotent: true,
    onAttempt,
    schema: PostInquiriesDetailMessagesResponse,
  });

  return toMessage(wire.message);
}
