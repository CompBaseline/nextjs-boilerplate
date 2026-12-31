import {
  SCREEN_VIEWER_AS_HEADER,
  SCREEN_VIEWER_ATTEMPT_HEADER,
  SCREEN_VIEWER_HEADER,
  SCREEN_VIEWER_VALID_FOR_HEADER,
  type ViewerAnswer,
  type ViewerQuestion,
  type ViewerReply,
} from "@/model/viewer";

const VIEWER_CHECK_PATH = "/api/submissions/who";

const CHANGED_STATUS = 412;

const ANSWERS: ReadonlyMap<number, ViewerAnswer> = new Map([
  [204, "same"],
  [401, "signed-out"],
  [403, "lapsed"],
  [CHANGED_STATUS, "changed"],
]);

/**
 * 応答を、訊いた結果として読む。
 *
 * @remarks
 * 立場を知らない版のサーバーは、応じた立場を返さず、画面を開いた人でないことだけを 412 で答える。人を比べる
 * 立場なら、その 412 には従う。ほかの答えは、訊いた立場についての答えとして数えない。
 *
 * @param response - 届いた応答
 * @param viewedAs - 訊いた立場
 * @returns 訊いた結果
 */
function answerOf(response: Response, viewedAs: ViewerQuestion["viewedAs"]): ViewerAnswer {
  const answeredAs = response.headers.get(SCREEN_VIEWER_AS_HEADER);

  if (answeredAs === null) {
    const comparesPerson = viewedAs === "person" || viewedAs === "admin";

    return comparesPerson && response.status === CHANGED_STATUS ? "changed" : "failed";
  }

  return answeredAs === viewedAs ? (ANSWERS.get(response.status) ?? "failed") : "failed";
}

/**
 * 応答を、訊いた結果と、それを使える間として読む。
 *
 * @param response - 届いた応答
 * @param viewedAs - 訊いた立場
 * @returns 訊いた結果。使える間が要るのに読めない「同じ人」は `failed`
 */
function replyOf(response: Response, viewedAs: ViewerQuestion["viewedAs"]): ViewerReply {
  const answer = answerOf(response, viewedAs);
  if (answer !== "same") return { answer };
  if (viewedAs === "guest") return { answer }; // sample:line

  const validFor = response.headers.get(SCREEN_VIEWER_VALID_FOR_HEADER);

  return validFor !== null && /^\d+$/.test(validFor)
    ? { answer, validForMs: Number(validFor) }
    : { answer: "failed" };
}

/**
 * 画面を開いた人が、いまも同じ立場でログインしているかを、同一オリジンの BFF に訊く。
 *
 * @remarks
 * 答えが無いことも結果の 1 つなので、投げません。転送された先の応答は、答えとして数えません。
 *
 * @param question - 訊く内容
 * @param signal - 打ち切りの合図
 * @returns 訊いた結果と、それを使える間。通信の失敗と打ち切りは `failed`
 */
export async function checkViewer(
  { viewer, viewedAs, attempt }: ViewerQuestion,
  signal: AbortSignal,
): Promise<ViewerReply> {
  const headers = new Headers({
    [SCREEN_VIEWER_HEADER]: viewer,
    [SCREEN_VIEWER_AS_HEADER]: viewedAs,
  });
  if (attempt !== null) headers.set(SCREEN_VIEWER_ATTEMPT_HEADER, attempt);

  try {
    const response = await fetch(VIEWER_CHECK_PATH, {
      cache: "no-store",
      headers,
      redirect: "error",
      signal,
    });

    return replyOf(response, viewedAs);
  } catch {
    return { answer: "failed" };
  }
}
