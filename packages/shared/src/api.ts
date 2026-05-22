import { z } from "zod";

export const StartTradeRequestSchema = z.object({
  side: z.enum(["LONG", "SHORT"]),
});
export type StartTradeRequest = z.infer<typeof StartTradeRequestSchema>;

export const ResetHaltRequestSchema = z.object({
  confirm: z.literal(true),
  reason_typed: z.string().min(1),
});
export type ResetHaltRequest = z.infer<typeof ResetHaltRequestSchema>;

export const PatchConfigRequestSchema = z
  .object({
    tp_pct_of_margin: z.number().positive().max(1).optional(),
    sl_pct_of_margin: z.number().positive().max(1).optional(),
    leverage: z.number().int().min(1).max(125).optional(),
    margin_fraction: z.number().positive().max(1).optional(),
    target_balance_usdt: z.number().positive().optional(),
    max_consecutive_losses: z.number().int().min(1).optional(),
    daily_loss_cap_pct: z.number().positive().max(1).optional(),
    max_trades_per_day: z.number().int().min(1).optional(),
    drawdown_halt_pct: z.number().positive().max(1).optional(),
    cooldown_seconds: z.number().int().min(0).optional(),
    taker_fee_rate: z.number().min(0).max(0.01).optional(),
    symbol: z.string().min(1).optional(),
    paper_mode: z.boolean().optional(),
  })
  .strict();
export type PatchConfigRequest = z.infer<typeof PatchConfigRequestSchema>;

export interface HealthResponse {
  ok: boolean;
  drift_ms: number;
  ws_connected: boolean;
  last_tick_ms: number | null;
  paper_mode: boolean;
}
