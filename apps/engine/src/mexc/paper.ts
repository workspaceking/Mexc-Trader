import { Decimal } from "decimal.js";
import type {
  AccountSnapshot,
  CloseSide,
  ContractDetail,
  OrderAck,
  OrderSnapshot,
  PositionSnapshot,
  Side,
  TriggerType,
} from "@mexc-trader/shared";
import type { MexcClient, MexcPrivateStream, MexcStreamEvent } from "./client.js";

interface InternalOrder extends OrderSnapshot {}

interface PaperState {
  equity: Decimal;
  available: Decimal;
  position: PositionSnapshot | null;
  openOrders: Map<string, InternalOrder>;
  allOrders: Map<string, InternalOrder>;
  contracts: Map<string, ContractDetail>;
  driftMs: number;
  markPrice: Decimal;
}

export interface PaperScript {
  fillEntryAt?: string;
  failNextOrderPlacement?: { matchTriggerType?: TriggerType; matchKind?: "MARKET" } | null;
  driftMs?: number;
  takerFeeRate?: number;
}

/**
 * In-memory paper implementation of MexcClient + MexcPrivateStream.
 * The engine sees the same interface; the harness controls fills/failures via
 * the public test hooks at the bottom.
 */
export class PaperMexcAdapter implements MexcPrivateStream {
  private connected = false;
  private subs: ((msg: MexcStreamEvent) => void)[] = [];

  constructor(_state: PaperState) {}

  async start(): Promise<void> {
    this.connected = true;
  }
  async stop(): Promise<void> {
    this.connected = false;
    this.emitMsg({ type: "disconnected" });
  }
  on(_event: "message", cb: (msg: MexcStreamEvent) => void): void {
    this.subs.push(cb);
  }
  isConnected(): boolean {
    return this.connected;
  }
  emitMsg(msg: MexcStreamEvent): void {
    for (const cb of this.subs) cb(msg);
  }
}

export class PaperMexcClient implements MexcClient {
  readonly stream: PaperMexcAdapter;
  private script: PaperScript = {};
  private orderSeq = 0;

  constructor(private readonly state: PaperState) {
    this.stream = new PaperMexcAdapter(state);
  }

  static create(opts?: {
    equity?: string;
    contract?: Partial<ContractDetail> & { symbol: string };
    markPrice?: string;
  }): PaperMexcClient {
    const contract: ContractDetail = {
      symbol: opts?.contract?.symbol ?? "BTC_USDT",
      contract_size: opts?.contract?.contract_size ?? "1",
      tick_size: opts?.contract?.tick_size ?? "0.1",
      qty_step: opts?.contract?.qty_step ?? "0.001",
      min_qty: opts?.contract?.min_qty ?? "0.001",
      max_leverage: opts?.contract?.max_leverage ?? 125,
      taker_fee_rate: opts?.contract?.taker_fee_rate ?? "0.0005",
      maker_fee_rate: opts?.contract?.maker_fee_rate ?? "0.0002",
    };
    const equity = new Decimal(opts?.equity ?? "1000");
    const state: PaperState = {
      equity,
      available: equity,
      position: null,
      openOrders: new Map(),
      allOrders: new Map(),
      contracts: new Map([[contract.symbol, contract]]),
      driftMs: 0,
      markPrice: new Decimal(opts?.markPrice ?? "100"),
    };
    return new PaperMexcClient(state);
  }

  // ---- MexcClient interface ----

  async serverTime(): Promise<{ serverTimeMs: number; driftMs: number }> {
    return { serverTimeMs: Date.now() + this.state.driftMs, driftMs: this.state.driftMs };
  }

  async getAccount(): Promise<AccountSnapshot> {
    return {
      equity_usdt: this.state.equity.toFixed(8),
      available_usdt: this.state.available.toFixed(8),
      unrealized_pnl_usdt: this.computeUnrealized().toFixed(8),
    };
  }

  async getContractDetail(symbol: string): Promise<ContractDetail> {
    const c = this.state.contracts.get(symbol);
    if (!c) throw new Error(`unknown symbol ${symbol}`);
    return c;
  }

  async getTicker(symbol: string): Promise<{ symbol: string; mark_price: string }> {
    return { symbol, mark_price: this.state.markPrice.toFixed() };
  }

  async setLeverage(_args: {
    symbol: string;
    leverage: number;
    openType: "ISOLATED" | "CROSS";
    positionType: 1 | 2;
  }): Promise<void> {}

