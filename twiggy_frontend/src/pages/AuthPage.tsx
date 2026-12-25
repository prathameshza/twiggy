import { useEffect, useId, useRef, useState } from 'react';
import {
  ArrowRight, Check, ChevronDown, Eye, EyeOff, Leaf, Lock, Mail, MapPin, NutOff,
  ShieldCheck, Sparkles, User, Wallet, type LucideIcon,
} from 'lucide-react';
import { api, setToken } from '../api/client';
import { MascotButton } from '../components/ChatPanel';
import type { Diet, UserProfile } from '../types';

interface Props {
  onAuth: (user: UserProfile) => void;
}

const CITIES = ['Bengaluru', 'Mumbai', 'Delhi', 'Pune', 'Hyderabad', 'Chennai'];

const DIETS: readonly { value: Diet; label: string }[] = [
  { value: 'veg', label: 'Veg' },
  { value: 'jain', label: 'Jain' },
  { value: 'eggetarian', label: 'Eggetarian' },
  { value: 'nonveg', label: 'Non-veg' },
];

// Brand-styled dropdown replacing the native <select> (whose popup is
// OS-drawn and clashes with the theme). Closes on select/outside/Escape.
function SelectField({
  label,
  value,
  options,
  onChange,
  icon: Icon,
}: {
  label: string;
  value: string;
  options: readonly { value: string; label: string }[];
  onChange: (value: string) => void;
  icon: LucideIcon;
}) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const btnRef = useRef<HTMLButtonElement | null>(null);
  const uid = useId();
  const selected = options.find((o) => o.value === value);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div className="field select-field" ref={wrapRef}>
      <label id={`${uid}-label`}>{label}</label>
      <button
        ref={btnRef}
        type="button"
        className="select-btn"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-labelledby={`${uid}-label ${uid}-value`}
        onClick={() => setOpen((v) => !v)}
      >
        <Icon size={17} className="select-icon" />
        <span id={`${uid}-value`} className="select-value">{selected ? selected.label : value}</span>
        <ChevronDown size={17} className={`select-chevron${open ? ' open' : ''}`} />
      </button>
      {open && (
        <ul className="select-menu" role="listbox" aria-label={label}>
          {options.map((o) => (
            <li key={o.value}>
              <button
                type="button"
                role="option"
                aria-selected={o.value === value}
                className={`select-option${o.value === value ? ' selected' : ''}`}
                onClick={() => {
                  onChange(o.value);
                  setOpen(false);
                  btnRef.current?.focus();
                }}
              >
                <span>{o.label}</span>
                {o.value === value && <Check size={16} />}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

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
      <div className={`auth-card${mode === 'signup' ? ' is-signup' : ''}`}>
        <div className="auth-brand">
          <img className="auth-brand-mark" src="/logo.png" alt="Twiggy logo" />
          <img className="auth-brand-word" src="/logo-wordmark.png" alt="Twiggy" />
        </div>
        <p className="auth-tagline">
          Order food safely from AI over MCP — diet, allergen & budget guardrails enforced in code.
        </p>

        <div className="auth-mode-toggle" role="group" aria-label="Log in or sign up">
          <button type="button" className={`auth-mode-btn${mode === 'login' ? ' active' : ''}`} aria-pressed={mode === 'login'} onClick={() => setMode('login')}>
            Log In
          </button>
          <button type="button" className={`auth-mode-btn${mode === 'signup' ? ' active' : ''}`} aria-pressed={mode === 'signup'} onClick={() => setMode('signup')}>
            Sign Up
          </button>
        </div>

        <form className="auth-form" onSubmit={handleSubmit}>
          {error && <div className="error-banner">{error}</div>}
          {mode === 'signup' && (
            <>
              <div className="field">
                <label htmlFor="auth-name">Name</label>
                <div className="field-iconwrap">
                  <User size={17} className="field-icon" />
                  <input id="auth-name" required value={name} onChange={(e) => setName(e.target.value)} placeholder="Aarav" autoComplete="name" />
                </div>
              </div>
              <div className="field-row">
                <SelectField
                  label="City"
                  value={city}
                  options={CITIES.map((c) => ({ value: c, label: c }))}
                  onChange={setCity}
                  icon={MapPin}
                />
                <SelectField
                  label="Diet"
                  value={diet}
                  options={DIETS}
                  onChange={(v) => setDiet(v as Diet)}
                  icon={Leaf}
                />
              </div>
              <div className="field">
                <label htmlFor="auth-address">Delivery Address</label>
                <div className="field-iconwrap">
                  <MapPin size={17} className="field-icon" />
                  <input id="auth-address" required value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Indiranagar, Bengaluru" autoComplete="street-address" />
                </div>
              </div>
              <div className="field-row">
                <div className="field">
                  <label htmlFor="auth-allergens">Allergens</label>
                  <div className="field-iconwrap">
                    <NutOff size={17} className="field-icon" />
                    <input id="auth-allergens" value={allergensText} onChange={(e) => setAllergensText(e.target.value)} placeholder="peanut, dairy" />
                  </div>
                </div>
                <div className="field">
                  <label htmlFor="auth-budget">Default Budget (₹)</label>
                  <div className="field-iconwrap">
                    <Wallet size={17} className="field-icon" />
                    <input id="auth-budget" type="number" value={budget} onChange={(e) => setBudget(e.target.value)} />
                  </div>
                </div>
              </div>
            </>
          )}

          {/* Sign-up is tall: Email + Password share a row there so the
              whole form fits the viewport without scrolling. Login keeps
              the roomier stacked layout (display:contents wrapper). */}
          <div className={mode === 'signup' ? 'field-row' : 'auth-credentials'}>
          <div className="field">
            <label htmlFor="auth-email">Email</label>
            <div className="field-iconwrap">
              <Mail size={17} className="field-icon" />
              <input id="auth-email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" autoComplete="email" />
            </div>
          </div>
          <div className="field">
            <label htmlFor="auth-password">Password</label>
            <div className="password-wrap field-iconwrap">
              <Lock size={17} className="field-icon" />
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
          </div>
          <button type="submit" className="btn-primary auth-submit" disabled={busy}>
            {busy ? 'Please wait...' : mode === 'login' ? 'Log In' : 'Create Account'}
            {!busy && <ArrowRight size={17} />}
          </button>
        </form>
      </div>
    </div>
  );
}
