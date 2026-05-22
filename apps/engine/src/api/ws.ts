import type { FastifyInstance } from "fastify";
import websocketPlugin from "@fastify/websocket";
import type { EngineRunner } from "../runner/runner.js";
import type { WsServerMessage } from "@mexc-trader/shared";
import { buildBreakerResponse, buildStateResponse, type RoutesDeps } from "./routes.js";

export async function registerWs(app: FastifyInstance, deps: RoutesDeps): Promise<void> {
  await app.register(websocketPlugin);
  const sockets = new Set<{ send: (data: string) => void; close: () => void }>();

  function broadcast(msg: WsServerMessage): void {
    const data = JSON.stringify(msg);
    for (const s of sockets) {
      try {
        s.send(data);
      } catch {
        /* ignore */
      }
    }
  }

  deps.runner.on("state", async () => {
    const payload = (await buildStateResponse(deps)) as any;
    broadcast({ type: "state", payload });
    const breakers = (await buildBreakerResponse(deps)) as any;
    broadcast({ type: "breaker_status", payload: breakers });
  });

  // Stream tick — driven by the runner's stream listener via account snapshots.
  setInterval(async () => {
    try {
      const c = deps.runner.getCounters();
      broadcast({
        type: "tick",
        payload: {
          mark_price: "0",
          unrealized_pnl_usdt: c.last_unrealized_usdt,
          equity_usdt: c.last_balance_usdt,
          available_usdt: c.last_available_usdt,
          pnl_pct_of_margin: "0",
        },
      });
    } catch {
      /* ignore */
    }
  }, 1000).unref();

  app.get("/api/v1/ws", { websocket: true }, (conn) => {
    const handle = {
      send: (d: string) => conn.send(d),
      close: () => conn.close(),
    };
    sockets.add(handle);
    conn.on("close", () => sockets.delete(handle));
  });
}
