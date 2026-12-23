import { useState } from 'react';
import { api, setToken } from '../api/client';
import type { Diet, UserProfile } from '../types';

interface Props {
  onAuth: (user: UserProfile) => void;
}

const CITIES = ['Bengaluru', 'Mumbai', 'Delhi', 'Pune', 'Hyderabad', 'Chennai'];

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
      <div className="auth-card">
        <div className="auth-brand">
          <img className="auth-brand-mark" src="/logo-mark.png" alt="Twiggy logo" />
          <img className="auth-brand-word" src="/logo-wordmark-white.png" alt="Twiggy" />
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
