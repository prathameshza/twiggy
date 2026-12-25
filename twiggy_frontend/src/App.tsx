import { useEffect, useState } from 'react';
import { Leaf, LogOut, MapPin, NutOff, User } from 'lucide-react';
import { api, getToken, setToken } from './api/client';
import { CartPanel } from './components/CartPanel';
import { ChatPanel, MascotButton } from './components/ChatPanel';
import { OrderTracker } from './components/OrderTracker';
import { ProfileModal } from './components/ProfileModal';
import { AuthPage } from './pages/AuthPage';
import type { CartState, Order, OrderPreview, UserProfile } from './types';

const EMPTY_CART: CartState = {
  empty: true,
  restaurant_id: null,
  restaurant_name: null,
  items: [],
  subtotal: 0,
  delivery_fee: 0,
  total: 0,
  eta_minutes: 0,
  requires_high_value_ack: false,
};

export function App() {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [bootstrapping, setBootstrapping] = useState(false);
  const [cart, setCart] = useState<CartState>(EMPTY_CART);
  const [preview, setPreview] = useState<OrderPreview | null>(null);
  const [orders, setOrders] = useState<Order[]>([]);
  const [profileOpen, setProfileOpen] = useState(false);

  const loadWorkspace = async () => {
    const [c, o] = await Promise.all([api.getCart(), api.listOrders()]);
    setCart(c);
    setOrders(o.orders);
  };

  useEffect(() => {
    if (!getToken()) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    Promise.allSettled([api.getProfile(), api.getCart(), api.listOrders()])
      .then(([profile, cartRes, ordersRes]) => {
        if (cancelled) return;
        if (profile.status === 'rejected') {
          // Only a real auth rejection may clear the token. Transient
          // 500/network failures must not nuke a valid session, and a late
          // rejection from a superseded mount must never clear a fresh one
          // (StrictMode double-invokes effects in dev).
          const msg = String((profile.reason as any)?.message || profile.reason || '');
          if (/401|unauthorized|invalid or expired|missing authorization/i.test(msg)) setToken(null);
          return;
        }
        setUser(profile.value.user);
        if (cartRes.status === 'fulfilled') setCart(cartRes.value);
        if (ordersRes.status === 'fulfilled') setOrders(ordersRes.value.orders);
      })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, []);

  const handleAuth = async (u: UserProfile) => {
    // Keep the skeleton up until cart/orders land so the workspace
    // doesn't mount empty and then pop-fill a moment later.
    setBootstrapping(true);
    try {
      await loadWorkspace();
    } catch {
      // Keep empty defaults; the workspace still renders and works.
    }
    setUser(u);
    setBootstrapping(false);
  };

  const handleLogout = () => {
    setToken(null);
    setUser(null);
    setCart(EMPTY_CART);
    setPreview(null);
    setOrders([]);
  };

  const upsertOrder = (next: Order) => {
    setOrders((prev) => {
      const idx = prev.findIndex((o) => o.id === next.id);
      if (idx === -1) return [next, ...prev];
      const copy = [...prev];
      copy[idx] = next;
      return copy;
    });
  };

  if (loading || bootstrapping) {
    return (
      <div className="boot-shell" role="status" aria-label="Loading Twiggy Genie">
        <div className="boot-topbar">
          <div className="skel skel-logo" />
          <div className="skel skel-title" />
          <div className="skel skel-chip" />
          <div className="skel skel-chip" />
          <div className="skel skel-avatar" />
        </div>
        <div className="boot-main">
          <div className="boot-chat">
            <div className="skel skel-user-msg" />
            <div className="skel skel-ai-msg" />
            <div className="skel skel-ai-msg short" />
            <div className="boot-status">
              <span className="boot-mascot"><MascotButton size={64} /></span>
              <span>Setting the table…</span>
            </div>
          </div>
          <aside className="boot-side" aria-hidden="true">
            <div className="skel skel-card" />
            <div className="skel skel-card short" />
          </aside>
        </div>
      </div>
    );
  }
  if (!user) return <AuthPage onAuth={handleAuth} />;

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <img className="brand-logo" src="/logo.png" alt="Twiggy logo" />
          <span>Twiggy Genie</span>
          <span className="badge badge-ok"><Leaf size={12} />{user.diet}</span>
          {user.allergens.length > 0 && (
            <span className="badge badge-warn"><NutOff size={12} />No: {user.allergens.join(', ')}</span>
          )}
          <span className="badge"><MapPin size={12} />{user.city}</span>
        </div>
        <div className="topbar-actions">
          <button className="btn-ghost" onClick={() => setProfileOpen(true)}>
            <User size={15} style={{ verticalAlign: 'middle', marginRight: 6 }} />
            {user.name}
          </button>
          <button className="btn-ghost" onClick={handleLogout} title="Log out">
            <LogOut size={15} />
          </button>
        </div>
      </header>

      <main className="workspace">
        <ChatPanel
          user={user}
          orders={orders}
          onCartUpdate={(c) => setCart(c)}
          onPreview={(p) => setPreview(p)}
          onOrderPlaced={upsertOrder}
        />

        <aside className="side-panel">
          <CartPanel
            cart={cart}
            preview={preview}
            onCartChange={setCart}
            onPreviewChange={setPreview}
            onOrderPlaced={upsertOrder}
          />
          {orders.slice(0, 3).map((ord) => (
            <OrderTracker key={ord.id} order={ord} onUpdated={upsertOrder} />
          ))}
        </aside>
      </main>

      {profileOpen && (
        <ProfileModal
          user={user}
          onSaved={setUser}
          onClose={() => setProfileOpen(false)}
        />
      )}
    </div>
  );
}

export default App;
