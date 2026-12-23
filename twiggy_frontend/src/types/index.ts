export type Diet = 'veg' | 'jain' | 'eggetarian' | 'nonveg';

export interface UserProfile {
  id: string;
  email: string;
  name: string;
  city: string;
  address: string;
  diet: Diet;
  allergens: string[];
  default_budget: number;
}

export interface CartItem {
  dish_id: string;
  restaurant_id: string;
  restaurant_name?: string;
  name: string;
  quantity: number;
  unit_price: number;
  line_total: number;
  veg_type: string;
  jain_friendly: boolean;
  spice_level: number;
  notes: string;
}

export interface CartGroup {
  restaurant_id: string;
  restaurant_name: string;
  restaurant_is_open?: boolean;
  items: CartItem[];
  subtotal: number;
  delivery_fee: number;
  total: number;
  distance_km?: number;
  eta_minutes: number;
}

export interface CartState {
  empty: boolean;
  restaurant_id: string | null;
  restaurant_name: string | null;
  restaurant_is_open?: boolean;
  restaurants?: CartGroup[];
  items: CartItem[];
  subtotal: number;
  delivery_fee: number;
  total: number;
  distance_km?: number;
  eta_minutes: number;
  requires_high_value_ack: boolean;
  delivery_address?: string;
}

export interface OrderPreview {
  confirmation_id: string;
  expires_at: string;
  restaurant_id: string | null;
  restaurant_name: string;
  restaurants?: CartGroup[];
  delivery_address: string;
  items: CartItem[];
  subtotal: number;
  delivery_fee: number;
  total: number;
  eta_minutes: number;
  requires_high_value_ack: boolean;
  warning: string | null;
}

export interface Order {
  id: string;
  restaurant_id: string;
  restaurant_name: string;
  status: 'PLACED' | 'ACCEPTED' | 'PREPARING' | 'OUT_FOR_DELIVERY' | 'DELIVERED' | 'CANCELLED';
  delivery_address: string;
  items: CartItem[];
  subtotal: number;
  delivery_fee: number;
  total_amount: number;
  eta_minutes: number;
  elapsed_seconds?: number;
  cancellable?: boolean;
  placed_at: string;
  cancelled_at?: string | null;
}

export interface ToolTraceEntry {
  name: string;
  args: Record<string, unknown>;
  result: Record<string, unknown>;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  tool_trace?: ToolTraceEntry[];
  streaming?: boolean;
  error?: boolean;
}
