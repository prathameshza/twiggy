import { useEffect, useState } from 'react';
import { api, setToken } from '../api/client';
import { MascotButton } from '../components/ChatPanel';
import type { Diet, UserProfile } from '../types';

interface Props {
  onAuth: (user: UserProfile) => void;
}

const CITIES = ['Bengaluru', 'Mumbai', 'Delhi', 'Pune', 'Hyderabad', 'Chennai'];

const DISHES = [
  { src: '/auth/biryani.jpg', name: 'Dum Biryani', meta: 'saffron · lemon · herbs' },
  { src: '/auth/dosa.jpg', name: 'Crisp Dosa', meta: 'with coconut chutney' },
  { src: '/auth/thali.jpg', name: 'Paneer Thali', meta: 'naan · jeera rice · curries' },
  { src: '/auth/momos.jpg', name: 'Steamed Momos', meta: 'bamboo steamer · spicy chutneys' },
  { src: '/auth/mithai.jpg', name: 'Kaju Katli', meta: 'cashew mithai · festive treats' },
] as const;

const MARQUEE_ITEMS = ['Biryani', 'Dosa', 'Momos', 'Thali', 'Chole Bhature', 'Pav Bhaji', 'Kaju Katli', 'Masala Dosa', 'Pulao', 'Jalebi', 'Vada Pav', 'Dahi Puri'];

