import type {
  AccountSnapshot,
  ContractDetail,
  OrderAck,
  OrderSnapshot,
  PositionSnapshot,
  Side,
  TriggerType,
  CloseSide,
} from "@mexc-trader/shared";

export interface MexcClient {
  serverTime(): Promise<{ serverTimeMs: number; driftMs: number }>;
  getAccount(): Promise<AccountSnapshot>;
  getContractDetail(symbol: string): Promise<ContractDetail>;
  getTicker(symbol: string): Promise<{ symbol: string; mark_price: string }>;
  setLeverage(args: {
    symbol: string;
    leverage: number;
    openType: "ISOLATED" | "CROSS";
    positionType: 1 | 2;
  }): Promise<void>;
  placeMarketOrder(args: {
    symbol: string;
    side: Side;
    qty: string;
    externalOid: string;
  }): Promise<OrderAck>;
  placeTriggerOrder(args: {
    symbol: string;
    side: CloseSide;
    triggerPrice: string;
    triggerType: TriggerType;
    qty: string;
    externalOid: string;
    reduceOnly: true;
  }): Promise<OrderAck>;
  getPosition(symbol: string): Promise<PositionSnapshot | null>;
  getOrder(orderId: string): Promise<OrderSnapshot>;
  listOpenOrders(symbol: string): Promise<OrderSnapshot[]>;
  cancelOrder(args: { symbol: string; orderId: string }): Promise<void>;
  closePositionMarket(args: {
    symbol: string;
    qty: string;
    side: CloseSide;
    externalOid: string;
  }): Promise<OrderAck>;
}

export type MexcStreamEvent =
  | { type: "order"; order: OrderSnapshot }
  | { type: "position"; position: PositionSnapshot | null }
  | { type: "account"; account: AccountSnapshot }
  | { type: "disconnected" }
  | { type: "error"; err: string };

export interface MexcPrivateStream {
  start(): Promise<void>;
  stop(): Promise<void>;
  on(event: "message", cb: (msg: MexcStreamEvent) => void): void;
  isConnected(): boolean;
}
