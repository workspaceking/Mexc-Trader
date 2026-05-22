import Fastify from "fastify";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { createDb } from "@mexc-trader/db";
import { loadEnv } from "./config/env.js";
import { createLogger } from "./util/logger.js";
import { Repo } from "./persistence/repo.js";
import { EngineRunner } from "./runner/runner.js";
import { PaperMexcClient } from "./mexc/paper.js";
import { RealMexcClient } from "./mexc/real.js";
import { reconcile } from "./recovery/reconcile.js";
import { PositionPoller } from "./monitor/poll.js";
import { createAuthHook, loadAuthConfig } from "./api/auth.js";
import { registerRoutes } from "./api/routes.js";
import { registerWs } from "./api/ws.js";
import type { MexcClient, MexcPrivateStream } from "./mexc/client.js";

async function main(): Promise<void> {
  const env = loadEnv();
  const log = createLogger(env.LOG_LEVEL);
  log.info({ paper: env.PAPER_MODE, symbol: env.SYMBOL }, "engine_boot");

  const { db, close: closeDb } = createDb(env.DATABASE_URL);

  // Migrations
  try {
    await migrate(db, { migrationsFolder: new URL("../../packages/db/migrations", import.meta.url).pathname });
  } catch (err) {
    log.warn({ err: String(err) }, "migrate_skipped_or_failed");
  }

  const repo = new Repo(db);
  const cfg = await repo.loadConfig();
  // Honor paper mode override via env
  const paperMode = env.PAPER_MODE || cfg.paper_mode;

  let mexc: MexcClient;
  let stream: MexcPrivateStream | undefined;
  const clock = { driftMs: 0, lastSyncMs: Date.now() };
  if (paperMode) {
    const paper = PaperMexcClient.create({
      equity: "1000",
      contract: { symbol: cfg.symbol },
      markPrice: "100",
    });
    mexc = paper;
    stream = paper.stream;
    await stream.start();
  } else {
    if (!env.MEXC_API_KEY || !env.MEXC_API_SECRET) {
      throw new Error("MEXC_API_KEY and MEXC_API_SECRET are required in non-paper mode");
    }
    mexc = new RealMexcClient(
      env.MEXC_API_KEY,
      env.MEXC_API_SECRET,
      env.MEXC_BASE_URL,
      clock,
      log,
    );
    // sync clock
    try {
      const r = await mexc.serverTime();
      clock.driftMs = r.driftMs;
      clock.lastSyncMs = Date.now();
    } catch (err) {
      log.error({ err: String(err) }, "initial_clock_sync_failed");
    }
    setInterval(async () => {
      try {
        const r = await mexc.serverTime();
        clock.driftMs = r.driftMs;
        clock.lastSyncMs = Date.now();
      } catch (err) {
        log.warn({ err: String(err) }, "clock_resync_failed");
      }
    }, 5 * 60 * 1000).unref();
  }

  let currentConfig = cfg;
  const runner = new EngineRunner({
    mexc,
    stream,
    repo,
    log,
    config: currentConfig,
    getClockDriftMs: () => clock.driftMs,
  });

  // Recovery
  const persisted = await repo.loadEngineState();
  const result = await reconcile({ persisted, config: currentConfig, mexc, repo, log });
  runner.setState(result.state, {
    consecutive_losses: persisted.consecutive_losses,
    trades_today: persisted.trades_today,
    realized_pnl_today_usdt: persisted.realized_pnl_today_usdt,
    trading_day: persisted.trading_day,
    cooldown_until_ms: persisted.cooldown_until_ms,
    peak_equity_usdt: persisted.peak_equity_usdt,
  });
  await repo.saveEngineState({
    state: result.state,
    haltedReason: result.state.kind === "HALTED" ? result.state.reason : null,
  });
  for (const ev of result.events) {
    await repo.insertEvent({ kind: "RECOVERY", message: ev.message });
  }
  log.info({ resumed: result.state.kind }, "recovery_done");

  // Boot balance snapshot
  try {
    const account = await mexc.getAccount();
    await repo.insertBalanceSnapshot({
      equityUsdt: account.equity_usdt,
      availableUsdt: account.available_usdt,
      unrealizedPnlUsdt: account.unrealized_pnl_usdt,
      peakEquityUsdt: persisted.peak_equity_usdt === "0" ? account.equity_usdt : persisted.peak_equity_usdt,
      source: "BOOT",
    });
  } catch (err) {
    log.warn({ err: String(err) }, "boot_balance_snapshot_failed");
  }

  // Position poller
  const poller = new PositionPoller({ mexc, runner, symbol: cfg.symbol, log });
  poller.start();

  // API
  const app = Fastify({ logger: false });
  const auth = loadAuthConfig();
  app.addHook("onRequest", createAuthHook(auth));

  await registerRoutes(app, {
    runner,
    repo,
    log,
    getConfig: () => currentConfig,
    setConfig: (c) => {
      currentConfig = c;
    },
    getDriftMs: () => clock.driftMs,
    isWsConnected: () => stream?.isConnected() ?? false,
  });
  await registerWs(app, {
    runner,
    repo,
    log,
    getConfig: () => currentConfig,
    setConfig: (c) => {
      currentConfig = c;
    },
    getDriftMs: () => clock.driftMs,
    isWsConnected: () => stream?.isConnected() ?? false,
  });

  await app.listen({ port: env.ENGINE_API_PORT, host: env.ENGINE_API_BIND });
  log.info({ port: env.ENGINE_API_PORT, bind: env.ENGINE_API_BIND }, "api_listening");

  // Graceful shutdown
  const shutdown = async (signal: string) => {
    log.info({ signal }, "shutdown_begin");
    poller.stop();
    await stream?.stop().catch(() => {});
    await app.close();
    await closeDb();
    process.exit(0);
  };
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));
}

main().catch((err) => {
  // eslint-disable-next-line no-console
  console.error(err);
  process.exit(1);
});
