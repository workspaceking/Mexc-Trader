import { describe, expect, it } from "vitest";
import { reconcile } from "../../src/recovery/reconcile.js";
import { PaperMexcClient } from "../../src/mexc/paper.js";
import { DEFAULT_CONFIG } from "@mexc-trader/shared";
import { StubRepo, asRepo, silentLogger } from "./harness.js";

describe("integration — recovery routine (spec §7)", () => {
  it("IDLE with unexpected live position → HALTED('UNEXPECTED_POSITION_ON_BOOT')", async () => {
    const mexc = PaperMexcClient.create({ equity: "1000", markPrice: "100" });
    // Force a position into existence
    await mexc.placeMarketOrder({
      symbol: "BTC_USDT",
      side: "LONG",
      qty: "10",
      externalOid: "x1",
    });
    const repo = new StubRepo();
    repo.config = { ...DEFAULT_CONFIG };
    const result = await reconcile({
      persisted: {
        state_kind: "IDLE",
        state_data: { kind: "IDLE" },
        halted_reason: null,
        active_trade_id: null,
        consecutive_losses: 0,
        trades_today: 0,
        realized_pnl_today_usdt: "0",
        trading_day: "2026-05-22",
        cooldown_until_ms: null,
        peak_equity_usdt: "1000",
      },
      config: repo.config,
      mexc,
      repo: asRepo(repo),
      log: silentLogger(),
    });
    expect(result.state.kind).toBe("HALTED");
    expect((result.state as { reason: string }).reason).toBe("UNEXPECTED_POSITION_ON_BOOT");
  });

  it("IN_POSITION with matching live position + both triggers → resumes IN_POSITION", async () => {
    const mexc = PaperMexcClient.create({ equity: "1000", markPrice: "100" });
    await mexc.placeMarketOrder({ symbol: "BTC_USDT", side: "LONG", qty: "10", externalOid: "x1" });
    await mexc.placeTriggerOrder({
      symbol: "BTC_USDT",
      side: "CLOSE_LONG",
      triggerPrice: "100.9",
      triggerType: "TP",
      qty: "10",
      externalOid: "tp1",
      reduceOnly: true,
    });
    await mexc.placeTriggerOrder({
      symbol: "BTC_USDT",
      side: "CLOSE_LONG",
      triggerPrice: "99.7",
      triggerType: "SL",
      qty: "10",
      externalOid: "sl1",
      reduceOnly: true,
    });

    const repo = new StubRepo();
    repo.config = { ...DEFAULT_CONFIG };
    const tradeId = await repo.insertTrade({
      symbol: "BTC_USDT",
      side: "LONG",
      leverage: 10,
      marginUsdt: "1000",
      qty: "10",
      intendedEntryPrice: "100",
      balanceBeforeUsdt: "1000",
      entryExternalOid: "x1",
    });
    await repo.updateTrade(tradeId, {
      actual_entry_price: "100",
      tp_trigger_price: "100.9",
      sl_trigger_price: "99.7",
      sl_order_id: "sl1",
      tp_order_id: "tp1",
      entry_order_id: "paper-mkt-1",
    });

    const result = await reconcile({
      persisted: {
        state_kind: "IN_POSITION",
        state_data: { kind: "IN_POSITION" } as any,
        halted_reason: null,
        active_trade_id: tradeId,
        consecutive_losses: 0,
        trades_today: 0,
        realized_pnl_today_usdt: "0",
        trading_day: "2026-05-22",
        cooldown_until_ms: null,
        peak_equity_usdt: "1000",
      },
      config: repo.config,
      mexc,
      repo: asRepo(repo),
      log: silentLogger(),
    });
    expect(result.state.kind).toBe("IN_POSITION");
  });

  it("IN_POSITION with SL missing → re-places SL", async () => {
    const mexc = PaperMexcClient.create({ equity: "1000", markPrice: "100" });
    await mexc.placeMarketOrder({ symbol: "BTC_USDT", side: "LONG", qty: "10", externalOid: "x1" });
    // No SL present (intentional)

    const repo = new StubRepo();
    repo.config = { ...DEFAULT_CONFIG };
    const tradeId = await repo.insertTrade({
      symbol: "BTC_USDT",
      side: "LONG",
      leverage: 10,
      marginUsdt: "1000",
      qty: "10",
      intendedEntryPrice: "100",
      balanceBeforeUsdt: "1000",
      entryExternalOid: "x1",
    });
    await repo.updateTrade(tradeId, {
      actual_entry_price: "100",
      tp_trigger_price: "100.9",
      sl_trigger_price: "99.7",
      entry_order_id: "paper-mkt-1",
    });

    const result = await reconcile({
      persisted: {
        state_kind: "IN_POSITION",
        state_data: { kind: "IN_POSITION" } as any,
        halted_reason: null,
        active_trade_id: tradeId,
        consecutive_losses: 0,
        trades_today: 0,
        realized_pnl_today_usdt: "0",
        trading_day: "2026-05-22",
        cooldown_until_ms: null,
        peak_equity_usdt: "1000",
      },
      config: repo.config,
      mexc,
      repo: asRepo(repo),
      log: silentLogger(),
    });
    expect(result.state.kind).toBe("IN_POSITION");
    // A new SL should be in the open orders
    const orders = await mexc.listOpenOrders("BTC_USDT");
    expect(orders.some((o) => o.trigger_type === "SL" && o.state === "NEW")).toBe(true);
  });

  it("IN_POSITION but no live position → HALTED('CLOSED_DURING_OUTAGE')", async () => {
    const mexc = PaperMexcClient.create({ equity: "1000", markPrice: "100" });
    const repo = new StubRepo();
    repo.config = { ...DEFAULT_CONFIG };
    const tradeId = await repo.insertTrade({
      symbol: "BTC_USDT",
      side: "LONG",
      leverage: 10,
      marginUsdt: "1000",
      qty: "10",
      intendedEntryPrice: "100",
      balanceBeforeUsdt: "1000",
      entryExternalOid: "x1",
    });
    const result = await reconcile({
      persisted: {
        state_kind: "IN_POSITION",
        state_data: { kind: "IN_POSITION" } as any,
        halted_reason: null,
        active_trade_id: tradeId,
        consecutive_losses: 0,
        trades_today: 0,
        realized_pnl_today_usdt: "0",
        trading_day: "2026-05-22",
        cooldown_until_ms: null,
        peak_equity_usdt: "1000",
      },
      config: repo.config,
      mexc,
      repo: asRepo(repo),
      log: silentLogger(),
    });
    expect(result.state.kind).toBe("HALTED");
    expect((result.state as { reason: string }).reason).toBe("CLOSED_DURING_OUTAGE");
  });
});
