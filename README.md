# MEXC Trading Discipline Dashboard

A self-hosted execution-discipline engine for MEXC Futures. The human picks the symbol and direction; the engine picks the size, sets a fixed take-profit and stop loss, and **mechanically refuses** to let either be moved once a trade is live.

**This is not edge. This is discipline.** If your trade selection has no edge, this app will lose money in a disciplined, orderly way. Read [`apps/dashboard/src/components/OnboardingNote.tsx`](./apps/dashboard/src/components/OnboardingNote.tsx) before placing a trade.

## What's in the box

```
apps/engine        long-running Node worker — FSM, MEXC client, breakers, REST + WS API
apps/dashboard     Next.js 15 read-mostly UI — two buttons (START_TRADE, KILL) plus halt reset
packages/shared    zod schemas, FSM types, WS message union — single source of truth
packages/db        Drizzle Postgres schema + migrations
deploy             PM2 ecosystem, systemd unit, .env.example
scripts            paper-drive verification entry point
```

## Non-negotiables (read the plan for context)

1. **TP and SL are percentages of committed margin, not price moves.** Conversion: `price_move = pct / leverage`, applied to the actual market-order fill price. See `apps/engine/src/sizing/price-conversion.ts`.
2. **The stop loss is sacred.** If SL placement fails after entry, the engine immediately market-closes and lands in `HALTED { reason: 'ARMING_FAIL' }`. There is no UI to move/widen/cancel the SL on a live trade.
3. **Engine is long-running, not serverless.** The state machine and circuit breakers run in a persistent process. The dashboard only displays state and sends two commands.
4. **Recovery is the contract.** On boot the engine reads its persisted state, queries MEXC for live positions/orders, and reconciles. If a live position is found without an SL, it is re-armed or force-closed.

## Running locally (paper mode, no MEXC needed)

```bash
pnpm install
pnpm -r --filter ./packages/* build           # build workspace packages
pnpm --filter @mexc-trader/db generate        # generate migrations (already committed)
pnpm test                                     # 60 unit + integration tests
pnpm tsx scripts/paper-drive.ts               # walk the integration scenarios end-to-end
```

To run the engine + dashboard locally against an empty Postgres:

```bash
# 1. Set env vars
export DATABASE_URL=postgres://localhost:5432/mexc_trader
export OPERATOR_SHARED_SECRET=$(openssl rand -hex 32)
export OPERATOR_IP_ALLOWLIST=127.0.0.1/32
export PAPER_MODE=true
export ENGINE_API_INTERNAL_URL=http://127.0.0.1:4100

# 2. Run migrations
pnpm --filter @mexc-trader/db migrate

# 3. Start the engine (terminal 1)
pnpm dev:engine

# 4. Start the dashboard (terminal 2)
pnpm dev:dashboard

# 5. Open http://localhost:3000/login, paste OPERATOR_SHARED_SECRET, hit Sign in.
```

## Deploying

Single VPS, Ubuntu 24.04. See `deploy/`:

- `ecosystem.config.cjs` — PM2 config for `mexc-engine` + `mexc-dashboard`.
- `mexc-engine.service` — systemd alternative.
- `.env.example` — full env contract. **The MEXC API key must be IP-bound to the VPS, futures read+trade only, never with withdrawal permission.**

The dashboard should only be reachable via a TLS reverse proxy / Cloudflare Tunnel, ideally with a second-layer HTTP-basic prompt or IP allowlist at the proxy.

## Configuration defaults

From `packages/shared/src/config.ts`:

| Setting | Default | Notes |
|---|---|---|
| `tp_pct_of_margin` | 0.08 | take profit as % of committed margin |
| `sl_pct_of_margin` | 0.03 | stop loss as % of committed margin |
| `leverage` | 10 | applied per-trade |
| `margin_fraction` | 1.0 | fraction of available balance committed per trade |
| `target_balance_usdt` | 45000 | halts trading on reach with reason `TARGET_REACHED` |
| `max_consecutive_losses` | 4 | breaker |
| `daily_loss_cap_pct` | 0.10 | breaker, % of day-start equity |
| `max_trades_per_day` | 10 | breaker (pre-sizing) |
| `drawdown_halt_pct` | 0.25 | breaker, drawdown from peak equity |
| `cooldown_seconds` | 60 | between trades |
| `taker_fee_rate` | 0.0005 | used for fee-aware TP widening |

## Verification

The full verification matrix from the plan (`/root/.claude/plans/mexc-trading-discipline-golden-bee.md` section K) is implemented as vitest integration tests under `apps/engine/test/integration/`:

- `happy-path.test.ts` — IDLE→…→IDLE with TP close, full trade row populated.
- `arming-fail.test.ts` — SL placement throws → force-close → HALTED('ARMING_FAIL'), no orphan TP.
- `kill-switch.test.ts` — KILL from IN_POSITION cancels TP+SL, market closes, lands HALTED.
- `recovery.test.ts` — unexpected position on boot, IN_POSITION resume, SL missing → re-place, position closed during outage.
- `breaker-drills.test.ts` — each pre-sizing breaker refuses START_TRADE with the specific reason.

Run all: `pnpm --filter @mexc-trader/engine test`.

## Before going live

1. Run the full test suite (`pnpm test`) — green.
2. Run the paper-drive harness (`pnpm tsx scripts/paper-drive.ts`).
3. Run the engine against MEXC with `PAPER_MODE=false`, `SYMBOL` set, and `target_balance_usdt` set to `current_balance + a few USDT` so `TARGET_REACHED` fires after a single tiny win.
4. Only after that walk-through, ratchet config thresholds to real values.

## What this app is NOT

- Not a signal bot. It does not predict price or generate entries.
- Not an edge. Enforcing discipline removes emotional mistakes, it does not turn a losing strategy into a winning one.
- Not a guarantee. Slippage, fees, exchange downtime, and losing streaks all degrade the smooth compounding model. The dashboard shows real results, never projected ones.