  async placeMarketOrder(args: {
    symbol: string;
    side: Side;
    qty: string;
    externalOid: string;
  }): Promise<OrderAck> {
    if (this.script.failNextOrderPlacement?.matchKind === "MARKET") {
      this.script.failNextOrderPlacement = null;
      throw new Error("PAPER: forced market placement failure");
    }
    const fillPrice = new Decimal(this.script.fillEntryAt ?? this.state.markPrice.toFixed());
    const order_id = `paper-mkt-${++this.orderSeq}`;
    const contract = this.state.contracts.get(args.symbol)!;
    const fee = fillPrice
      .mul(args.qty)
      .mul(contract.contract_size)
      .mul(this.script.takerFeeRate ?? new Decimal(contract.taker_fee_rate).toNumber());
    const order: OrderSnapshot = {
      order_id,
      external_oid: args.externalOid,
      symbol: args.symbol,
      state: "FILLED",
      side: args.side,
      type: "MARKET",
      reduce_only: false,
      qty: args.qty,
      filled_qty: args.qty,
      avg_fill_price: fillPrice.toFixed(),
      fees_usdt: fee.toFixed(8),
      created_at: Date.now(),
      updated_at: Date.now(),
    };
    this.state.allOrders.set(order_id, order);
    this.state.position = {
      symbol: args.symbol,
      side: args.side,
      qty: args.qty,
      entry_price: fillPrice.toFixed(),
      mark_price: fillPrice.toFixed(),
      leverage: 10,
      margin_usdt: this.state.equity.toFixed(8),
      liq_price: args.side === "LONG" ? fillPrice.mul(0.9).toFixed() : fillPrice.mul(1.1).toFixed(),
      unrealized_pnl_usdt: "0",
    };
    queueMicrotask(() => {
      this.stream.emitMsg({ type: "order", order });
      this.stream.emitMsg({ type: "position", position: this.state.position });
    });
    return { order_id, external_oid: args.externalOid };
  }

  async placeTriggerOrder(args: {
    symbol: string;
    side: CloseSide;
    triggerPrice: string;
    triggerType: TriggerType;
    qty: string;
    externalOid: string;
    reduceOnly: true;
  }): Promise<OrderAck> {
    if (
      this.script.failNextOrderPlacement?.matchTriggerType &&
      this.script.failNextOrderPlacement.matchTriggerType === args.triggerType
    ) {
      this.script.failNextOrderPlacement = null;
      throw new Error(`PAPER: forced ${args.triggerType} placement failure`);
    }
    const order_id = `paper-${args.triggerType.toLowerCase()}-${++this.orderSeq}`;
    const order: OrderSnapshot = {
      order_id,
      external_oid: args.externalOid,
      symbol: args.symbol,
      state: "NEW",
      side: args.side,
      type: "TRIGGER",
      trigger_type: args.triggerType,
      trigger_price: args.triggerPrice,
      reduce_only: true,
      qty: args.qty,
      filled_qty: "0",
      avg_fill_price: null,
      fees_usdt: "0",
      created_at: Date.now(),
      updated_at: Date.now(),
    };
    this.state.openOrders.set(order_id, order);
    this.state.allOrders.set(order_id, order);
    queueMicrotask(() => this.stream.emitMsg({ type: "order", order }));
    return { order_id, external_oid: args.externalOid };
  }

  async getPosition(symbol: string): Promise<PositionSnapshot | null> {
    if (this.state.position?.symbol !== symbol) return null;
    return { ...this.state.position, mark_price: this.state.markPrice.toFixed() };
  }

  async getOrder(orderId: string): Promise<OrderSnapshot> {
    const o = this.state.allOrders.get(orderId);
    if (!o) throw new Error(`unknown order ${orderId}`);
    return o;
  }

  async listOpenOrders(symbol: string): Promise<OrderSnapshot[]> {
    return Array.from(this.state.openOrders.values()).filter((o) => o.symbol === symbol);
  }

  async cancelOrder(args: { symbol: string; orderId: string }): Promise<void> {
    const o = this.state.openOrders.get(args.orderId);
    if (o) {
      o.state = "CANCELED";
      o.updated_at = Date.now();
      this.state.openOrders.delete(args.orderId);
      queueMicrotask(() => this.stream.emitMsg({ type: "order", order: o }));
    }
  }

