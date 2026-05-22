import { describe, expect, it } from "vitest";
import { EngineRunner } from "../../src/runner/runner.js";
import { PaperMexcClient } from "../../src/mexc/paper.js";
import { DEFAULT_CONFIG } from "@mexc-trader/shared";
import { StubRepo, asRepo, silentLogger, flush } from "./harness.js";

describe("integration — happy loop (TP close)", () => {
  it("drives IDLE→SIZING→ENTERING→ARMING→IN_POSITION→TP close→COOLDOWN→IDLE and populates the trade row", async () => {
    const mexc = PaperMexcClient.create({ equity: "1000", markPrice: "100" });
    const repo = new StubRepo();
    repo.config = {
      ...DEFAULT_CONFIG,
      cooldown_seconds: 0, // make COOLDOWN→IDLE immediate for the test
    };

    const runner = new EngineRunner({
      mexc,
      stream: mexc.stream,
      repo: asRepo(repo),
      log: silentLogger(),
      config: repo.config,
    });

    // Pre-position: equity 1000 with no position → peak should populate from refresh
    const ack = await runner.dispatch({ type: "START_TRADE", side: "LONG" });
    expect(ack.accepted).toBe(true);

    await flush(60); // let entry+arm complete

    // After ARMED, runner is IN_POSITION
    expect(runner.getState().kind).toBe("IN_POSITION");
    const trade = repo.trades[0]!;
    expect(trade.actual_entry_price).toBe("100");
    expect(Number(trade.tp_trigger_price)).toBeCloseTo(100.9, 1); // 8% + 2*0.05%*10 fee widening
    expect(Number(trade.sl_trigger_price)).toBeCloseTo(99.7, 1);
    expect(trade.entry_order_id).toBeTruthy();
    expect(trade.sl_order_id).toBeTruthy();
    expect(trade.tp_order_id).toBeTruthy();

    // Simulate TP trigger
    mexc.simulateTriggerHit("TP");
    await flush(60);

    const state = runner.getState();
    // After TP fill: COOLDOWN was scheduled with 0 sec → may have already moved to IDLE
    expect(["COOLDOWN", "IDLE"]).toContain(state.kind);

    const finalTrade = repo.trades[0]!;
    expect(finalTrade.exit_reason).toBe("TP");
    expect(finalTrade.closed_at).toBeTruthy();
    expect(Number(finalTrade.net_pnl_usdt)).toBeGreaterThan(0);
    expect(finalTrade.balance_after_usdt).toBeTruthy();

    // Counters: one trade today, no consecutive losses
    const c = runner.getCounters();
    expect(c.trades_today).toBe(1);
    expect(c.consecutive_losses).toBe(0);
  });
});
