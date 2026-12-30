import { z } from "zod";

import { sweepHeld } from "@/adapters/server/held-submission/held-submission";
import { toErrorResponse } from "@/adapters/server/http/error-response";
import { readJsonBody } from "@/adapters/server/http/json-request";
import { ErrorKind } from "@/errors/error-kind";
import { MAX_SWEEP_TIMES } from "@/model/held-submission/held-value";

const MAX_BYTES = 2 * 1024;

const requestSchema = z.strictObject({
  times: z.array(z.int().nonnegative()).max(MAX_SWEEP_TIMES),
});

export async function POST(request: Request): Promise<Response> {
  const read = await readJsonBody(request, MAX_BYTES);
  if (!read.ok) return toErrorResponse(read.kind);

  const asked = requestSchema.safeParse(read.value);
  if (!asked.success) return toErrorResponse(ErrorKind.INVALID_ARGUMENT);

  return Response.json({ removable: sweepHeld(asked.data.times) });
}
