import { z } from "zod";

export const ConfigSchema = z.object({
  tp_pct_of_margin: z.number().positive().max(1),
  sl_pct_of_margin: z.number().positive().max(1),
  leverage: z.number().int().min(1).max(125),
  margin_fraction: z.number().positive().max(1),
  target_balance_usdt: z.number().positive(),
  max_consecutive_losses: z.number().int().min(1),
  daily_loss_cap_pct: z.number().positive().max(1),
  max_trades_per_day: z.number().int().min(1),
  drawdown_halt_pct: z.number().positive().max(1),
  cooldown_seconds: z.number().int().min(0),
  taker_fee_rate: z.number().min(0).max(0.01),
  symbol: z.string().min(1),
  paper_mode: z.boolean(),
});

export type Config = z.infer<typeof ConfigSchema>;

export const DEFAULT_CONFIG: Config = {
  tp_pct_of_margin: 0.08,
  sl_pct_of_margin: 0.03,
  leverage: 10,
  margin_fraction: 1.0,
  target_balance_usdt: 45000,
  max_consecutive_losses: 4,
  daily_loss_cap_pct: 0.1,
  max_trades_per_day: 10,
  drawdown_halt_pct: 0.25,
  cooldown_seconds: 60,
  taker_fee_rate: 0.0005,
  symbol: "BTC_USDT",
  paper_mode: false,
};
