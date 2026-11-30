export type RoleKey = "owner" | "manager" | "kitchen" | "waiter";
export type LangCode = "en" | "hi" | "te";

export interface CurrentUser {
  user_id: string;
  shop_id: string;
  restaurant_name: string;
  name: string;
  email: string;
  role: RoleKey;
  preferred_language: LangCode;
  is_demo: boolean;
}

export interface TeamInvitation {
  id: string;
  name: string;
  email: string;
  role_key: RoleKey;
  expires_at: string;
  delivery_status: "code_only" | "email_pending" | "email_sent" | "failed";
}

export interface TeamMember {
  user_id: string;
  name: string;
  email: string;
  role_key: RoleKey;
  created_at: string;
}

export interface TeamLiveActivity {
  managers: { user_id: string; sales_today: string; payments_today: number }[];
  waiters: { user_id: string; orders_created: number; active_orders: number; completed_orders: number }[];
  kitchen: { incoming_orders: number; preparing_orders: number; ready_orders: number };
  pending_purchase_requests: number;
  pending_approvals: number;
}

export interface TeamResponse {
  employees: TeamMember[];
  invitations: TeamInvitation[];
  live_activity: TeamLiveActivity;
}

export interface VoiceDiagnostics {
  selected_language: LangCode | "auto";
  detected_language: string;
  raw_transcript: string;
  action_type: string | null;
  table_label: string | null;
  extracted_items: { dish_name: string; quantity: string | null; unit: string | null }[];
  menu_matches: { dish_name: string; menu_name: string }[];
  unmatched_items: string[];
  confidence: number | null;
  clarification_question: string | null;
}

export interface HealthResponse {
  ok: boolean;
  database: string;
  providers: {
    local_whisper?: string;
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
  special_instructions?: string | null;
  created_by?: string | null;
  created_by_name?: string | null;
  is_sample: boolean;
  created_at: string;
  items?: { name: string; qty: string; unit: string }[];
  payment_method?: "cash" | "upi" | null;
  paid_at?: string | null;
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

export interface PaymentTransaction {
  id: string;
  order_id: string;
  reference_label: string;
  amount: string;
  method: "cash" | "upi";
  paid_at: string;
  recorded_by_name?: string | null;
  recorded_by_role?: RoleKey | null;
  is_sample: boolean;
}

export interface PaymentBreakdown {
  cash_total: string;
  upi_total: string;
  cash_count: number;
  upi_count: number;
}

export interface DashboardSummary {
  shop_timezone: string;
  today_date: string;
  today_sales_total: string;
  today_paid_orders_count: number;
  today_payment_breakdown?: PaymentBreakdown;
  pending_payment_count?: number;
  pending_payment_total?: string;
  orders: Order[];
  transactions?: PaymentTransaction[];
  products: Product[];
  pending_approvals: ActionRecord[];
  recent_transmissions: TransmissionItem[];
  total_orders?: number;
  completed_orders?: number;
  pending_orders?: number;
  weekly_sales_total?: string;
  daily_sales?: { entry_date: string; total: string }[];
  most_ordered_dish?: { name: string; quantity: string } | null;
  least_ordered_dish?: { name: string; quantity: string } | null;
  employee_activity?: { user_id: string; name: string; role_key: RoleKey; voice_updates: number }[];
  purchase_requests?: { id: string; product_name: string; qty: string; needed_by: string | null; status: string; created_at: string }[];
  ready_orders_count?: number;
  channels?: { id: string; name: string }[];
  recipe_mappings?: { product_id: string; ingredient_product_id: string; quantity_per_item: string }[];
}