import { describe, expect, it } from "vitest";
import { EngineRunner } from "../../src/runner/runner.js";
import { PaperMexcClient } from "../../src/mexc/paper.js";
import { DEFAULT_CONFIG } from "@mexc-trader/shared";
import { StubRepo, asRepo, silentLogger, flush } from "./harness.js";

describe("integration — KILL from IN_POSITION", () => {
  it("cancels TP+SL, market-closes the position, and lands in HALTED(KILL)", async () => {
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

    await runner.dispatch({ type: "START_TRADE", side: "LONG" });
    await flush(60);
    expect(runner.getState().kind).toBe("IN_POSITION");

    await runner.dispatch({ type: "KILL" });
    await flush(60);

    const state = runner.getState();
    expect(state.kind).toBe("HALTED");
    expect((state as { reason: string }).reason).toBe("KILL");

    expect((await mexc.getPosition("BTC_USDT"))).toBeNull();
    expect((await mexc.listOpenOrders("BTC_USDT")).length).toBe(0);
  });

  it("KILL from IDLE → HALTED(KILL) with no position side effects", async () => {
    const mexc = PaperMexcClient.create({ equity: "1000", markPrice: "100" });
    const repo = new StubRepo();
    const runner = new EngineRunner({
      mexc,
      stream: mexc.stream,
      repo: asRepo(repo),
      log: silentLogger(),
      config: repo.config,
    });
    await runner.dispatch({ type: "KILL" });
    await flush(30);
    expect(runner.getState().kind).toBe("HALTED");
  });
});
