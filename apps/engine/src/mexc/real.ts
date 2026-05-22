import { request } from "undici";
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
import { clockDriftBlocking, signRequest, type ClockState } from "./signing.js";
import type { MexcClient } from "./client.js";
import { Logger } from "../util/logger.js";

/**
 * Real MEXC Futures client.
 *
 * SCOPE NOTE: Endpoint paths and response field names below are based on the
 * structure documented at https://www.mexc.com/api-docs/futures/ as of writing.
 * They MUST be verified live before trading real funds — the wrapper isolates
 * the rest of the engine from any field-name churn.
 */
export class RealMexcClient implements MexcClient {
  constructor(
    private readonly apiKey: string,
    private readonly apiSecret: string,
    private readonly baseUrl: string,
    private readonly clock: ClockState,
    private readonly log: Logger,
  ) {}

  private async signedRequest<T>(args: {
    method: "GET" | "POST" | "DELETE";
    path: string;
    query?: Record<string, string | number | boolean | undefined>;
    body?: Record<string, unknown>;
    isOrder?: boolean;
  }): Promise<T> {
    if (clockDriftBlocking(this.clock)) {
      throw new Error(`CLOCK_DRIFT ${this.clock.driftMs}ms`);
    }
    const timestampMs = Date.now() + this.clock.driftMs;
    const headers = signRequest({
      apiKey: this.apiKey,
      apiSecret: this.apiSecret,
      timestampMs,
      method: args.method,
      query: args.query,
      body: args.body,
    });

    const qs = args.query
      ? "?" +
        Object.entries(args.query)
          .filter(([, v]) => v !== undefined)
          .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
          .join("&")
      : "";
    const url = `${this.baseUrl}${args.path}${qs}`;

    const res = await request(url, {
      method: args.method,
      headers,
      body: args.body ? JSON.stringify(args.body) : undefined,
      headersTimeout: 5_000,
      bodyTimeout: 8_000,
    });

    const text = await res.body.text();
    if (res.statusCode < 200 || res.statusCode >= 300) {
      this.log.error({ status: res.statusCode, path: args.path, body: text }, "mexc_http_error");
      throw new Error(`MEXC HTTP ${res.statusCode}: ${text}`);
    }
    return JSON.parse(text) as T;
  }

  async serverTime(): Promise<{ serverTimeMs: number; driftMs: number }> {
    const r = await request(`${this.baseUrl}/api/v1/contract/ping`, { method: "GET" });
    const body = (await r.body.json()) as { data: number };
    const serverTimeMs = Number(body.data);
    return { serverTimeMs, driftMs: serverTimeMs - Date.now() };
  }

  async getAccount(): Promise<AccountSnapshot> {
    const r = await this.signedRequest<{
      data: { equity: string; availableBalance: string; unrealized: string };
    }>({ method: "GET", path: "/api/v1/private/account/assets" });
    return {
      equity_usdt: r.data.equity,
      available_usdt: r.data.availableBalance,
      unrealized_pnl_usdt: r.data.unrealized,
    };
  }

  async getTicker(symbol: string): Promise<{ symbol: string; mark_price: string }> {
    const r = await request(`${this.baseUrl}/api/v1/contract/ticker?symbol=${encodeURIComponent(symbol)}`, {
      method: "GET",
    });
    const body = (await r.body.json()) as { data: { lastPrice: string; fairPrice?: string } };
    return { symbol, mark_price: body.data.fairPrice ?? body.data.lastPrice };
  }

  async getContractDetail(symbol: string): Promise<ContractDetail> {
    const r = await this.signedRequest<{
      data: {
        symbol: string;
        contractSize: string;
        priceUnit: string;
        volUnit: string;
        minVol: string;
        maxLeverage: number;
        takerFeeRate: string;
        makerFeeRate: string;
      };
    }>({ method: "GET", path: "/api/v1/contract/detail", query: { symbol } });
    return {
      symbol: r.data.symbol,
      contract_size: r.data.contractSize,
      tick_size: r.data.priceUnit,
      qty_step: r.data.volUnit,
      min_qty: r.data.minVol,
      max_leverage: r.data.maxLeverage,
      taker_fee_rate: r.data.takerFeeRate,
      maker_fee_rate: r.data.makerFeeRate,
    };
  }

  async setLeverage(args: {
    symbol: string;
    leverage: number;
    openType: "ISOLATED" | "CROSS";
    positionType: 1 | 2;
  }): Promise<void> {
    await this.signedRequest({
      method: "POST",
      path: "/api/v1/private/position/change_leverage",
      body: {
        symbol: args.symbol,
        leverage: args.leverage,
        openType: args.openType === "ISOLATED" ? 1 : 2,
        positionType: args.positionType,
      },
    });
  }

