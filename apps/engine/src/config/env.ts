import { z } from "zod";

const EnvSchema = z.object({
  NODE_ENV: z.string().default("production"),
  DATABASE_URL: z.string().min(1),
  MEXC_API_KEY: z.string().optional(),
  MEXC_API_SECRET: z.string().optional(),
  MEXC_BASE_URL: z.string().default("https://contract.mexc.com"),
  MEXC_WS_URL: z.string().default("wss://contract.mexc.com/edge"),
  PAPER_MODE: z
    .string()
    .default("false")
    .transform((v) => v === "true"),
  SYMBOL: z.string().default("BTC_USDT"),
  OPERATOR_SHARED_SECRET: z.string().min(16),
  OPERATOR_IP_ALLOWLIST: z.string().default(""),
  ENGINE_API_PORT: z.coerce.number().int().default(4100),
  ENGINE_API_BIND: z.string().default("127.0.0.1"),
  LOG_LEVEL: z.string().default("info"),
  TRADING_DAY_TZ: z.string().default("UTC"),
});

export type Env = z.infer<typeof EnvSchema>;

export function loadEnv(): Env {
  return EnvSchema.parse(process.env);
}
