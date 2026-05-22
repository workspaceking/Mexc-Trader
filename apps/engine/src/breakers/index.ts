import { Decimal } from "decimal.js";
import type { Config, HaltReason } from "@mexc-trader/shared";

export interface BreakerSnapshot {
  consecutive_losses: number;
  trades_today: number;
  realized_pnl_today_usdt: string;
  day_start_equity_usdt: string;
  current_equity_usdt: string;
  peak_equity_usdt: string;
  cooldown_until_ms: number | null;
  now_ms: number;
  clock_drift_ms: number;
  feed_lost: boolean;
  monitor_drift: boolean;
}

export type BreakerCheckPoint = "PRE_SIZING" | "ON_CLOSE" | "ON_TICK";

export interface BreakerResult {
  reason: HaltReason | null;
  blocking_cooldown: boolean;
  evaluated: Record<string, { value: number; limit: number; tripped: boolean }>;
}

export const MAX_CLOCK_DRIFT_MS = 1000;

export function evaluateBreakers(
  snapshot: BreakerSnapshot,
  config: Config,
  point: BreakerCheckPoint,
): BreakerResult {
  const evaluated: BreakerResult["evaluated"] = {};

  const consecutiveLossesTripped = snapshot.consecutive_losses >= config.max_consecutive_losses;
  evaluated.consecutive_losses = {
    value: snapshot.consecutive_losses,
    limit: config.max_consecutive_losses,
    tripped: consecutiveLossesTripped,
  };

  const dayStart = new Decimal(snapshot.day_start_equity_usdt);
  const realizedToday = new Decimal(snapshot.realized_pnl_today_usdt);
  const dailyLossPct = dayStart.gt(0) ? realizedToday.neg().div(dayStart).toNumber() : 0;
  const dailyLossTripped = dailyLossPct >= config.daily_loss_cap_pct;
  evaluated.daily_loss_pct = {
    value: dailyLossPct,
    limit: config.daily_loss_cap_pct,
    tripped: dailyLossTripped,
  };

  const tradesTodayTripped = snapshot.trades_today >= config.max_trades_per_day;
  evaluated.trades_today = {
    value: snapshot.trades_today,
    limit: config.max_trades_per_day,
    tripped: tradesTodayTripped,
  };

  const peak = new Decimal(snapshot.peak_equity_usdt);
  const current = new Decimal(snapshot.current_equity_usdt);
  const drawdownPct = peak.gt(0) ? peak.minus(current).div(peak).toNumber() : 0;
  const drawdownTripped = drawdownPct >= config.drawdown_halt_pct;
  evaluated.drawdown_from_peak_pct = {
    value: drawdownPct,
    limit: config.drawdown_halt_pct,
    tripped: drawdownTripped,
  };

  const targetTripped = current.gte(config.target_balance_usdt);
  evaluated.target_reached = {
    value: current.toNumber(),
    limit: config.target_balance_usdt,
    tripped: targetTripped,
  };

  const cooldownActive =
    snapshot.cooldown_until_ms !== null && snapshot.cooldown_until_ms > snapshot.now_ms;
  evaluated.cooldown_active = {
    value: snapshot.cooldown_until_ms ?? 0,
    limit: snapshot.now_ms,
    tripped: cooldownActive,
  };

  const clockDriftTripped = Math.abs(snapshot.clock_drift_ms) > MAX_CLOCK_DRIFT_MS;
  evaluated.clock_drift_ms = {
    value: snapshot.clock_drift_ms,
    limit: MAX_CLOCK_DRIFT_MS,
    tripped: clockDriftTripped,
  };

  // Resolution: most severe first
  if (targetTripped) {
    return ok(evaluated, "TARGET_REACHED", false);
  }
  if (drawdownTripped) return ok(evaluated, "DRAWDOWN_FROM_PEAK", false);
  if (dailyLossTripped) return ok(evaluated, "DAILY_LOSS_CAP", false);
  if (consecutiveLossesTripped) return ok(evaluated, "MAX_CONSECUTIVE_LOSSES", false);
  if (tradesTodayTripped && point === "PRE_SIZING") return ok(evaluated, "MAX_TRADES_PER_DAY", false);
  if (clockDriftTripped && point !== "ON_TICK") return ok(evaluated, "CLOCK_DRIFT", false);
  if (point === "PRE_SIZING" && cooldownActive) {
    return { reason: null, blocking_cooldown: true, evaluated };
  }
  if (point === "ON_TICK" && snapshot.monitor_drift) {
    return ok(evaluated, "MONITOR_DRIFT", false);
  }
  return { reason: null, blocking_cooldown: false, evaluated };
}

function ok(
  evaluated: BreakerResult["evaluated"],
  reason: HaltReason,
  blocking_cooldown: boolean,
): BreakerResult {
  return { reason, blocking_cooldown, evaluated };
}
