import { describe, expect, it } from "vitest";
import { EngineRunner } from "../../src/runner/runner.js";
import { PaperMexcClient } from "../../src/mexc/paper.js";
import { DEFAULT_CONFIG } from "@mexc-trader/shared";
import { StubRepo, asRepo, silentLogger, flush } from "./harness.js";

describe("integration — SL placement fails after entry → force-close + HALTED", () => {
  it("the stop loss is sacred: SL placement failure → market-close + HALT", async () => {
    const mexc = PaperMexcClient.create({ equity: "1000", markPrice: "100" });
    const repo = new StubRepo();
    repo.config = { ...DEFAULT_CONFIG, cooldown_seconds: 0 };

    const runner = new EngineRunner({
      mexc,
      stream: mexc.stream,
      repo: asRepo(repo),
      log: silentLogger(),
      config: repo.config,
    });

    // Configure the paper client to refuse the next SL placement
    mexc.failNextTriggerPlacement("SL");

    const ack = await runner.dispatch({ type: "START_TRADE", side: "LONG" });
    expect(ack.accepted).toBe(true);

    await flush(80);

    const state = runner.getState();
    expect(state.kind).toBe("HALTED");
    expect((state as { reason: string }).reason).toBe("ARMING_FAIL");

    const trade = repo.trades[0]!;
    expect(trade.exit_reason).toBe("FORCE_CLOSE_ARMING_FAIL");
    expect(trade.closed_at).toBeTruthy();

    // No orphan TP order should remain
    const openOrders = await mexc.listOpenOrders("BTC_USDT");
    expect(openOrders.length).toBe(0);

    // Position is flat
    const pos = await mexc.getPosition("BTC_USDT");
    expect(pos).toBeNull();
  });
});
