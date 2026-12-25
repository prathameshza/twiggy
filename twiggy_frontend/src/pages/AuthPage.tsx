import { useEffect, useRef, useState } from 'react';
import { Eye, EyeOff, Leaf, ShieldCheck, Sparkles, Wallet } from 'lucide-react';
import { api, setToken } from '../api/client';
import { MascotButton } from '../components/ChatPanel';
import type { Diet, UserProfile } from '../types';

interface Props {
  onAuth: (user: UserProfile) => void;
}

const CITIES = ['Bengaluru', 'Mumbai', 'Delhi', 'Pune', 'Hyderabad', 'Chennai'];

const DISHES = [
  { src: '/auth/biryani.jpg', name: 'Dum Biryani', meta: 'saffron · lemon · herbs', pos: 'center' },
  { src: '/auth/dosa.jpg', name: 'Crisp Dosa', meta: 'with coconut chutney', pos: 'center 38%' },
  { src: '/auth/thali.jpg', name: 'Paneer Thali', meta: 'naan · jeera rice · curries', pos: 'center' },
  { src: '/auth/momos.jpg', name: 'Steamed Momos', meta: 'bamboo steamer · spicy chutneys', pos: 'center' },
  { src: '/auth/mithai.jpg', name: 'Kaju Katli', meta: 'cashew mithai · festive treats', pos: 'center 80%' },
] as const;

const MARQUEE_ITEMS = ['Biryani', 'Dosa', 'Momos', 'Thali', 'Chole Bhature', 'Pav Bhaji', 'Kaju Katli', 'Masala Dosa', 'Pulao', 'Jalebi', 'Vada Pav', 'Dahi Puri'];

export function AuthPage({ onAuth }: Props) {
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [name, setName] = useState('');
  const [city, setCity] = useState('Bengaluru');
  const [address, setAddress] = useState('');
  const [diet, setDiet] = useState<Diet>('veg');
  const [allergensText, setAllergensText] = useState('');
  const [budget, setBudget] = useState('500');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [dishIndex, setDishIndex] = useState(0);
  const [slidesReady, setSlidesReady] = useState(false);
  const stageRef = useRef<HTMLDivElement | null>(null);

  // Preload + decode every slide up front. Without this, lazy/opacity-0
  // stacked images only fetch when first shown, so the first auto-advance
  // crossfades to a blank while later cycles (cached) look smooth.
  useEffect(() => {
    let cancelled = false;
    const loads = DISHES.map((d) => {
      const img = new Image();
      img.src = d.src;
      return img.decode ? img.decode().catch(() => undefined) : Promise.resolve();
    });
    const fallback = new Promise((r) => setTimeout(r, 1800));
    Promise.race([Promise.allSettled(loads), fallback]).then(() => {
      if (!cancelled) setSlidesReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Subtle mouse parallax on the dish stage (CSS vars, no re-renders);
  // skipped entirely under prefers-reduced-motion.
  const handleShowcaseMove = (e: React.MouseEvent<HTMLElement>) => {
    const el = stageRef.current;
    if (!el || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const r = e.currentTarget.getBoundingClientRect();
    const px = (e.clientX - r.left) / r.width - 0.5;
    const py = (e.clientY - r.top) / r.height - 0.5;
    el.style.setProperty('--px', px.toFixed(3));
    el.style.setProperty('--py', py.toFixed(3));
  };

  // Auto-advance the food showcase once slides are decoded. Mouse hover,
  // movement, and focus never pause it; it only rests entirely under
  // prefers-reduced-motion.
  useEffect(() => {
    if (!slidesReady) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const t = setInterval(() => setDishIndex((i) => (i + 1) % DISHES.length), 3500);
    return () => clearInterval(t);
  }, [slidesReady]);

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
        onMouseMove={handleShowcaseMove}
      >
        <div className="auth-blob blob-a" aria-hidden="true" />
        <div className="auth-blob blob-b" aria-hidden="true" />
        <span className="auth-sparkle sp1" aria-hidden="true">✦</span>
        <span className="auth-sparkle sp2" aria-hidden="true">✦</span>
        <span className="auth-sparkle sp3" aria-hidden="true">✦</span>
        <span className="auth-sparkle sp4" aria-hidden="true">✦</span>
        <span className="auth-sparkle sp5" aria-hidden="true">✦</span>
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
            <ul className="auth-checks">
              <li><ShieldCheck size={15} /> Diet &amp; allergens enforced</li>
              <li><Wallet size={15} /> Budget checked before you pay</li>
              <li><Sparkles size={15} /> Always previews first</li>
            </ul>
          </div>

          <div className="dish-stage" ref={stageRef}>
            <div className="dish-ring" aria-hidden="true" />
            <div className="dish-peek" aria-hidden="true">
              <img key={DISHES[(dishIndex + 1) % DISHES.length].src} src={DISHES[(dishIndex + 1) % DISHES.length].src} alt="" />
            </div>
            {DISHES.map((dish, i) => (
              <figure key={dish.src} className={`dish-card${i === dishIndex ? ' active' : ''}`} aria-hidden={i !== dishIndex}>
                <img src={dish.src} alt={i === dishIndex ? dish.name : ''} loading="eager" fetchPriority={i === 0 ? 'high' : 'low'} style={{ objectPosition: dish.pos }} />
                <figcaption>
                  <span className="dish-name">{dish.name}</span>
                  <span className="dish-meta">{dish.meta}</span>
                </figcaption>
              </figure>
            ))}
            <div className="steam" aria-hidden="true"><i /><i /><i /></div>
            <div className="dish-badge" aria-hidden="true">
              <svg viewBox="0 0 100 100" className="dish-badge-ring">
                <defs>
                  <path id="authBadgeCircle" d="M50,50 m-38,0 a38,38 0 1,1 76,0 a38,38 0 1,1 -76,0" />
                </defs>
                <text>
                  <textPath href="#authBadgeCircle">ORDER SAFE • EAT HAPPY • ORDER SAFE • EAT HAPPY •</textPath>
                </text>
              </svg>
              <span className="dish-badge-icon"><Leaf size={22} /></span>
            </div>
            <span className="dish-chip chip-veg" aria-hidden="true"><Leaf size={13} /> guardrails on</span>
            <span className="dish-chip chip-safe" aria-hidden="true"><ShieldCheck size={13} /> allergen-safe</span>
            <span className="dish-chip chip-budget" aria-hidden="true"><Wallet size={13} /> budget checked</span>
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
          <div className="dish-progress" aria-hidden="true">
            <span key={dishIndex} className="dish-progress-fill" />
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
            <label htmlFor="auth-password">Password</label>
            <div className="password-wrap">
              <input
                id="auth-password"
                type={showPassword ? 'text' : 'password'}
                required
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••"
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              />
              <button
                type="button"
                className="password-toggle"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                aria-pressed={showPassword}
                title={showPassword ? 'Hide password' : 'Show password'}
              >
                {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>
          </div>
          <button type="submit" className="btn-primary" disabled={busy}>
            {busy ? 'Please wait...' : mode === 'login' ? 'Log In' : 'Create Account'}
          </button>
        </form>
      </div>
    </div>
  );
}
