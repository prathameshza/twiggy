import type { CartState, ChatMessage, Diet, Order, OrderPreview, ToolTraceEntry, UserProfile } from '../types';

const TOKEN_KEY = 'twiggy_token';

export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setToken(token: string | null): void {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((init.headers as Record<string, string>) || {}),
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(path, { ...init, headers });
  if (!res.ok) {
    let msg = `Request failed (${res.status})`;
    try {
      const data = await res.json();
      msg = data?.detail?.message || data?.detail || data?.message || msg;
    } catch {
      // ignore json parse failure
    }
    throw new Error(msg);
  }
  return res.json() as Promise<T>;
}

export const api = {
  signup: (body: {
    email: string;
    password: string;
    name: string;
    city: string;
    address: string;
    diet: Diet;
    allergens: string[];
    default_budget: number;
  }) => apiFetch<{ token: string; user: UserProfile }>('/api/auth/signup', { method: 'POST', body: JSON.stringify(body) }),

  login: (email: string, password: string) =>
    apiFetch<{ token: string; user: UserProfile }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),

  getProfile: () => apiFetch<{ user: UserProfile }>('/api/profile'),
  updateProfile: (body: Partial<UserProfile>) =>
    apiFetch<{ user: UserProfile }>('/api/profile', { method: 'PATCH', body: JSON.stringify(body) }),

  getCart: () => apiFetch<CartState>('/api/cart'),
  updateCartItem: (dishId: string, quantity: number) =>
    apiFetch<CartState>(`/api/cart/items/${encodeURIComponent(dishId)}`, {
      method: 'PATCH',
      body: JSON.stringify({ quantity }),
    }),
  clearCart: () => apiFetch<CartState>('/api/cart', { method: 'DELETE' }),
  previewOrder: () => apiFetch<OrderPreview>('/api/cart/preview', { method: 'POST' }),

  placeOrder: (confirmation_id: string, confirm_high_value = false) =>
    apiFetch<Order>('/api/orders', {
      method: 'POST',
      body: JSON.stringify({ confirmation_id, confirm_high_value }),
    }),
  listOrders: () => apiFetch<{ orders: Order[] }>('/api/orders'),
  cancelOrder: (orderId: string) =>
    apiFetch<Order>(`/api/orders/${encodeURIComponent(orderId)}/cancel`, { method: 'POST' }),

  getChatHistory: () =>
    apiFetch<{ messages: { role: 'user' | 'assistant'; content: string; tool_trace: ToolTraceEntry[] }[] }>(
      '/api/chat/history'
    ),
  clearChatHistory: () => apiFetch<{ status: string }>('/api/chat/history', { method: 'DELETE' }),
  suggestions: () => apiFetch<{ suggestions: string[]; source?: string }>('/api/chat/suggestions', { method: 'POST' }),
  liveToken: (mode: string) =>
    apiFetch<{ token: string; model: string; setup: Record<string, unknown> }>('/api/chat/live-token', {
      method: 'POST',
      body: JSON.stringify({ mode }),
    }),
};

export interface StreamHandlers {
  onToolStart?: (tool: { name: string; args: Record<string, unknown> }) => void;
  onToolEnd?: (entry: ToolTraceEntry) => void;
  onCartUpdate?: (cart: CartState) => void;
  onPreview?: (preview: OrderPreview) => void;
  onOrderPlaced?: (order: Order) => void;
  onTextDelta?: (delta: string) => void;
  onDone?: (payload: { reply: string; tool_trace: ToolTraceEntry[]; latency_ms: number; tool_calls: number }) => void;
  onError?: (message: string) => void;
}

export async function streamChat(message: string, handlers: StreamHandlers): Promise<void> {
  const token = getToken();
  const res = await fetch('/api/chat', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ message, session_id: 'default' }),
  });

  if (!res.ok || !res.body) {
    let msg = `Chat failed (${res.status})`;
    try {
      const data = await res.json();
      const detail = data?.detail;
      msg = (typeof detail === 'string' ? detail : detail?.message) || data?.message || msg;
    } catch { /* non-JSON error body: keep the status message */ }
    handlers.onError?.(msg);
    return;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const blocks = buffer.split('\n\n');
    buffer = blocks.pop() || '';

    for (const block of blocks) {
      let eventName = 'message';
      let dataLine = '';
      for (const line of block.split('\n')) {
        if (line.startsWith('event:')) eventName = line.slice(6).trim();
        else if (line.startsWith('data:')) dataLine += line.slice(5).trim();
      }
      if (!dataLine) continue;

      try {
        const data = JSON.parse(dataLine);
        if (eventName === 'tool_start') handlers.onToolStart?.(data);
        else if (eventName === 'tool_end') handlers.onToolEnd?.(data);
        else if (eventName === 'cart_update') handlers.onCartUpdate?.(data);
        else if (eventName === 'preview') handlers.onPreview?.(data);
        else if (eventName === 'order_placed') handlers.onOrderPlaced?.(data);
        else if (eventName === 'text') handlers.onTextDelta?.(data.delta || '');
        else if (eventName === 'done') handlers.onDone?.(data);
        else if (eventName === 'error') handlers.onError?.(data.message || 'Agent error');
      } catch {
        // skip malformed SSE chunk
      }
    }
  }
}

export type { ChatMessage };
