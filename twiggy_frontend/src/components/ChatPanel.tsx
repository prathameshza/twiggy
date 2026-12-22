import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  AlertTriangle, BookOpen, Bot, ClipboardCheck, Eye, Mic, MicOff, PackageCheck,
  Search, Send, ShoppingCart, Trash2, Truck, UtensilsCrossed, Volume2, VolumeX, Wrench, XCircle,
} from 'lucide-react';
import { api, streamChat } from '../api/client';
import type { CartState, ChatMessage, Order, OrderPreview, ToolTraceEntry } from '../types';

interface Props {
  onCartUpdate: (c: CartState) => void;
  onPreview: (p: OrderPreview) => void;
  onOrderPlaced: (o: Order) => void;
}

const SUGGESTIONS = [
  'Order something spicy veg under ₹300 in 30 min',
  'Kuch light Jain lunch suggest karo',
  'Show top-rated South Indian restaurants',
];

const TOOL_META: Record<string, { label: string; Icon: any }> = {
  search_restaurants: { label: 'Searched restaurants', Icon: Search },
  get_menu: { label: 'Viewed menu', Icon: BookOpen },
  add_to_cart: { label: 'Added to cart', Icon: ShoppingCart },
  update_cart_item: { label: 'Updated cart', Icon: ShoppingCart },
  view_cart: { label: 'Viewed cart', Icon: Eye },
  preview_order: { label: 'Order preview', Icon: ClipboardCheck },
  place_order: { label: 'Placed order', Icon: PackageCheck },
  track_order: { label: 'Tracked order', Icon: Truck },
  cancel_order: { label: 'Cancelled order', Icon: XCircle },
};

function formatArgs(args: Record<string, unknown>): string {
  return Object.entries(args || {})
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => `${k}=${typeof v === 'object' ? JSON.stringify(v) : String(v)}`)
    .join(' · ');
}

function summarizeResult(entry: ToolTraceEntry): string {
  const r = (entry.result || {}) as Record<string, any>;
  if (r.ok === false || r.error) return String(r.message || r.error || 'Tool failed');
  switch (entry.name) {
    case 'search_restaurants': {
      const names = (r.restaurants || []).slice(0, 3).map((x: any) => x.name).filter(Boolean);
      return `Found ${r.count ?? (r.restaurants || []).length} in ${r.city || ''}${names.length ? ` — ${names.join(', ')}` : ''}`;
    }
    case 'get_menu': {
      const rest = r.restaurant?.name || entry.args.restaurant_id || 'Menu';
      return `${rest} · ${r.count ?? 0} matching dish${r.count === 1 ? '' : 'es'}`;
    }
    case 'add_to_cart':
    case 'update_cart_item': {
      const items = (r.items || []).map((i: any) => `${i.quantity}x ${i.name}`).join(', ');
      return `${items || 'Cart updated'}${r.total ? ` · ₹${r.total}` : ''}`;
    }
    case 'view_cart':
      return r.empty ? 'Cart is empty' : `${(r.items || []).length} item(s) · ₹${r.total}`;
    case 'preview_order':
      return `₹${r.total} · ${(r.items || []).length} item(s) · ETA ${r.eta_minutes} min`;
    case 'place_order':
      return `${r.id || 'Order placed'} · ₹${r.total_amount} · ${r.status || ''}`;
    case 'track_order':
    case 'cancel_order':
      return `${r.id || ''} · ${r.status || ''}`.trim();
    default:
      return r.message ? String(r.message) : JSON.stringify(r).slice(0, 160);
  }
}

function renderInline(text: string): ReactNode {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).filter(Boolean);
  return parts.map((part, i) => {
    if (part.startsWith('**')) return <strong key={i}>{part.slice(2, -2)}</strong>;
    if (part.startsWith('`')) return <code key={i} className="rich-code">{part.slice(1, -1)}</code>;
    return <span key={i}>{part}</span>;
  });
}

function renderRichText(text: string): ReactNode {
  const lines = text.split('\n');
  const blocks: ReactNode[] = [];
  let list: string[] = [];
  const flush = () => {
    if (list.length) {
      blocks.push(<ul key={`ul-${blocks.length}`} className="rich-list">{list.map((li, i) => <li key={i}>{renderInline(li)}</li>)}</ul>);
      list = [];
    }
  };
  lines.forEach((line, idx) => {
    const bullet = line.match(/^\s*[-•]\s+(.*)$/);
    if (bullet) {
      list.push(bullet[1]);
      if (idx === lines.length - 1) flush();
      return;
    }
    flush();
    if (line.trim()) blocks.push(<p key={idx} className="rich-p">{renderInline(line)}</p>);
  });
  flush();
  return blocks;
}

