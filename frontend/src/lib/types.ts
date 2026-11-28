export type RoleKey = "owner" | "manager" | "kitchen" | "waiter";
export type LangCode = "en" | "hi" | "te";

export interface HealthResponse {
  ok: boolean;
  database: string;
  providers: {
    wispr_flow: string;
    fallback_stt: string;
    llm: string;
    livekit: string;
  };
}

export interface Product {
  id: string;
  name: string;
  aliases: string[];
  stock_qty: string;
  unit: string;
  low_threshold: string;
  unit_price: string;
  unit_cost?: string | null;
  is_sample: boolean;
}

export interface Order {
  id: string;
  reference_label: string;
  status: "new" | "preparing" | "ready" | "served" | "paid";
  total_amount: string;
  is_sample: boolean;
  created_at: string;
}

export interface ActionRecord {
  id: string;
  type: string;
  tier: "Green" | "Amber" | "Red" | "Hold";
  status: "applied" | "pending" | "approved" | "rejected" | "undone" | "held";
  payload: Record<string, unknown>;
  undo_until?: string | null;
  created_at?: string;
}

export interface TranslationItem {
  target_language: LangCode;
  text: string;
  model: string;
  status?: string;
}

export interface TransmissionItem {
  id: string;
  channel_id: string;
  sender_name?: string;
  sender_role?: string;
  transcript: string;
  detected_language: string;
  provider_used: string;
  audio_available?: boolean;
  created_at: string;
  translations: TranslationItem[];
  action?: ActionRecord | null;
}

export interface DashboardSummary {
  shop_timezone: string;
  today_date: string;
  today_sales_total: string;
  today_paid_orders_count: number;
  orders: Order[];
  products: Product[];
  pending_approvals: ActionRecord[];
  recent_transmissions: TransmissionItem[];
}