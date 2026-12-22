import { useEffect, useRef, useState } from 'react';
import { Mic, MicOff, Send, Trash2, Volume2, VolumeX } from 'lucide-react';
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

export function ChatPanel({ onCartUpdate, onPreview, onOrderPlaced }: Props) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [activeTool, setActiveTool] = useState<string | null>(null);
  const [listening, setListening] = useState(false);
  const [speakReplies, setSpeakReplies] = useState(false);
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

  const toggleVoiceInput = () => {
    const SR = (window as unknown as { SpeechRecognition?: any; webkitSpeechRecognition?: any }).SpeechRecognition
      || (window as unknown as { webkitSpeechRecognition?: any }).webkitSpeechRecognition;
    if (!SR) {
      alert('Voice input is not supported in this browser. Try Chrome or Edge.');
      return;
    }
    if (listening) {
      setListening(false);
      return;
    }
    const rec = new SR();
    rec.lang = 'en-IN';
    rec.interimResults = false;
    setListening(true);
    rec.onresult = (event: any) => {
      const transcript = event.results?.[0]?.[0]?.transcript || '';
      if (transcript) setInput((prev) => (prev ? `${prev} ${transcript}` : transcript));
    };
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);
    rec.start();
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
            <div style={{ fontSize: 22, fontWeight: 700, color: 'var(--text)', marginBottom: 6 }}>
              What are you craving today?
            </div>
            Genie respects your diet, allergens, and budget — and always previews before ordering.
          </div>
        )}

        {messages.map((m) => (
          <div key={m.id} className={`msg ${m.role === 'user' ? 'msg-user' : 'msg-assistant'}`}>
            <div>{m.content || (m.streaming ? 'Thinking...' : '')}</div>
            {m.role === 'assistant' && m.tool_trace && m.tool_trace.length > 0 && (
              <details className="trace-box">
                <summary className="trace-summary">
                  Tool trace ({m.tool_trace.length} call{m.tool_trace.length === 1 ? '' : 's'})
                </summary>
                {m.tool_trace.map((tr, i) => (
                  <div key={i} className="trace-item">
                    <strong>{tr.name}</strong>({JSON.stringify(tr.args)})
                    <div>→ {JSON.stringify(tr.result).slice(0, 240)}</div>
                  </div>
                ))}
              </details>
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

      <div className="chat-input-bar">
        <button className="btn-ghost" title="Voice input" onClick={toggleVoiceInput}>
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
