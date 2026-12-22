import { useState } from 'react';
import { api } from '../api/client';
import type { Diet, UserProfile } from '../types';

interface Props {
  user: UserProfile;
  onSaved: (u: UserProfile) => void;
  onClose: () => void;
}

const CITIES = ['Bengaluru', 'Mumbai', 'Delhi', 'Pune', 'Hyderabad', 'Chennai'];

export function ProfileModal({ user, onSaved, onClose }: Props) {
  const [name, setName] = useState(user.name);
  const [city, setCity] = useState(user.city);
  const [address, setAddress] = useState(user.address);
  const [diet, setDiet] = useState<Diet>(user.diet);
  const [allergensText, setAllergensText] = useState(user.allergens.join(', '));
  const [budget, setBudget] = useState(String(user.default_budget));
  const [saving, setSaving] = useState(false);

  const handleSave = async () => {
    setSaving(true);
    try {
      const allergens = allergensText.split(',').map((s) => s.trim()).filter(Boolean);
      const res = await api.updateProfile({
        name,
        city,
        address,
        diet,
        allergens,
        default_budget: Math.max(50, Number(budget) || 500),
      });
      onSaved(res.user);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h3 style={{ marginTop: 0 }}>Profile & Guardrails</h3>
        <div className="auth-form">
          <div className="field">
            <label>Name</label>
            <input value={name} onChange={(e) => setName(e.target.value)} />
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
            <label>Delivery Address (locked server-side)</label>
            <input value={address} onChange={(e) => setAddress(e.target.value)} />
          </div>
          <div className="field-row">
            <div className="field">
              <label>Allergens (comma separated)</label>
              <input value={allergensText} onChange={(e) => setAllergensText(e.target.value)} placeholder="peanut, dairy" />
            </div>
            <div className="field">
              <label>Default Budget (₹)</label>
              <input type="number" value={budget} onChange={(e) => setBudget(e.target.value)} />
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 8 }}>
            <button className="btn-ghost" onClick={onClose}>Cancel</button>
            <button className="btn-primary" onClick={handleSave} disabled={saving}>
              {saving ? 'Saving...' : 'Save'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
