import { describe, expect, it } from "vitest";
import { EngineRunner } from "../../src/runner/runner.js";
import { PaperMexcClient } from "../../src/mexc/paper.js";
import { DEFAULT_CONFIG } from "@mexc-trader/shared";
import { StubRepo, asRepo, silentLogger, flush } from "./harness.js";

describe("integration — circuit breakers refuse START_TRADE", () => {
  it("MAX_CONSECUTIVE_LOSSES blocks pre-sizing with reason", async () => {
    const mexc = PaperMexcClient.create({ equity: "1000", markPrice: "100" });
    const repo = new StubRepo();
    const runner = new EngineRunner({
      mexc,
      stream: mexc.stream,
      repo: asRepo(repo),
      log: silentLogger(),
      config: repo.config,
    });
    runner.setState(
      { kind: "IDLE" },
      {
        consecutive_losses: 4,
        peak_equity_usdt: "1000",
        day_start_equity_usdt: "1000",
        last_balance_usdt: "1000",
      },
    );
    const ack = await runner.dispatch({ type: "START_TRADE", side: "LONG" });
    expect(ack.accepted).toBe(false);
    expect(ack.reason).toBe("MAX_CONSECUTIVE_LOSSES");
  });

  it("TARGET_REACHED blocks new trades when balance ≥ target", async () => {
    const mexc = PaperMexcClient.create({ equity: "45000", markPrice: "100" });
    const repo = new StubRepo();
    const runner = new EngineRunner({
      mexc,
      stream: mexc.stream,
      repo: asRepo(repo),
      log: silentLogger(),
      config: repo.config,
    });
    runner.setState(
      { kind: "IDLE" },
      {
        peak_equity_usdt: "45000",
        day_start_equity_usdt: "45000",
        last_balance_usdt: "45000",
      },
    );
    const ack = await runner.dispatch({ type: "START_TRADE", side: "LONG" });
    expect(ack.accepted).toBe(false);
    expect(ack.reason).toBe("TARGET_REACHED");
  });

  it("DRAWDOWN_FROM_PEAK ≥ 25% blocks new trades", async () => {
    const mexc = PaperMexcClient.create({ equity: "750", markPrice: "100" });
    const repo = new StubRepo();
    const runner = new EngineRunner({
      mexc,
      stream: mexc.stream,
      repo: asRepo(repo),
      log: silentLogger(),
      config: repo.config,
    });
    runner.setState(
      { kind: "IDLE" },
      {
        peak_equity_usdt: "1000",
        day_start_equity_usdt: "1000",
        last_balance_usdt: "750",
      },
    );
    const ack = await runner.dispatch({ type: "START_TRADE", side: "LONG" });
    expect(ack.accepted).toBe(false);
    expect(ack.reason).toBe("DRAWDOWN_FROM_PEAK");
  });
});