  async placeMarketOrder(args: {
    symbol: string;
    side: Side;
    qty: string;
    externalOid: string;
  }): Promise<OrderAck> {
    // Side mapping (per MEXC contract docs): 1=open long, 3=open short.
    const sideCode = args.side === "LONG" ? 1 : 3;
    const r = await this.signedRequest<{ data: string }>({
      method: "POST",
      path: "/api/v1/private/order/submit",
      isOrder: true,
      body: {
        symbol: args.symbol,
        vol: args.qty,
        side: sideCode,
        type: 5, // market
        openType: 1, // isolated
        externalOid: args.externalOid,
      },
    });
    return { order_id: String(r.data), external_oid: args.externalOid };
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
    // 2=close long, 4=close short.
    const sideCode = args.side === "CLOSE_LONG" ? 2 : 4;
    const r = await this.signedRequest<{ data: string }>({
      method: "POST",
      path: "/api/v1/private/planorder/place",
      isOrder: true,
      body: {
        symbol: args.symbol,
        vol: args.qty,
        side: sideCode,
        openType: 1,
        triggerPrice: args.triggerPrice,
        triggerType: args.triggerType === "TP" ? 1 : 2,
        executeCycle: 1,
        orderType: 5,
        externalOid: args.externalOid,
        reduceOnly: true,
      },
    });
    return { order_id: String(r.data), external_oid: args.externalOid };
  }

  async getPosition(symbol: string): Promise<PositionSnapshot | null> {
    const r = await this.signedRequest<{ data: Array<Record<string, unknown>> }>({
      method: "GET",
      path: "/api/v1/private/position/open_positions",
      query: { symbol },
    });
    const p = r.data[0];
    if (!p) return null;
    return {
      symbol: String(p.symbol),
      side: Number(p.positionType) === 1 ? "LONG" : "SHORT",
      qty: String(p.holdVol),
      entry_price: String(p.holdAvgPrice),
      mark_price: String(p.markPrice ?? p.fairPrice ?? p.holdAvgPrice),
      leverage: Number(p.leverage),
      margin_usdt: String(p.im ?? p.holdImpr ?? "0"),
      liq_price: String(p.liquidatePrice ?? "0"),
      unrealized_pnl_usdt: String(p.realised ?? p.unrealised ?? "0"),
    };
  }

  async getOrder(orderId: string): Promise<OrderSnapshot> {
    const r = await this.signedRequest<{ data: Record<string, unknown> }>({
      method: "GET",
      path: `/api/v1/private/order/get/${encodeURIComponent(orderId)}`,
    });
    return parseOrder(r.data);
  }

  async listOpenOrders(symbol: string): Promise<OrderSnapshot[]> {
    const r = await this.signedRequest<{ data: Array<Record<string, unknown>> }>({
      method: "GET",
      path: "/api/v1/private/order/list/open_orders",
      query: { symbol },
    });
    const planR = await this.signedRequest<{ data: Array<Record<string, unknown>> }>({
      method: "GET",
      path: "/api/v1/private/planorder/list/orders",
      query: { symbol, states: "1" },
    });
    return [...r.data.map(parseOrder), ...planR.data.map(parseOrder)];
  }

  async cancelOrder(args: { symbol: string; orderId: string }): Promise<void> {
    await this.signedRequest({
      method: "POST",
      path: "/api/v1/private/order/cancel",
      body: { symbol: args.symbol, orderIds: [args.orderId] },
    });
  }

  async closePositionMarket(args: {
    symbol: string;
    qty: string;
    side: CloseSide;
    externalOid: string;
  }): Promise<OrderAck> {
    const sideCode = args.side === "CLOSE_LONG" ? 2 : 4;
    const r = await this.signedRequest<{ data: string }>({
      method: "POST",
      path: "/api/v1/private/order/submit",
      isOrder: true,
      body: {
        symbol: args.symbol,
        vol: args.qty,
        side: sideCode,
        type: 5,
        openType: 1,
        reduceOnly: true,
        externalOid: args.externalOid,
      },
    });
    return { order_id: String(r.data), external_oid: args.externalOid };
  }
}

function parseOrder(o: Record<string, unknown>): OrderSnapshot {
  const stateCode = Number(o.state);
  const stateMap: Record<number, OrderSnapshot["state"]> = {
    1: "NEW",
    2: "NEW",
    3: "FILLED",
    4: "CANCELED",
    5: "PARTIAL",
  };
  return {
    order_id: String(o.orderId ?? o.id),
    external_oid: String(o.externalOid ?? ""),
    symbol: String(o.symbol),
    state: stateMap[stateCode] ?? "NEW",
    side: ((): OrderSnapshot["side"] => {
      const code = Number(o.side);
      if (code === 1) return "LONG";
      if (code === 3) return "SHORT";
      if (code === 2) return "CLOSE_LONG";
      return "CLOSE_SHORT";
    })(),
    type: Number(o.type) === 5 ? "MARKET" : o.triggerPrice ? "TRIGGER" : "LIMIT",
    trigger_type: o.triggerType ? (Number(o.triggerType) === 1 ? "TP" : "SL") : undefined,
    trigger_price: o.triggerPrice ? String(o.triggerPrice) : undefined,
    reduce_only: Boolean(o.reduceOnly),
    qty: String(o.vol),
    filled_qty: String(o.dealVol ?? "0"),
    avg_fill_price: o.dealAvgPrice ? String(o.dealAvgPrice) : null,
    fees_usdt: String(o.fee ?? "0"),
    created_at: Number(o.createTime ?? Date.now()),
    updated_at: Number(o.updateTime ?? Date.now()),
  };
}