  async closePositionMarket(args: {
    symbol: string;
    qty: string;
    side: CloseSide;
    externalOid: string;
  }): Promise<OrderAck> {
    const order_id = `paper-close-${++this.orderSeq}`;
    const pos = this.state.position;
    const exitPrice = this.state.markPrice;
    const contract = this.state.contracts.get(args.symbol)!;
    const fee = exitPrice
      .mul(args.qty)
      .mul(contract.contract_size)
      .mul(this.script.takerFeeRate ?? new Decimal(contract.taker_fee_rate).toNumber());
    const order: OrderSnapshot = {
      order_id,
      external_oid: args.externalOid,
      symbol: args.symbol,
      state: "FILLED",
      side: args.side,
      type: "MARKET",
      reduce_only: true,
      qty: args.qty,
      filled_qty: args.qty,
      avg_fill_price: exitPrice.toFixed(),
      fees_usdt: fee.toFixed(8),
      created_at: Date.now(),
      updated_at: Date.now(),
    };
    this.state.allOrders.set(order_id, order);
    if (pos) {
      const priceDiff =
        pos.side === "LONG"
          ? exitPrice.minus(pos.entry_price)
          : new Decimal(pos.entry_price).minus(exitPrice);
      const pnl = priceDiff.mul(pos.qty).mul(contract.contract_size).minus(fee);
      this.state.equity = this.state.equity.plus(pnl);
      this.state.available = this.state.equity;
    }
    this.state.position = null;
    for (const id of Array.from(this.state.openOrders.keys())) {
      const oo = this.state.openOrders.get(id)!;
      oo.state = "CANCELED";
      this.state.openOrders.delete(id);
    }
    queueMicrotask(() => {
      this.stream.emitMsg({ type: "order", order });
      this.stream.emitMsg({ type: "position", position: null });
    });
    return { order_id, external_oid: args.externalOid };
  }

  private computeUnrealized(): Decimal {
    if (!this.state.position) return new Decimal(0);
    const pos = this.state.position;
    const contract = this.state.contracts.get(pos.symbol)!;
    const diff =
      pos.side === "LONG"
        ? this.state.markPrice.minus(pos.entry_price)
        : new Decimal(pos.entry_price).minus(this.state.markPrice);
    return diff.mul(pos.qty).mul(contract.contract_size);
  }

  // ---- Test hooks ----

  setFillEntryAt(price: string): void {
    this.script.fillEntryAt = price;
  }
  setMarkPrice(price: string): void {
    this.state.markPrice = new Decimal(price);
    if (this.state.position) {
      this.state.position = {
        ...this.state.position,
        mark_price: price,
        unrealized_pnl_usdt: this.computeUnrealized().toFixed(8),
      };
      queueMicrotask(() => this.stream.emitMsg({ type: "position", position: this.state.position }));
    }
  }
  setDriftMs(ms: number): void {
    this.state.driftMs = ms;
  }
  failNextTriggerPlacement(triggerType: TriggerType): void {
    this.script.failNextOrderPlacement = { matchTriggerType: triggerType };
  }
  failNextMarketPlacement(): void {
    this.script.failNextOrderPlacement = { matchKind: "MARKET" };
  }
  /**
   * Simulate price crossing a trigger: fills the matching open trigger order
   * at its trigger price and closes the position.
   */
  simulateTriggerHit(triggerType: TriggerType): void {
    const pos = this.state.position;
    if (!pos) return;
    const trigger = Array.from(this.state.openOrders.values()).find(
      (o) => o.type === "TRIGGER" && o.trigger_type === triggerType && o.symbol === pos.symbol,
    );
    if (!trigger) return;
    const exitPrice = new Decimal(trigger.trigger_price!);
    this.state.markPrice = exitPrice;
    const contract = this.state.contracts.get(pos.symbol)!;
    const fee = exitPrice
      .mul(trigger.qty)
      .mul(contract.contract_size)
      .mul(this.script.takerFeeRate ?? new Decimal(contract.taker_fee_rate).toNumber());
    trigger.state = "FILLED";
    trigger.filled_qty = trigger.qty;
    trigger.avg_fill_price = exitPrice.toFixed();
    trigger.fees_usdt = fee.toFixed(8);
    trigger.updated_at = Date.now();
    this.state.openOrders.delete(trigger.order_id);

    const priceDiff =
      pos.side === "LONG"
        ? exitPrice.minus(pos.entry_price)
        : new Decimal(pos.entry_price).minus(exitPrice);
    const pnl = priceDiff.mul(pos.qty).mul(contract.contract_size).minus(fee);
    this.state.equity = this.state.equity.plus(pnl);
    this.state.available = this.state.equity;
    this.state.position = null;

    // Cancel the opposite trigger
    for (const id of Array.from(this.state.openOrders.keys())) {
      const oo = this.state.openOrders.get(id)!;
      if (oo.symbol === pos.symbol) {
        oo.state = "CANCELED";
        this.state.openOrders.delete(id);
      }
    }

    queueMicrotask(() => {
      this.stream.emitMsg({ type: "order", order: trigger });
      this.stream.emitMsg({ type: "position", position: null });
    });
  }
  getInternalState() {
    return this.state;
  }
}