export function AuthPage({ onAuth }: Props) {
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [city, setCity] = useState('Bengaluru');
  const [address, setAddress] = useState('');
  const [diet, setDiet] = useState<Diet>('veg');
  const [allergensText, setAllergensText] = useState('');
  const [budget, setBudget] = useState('500');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [dishIndex, setDishIndex] = useState(0);
  const [dishPaused, setDishPaused] = useState(false);

  // Auto-advance the food showcase; pause on hover/focus and rest
  // entirely under prefers-reduced-motion.
  useEffect(() => {
    if (dishPaused) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const t = setInterval(() => setDishIndex((i) => (i + 1) % DISHES.length), 3500);
    return () => clearInterval(t);
  }, [dishPaused]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      if (mode === 'login') {
        const res = await api.login(email, password);
        setToken(res.token);
        onAuth(res.user);
      } else {
        const allergens = allergensText.split(',').map((s) => s.trim()).filter(Boolean);
        const res = await api.signup({
          email,
          password,
          name: name || 'Twiggy User',
          city,
          address: address || `MG Road, ${city}`,
          diet,
          allergens,
          default_budget: Math.max(50, Number(budget) || 500),
        });
        setToken(res.token);
        onAuth(res.user);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth-wrap">
      <section
        className="auth-showcase"
        aria-label="Food showcase"
        onMouseEnter={() => setDishPaused(true)}
        onMouseLeave={() => setDishPaused(false)}
        onFocus={() => setDishPaused(true)}
        onBlur={() => setDishPaused(false)}
      >
        <div className="auth-blob blob-a" aria-hidden="true" />
        <div className="auth-blob blob-b" aria-hidden="true" />
        <div className="auth-show-inner">
          <div className="auth-show-copy">
            <h1>
              Craving something?
              <br />
              Genie finds it — <em>safely.</em>
            </h1>
            <p>
              Tell Genie your diet, allergens and budget. It searches nearby kitchens, previews every
              order, and never crosses your guardrails.
            </p>
            <div className="auth-show-mascot">
              <MascotButton size={54} />
              <span>Meet Genie, your food-safety sidekick. Click it — it cycles faces.</span>
            </div>
          </div>

          <div className="dish-stage">
            <div className="dish-ring" aria-hidden="true" />
            {DISHES.map((dish, i) => (
              <figure key={dish.src} className={`dish-card${i === dishIndex ? ' active' : ''}`} aria-hidden={i !== dishIndex}>
                <img src={dish.src} alt={i === dishIndex ? dish.name : ''} loading={i === 0 ? 'eager' : 'lazy'} />
                <figcaption>
                  <span className="dish-name">{dish.name}</span>
                  <span className="dish-meta">{dish.meta}</span>
                </figcaption>
              </figure>
            ))}
            <span className="dish-chip chip-veg" aria-hidden="true">guardrails on</span>
            <span className="dish-chip chip-safe" aria-hidden="true">allergen-safe</span>
            <span className="dish-chip chip-budget" aria-hidden="true">budget checked</span>
          </div>

          <div className="dish-dots">
            {DISHES.map((dish, i) => (
              <button
                key={dish.src}
                type="button"
                className={`dish-dot${i === dishIndex ? ' active' : ''}`}
                onClick={() => setDishIndex(i)}
                aria-label={`Show ${dish.name}`}
                aria-current={i === dishIndex}
              />
            ))}
          </div>
        </div>
        <div className="auth-marquee" aria-hidden="true">
          <div className="marquee-track">
            {[0, 1].map((copy) => (
              <span className="marquee-group" key={copy}>
                {MARQUEE_ITEMS.map((item) => (
                  <span className="marquee-item" key={`${copy}-${item}`}>
                    {item}
                    <i>✦</i>
                  </span>
                ))}
              </span>
            ))}
          </div>
        </div>
      </section>
      <div className="auth-card">
        <div className="auth-brand">
          <img className="auth-brand-mark" src="/logo.png" alt="Twiggy logo" />
          <img className="auth-brand-word" src="/logo-wordmark.png" alt="Twiggy" />
        </div>
        <p style={{ color: 'var(--muted)', fontSize: 13, margin: '8px 0 0' }}>
          Order food safely from AI over MCP — diet, allergen & budget guardrails enforced in code.
        </p>

        <div style={{ display: 'flex', gap: 8, marginTop: 18 }}>
          <button type="button" className={mode === 'login' ? 'btn-primary' : 'btn-ghost'} style={{ flex: 1 }} onClick={() => setMode('login')}>
            Log In
          </button>
          <button type="button" className={mode === 'signup' ? 'btn-primary' : 'btn-ghost'} style={{ flex: 1 }} onClick={() => setMode('signup')}>
            Sign Up
          </button>
        </div>

        <form className="auth-form" onSubmit={handleSubmit}>
          {error && <div className="error-banner">{error}</div>}
          {mode === 'signup' && (
            <>
              <div className="field">
                <label>Name</label>
                <input required value={name} onChange={(e) => setName(e.target.value)} placeholder="Aarav" />
              </div>
              <div className="field-row">
                <div className="field">
                  <label>City</label>
                  <select value={city} onChange={(e) => setCity(e.target.value)}>
                    {CITIES.map((c) => <option key={c} value={c}>{c}</option>)}
                  </select>
                </div>
                <div className="field">
                  <label>Diet</label>
                  <select value={diet} onChange={(e) => setDiet(e.target.value as Diet)}>
                    <option value="veg">Veg</option>
                    <option value="jain">Jain</option>
                    <option value="eggetarian">Eggetarian</option>
                    <option value="nonveg">Non-veg</option>
                  </select>
                </div>
              </div>
              <div className="field">
                <label>Delivery Address</label>
                <input required value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Indiranagar, Bengaluru" />
              </div>
              <div className="field-row">
                <div className="field">
                  <label>Allergens</label>
                  <input value={allergensText} onChange={(e) => setAllergensText(e.target.value)} placeholder="peanut, dairy" />
                </div>
                <div className="field">
                  <label>Default Budget (₹)</label>
                  <input type="number" value={budget} onChange={(e) => setBudget(e.target.value)} />
                </div>
              </div>
            </>
          )}

          <div className="field">
            <label>Email</label>
            <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" />
          </div>
          <div className="field">
            <label>Password</label>
            <input type="password" required minLength={6} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••" />
          </div>
          <button type="submit" className="btn-primary" disabled={busy}>
            {busy ? 'Please wait...' : mode === 'login' ? 'Log In' : 'Create Account'}
          </button>
        </form>
      </div>
    </div>
  );
}
