import { PassThrough } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import { LogLevel, type LogRecordSink, REDACTED, REDACTED_FIELD_NAMES } from "./logger";
import { createLogger } from "./pino.server";

function readLog(stream: PassThrough): Record<string, unknown> {
  const parsed: unknown = JSON.parse(stream.read().toString());
  if (!isRecord(parsed)) {
    throw new Error("Pino の出力が object ではありません");
  }

  return parsed;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

describe("createLogger", () => {
  it("構造化フィールドと trace 相関情報を JSON ログへ出力する", () => {
    const stream = new PassThrough();
    const logger = createLogger({
      level: LogLevel.DEBUG,
      destination: stream,
      traceContextExtractor: () => ({ traceId: "trace-1", spanId: "span-1" }),
    });

    logger.info("記録を作成しました", { record_id: "record-1" });

    expect(readLog(stream)).toMatchObject({
      msg: "記録を作成しました",
      record_id: "record-1",
      trace_id: "trace-1",
      span_id: "span-1",
    });

    logger.info("付帯する項目はありません");

    expect(readLog(stream)).toMatchObject({
      msg: "付帯する項目はありません",
      trace_id: "trace-1",
      span_id: "span-1",
    });
  });

  it.each([
    { level: LogLevel.DEBUG, written: 20 },
    { level: LogLevel.INFO, written: 30 },
    { level: LogLevel.WARN, written: 40 },
    { level: LogLevel.ERROR, written: 50 },
  ])("$level で書いたログは、Pino の出力にも sink にもその level で出る", ({ level, written }) => {
    const stream = new PassThrough();
    const logRecordSink = vi.fn<LogRecordSink>();
    const logger = createLogger({ level: LogLevel.DEBUG, destination: stream, logRecordSink });

    logger[level]("記録です");

    expect({
      output: readLog(stream)["level"],
      sink: logRecordSink.mock.calls.map(([record]) => record.level),
    }).toEqual({ output: written, sink: [level] });
  });

  it("秘匿フィールドを redact する", () => {
    const stream = new PassThrough();
    const logger = createLogger({ level: LogLevel.INFO, destination: stream });

    logger.warn("認証に失敗しました", { token: "secret-value" });

    expect(readLog(stream)).toMatchObject({ token: "[REDACTED]" });
  });

  it.each(REDACTED_FIELD_NAMES.map((name) => name.charAt(0).toUpperCase() + name.slice(1)))(
    "大文字を含む %s も、Pino の出力と sink の両方で伏せる",
    (name) => {
      const stream = new PassThrough();
      const logRecordSink = vi.fn<LogRecordSink>();
      const logger = createLogger({ level: LogLevel.INFO, destination: stream, logRecordSink });

      logger.info("記録です", { [name]: "伏せる値" });

      expect({
        output: readLog(stream)[name],
        sink: logRecordSink.mock.calls.map(([record]) => record.fields[name]),
      }).toEqual({ output: REDACTED, sink: [REDACTED] });
    },
  );

  it("注入された sink に redact 済みのログレコードを渡す", () => {
    const logRecordSink = vi.fn();
    const logger = createLogger({ level: LogLevel.INFO, logRecordSink });

    logger.info("ログを送信します", { authorization: "Bearer secret" });

    expect(logRecordSink).toHaveBeenCalledWith({
      level: LogLevel.INFO,
      message: "ログを送信します",
      fields: { authorization: "[REDACTED]" },
    });
  });
});
