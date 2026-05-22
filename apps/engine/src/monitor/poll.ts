import type { MexcClient } from "../mexc/client.js";
import type { EngineRunner } from "../runner/runner.js";
import type { Logger } from "../util/logger.js";

export interface PollDeps {
  mexc: MexcClient;
  runner: EngineRunner;
  symbol: string;
  log: Logger;
  intervalMs?: number;
}

/**
 * REST poll safety net (spec §E monitor — hybrid). Runs every 3s when the FSM
 * is in or near a position. Two consecutive inconsistent polls flip
 * monitor_drift, which trips a breaker on the next tick.
 */
export class PositionPoller {
  private timer: NodeJS.Timeout | null = null;
  private inconsistentStreak = 0;
  private stopped = false;

  constructor(private readonly deps: PollDeps) {}

  start(): void {
    this.stopped = false;
    this.scheduleNext();
  }
  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
  }

  private scheduleNext(): void {
    if (this.stopped) return;
    const interval = this.deps.intervalMs ?? 3000;
    this.timer = setTimeout(() => this.tick().finally(() => this.scheduleNext()), interval);
  }

  private async tick(): Promise<void> {
    const fsm = this.deps.runner.getState();
    if (!["ENTERING", "ARMING", "IN_POSITION", "CLOSING"].includes(fsm.kind)) {
      this.inconsistentStreak = 0;
      this.deps.runner.setMonitorDrift(false);
      return;
    }
    try {
      const [pos, orders] = await Promise.all([
        this.deps.mexc.getPosition(this.deps.symbol),
        this.deps.mexc.listOpenOrders(this.deps.symbol),
      ]);
      const fsmExpectsPosition =
        fsm.kind === "ARMING" || fsm.kind === "IN_POSITION";
      if (fsmExpectsPosition && !pos) {
        this.inconsistentStreak += 1;
        if (this.inconsistentStreak >= 2 && fsm.kind === "IN_POSITION") {
          this.deps.log.warn("monitor: position vanished — dispatching EXIT_DETECTED");
          await this.deps.runner.dispatch({
            type: "EXIT_DETECTED",
            reason: "SL",
            exitPrice: "0",
            feesUsdt: "0",
          });
        }
      } else if (fsm.kind === "IN_POSITION" && pos) {
        // verify SL is still present
        const slPresent = orders.some(
          (o) => o.reduce_only && o.trigger_type === "SL" && o.state === "NEW",
        );
        if (!slPresent) {
          this.inconsistentStreak += 1;
          if (this.inconsistentStreak >= 2) {
            this.deps.log.error("monitor: SL missing on live position — tripping breaker");
            this.deps.runner.setMonitorDrift(true);
            await this.deps.runner.dispatch({
              type: "BREAKER_TRIPPED",
              reason: "MONITOR_DRIFT",
            });
          }
        } else {
          this.inconsistentStreak = 0;
          this.deps.runner.setMonitorDrift(false);
        }
      } else {
        this.inconsistentStreak = 0;
        this.deps.runner.setMonitorDrift(false);
      }
      this.deps.runner.setFeedLost(false);
    } catch (err) {
      this.deps.log.warn({ err: String(err) }, "monitor_poll_failed");
      // Don't immediately set feedLost — let the WS layer track that.
    }
  }
}
