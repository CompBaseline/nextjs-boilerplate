import { mockServer } from "../../mocks/node";
import { serveSubmissionBackend } from "./backend";

const [hostname, port] = process.argv.slice(2);

if (hostname === undefined || port === undefined) {
  throw new Error("usage: serve <host> <port>");
}

mockServer.listen({ onUnhandledRequest: "error" });
void serveSubmissionBackend(hostname, Number(port), fetch).then(() => {
  process.stdout.write(`📮 成立を数える受け手を ${hostname}:${port} で立てました。\n`);
});