export function ChatPanel({ onCartUpdate, onPreview, onOrderPlaced }: Props) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [activeTool, setActiveTool] = useState<string | null>(null);
  const [listening, setListening] = useState(false);
  const [speakReplies, setSpeakReplies] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const recognitionRef = useRef<any>(null);
  const baseTranscriptRef = useRef('');
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    api.getChatHistory()
      .then((res) => {
        setMessages(
          res.messages.map((m, idx) => ({
            id: `hist-${idx}`,
            role: m.role,
            content: m.content,
            tool_trace: m.tool_trace || [],
          }))
        );
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, activeTool]);

  const speak = (text: string) => {
    if (!speakReplies || !('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text.slice(0, 320));
    utter.rate = 1.05;
    window.speechSynthesis.speak(utter);
  };

  useEffect(() => () => {
    try { recognitionRef.current?.stop(); } catch { /* already stopped */ }
  }, []);

  const toggleVoiceInput = () => {
    const SR = (window as unknown as { SpeechRecognition?: any; webkitSpeechRecognition?: any }).SpeechRecognition
      || (window as unknown as { webkitSpeechRecognition?: any }).webkitSpeechRecognition;
    if (!SR) {
      setVoiceError('Voice input is not supported in this browser. Try Chrome or Edge.');
      return;
    }
    if (listening) {
      try { recognitionRef.current?.stop(); } catch { /* onend resets state */ }
      return;
    }
    setVoiceError(null);
    baseTranscriptRef.current = input.trim();
    const rec = new SR();
    rec.lang = 'en-IN';
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    rec.onresult = (event: any) => {
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const res = event.results[i];
        const txt = res?.[0]?.transcript || '';
        if (res?.isFinal) {
          const clean = txt.trim();
          if (clean) baseTranscriptRef.current = baseTranscriptRef.current ? `${baseTranscriptRef.current} ${clean}` : clean;
        } else {
          interim += txt;
        }
      }
      const base = baseTranscriptRef.current;
      const interimClean = interim.trim();
      setInput(interimClean ? (base ? `${base} ${interimClean}` : interimClean) : base);
    };
    rec.onerror = (event: any) => {
      const code = event?.error as string | undefined;
      if (code && code !== 'aborted') {
        setVoiceError(
          code === 'not-allowed' || code === 'service-not-allowed'
            ? 'Microphone permission denied — allow microphone access for this site in your browser settings, then try again.'
            : code === 'no-speech'
              ? "Didn't catch that — tap the mic and try again."
              : code === 'network'
                ? 'Speech service network error — check your connection and try again.'
                : `Voice input error: ${code}`,
        );
      }
      setListening(false);
      recognitionRef.current = null;
    };
    rec.onend = () => {
      setListening(false);
      recognitionRef.current = null;
      setInput(baseTranscriptRef.current);
    };
    recognitionRef.current = rec;
    setListening(true);
    try {
      rec.start();
    } catch {
      setVoiceError('Could not start voice input — it may already be running. Tap the mic again.');
      setListening(false);
      recognitionRef.current = null;
    }
  };

  const sendMessage = async (textOverride?: string) => {
    const text = (textOverride ?? input).trim();
    if (!text || sending) return;
    setInput('');
    setSending(true);
    setActiveTool(null);

    const userMsg: ChatMessage = { id: `u-${Date.now()}`, role: 'user', content: text };
    const assistantId = `a-${Date.now()}`;
    const liveTrace: ToolTraceEntry[] = [];

    setMessages((prev) => [
      ...prev,
      userMsg,
      { id: assistantId, role: 'assistant', content: '', tool_trace: [], streaming: true },
    ]);

    await streamChat(text, {
      onToolStart: (t) => setActiveTool(t.name),
      onToolEnd: (entry) => {
        liveTrace.push(entry);
        setActiveTool(null);
        setMessages((prev) =>
          prev.map((m) => (m.id === assistantId ? { ...m, tool_trace: [...liveTrace] } : m))
        );
      },
      onCartUpdate,
      onPreview,
      onOrderPlaced,
      onTextDelta: (delta) => {
        setMessages((prev) =>
          prev.map((m) => (m.id === assistantId ? { ...m, content: m.content + delta } : m))
        );
      },
      onDone: (payload) => {
        setActiveTool(null);
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId
              ? { ...m, content: payload.reply, tool_trace: payload.tool_trace, streaming: false }
              : m
          )
        );
        speak(payload.reply);
      },
      onError: (msg) => {
        setActiveTool(null);
        setMessages((prev) =>
          prev.map((m) => (m.id === assistantId ? { ...m, content: `Error: ${msg}`, streaming: false } : m))
        );
      },
    });

    setSending(false);
  };

  const clearHistory = async () => {
    await api.clearChatHistory();
    setMessages([]);
  };

  return (
    <div className="chat-panel">
      <div className="chat-messages">
        {messages.length === 0 && (
          <div style={{ color: 'var(--muted)', fontSize: 14, margin: 'auto', textAlign: 'center', maxWidth: 420 }}>
            <div className="empty-icon"><UtensilsCrossed size={24} /></div>
            <div style={{ fontSize: 22, fontWeight: 700, color: 'var(--text)', marginBottom: 6 }}>
              What are you craving today?
            </div>
            Genie respects your diet, allergens, and budget — and always previews before ordering.
          </div>
        )}

        {messages.map((m) => (
          <div key={m.id} className={`msg ${m.role === 'user' ? 'msg-user' : 'msg-assistant'}`}>
            {m.role === 'assistant' && (
              <div className="msg-head"><Bot size={13} /> Genie</div>
            )}
            <div>{m.role === 'assistant' ? renderRichText(m.content || (m.streaming ? 'Thinking…' : '')) : (m.content || '')}</div>
            {m.role === 'assistant' && m.tool_trace && m.tool_trace.length > 0 && (
              <div className="trace-box">
                <div className="trace-head"><Wrench size={12} /> Tool trace · {m.tool_trace.length} call{m.tool_trace.length === 1 ? '' : 's'}</div>
                {m.tool_trace.map((tr, i) => {
                  const meta = TOOL_META[tr.name] || { label: tr.name, Icon: Wrench };
                  const Icon = meta.Icon;
                  const isErr = (tr.result as any)?.ok === false || !!(tr.result as any)?.error;
                  const argsText = formatArgs(tr.args as Record<string, unknown>);
                  return (
                    <div key={i} className={`trace-entry${isErr ? ' trace-error' : ''}`}>
                      <div className="trace-entry-main">
                        <span className="trace-icon">{isErr ? <AlertTriangle size={13} /> : <Icon size={13} />}</span>
                        <span className="trace-text">
                          <strong>{meta.label}</strong>
                          <span className="trace-summary">{summarizeResult(tr)}</span>
                        </span>
                      </div>
                      {argsText && <div className="trace-args">{argsText}</div>}
                      <details className="trace-raw">
                        <summary>Raw JSON</summary>
                        <pre>{JSON.stringify(tr.result, null, 2)}</pre>
                      </details>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ))}

        {activeTool && (
          <div className="badge badge-accent" style={{ alignSelf: 'flex-start' }}>
            Running {activeTool}...
          </div>
        )}
        <div ref={endRef} />
      </div>

      {messages.length < 2 && (
        <div className="quick-chips">
          {SUGGESTIONS.map((s) => (
            <button key={s} className="chip" onClick={() => sendMessage(s)}>{s}</button>
          ))}
        </div>
      )}

      {(listening || voiceError) && (
        <div className={voiceError ? 'voice-error' : 'voice-status'} role="status">
          {voiceError || 'Listening… speak now in English or Hinglish, then tap the mic to stop.'}
        </div>
      )}

      <div className="chat-input-bar">
        <button className={`btn-ghost${listening ? ' mic-active' : ''}`} title={listening ? 'Stop listening' : 'Voice input'} aria-pressed={listening} onClick={toggleVoiceInput}>
          {listening ? <MicOff size={16} color="#ef4444" /> : <Mic size={16} />}
        </button>
        <button className="btn-ghost" title="Speak replies" onClick={() => setSpeakReplies((v) => !v)}>
          {speakReplies ? <Volume2 size={16} color="#ff6b2c" /> : <VolumeX size={16} />}
        </button>
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && sendMessage()}
          placeholder="Ask Genie in English or Hinglish..."
          disabled={sending}
        />
        <button className="btn-primary" onClick={() => sendMessage()} disabled={sending || !input.trim()}>
          <Send size={16} />
        </button>
        <button className="btn-ghost" title="Clear chat" onClick={clearHistory} disabled={sending}>
          <Trash2 size={16} />
        </button>
      </div>
    </div>
  );
}
