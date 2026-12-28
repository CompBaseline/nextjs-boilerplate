import { getResponse } from "msw";

import { absentHandlers } from "../../mocks/absent";
import { handlers } from "../../mocks/handlers";
import { serveSubmissionBackend, type Upstream } from "./backend";

const [hostname, port] = process.argv.slice(2);

if (hostname === undefined || port === undefined) {
  throw new Error("usage: serve <host> <port>");
}

const replies = [...absentHandlers(handlers), ...handlers];

/**
 * 通信せずに、モックの応答を作る。
 *
 * @param url - 要求の URL
 * @param init - 要求の中身
 * @returns モックの応答
 */
const upstream: Upstream = async (url, init) => {
  const reply = await getResponse(replies, new Request(url, init));
  if (reply === undefined) throw new Error(`モックに無い要求です: ${init.method} ${url}`);

  return reply;
};

void serveSubmissionBackend(hostname, Number(port), upstream).then(() => {
  process.stdout.write(`📮 成立を数える受け手を ${hostname}:${port} で立てました。\n`);
});
