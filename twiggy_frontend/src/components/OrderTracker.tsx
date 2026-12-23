import { useEffect, useState } from 'react';
import { Check } from 'lucide-react';
import { api, getToken } from '../api/client';
import type { Order } from '../types';

const STEPS: Order['status'][] = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'];

interface Props {
  order: Order;
  onUpdated: (order: Order) => void;
}

export function OrderTracker({ order, onUpdated }: Props) {
  const [liveOrder, setLiveOrder] = useState<Order>(order);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setLiveOrder(order);
    if (order.status === 'DELIVERED' || order.status === 'CANCELLED') return;

    const token = getToken();
    if (!token) return;
    const es = new EventSource(`/api/orders/${encodeURIComponent(order.id)}/stream?token=${encodeURIComponent(token)}`);
    es.addEventListener('status', (ev) => {
      try {
        const next = JSON.parse((ev as MessageEvent).data) as Order;
        setLiveOrder(next);
        onUpdated(next);
      } catch {
        // ignore parse error
      }
    });
    es.onerror = () => es.close();
    return () => es.close();
  }, [order.id]);

  // DELIVERED is terminal: every step (including DELIVERED itself) renders done/green.
  const currentIdx = liveOrder.status === 'DELIVERED' ? STEPS.length : STEPS.indexOf(liveOrder.status);

  const handleCancel = async () => {
    setBusy(true);
    try {
      const updated = await api.cancelOrder(liveOrder.id);
      setLiveOrder(updated);
      onUpdated(updated);
    } catch (e) {
      alert(e instanceof Error ? e.message : 'Could not cancel order');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="card">
      <h3>
        <span>{liveOrder.id}</span>
        <span className={`badge ${liveOrder.status === 'DELIVERED' ? 'badge-ok' : liveOrder.status === 'CANCELLED' ? 'badge-warn' : 'badge-accent'}`}>
          {liveOrder.status}
        </span>
      </h3>
      <div style={{ fontSize: 13, color: 'var(--muted)' }}>
        {liveOrder.restaurant_name} · ₹{liveOrder.total_amount} · ETA {liveOrder.eta_minutes} min
      </div>
      <div style={{ fontSize: 12, color: 'var(--muted)', marginTop: 4 }}>
        To: {liveOrder.delivery_address}
      </div>

      {liveOrder.status !== 'CANCELLED' && (
        <div className="steps">
          {STEPS.map((st, idx) => {
            const cls = idx < currentIdx ? 'step done' : idx === currentIdx ? 'step active' : 'step';
            return (
              <div key={st} className={cls}>
                <span className="step-dot">{idx < currentIdx ? <Check size={9} strokeWidth={3.5} /> : null}</span>
                <span>{st.replaceAll('_', ' ')}</span>
              </div>
            );
          })}
        </div>
      )}

      {liveOrder.cancellable && (
        <button className="btn-danger" style={{ marginTop: 10, width: '100%' }} onClick={handleCancel} disabled={busy}>
          {busy ? 'Cancelling...' : 'Cancel Order'}
        </button>
      )}
    </div>
  );
}
