import type { FastifyInstance } from "fastify";
import {
  PatchConfigRequestSchema,
  ResetHaltRequestSchema,
  StartTradeRequestSchema,
} from "@mexc-trader/shared";
import type { EngineRunner } from "../runner/runner.js";
import type { Repo } from "../persistence/repo.js";
import type { Logger } from "../util/logger.js";
import { evaluateBreakers } from "../breakers/index.js";

export interface RoutesDeps {
  runner: EngineRunner;
  repo: Repo;
  log: Logger;
  getConfig: () => Awaited<ReturnType<Repo["loadConfig"]>>;
  setConfig: (cfg: Awaited<ReturnType<Repo["loadConfig"]>>) => void;
  getDriftMs: () => number;
  isWsConnected: () => boolean;
}

export async function registerRoutes(app: FastifyInstance, deps: RoutesDeps): Promise<void> {
  app.get("/api/v1/state", async () => buildStateResponse(deps));

  app.get("/api/v1/config", async () => deps.getConfig());

  app.patch("/api/v1/config", async (req, reply) => {
    const parsed = PatchConfigRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.message });
    }
    const fsm = deps.runner.getState();
    if (fsm.kind !== "IDLE" && fsm.kind !== "HALTED") {
      return reply.code(409).send({ error: "CONFIG_EDIT_REQUIRES_IDLE_OR_HALTED", state: fsm.kind });
    }
    const updated = await deps.repo.updateConfig(parsed.data);
    deps.setConfig(updated);
    return updated;
  });

  app.post("/api/v1/trade/start", async (req, reply) => {
    const parsed = StartTradeRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.message });
    }
    const r = await deps.runner.dispatch({ type: "START_TRADE", side: parsed.data.side });
    if (!r.accepted) {
      return reply.code(409).send({ error: r.reason });
    }
    return { accepted: true };
  });

  app.post("/api/v1/kill", async () => {
    await deps.runner.dispatch({ type: "KILL" });
    return { accepted: true };
  });

  app.post("/api/v1/halt/reset", async (req, reply) => {
    const parsed = ResetHaltRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.message });
    }
    const fsm = deps.runner.getState();
    if (fsm.kind !== "HALTED") {
      return reply.code(409).send({ error: "NOT_HALTED" });
    }
    if (parsed.data.reason_typed !== fsm.reason) {
      return reply.code(400).send({ error: "REASON_MISMATCH", expected: fsm.reason });
    }
    await deps.runner.dispatch({ type: "RESET_HALT" });
    return { state: "IDLE" };
  });

  app.get<{ Querystring: { limit?: string; before?: string } }>(
    "/api/v1/trades",
    async (req) => {
      const limit = Math.min(Number(req.query.limit ?? 50), 500);
      const items = await deps.repo.listTrades(limit, req.query.before ?? null);
      return { items };
    },
  );

  app.get<{ Params: { id: string } }>("/api/v1/trades/:id", async (req, reply) => {
    const trade = await deps.repo.getTrade(req.params.id);
    if (!trade) return reply.code(404).send();
    return trade;
  });

  app.get<{ Querystring: { limit?: string; kind?: string } }>(
    "/api/v1/events",
    async (req) => {
      const limit = Math.min(Number(req.query.limit ?? 200), 1000);
      const items = await deps.repo.listEvents(
        limit,
        // @ts-expect-error narrow via DB enum at query time
        req.query.kind,
      );
      return { items };
    },
  );

  app.get("/api/v1/balance/series", async () => {
    const points = await deps.repo.listBalanceSnapshots(1000);
    return { points };
  });

  app.get("/api/v1/health", async () => ({
    ok: true,
    drift_ms: deps.getDriftMs(),
    ws_connected: deps.isWsConnected(),
    last_tick_ms: deps.runner.getLastTickMs(),
    paper_mode: deps.getConfig().paper_mode,
  }));

  app.get("/api/v1/breaker_status", async () => buildBreakerResponse(deps));
}

export async function buildStateResponse(deps: RoutesDeps) {
  const fsm = deps.runner.getState();
  const c = deps.runner.getCounters();
  return {
    state: fsm,
    halted_reason: fsm.kind === "HALTED" ? fsm.reason : null,
    active_trade_id: "tradeId" in fsm ? fsm.tradeId : null,
    consecutive_losses: c.consecutive_losses,
    trades_today: c.trades_today,
    realized_pnl_today_usdt: c.realized_pnl_today_usdt,
    trading_day: c.trading_day,
    cooldown_until: c.cooldown_until_ms ? new Date(c.cooldown_until_ms).toISOString() : null,
    peak_equity_usdt: c.peak_equity_usdt,
    equity_usdt: c.last_balance_usdt,
    available_usdt: c.last_available_usdt,
    unrealized_pnl_usdt: c.last_unrealized_usdt,
  };
}

export async function buildBreakerResponse(deps: RoutesDeps) {
  const snap = await deps.runner.snapshotForBreakers();
  const r = evaluateBreakers(snap, deps.getConfig(), "PRE_SIZING");
  return { evaluated: r.evaluated, blocking_cooldown: r.blocking_cooldown };
}
