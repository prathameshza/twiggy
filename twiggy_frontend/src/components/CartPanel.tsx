import { useState } from 'react';
import { Flame } from 'lucide-react';
import { api } from '../api/client';
import type { CartItem, CartState, Order, OrderPreview } from '../types';

interface Props {
  cart: CartState;
  preview: OrderPreview | null;
  onCartChange: (c: CartState) => void;
  onPreviewChange: (p: OrderPreview | null) => void;
  onOrderPlaced: (o: Order) => void;
}

function optimisticCart(cart: CartState, dishId: string, nextQtyRaw: number): CartState {
  const nextQty = Math.max(0, Math.min(20, nextQtyRaw));
  const groupsSource = cart.restaurants && cart.restaurants.length > 0
    ? cart.restaurants
    : [{ restaurant_id: cart.restaurant_id || '', restaurant_name: cart.restaurant_name || '', restaurant_is_open: cart.restaurant_is_open, items: cart.items, subtotal: cart.subtotal, delivery_fee: cart.delivery_fee, total: cart.total, distance_km: cart.distance_km, eta_minutes: cart.eta_minutes }];
  const restaurants = groupsSource
    .map((g) => {
      const items = g.items
        .map((i) => (i.dish_id === dishId ? { ...i, quantity: nextQty, line_total: i.unit_price * nextQty } : i))
        .filter((i) => i.quantity > 0);
      const subtotal = items.reduce((s, i) => s + i.line_total, 0);
      return { ...g, items, subtotal, delivery_fee: items.length ? 29 : 0, total: items.length ? subtotal + 29 : 0 };
    })
    .filter((g) => g.items.length > 0);
  const items = restaurants.flatMap((g) => g.items);
  const subtotal = items.reduce((s, i) => s + i.line_total, 0);
  const deliveryFee = restaurants.length * 29;
  const total = subtotal + deliveryFee;
  return {
    ...cart,
    empty: items.length === 0,
    restaurant_id: restaurants[0]?.restaurant_id ?? null,
    restaurant_name: restaurants[0]?.restaurant_name ?? null,
    restaurant_is_open: restaurants[0]?.restaurant_is_open,
    restaurants,
    items,
    subtotal,
    delivery_fee: deliveryFee,
    total,
    eta_minutes: restaurants[0]?.eta_minutes ?? 0,
    distance_km: restaurants[0]?.distance_km,
    requires_high_value_ack: total > 2000,
  };
}

