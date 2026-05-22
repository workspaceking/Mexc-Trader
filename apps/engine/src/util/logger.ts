import { pino, type Logger as PinoLogger } from "pino";

export type Logger = PinoLogger;

export function createLogger(level: string = process.env.LOG_LEVEL ?? "info"): Logger {
  return pino({
    level,
    redact: {
      paths: [
        "MEXC_API_KEY",
        "MEXC_API_SECRET",
        "apiKey",
        "apiSecret",
        "secret",
        "OPERATOR_SHARED_SECRET",
        "x-operator-token",
        "headers.authorization",
        "headers['x-operator-token']",
      ],
      remove: true,
    },
  });
}
