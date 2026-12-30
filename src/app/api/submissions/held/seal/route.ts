import { z } from "zod";

import { sealHeld } from "@/adapters/server/held-submission/held-submission";
import { toCaughtErrorResponse, toErrorResponse } from "@/adapters/server/http/error-response";
import { readJsonBody } from "@/adapters/server/http/json-request";
import { ErrorKind } from "@/errors/error-kind";
import { heldContentSchema } from "@/model/held-submission/held-value";

const MAX_BYTES = 32 * 1024;

const requestSchema = z.strictObject({
  operation: z.string(),
  target: z.uuid().nullable(),
  key: z.uuid(),
  content: heldContentSchema,
  person: z.string().optional(),
});

export async function POST(request: Request): Promise<Response> {
  const read = await readJsonBody(request, MAX_BYTES);
  if (!read.ok) return toErrorResponse(read.kind);

  const asked = requestSchema.safeParse(read.value);
  if (!asked.success) return toErrorResponse(ErrorKind.INVALID_ARGUMENT);

  try {
    const { person, ...submission } = asked.data;
    const result = await sealHeld({ ...submission, person });

    switch (result.kind) {
      case "malformed":
        return toErrorResponse(ErrorKind.INVALID_ARGUMENT);
      case "person-mismatch":
        return new Response(null, { status: 412 });
      case "forbidden":
        return toErrorResponse(ErrorKind.PERMISSION_DENIED);
      case "sealed":
        return Response.json({ key: result.key, value: result.value });
    }
  } catch (error) {
    return toCaughtErrorResponse(error);
  }
}