export function CartPanel({ cart, preview, onCartChange, onPreviewChange, onOrderPlaced }: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [highValAck, setHighValAck] = useState(false);
  const [pendingDish, setPendingDish] = useState<string | null>(null);

  const handleQty = async (dishId: string, nextQty: number) => {
    const prevCart = cart;
    setError(null);
    onPreviewChange(null);
    setHighValAck(false);
    onCartChange(optimisticCart(cart, dishId, nextQty)); // instant UI, server reconciles below
    setPendingDish(dishId);
    try {
      const updated = await api.updateCartItem(dishId, nextQty);
      onCartChange(updated);
    } catch (e) {
      onCartChange(prevCart);
      setError(e instanceof Error ? e.message : 'Update failed');
    } finally {
      setPendingDish(null);
    }
  };

  const handlePreview = async () => {
    setBusy(true);
    setError(null);
    setHighValAck(false);
    try {
      const p = await api.previewOrder();
      onPreviewChange(p);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Preview failed');
    } finally {
      setBusy(false);
    }
  };

  const handlePlace = async () => {
    if (!preview) return;
    setBusy(true);
    setError(null);
    try {
      const placed: any = await api.placeOrder(preview.confirmation_id, highValAck);
      if (Array.isArray(placed.orders)) placed.orders.forEach((o: Order) => onOrderPlaced(o));
      else onOrderPlaced(placed);
      onPreviewChange(null);
      setHighValAck(false);
      onCartChange(await api.getCart());
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Place order failed');
    } finally {
      setBusy(false);
    }
  };

  const renderItem = (item: CartItem) => (
    <div key={item.dish_id} className="cart-item">
      <div style={{ minWidth: 0 }}>
        <div style={{ fontSize: 13, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 7 }}>
          <span className={`veg-mark ${item.veg_type === 'veg' ? 'veg-mark-veg' : 'veg-mark-nonveg'}`} title={item.veg_type === 'veg' ? 'Vegetarian' : item.veg_type} aria-label={item.veg_type}><span /></span>
          {item.name}
        </div>
        <div style={{ fontSize: 12, color: 'var(--muted)', display: 'flex', alignItems: 'center', gap: 6, marginTop: 2 }}>
          ₹{item.unit_price}
          <span className="spice-flames" aria-label={`Spice ${item.spice_level} of 5`}>
            {[0, 1, 2, 3, 4].map((i) => (
              <Flame key={i} size={11} className={i < item.spice_level ? 'flame-on' : 'flame-off'} fill={i < item.spice_level ? 'currentColor' : 'none'} />
            ))}
          </span>
        </div>
      </div>
      <div className="qty-controls">
        <button disabled={pendingDish === item.dish_id} onClick={() => handleQty(item.dish_id, item.quantity - 1)}>-</button>
        <span style={{ fontSize: 13, minWidth: 16, textAlign: 'center' }}>{item.quantity}</span>
        <button disabled={pendingDish === item.dish_id} onClick={() => handleQty(item.dish_id, item.quantity + 1)}>+</button>
      </div>
    </div>
  );

  const groups = cart.restaurants && cart.restaurants.length > 0
    ? cart.restaurants
    : [{ restaurant_id: cart.restaurant_id || '', restaurant_name: cart.restaurant_name || '', items: cart.items, subtotal: cart.subtotal, delivery_fee: cart.delivery_fee, total: cart.total, eta_minutes: cart.eta_minutes }];

  return (
    <div className="card">
      <h3>
        <span>Your Cart</span>
        {!cart.empty && <span className="badge badge-accent">{cart.items.length} item{cart.items.length === 1 ? '' : 's'}</span>}
      </h3>

      {error && <div className="error-banner" style={{ marginBottom: 8 }}>{error}</div>}

      {cart.empty ? (
        <div style={{ fontSize: 13, color: 'var(--muted)' }}>
          Cart is empty. Ask Genie for something tasty!
        </div>
      ) : (
        <>
          {groups.map((group) => (
            <div key={group.restaurant_id} className="cart-group">
              <div className="cart-group-head">
                <span>{group.restaurant_name}</span>
                <span className="badge badge-accent">{group.eta_minutes} min</span>
              </div>
              {group.items.map(renderItem)}
            </div>
          ))}

          <div className="summary-row"><span>Subtotal</span><span>₹{cart.subtotal}</span></div>
          <div className="summary-row">
            <span>{groups.length > 1 ? `Delivery fee (₹29 × ${groups.length} restaurants)` : 'Delivery fee'}</span>
            <span>₹{cart.delivery_fee}</span>
          </div>
          <div className="summary-row summary-total"><span>Total</span><span>₹{cart.total}</span></div>

          {!preview ? (
            <button className="btn-primary" style={{ width: '100%', marginTop: 12 }} onClick={handlePreview} disabled={busy}>
              {busy ? 'Preparing preview...' : 'Preview Order'}
            </button>
          ) : (
            <div style={{ marginTop: 12, padding: 10, borderRadius: 8, background: 'var(--surface)', border: '1px solid var(--accent)' }}>
              <div style={{ fontSize: 12, fontWeight: 700, color: '#ffb391' }}>Confirmation Ready (5 min TTL)</div>
              <div style={{ fontSize: 12, color: 'var(--muted)', marginTop: 4 }}>
                {preview.restaurants && preview.restaurants.length > 1
                  ? `${preview.restaurants.length} restaurants · `
                  : ''}
                Delivering to: {preview.delivery_address}
              </div>
              {preview.requires_high_value_ack && (
                <label style={{ display: 'flex', gap: 8, fontSize: 12, color: '#fde68a', marginTop: 8, cursor: 'pointer' }}>
                  <input type="checkbox" checked={highValAck} onChange={(e) => setHighValAck(e.target.checked)} />
                  Order exceeds ₹2,000 — I confirm placing ₹{preview.total}.
                </label>
              )}
              <button
                className="btn-primary"
                style={{ width: '100%', marginTop: 10 }}
                disabled={busy || (preview.requires_high_value_ack && !highValAck)}
                onClick={handlePlace}
              >
                {busy ? 'Placing...' : `Confirm & Place Order (₹${preview.total})`}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
