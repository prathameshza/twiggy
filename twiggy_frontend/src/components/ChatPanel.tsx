import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  AlertTriangle, BookOpen, Bot, Check, ChevronDown, ClipboardCheck, Eye, LoaderCircle, Mic, MicOff, PackageCheck,
  RefreshCw, Search, Send, ShoppingCart, Trash2, Truck, UtensilsCrossed, Volume2, VolumeX, Wrench, XCircle,
} from 'lucide-react';
import { api, getToken, streamChat } from '../api/client';
import type { CartState, ChatMessage, Order, OrderPreview, ToolTraceEntry, UserProfile } from '../types';

type VoiceLang = 'auto' | 'english' | 'hinglish';

interface Props {
  user?: UserProfile | null;
  orders?: Order[];
  onCartUpdate: (c: CartState) => void;
  onPreview: (p: OrderPreview) => void;
  onOrderPlaced: (o: Order) => void;
}

function buildTemplateSuggestions(user?: UserProfile | null, orders?: Order[] | null): string[] {
  const city = user?.city || 'your city';
  const diet = user?.diet || 'nonveg';
  const dietWord = diet === 'jain' ? 'Jain ' : diet === 'veg' ? 'veg ' : diet === 'eggetarian' ? 'eggetarian ' : '';
  const cap = Math.max(50, (user?.default_budget || 500) - 29);
  const istHour = new Date(Date.now() + 5.5 * 60 * 60 * 1000).getUTCHours();
  const meal = istHour >= 5 && istHour < 11 ? 'breakfast'
    : istHour >= 11 && istHour < 16 ? 'lunch'
    : istHour >= 16 && istHour < 19 ? 'evening snacks'
    : istHour >= 19 && istHour < 23 ? 'dinner' : 'late-night food';
  const pool = [
    `Order something spicy ${dietWord}under ₹${cap} in 30 min`,
    `${meal[0].toUpperCase()}${meal.slice(1)} under ₹${cap} in ${city}`,
    `Show top-rated restaurants in ${city}`,
    `Kuch light ${dietWord}lunch suggest karo`,
    `Something ${dietWord}tasty under ₹${cap} near ${city}`,
    `Best ${meal} options in ${city}`,
  ];
  const picks: string[] = [];
  const lastOrder = (orders || []).find((o) => o.status !== 'CANCELLED');
  if (lastOrder) picks.push(`Order again from ${lastOrder.restaurant_name}`);
  for (const s of [...pool].sort(() => Math.random() - 0.5)) {
    if (picks.length >= 3) break;
    if (!picks.includes(s)) picks.push(s);
  }
  return picks;
}

// Shruti's Hindi model sometimes flips English/Hinglish speech to Devanagari
// on later snapshots, overwriting correct Roman text. Transliterate any
// Devanagari result back to Roman so the input stays in Latin script.
export function transliterateDevanagari(text: string): string {
  if (!/[ऀ-ॿ]/.test(text)) return text;
  const vowels: Record<string, string> = {
    'अ': 'a', 'आ': 'a', 'इ': 'i', 'ई': 'i', 'उ': 'u', 'ऊ': 'u', 'ऋ': 'ri', 'ऌ': 'ri',
    'ए': 'e', 'ऐ': 'ai', 'ओ': 'o', 'औ': 'au', 'ऑ': 'o', 'ॐ': 'om',
  };
  const cons: Record<string, string> = {
    'क': 'k', 'ख': 'kh', 'ग': 'g', 'घ': 'gh', 'ङ': 'ng', 'च': 'ch', 'छ': 'chh', 'ज': 'j', 'झ': 'jh',
    'ञ': 'ny', 'ट': 't', 'ठ': 'th', 'ड': 'd', 'ढ': 'dh', 'ण': 'n', 'त': 't', 'थ': 'th', 'द': 'd',
    'ध': 'dh', 'न': 'n', 'प': 'p', 'फ': 'ph', 'ब': 'b', 'भ': 'bh', 'म': 'm', 'य': 'y', 'र': 'r',
    'ल': 'l', 'व': 'v', 'श': 'sh', 'ष': 'sh', 'स': 's', 'ह': 'h',
  };
  const matras: Record<string, string> = {
    'ा': 'a', 'ि': 'i', 'ी': 'i', 'ु': 'u', 'ू': 'u', 'ृ': 'ri', 'ॄ': 'ri', 'े': 'e', 'ै': 'ai',
    'ो': 'o', 'ौ': 'au', 'ॅ': 'e', 'ॉ': 'o',
  };
  const digits: Record<string, string> = {
    '०': '0', '१': '1', '२': '2', '३': '3', '४': '4', '५': '5', '६': '6', '७': '7', '८': '8', '९': '9',
  };
  // Parse each word into syllable units (onset + vowel), then apply Hindi
  // schwa rules: word-final inherent 'a' is dropped, and a medial inherent
  // 'a' is dropped when the next syllable has a non-schwa vowel
  // (कटली ka-ta-lī -> katli, सपना sa-pa-nā -> sapna, but समझ -> samajh).
  interface Unit { onset: string; vowel: string; schwa: boolean; suffix: string }
  const renderWord = (word: string): string => {
    const units: Unit[] = [];
    let onset = '';
    let suffix = '';
    let i = 0;
    const chars = [...word];
    const flush = (vowel: string, schwa: boolean) => {
      units.push({ onset, vowel, schwa, suffix });
      onset = '';
      suffix = '';
    };
    while (i < chars.length) {
      const ch = chars[i];
      if (cons[ch]) {
        onset += cons[ch];
        i++;
        // conjunct cluster: consonant + halant + consonant...
        while (chars[i] === '्' && cons[chars[i + 1]]) {
          onset += cons[chars[i + 1]];
          i += 2;
        }
        if (chars[i] === '्') i++; // trailing halant: no vowel for this onset
        const next = chars[i];
        if (next && matras[next]) { flush(matras[next], false); i++; }
        else if (next && vowels[next]) { flush('', true); units.push({ onset: '', vowel: vowels[next], schwa: false, suffix: '' }); i++; }
        else flush('a', true); // inherent schwa
        // anusvara/visarga belong to the syllable just flushed
        while (chars[i] === 'ं' || chars[i] === 'ँ' || chars[i] === 'ः') {
          units[units.length - 1].suffix += chars[i] === 'ः' ? 'h' : 'n';
          i++;
        }
        continue;
      }
      if (vowels[ch]) {
        units.push({ onset: '', vowel: vowels[ch], schwa: false, suffix: '' });
        i++;
        while (chars[i] === 'ं' || chars[i] === 'ँ' || chars[i] === 'ः') {
          units[units.length - 1].suffix += chars[i] === 'ः' ? 'h' : 'n';
          i++;
        }
        continue;
      }
      if (digits[ch]) { units.push({ onset: '', vowel: digits[ch], schwa: false, suffix: '' }); i++; continue; }
      if (ch === 'ं' || ch === 'ँ' || ch === 'ः') {
        if (units.length) units[units.length - 1].suffix += ch === 'ः' ? 'h' : 'n';
        i++;
        continue;
      }
      if (ch === '़' || ch === '‍' || ch === '‌') { i++; continue; }
      // any other character (Latin, punctuation): its own unit
      units.push({ onset: ch, vowel: '', schwa: false, suffix: '' });
      i++;
    }
    return units.map((u, idx) => {
      let v = u.vowel;
      if (u.schwa) {
        const isFinal = idx === units.length - 1;
        const next = units[idx + 1];
        if (isFinal || (idx > 0 && next && !next.schwa && next.vowel)) v = '';
      }
      return u.onset + v + u.suffix;
    }).join('');
  };
  const collapsed = text.split(/(\s+)/).map((part) => (/^\s+$/.test(part) || part === '' ? part : renderWord(part))).join('').replace(/ +/g, ' ').trim();
  // English loanwords heard through Hindi phonetics (e.g. फोर्डर/ऑर्टर for
  // "order", में for "me") — restore the intended command words.
  const corrections: Record<string, string> = {
    fordar: 'order', phordar: 'order', forder: 'order', phorder: 'order',
    ortar: 'order', ordar: 'order', men: 'me',
  };
  return collapsed.split(' ').map((w) => corrections[w.toLowerCase()] ?? w).join(' ');
}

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
      const rests = Array.isArray(r.restaurants) && r.restaurants.length > 1 ? ` · ${r.restaurants.length} restaurants` : '';
      return `${items || 'Cart updated'}${r.total ? ` · ₹${r.total}` : ''}${rests}`;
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

export function ChatPanel({ user, orders, onCartUpdate, onPreview, onOrderPlaced }: Props) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [activeTool, setActiveTool] = useState<string | null>(null);
  const [suggestions, setSuggestions] = useState<string[]>(() => buildTemplateSuggestions(user, orders));
  const [suggestionsLoading, setSuggestionsLoading] = useState(false);
  const llmSuggestionsLoadedRef = useRef(false);
  const [listening, setListening] = useState(false);
  const [speakReplies, setSpeakReplies] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [transcribing, setTranscribing] = useState(false);
  const [voiceStatus, setVoiceStatus] = useState<string | null>(null);
  const [voiceLang, setVoiceLang] = useState<VoiceLang>(() => {
    try {
      const v = localStorage.getItem('twiggy_voice_lang');
      return v === 'english' || v === 'hinglish' || v === 'auto' ? v : 'auto';
    } catch { return 'auto'; }
  });
  const [langPickerOpen, setLangPickerOpen] = useState(false);
  const voiceLangRef = useRef<VoiceLang>('auto');
  const shrutiLangRef = useRef<string | null>(null);
  const shrutiWorkerRef = useRef<Worker | null>(null);
  const shrutiReadyRef = useRef(false);
  const shrutiInitPromiseRef = useRef<Promise<boolean> | null>(null);
  const shrutiWaitersRef = useRef(new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>());
  const shrutiNextIdRef = useRef(1);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const shrutiNodeRef = useRef<any>(null);
  const shrutiSourceRef = useRef<any>(null);
  const shrutiBlocksRef = useRef<Float32Array[]>([]);
  const shrutiBusyRef = useRef(false);
  const shrutiTimerRef = useRef<number | null>(null);
  const recognitionRef = useRef<any>(null);
  const mediaRecorderRef = useRef<any>(null);
  const mediaChunksRef = useRef<Blob[]>([]);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const baseTranscriptRef = useRef('');
  const listeningRef = useRef(false);
  const stopRequestedRef = useRef(false);
  const segmentTimerRef = useRef<number | null>(null);
  const mediaMimeRef = useRef('');
  const voiceModeRef = useRef<'sr' | 'recorder' | 'shruti' | 'live' | null>(null);
  const liveWsRef = useRef<WebSocket | null>(null);
  const liveCtxRef = useRef<AudioContext | null>(null);
  const liveNodeRef = useRef<any>(null);
  const liveSourceRef = useRef<any>(null);
  const liveStartResolveRef = useRef<((ok: boolean) => void) | null>(null);
  const liveSetupDoneRef = useRef(false);
  const liveStoppingRef = useRef(false);
  const liveQueueRef = useRef<string[]>([]);
  const livePendingPcmRef = useRef<Int16Array>(new Int16Array(0));
  const liveResampleRef = useRef<{ buf: Float32Array; phase: number }>({ buf: new Float32Array(0), phase: 0 });
  const liveInterimRef = useRef('');
  const liveFinalWaitersRef = useRef<Array<() => void>>([]);
  const srUnavailableRef = useRef((() => {
    try { return localStorage.getItem('twiggy_sr_unavailable') === '1'; } catch { return false; }
  })());
  const segmentSeqRef = useRef(0);
  const nextAppendSeqRef = useRef(0);
  const segmentResultsRef = useRef(new Map<number, string>());
  const pendingUploadsRef = useRef(0);
  const endRef = useRef<HTMLDivElement>(null);
  const messagesRef = useRef<HTMLDivElement>(null);
  const nearBottomRef = useRef(true);
  const [showScrollBtn, setShowScrollBtn] = useState(false);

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

  const loadSuggestions = useCallback(async () => {
    setSuggestionsLoading(true);
    try {
      const res = await api.suggestions();
      if (res.suggestions?.length) {
        llmSuggestionsLoadedRef.current = true;
        setSuggestions(res.suggestions.slice(0, 3));
      }
    } catch {
      setSuggestions(buildTemplateSuggestions(user, orders));
    } finally {
      setSuggestionsLoading(false);
    }
  }, [user]);

  useEffect(() => { void loadSuggestions(); }, [loadSuggestions]);

  // Initial templates are built at mount, possibly before orders arrive;
  // rebuild them once orders land (until LLM suggestions take over).
  useEffect(() => {
    if (orders?.length && !llmSuggestionsLoadedRef.current) {
      setSuggestions(buildTemplateSuggestions(user, orders));
    }
  }, [orders, user]);

  useEffect(() => {
    // Only follow the tail when the user is already near the bottom.
    // (Unconditional scrollIntoView on every streaming delta fought the
    // user's own scrolling and made the chat feel stuck at the bottom.)
    if (!nearBottomRef.current) return;
    endRef.current?.scrollIntoView({ behavior: 'auto', block: 'end' });
  }, [messages, activeTool]);

  const handleMessagesScroll = () => {
    const el = messagesRef.current;
    if (!el) return;
    const dist = el.scrollHeight - el.scrollTop - el.clientHeight;
    nearBottomRef.current = dist < 140;
    setShowScrollBtn(dist >= 140);
  };

  const scrollToBottom = () => {
    nearBottomRef.current = true;
    setShowScrollBtn(false);
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  };

  const speak = (text: string) => {
    if (!speakReplies || !('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text.slice(0, 320));
    utter.rate = 1.05;
    window.speechSynthesis.speak(utter);
  };

  useEffect(() => () => {
    stopRequestedRef.current = true;
    if (segmentTimerRef.current) window.clearTimeout(segmentTimerRef.current);
    if (shrutiTimerRef.current) window.clearInterval(shrutiTimerRef.current);
    try { mediaRecorderRef.current?.stop(); } catch { /* already stopped */ }
    try { recognitionRef.current?.stop(); } catch { /* already stopped */ }
    try { shrutiNodeRef.current?.port.postMessage('stop'); } catch { /* already stopped */ }
    mediaStreamRef.current?.getTracks().forEach((t) => t.stop());
    try { void audioCtxRef.current?.close(); } catch { /* already closed */ }
    try { shrutiWorkerRef.current?.terminate(); } catch { /* already terminated */ }
  }, []);

  const appendTranscript = (text: string) => {
    const cleanRaw = text.trim();
    if (!cleanRaw || /^\d{1,2}:\d{2}(:\d{2})?$/.test(cleanRaw)) return;
    // Strip timecode artifacts some engines embed in transcripts
    // (e.g. "00:00:546 - 00:02:186") before dedupe/append.
    const clean = cleanRaw
      .replace(/\b\d{1,2}:\d{2}:\d{2,3}(?:[.,]\d+)?\s*(?:-|–|to)\s*\d{1,2}:\d{2}:\d{2,3}(?:[.,]\d+)?/g, ' ')
      .replace(/\b\d{1,2}:\d{2}:\d{2,3}(?:[.,]\d+)?(?![\d:])/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!clean) return;
    // Drop the longest prefix of the new text that already appears contiguously
    // in the recent transcript. This stops duplication when a segment (or an
    // SR->fallback handover, or a restarted SR session) re-transcribes words
    // that are already committed — even with filler words in between, e.g.
    // seg2 returning "suggest me khanda poha" when "suggest me khanda" is
    // already there, or SR re-emitting the same final result twice.
    const wordsOf = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}\s']/gu, '').split(/\s+/).filter(Boolean);
    const baseWords = wordsOf(baseTranscriptRef.current);
    const newWords = wordsOf(clean);
    const recent = baseWords.slice(-15);
    let overlap = 0;
    const maxOverlap = Math.min(recent.length, newWords.length);
    for (let k = maxOverlap; k > 0; k--) {
      const prefix = newWords.slice(0, k).join(' ');
      let found = false;
      for (let i = 0; i + k <= recent.length; i++) {
        if (recent.slice(i, i + k).join(' ') === prefix) { found = true; break; }
      }
      if (found) { overlap = k; break; }
    }
    const remaining = overlap ? clean.split(/\s+/).slice(overlap).join(' ') : clean;
    if (!remaining.trim()) return;
    baseTranscriptRef.current = baseTranscriptRef.current ? `${baseTranscriptRef.current} ${remaining}` : remaining;
    setInput(baseTranscriptRef.current);
    setVoiceError(null);
  };

  const drainSegments = () => {
    while (segmentResultsRef.current.has(nextAppendSeqRef.current)) {
      const text = segmentResultsRef.current.get(nextAppendSeqRef.current) || '';
      segmentResultsRef.current.delete(nextAppendSeqRef.current);
      nextAppendSeqRef.current++;
      appendTranscript(text);
    }
  };

  const transcribeSegment = async (blob: Blob, seq: number) => {
    pendingUploadsRef.current++;
    setTranscribing(true);
    let text = '';
    try {
      const doFetch = () => {
        const form = new FormData();
        const ext = blob.type.includes('mp4') ? 'm4a' : blob.type.includes('ogg') ? 'ogg' : 'webm';
        form.append('file', blob, `voice.${ext}`);
        form.append('context', baseTranscriptRef.current.slice(-300));
        const token = getToken();
        return fetch('/api/chat/transcribe', {
          method: 'POST',
          headers: token ? { Authorization: `Bearer ${token}` } : {},
          body: form,
        });
      };
      let res = await doFetch();
      if (res.status === 429 || res.status === 502 || res.status === 503) {
        await new Promise((r) => setTimeout(r, 900));
        res = await doFetch();
      }
      if (!res.ok) {
        let msg = `Transcription failed (${res.status})`;
        try {
          const data = await res.json();
          msg = data?.detail?.message || data?.detail || msg;
        } catch { /* keep default message */ }
        setVoiceError(typeof msg === 'string' ? msg : 'Transcription failed — please try again or type your order.');
      } else {
        const data = await res.json();
        text = data.text || '';
        setVoiceError(null);
      }
    } catch {
      setVoiceError('Transcription network error — check your connection and try again.');
    } finally {
      pendingUploadsRef.current = Math.max(0, pendingUploadsRef.current - 1);
      if (pendingUploadsRef.current === 0) setTranscribing(false);
      segmentResultsRef.current.set(seq, text);
      drainSegments();
    }
  };

  const startSegment = () => {
    const stream = mediaStreamRef.current;
    if (!stream) return;
    const mime = mediaMimeRef.current;
    const rec: any = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
    mediaChunksRef.current = [];
    rec.ondataavailable = (e: any) => { if (e.data?.size) mediaChunksRef.current.push(e.data); };
    rec.onstop = () => {
      if (segmentTimerRef.current) { window.clearTimeout(segmentTimerRef.current); segmentTimerRef.current = null; }
      mediaRecorderRef.current = null;
      const blob = new Blob(mediaChunksRef.current, { type: mime || rec.mimeType || 'audio/webm' });
      mediaChunksRef.current = [];
      if (blob.size > 0) {
        const seq = segmentSeqRef.current++;
        void transcribeSegment(blob, seq);
      }
      if (listeningRef.current && !stopRequestedRef.current) {
        startSegment();
      } else {
        listeningRef.current = false;
        setListening(false);
      }
    };
    mediaRecorderRef.current = rec;
    rec.start();
    segmentTimerRef.current = window.setTimeout(() => {
      if (rec.state === 'recording') { try { rec.stop(); } catch { /* already stopped */ } }
    }, 3000);
  };

  const startRecording = async () => {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    mediaStreamRef.current = stream;
    mediaMimeRef.current = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4'].find((m) => {
      try { return MediaRecorder.isTypeSupported(m); } catch { return false; }
    }) || '';
    stopRequestedRef.current = false;
    voiceModeRef.current = 'recorder';
    listeningRef.current = true;
    setListening(true);
    startSegment();
  };

  const startSpeechRecognition = () => {
    const SR = (window as unknown as { SpeechRecognition?: any; webkitSpeechRecognition?: any }).SpeechRecognition
      || (window as unknown as { webkitSpeechRecognition?: any }).webkitSpeechRecognition;
    if (!SR) {
      setVoiceError('Voice input is not supported in this browser. Try Chrome or Edge.');
      return;
    }
    const rec = new SR();
    rec.lang = voiceLangRef.current === 'english' ? 'en-US' : 'en-IN';
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    rec.onresult = (event: any) => {
      let interim = '';
      for (let i = event.resultIndex; i < event.resultIndex + (event.results?.length || 0) && i < event.results.length; i++) {
        const res = event.results[i];
        const txt = res?.[0]?.transcript || '';
        if (res?.isFinal) {
          appendTranscript(txt);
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
      recognitionRef.current = null;
      // Chrome's speech service unreachable (blocked/offline/Brave): seamlessly
      // fall back to live chunked MediaRecorder transcription — still word-by-word
      // as each 2s segment completes, without the user tapping again.
      if (code === 'network' || code === 'service-not-allowed') {
        // Always remember this browser's SR service is unreachable so later
        // taps skip it — even if the user already tapped stop (the error can
        // arrive after stopVoiceCapture set stopRequestedRef).
        srUnavailableRef.current = true;
        try { localStorage.setItem('twiggy_sr_unavailable', '1'); } catch { /* storage unavailable */ }
      }
      if ((code === 'network' || code === 'service-not-allowed') && !stopRequestedRef.current) {
        voiceModeRef.current = 'shruti'; // set synchronously so SR onend (same tick) cannot restart SR
        const micError = (e: any) => {
          const name = e?.name as string | undefined;
          setVoiceError(
            name === 'NotAllowedError' || name === 'SecurityError'
              ? 'Microphone permission denied — allow microphone access for this site in your browser settings, then try again.'
              : name === 'NotFoundError' || name === 'OverconstrainedError'
                ? 'No microphone found — connect a mic and try again.'
                : 'Could not start the microphone — please try again.',
          );
          voiceModeRef.current = null;
          listeningRef.current = false;
          setListening(false);
        };
        void (async () => {
          // English: chunked Gemini transcription next — Shruti's Hindi model
          // flips English speech to Devanagari on later snapshots. Other
          // modes keep Shruti primary (its snapshots are transliterated).
          const md = (navigator as any).mediaDevices;
          if (voiceLangRef.current === 'english' && md?.getUserMedia && Boolean((window as any).MediaRecorder)) {
            try {
              await startRecording();
              return;
            } catch (e: any) {
              const name = e?.name as string | undefined;
              if (name === 'NotAllowedError' || name === 'SecurityError' || name === 'NotFoundError' || name === 'OverconstrainedError') {
                micError(e);
                return;
              }
              // fall through to Shruti
            }
          }
          try {
            if (await startShrutiRecording(voiceLangRef.current)) return;
          } catch (e: any) {
            micError(e);
            return;
          }
          try {
            await startRecording();
          } catch (e: any) {
            micError(e);
          }
        })();
        return;
      }
      if (code && code !== 'aborted' && !stopRequestedRef.current) {
        setVoiceError(
          code === 'not-allowed'
            ? 'Microphone permission denied — allow microphone access for this site in your browser settings, then try again.'
            : code === 'no-speech'
              ? "Didn't catch that — keep speaking, or tap the mic again."
              : `Voice input error: ${code}`,
        );
      }
      voiceModeRef.current = null;
      listeningRef.current = false;
      setListening(false);
    };
    rec.onend = () => {
      recognitionRef.current = null;
      if (voiceModeRef.current !== 'sr') return; // chunked recorder took over
      if (listeningRef.current && !stopRequestedRef.current) {
        startSpeechRecognition();
        return;
      }
      voiceModeRef.current = null;
      listeningRef.current = false;
      setListening(false);
      setInput(baseTranscriptRef.current);
    };
    recognitionRef.current = rec;
    stopRequestedRef.current = false;
    voiceModeRef.current = 'sr';
    listeningRef.current = true;
    setListening(true);
    try {
      rec.start();
    } catch {
      setVoiceError('Could not start voice input — it may already be running. Tap the mic again.');
      listeningRef.current = false;
      setListening(false);
      recognitionRef.current = null;
    }
  };

  // Shruti (Udgam Labs, Apache-2.0): on-device Hindi+English+Hinglish STT.
  // Engine WASM lives in public/shruti/needle; the 29.5 MB Hindi model is
  // downloaded once from Hugging Face into Cache Storage by the worker.
  const SHRUTI_MODEL_URL = 'https://huggingface.co/udgamlabs/Shruti/resolve/main/shruti.cact';
  const SHRUTI_MODEL_SHA256 = 'b189e954aaed4a9fd41acbad3ac05e486381e96325b22a4c695b9ea5153d7065';
  const SHRUTI_MODEL_BYTES = 29546527;

  const ensureShruti = (): Promise<boolean> => {
    if (shrutiReadyRef.current) return Promise.resolve(true);
    if (shrutiInitPromiseRef.current) return shrutiInitPromiseRef.current;
    shrutiInitPromiseRef.current = new Promise<boolean>((resolve) => {
      try {
        setVoiceStatus('Loading on-device voice model (one-time download, ~30 MB)…');
        const worker = new Worker('/shruti-worker.js');
        shrutiWorkerRef.current = worker;
        worker.onmessage = (e: MessageEvent) => {
          const m = e.data || {};
          if (m.type === 'progress') {
            const pct = m.total ? Math.round((m.loaded / m.total) * 100) : 0;
            setVoiceStatus(`Downloading Shruti voice model… ${pct}%`);
          } else if (m.type === 'ready') {
            shrutiReadyRef.current = true;
            setVoiceStatus(null);
            resolve(true);
          } else if (m.type === 'result' || m.type === 'error') {
            const w = shrutiWaitersRef.current.get(m.id);
            if (w) {
              shrutiWaitersRef.current.delete(m.id);
              if (m.type === 'result') w.resolve(m);
              else w.reject(new Error(m.message || 'Shruti error'));
            } else if (m.type === 'error') {
              setVoiceStatus(null);
              resolve(false);
            }
          }
        };
        worker.onerror = () => { setVoiceStatus(null); resolve(false); };
        worker.postMessage({ type: 'init', url: SHRUTI_MODEL_URL, sha256: SHRUTI_MODEL_SHA256, bytes: SHRUTI_MODEL_BYTES });
      } catch {
        setVoiceStatus(null);
        resolve(false);
      }
    });
    return shrutiInitPromiseRef.current;
  };

  const shrutiTranscribe = (pcm16k: Float32Array, language: string | null): Promise<string> => new Promise((resolve, reject) => {
    const worker = shrutiWorkerRef.current;
    if (!worker) { reject(new Error('Shruti not ready')); return; }
    const id = shrutiNextIdRef.current++;
    shrutiWaitersRef.current.set(id, { resolve: (m: any) => resolve(m.text || ''), reject });
    worker.postMessage({ type: 'transcribe', id, pcm: pcm16k, language }, [pcm16k.buffer]);
  });

  const wav16 = (pcm: Float32Array, rate: number): ArrayBuffer => {
    const v = new DataView(new ArrayBuffer(44 + pcm.length * 2));
    const text = (at: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(at + i, s.charCodeAt(i)); };
    text(0, 'RIFF'); v.setUint32(4, 36 + pcm.length * 2, true); text(8, 'WAVE'); text(12, 'fmt ');
    v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true);
    v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); text(36, 'data');
    v.setUint32(40, pcm.length * 2, true);
    for (let i = 0; i < pcm.length; i++) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, pcm[i])) * 0x7fff, true);
    return v.buffer;
  };

  const decodeTo16k = async (data: ArrayBuffer): Promise<Float32Array> => {
    const Offline = (window as any).OfflineAudioContext || (window as any).webkitOfflineAudioContext;
    const audio = await new Offline(1, 1, 16000).decodeAudioData(data);
    if (audio.sampleRate !== 16000) throw new Error('This browser could not convert the audio to 16 kHz.');
    const out = new Float32Array(audio.length);
    for (let c = 0; c < audio.numberOfChannels; c++) {
      const d = audio.getChannelData(c);
      for (let i = 0; i < d.length; i++) out[i] += d[i] / audio.numberOfChannels;
    }
    return out;
  };

  const shrutiSnapshotTranscribe = async (isFinal: boolean) => {
    if (shrutiBusyRef.current) return;
    const blocks = shrutiBlocksRef.current;
    if (!blocks.length) return;
    const rate = audioCtxRef.current?.sampleRate || 48000;
    const totalLen = blocks.reduce((n, b) => n + b.length, 0);
    if (totalLen < 0.3 * rate) return;
    const snapshot = new Float32Array(totalLen);
    let at = 0;
    for (const b of blocks) { snapshot.set(b, at); at += b.length; }
    shrutiBusyRef.current = true;
    try {
      const pcm16 = await decodeTo16k(wav16(snapshot, rate));
      const text = transliterateDevanagari((await shrutiTranscribe(pcm16, shrutiLangRef.current)).trim());
      if (text) {
        const base = baseTranscriptRef.current;
        setInput(base ? `${base} ${text}` : text);
        setVoiceError(null);
      }
    } catch (e: any) {
      if (isFinal) setVoiceError(`Voice transcription failed (${e?.message || 'error'}). Please type your order.`);
    } finally {
      shrutiBusyRef.current = false;
    }
  };

  const startShrutiRecording = async (mode: VoiceLang): Promise<boolean> => {
    if (!(window as any).isSecureContext) {
      setVoiceError('Voice input needs a secure page (https or localhost).');
      return false;
    }
    if (!(await ensureShruti())) return false;
    const AC = (window as any).AudioContext || (window as any).webkitAudioContext;
    if (!AC) return false;
    const ctx = new AC();
    audioCtxRef.current = ctx;
    const resumed = ctx.resume();
    let media: MediaStream;
    try {
      media = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
    } catch (e) {
      try { await ctx.close(); } catch { /* ignore */ }
      audioCtxRef.current = null;
      throw e;
    }
    await resumed;
    await ctx.audioWorklet.addModule('/capture-worklet.js');
    const node = new AudioWorkletNode(ctx, 'shruti-capture');
    shrutiNodeRef.current = node;
    shrutiBlocksRef.current = [];
    node.port.onmessage = (e: MessageEvent) => { shrutiBlocksRef.current.push(e.data as Float32Array); };
    const source = ctx.createMediaStreamSource(media);
    shrutiSourceRef.current = source;
    mediaStreamRef.current = media;
    const mute = ctx.createGain();
    mute.gain.value = 0;
    source.connect(node);
    node.connect(mute);
    mute.connect(ctx.destination);
    stopRequestedRef.current = false;
    shrutiLangRef.current = mode === 'english' ? 'en' : null;
    voiceModeRef.current = 'shruti';
    listeningRef.current = true;
    setListening(true);
    shrutiTimerRef.current = window.setInterval(() => { void shrutiSnapshotTranscribe(false); }, 2500);
    return true;
  };

  const stopShrutiRecording = async () => {
    if (shrutiTimerRef.current) { window.clearInterval(shrutiTimerRef.current); shrutiTimerRef.current = null; }
    try { shrutiNodeRef.current?.port.postMessage('stop'); } catch { /* already stopped */ }
    await new Promise((r) => setTimeout(r, 80));
    try { shrutiSourceRef.current?.disconnect(); } catch { /* already disconnected */ }
    try { shrutiNodeRef.current?.disconnect(); } catch { /* already disconnected */ }
    mediaStreamRef.current?.getTracks().forEach((t) => t.stop());
    mediaStreamRef.current = null;
    try { await audioCtxRef.current?.close(); } catch { /* already closed */ }
    audioCtxRef.current = null;
    shrutiNodeRef.current = null;
    shrutiSourceRef.current = null;
    listeningRef.current = false;
    voiceModeRef.current = null;
    setListening(false);
    await shrutiSnapshotTranscribe(true);
  };

  // Gemini Transcribe Live (gemini-transcribe-live-1): low-latency streaming
  // STT over a bidirectional WebSocket. The browser connects directly to the
  // Live API's constrained endpoint with a short-lived ephemeral token minted
  // by the backend; PCM16 16 kHz audio streams in 100 ms chunks, and the
  // server returns interim hypotheses plus finalized transcript segments.
  const cleanupLiveCapture = () => {
    try { liveNodeRef.current?.port.postMessage('stop'); } catch { /* already stopped */ }
    try { liveSourceRef.current?.disconnect(); } catch { /* already disconnected */ }
    try { liveNodeRef.current?.disconnect(); } catch { /* already disconnected */ }
    liveNodeRef.current = null;
    liveSourceRef.current = null;
    mediaStreamRef.current?.getTracks().forEach((t) => t.stop());
    mediaStreamRef.current = null;
    const ctx = liveCtxRef.current;
    liveCtxRef.current = null;
    if (ctx) void ctx.close().catch(() => { /* already closed */ });
    const ws = liveWsRef.current;
    liveWsRef.current = null;
    try { ws?.close(); } catch { /* already closed */ }
    liveQueueRef.current = [];
    livePendingPcmRef.current = new Int16Array(0);
    liveResampleRef.current = { buf: new Float32Array(0), phase: 0 };
    liveSetupDoneRef.current = false;
    if (liveStartResolveRef.current) {
      const resolve = liveStartResolveRef.current;
      liveStartResolveRef.current = null;
      resolve(false);
    }
    listeningRef.current = false;
    voiceModeRef.current = null;
    setListening(false);
    setVoiceStatus(null);
  };

  const liveSendChunk = (b64: string) => {
    const ws = liveWsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    if (liveSetupDoneRef.current) {
      ws.send(JSON.stringify({ realtimeInput: { audio: { data: b64, mimeType: 'audio/pcm;rate=16000' } } }));
    } else {
      liveQueueRef.current.push(b64);
    }
  };

  const liveFeedPcm = (block: Float32Array, inRate: number) => {
    const st = liveResampleRef.current;
    const ratio = inRate / 16000;
    const merged = new Float32Array(st.buf.length + block.length);
    merged.set(st.buf);
    merged.set(block, st.buf.length);
    const out: number[] = [];
    let phase = st.phase;
    while (phase + 1 < merged.length) {
      const idx = Math.floor(phase);
      const frac = phase - idx;
      out.push(merged[idx] * (1 - frac) + merged[idx + 1] * frac);
      phase += ratio;
    }
    const consumed = Math.floor(phase);
    st.buf = merged.slice(consumed);
    st.phase = phase - consumed;
    if (!out.length) return;
    const pcm = new Int16Array(out.length);
    for (let i = 0; i < out.length; i++) {
      const s = Math.max(-1, Math.min(1, out[i]));
      pcm[i] = Math.round(s * 32767);
    }
    const pending = new Int16Array(livePendingPcmRef.current.length + pcm.length);
    pending.set(livePendingPcmRef.current);
    pending.set(pcm, livePendingPcmRef.current.length);
    let off = 0;
    while (pending.length - off >= 1600) {
      const chunk = pending.subarray(off, off + 1600); // 100 ms at 16 kHz
      const bytes = new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength);
      let bin = '';
      for (let i = 0; i < bytes.length; i += 8192) {
        bin += String.fromCharCode(...bytes.subarray(i, i + 8192));
      }
      liveSendChunk(btoa(bin));
      off += 1600;
    }
    livePendingPcmRef.current = pending.slice(off);
  };

  const startLiveTranscription = async (mode: VoiceLang): Promise<boolean> => {
    if (!(window as any).isSecureContext) return false;
    const AC = (window as any).AudioContext || (window as any).webkitAudioContext;
    if (!AC) return false;
    let tok: { token: string; model: string; setup: Record<string, unknown> };
    try {
      tok = await api.liveToken(mode);
    } catch {
      return false; // offline/backend down: caller falls back to on-device engines
    }
    setVoiceStatus('Connecting to Gemini Live transcription…');
    const ctx = new AC() as AudioContext;
    liveCtxRef.current = ctx;
    const resumed = ctx.resume().catch(() => { /* resume attempted below */ });
    let media: MediaStream;
    try {
      media = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
    } catch (e) {
      try { await ctx.close(); } catch { /* ignore */ }
      liveCtxRef.current = null;
      setVoiceStatus(null);
      throw e; // mic permission/no-device: caller surfaces this, no fallback prompt
    }
    try {
      await resumed;
      await ctx.audioWorklet.addModule('/capture-worklet.js');
      const node = new AudioWorkletNode(ctx, 'shruti-capture');
      liveNodeRef.current = node;
      node.port.onmessage = (e: MessageEvent) => { liveFeedPcm(e.data as Float32Array, ctx.sampleRate); };
      const source = ctx.createMediaStreamSource(media);
      liveSourceRef.current = source;
      mediaStreamRef.current = media;
      const mute = ctx.createGain();
      mute.gain.value = 0;
      source.connect(node);
      node.connect(mute);
      mute.connect(ctx.destination);
    } catch {
      cleanupLiveCapture();
      return false;
    }

    stopRequestedRef.current = false;
    voiceModeRef.current = 'live';
    listeningRef.current = true;
    setListening(true);
    liveSetupDoneRef.current = false;
    liveQueueRef.current = [];
    livePendingPcmRef.current = new Int16Array(0);
    liveResampleRef.current = { buf: new Float32Array(0), phase: 0 };
    liveInterimRef.current = '';
    liveStoppingRef.current = false;

    const wsUrl = `wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained?access_token=${encodeURIComponent(tok.token)}`;
    const ws = new WebSocket(wsUrl);
    ws.binaryType = 'arraybuffer'; // browser WS defaults to Blob frames; we need decodable text
    liveWsRef.current = ws;
    const started = new Promise<boolean>((resolve) => { liveStartResolveRef.current = resolve; });
    const setupTimer = window.setTimeout(() => { cleanupLiveCapture(); }, 12000);

    ws.onopen = () => {
      ws.send(JSON.stringify({ setup: { model: `models/${tok.model}`, ...tok.setup } }));
    };
    ws.onmessage = async (ev: MessageEvent) => {
      let raw: string;
      if (typeof ev.data === 'string') raw = ev.data;
      else if (ev.data instanceof ArrayBuffer) raw = new TextDecoder().decode(ev.data);
      else if (ev.data instanceof Blob) raw = await ev.data.text();
      else return;
      let msg: any;
      try { msg = JSON.parse(raw); } catch { return; }
      if ('setupComplete' in msg) {
        liveSetupDoneRef.current = true;
        setVoiceStatus(null);
        listeningRef.current = true;
        setListening(true);
        const queued = liveQueueRef.current;
        liveQueueRef.current = [];
        for (const b64 of queued) {
          ws.send(JSON.stringify({ realtimeInput: { audio: { data: b64, mimeType: 'audio/pcm;rate=16000' } } }));
        }
        if (liveStartResolveRef.current) {
          const resolve = liveStartResolveRef.current;
          liveStartResolveRef.current = null;
          resolve(true);
        }
        return;
      }
      const sc = msg.serverContent;
      if (!sc) return;
      const interim = sc.interimInputTranscription?.text as string | undefined;
      if (interim !== undefined) {
        const t = transliterateDevanagari(interim).trim();
        liveInterimRef.current = t;
        const base = baseTranscriptRef.current;
        setInput(t ? (base ? `${base} ${t}` : t) : base);
      }
      const fin = sc.inputTranscription?.text as string | undefined;
      if (fin !== undefined) {
        liveInterimRef.current = '';
        if (fin.trim()) appendTranscript(transliterateDevanagari(fin));
        const waiters = liveFinalWaitersRef.current;
        liveFinalWaitersRef.current = [];
        waiters.forEach((fn) => fn());
      }
    };
    ws.onerror = () => {
      if (liveStartResolveRef.current) {
        const resolve = liveStartResolveRef.current;
        liveStartResolveRef.current = null;
        resolve(false);
      }
    };
    ws.onclose = () => {
      if (liveStartResolveRef.current) {
        const resolve = liveStartResolveRef.current;
        liveStartResolveRef.current = null;
        resolve(false);
        return;
      }
      if (voiceModeRef.current === 'live' && !liveStoppingRef.current) {
        cleanupLiveCapture();
        setInput(baseTranscriptRef.current);
        setVoiceError('Live transcription connection lost — the text so far is kept. Tap the mic to try again.');
      }
    };

    const ok = await started;
    window.clearTimeout(setupTimer);
    if (!ok) {
      cleanupLiveCapture();
      return false;
    }
    return true;
  };

  const stopLiveTranscription = async () => {
    liveStoppingRef.current = true;
    const ws = liveWsRef.current;
    const wasSetup = liveSetupDoneRef.current;
    try {
      if (ws && ws.readyState === WebSocket.OPEN && wasSetup) {
        ws.send(JSON.stringify({ realtimeInput: { audioStreamEnd: true } }));
      }
    } catch { /* connection already gone */ }
    if (wasSetup) {
      await new Promise<void>((resolve) => {
        const t = window.setTimeout(resolve, 2500);
        liveFinalWaitersRef.current.push(() => { window.clearTimeout(t); resolve(); });
      });
    }
    cleanupLiveCapture();
    liveStoppingRef.current = false;
    liveInterimRef.current = '';
    setInput(baseTranscriptRef.current);
  };

  const stopVoiceCapture = () => {
    if (voiceModeRef.current === 'live') {
      stopRequestedRef.current = true;
      void stopLiveTranscription();
      return;
    }
    if (voiceModeRef.current === 'shruti') {
      stopRequestedRef.current = true;
      void stopShrutiRecording();
      return;
    }
    stopRequestedRef.current = true;
    listeningRef.current = false;
    if (segmentTimerRef.current) { window.clearTimeout(segmentTimerRef.current); segmentTimerRef.current = null; }
    try {
      if (mediaRecorderRef.current?.state === 'recording') mediaRecorderRef.current.stop();
      else recognitionRef.current?.stop();
    } catch { /* onstop/onend resets state */ }
    if (!mediaRecorderRef.current) setListening(false);
  };

  const startVoiceForMode = async (mode: VoiceLang) => {
    voiceLangRef.current = mode;
    setVoiceLang(mode);
    try { localStorage.setItem('twiggy_voice_lang', mode); } catch { /* storage unavailable */ }
    setVoiceError(null);
    setVoiceStatus(null);
    baseTranscriptRef.current = input.trim();
    segmentSeqRef.current = 0;
    nextAppendSeqRef.current = 0;
    segmentResultsRef.current.clear();
    pendingUploadsRef.current = 0;

    const SR = (window as unknown as { SpeechRecognition?: any; webkitSpeechRecognition?: any }).SpeechRecognition
      || (window as unknown as { webkitSpeechRecognition?: any }).webkitSpeechRecognition;

    // Primary for every picker mode: Gemini Transcribe Live streaming STT.
    // Falls through to the browser/on-device engines below if it cannot start.
    try {
      if (await startLiveTranscription(mode)) return;
    } catch (e: any) {
      const name = e?.name as string | undefined;
      if (name === 'NotAllowedError' || name === 'SecurityError' || name === 'NotFoundError' || name === 'OverconstrainedError') {
        setVoiceError(
          name === 'NotAllowedError' || name === 'SecurityError'
            ? 'Microphone permission denied — allow microphone access for this site in your browser settings, then try again.'
            : 'No microphone found — connect a mic and try again.',
        );
        voiceModeRef.current = null;
        listeningRef.current = false;
        setListening(false);
        setVoiceStatus(null);
        return;
      }
    }
    setVoiceStatus(null);

    // English mode: live SpeechRecognition first (best English accuracy and
    // true word-by-word interim when its service is reachable; a network
    // failure there auto-falls back to chunked recording inside onerror).
    if (mode === 'english' && SR && !srUnavailableRef.current) {
      startSpeechRecognition();
      return;
    }

    // English when SR is unavailable: chunked Gemini transcription. Shruti
    // is NOT used for English — its Hindi model flips English speech to
    // Devanagari on later snapshots, overwriting correct Roman text.
    if (mode === 'english') {
      const englishMedia = (navigator as any).mediaDevices;
      if (englishMedia?.getUserMedia && Boolean((window as any).MediaRecorder)) {
        try {
          await startRecording();
        } catch (e: any) {
          const name = e?.name as string | undefined;
          setVoiceError(
            name === 'NotAllowedError' || name === 'SecurityError'
              ? 'Microphone permission denied — allow microphone access for this site in your browser settings, then try again.'
              : name === 'NotFoundError' || name === 'OverconstrainedError'
                ? 'No microphone found — connect a mic and try again.'
                : 'Could not start the microphone — please try again.',
          );
          voiceModeRef.current = null;
          listeningRef.current = false;
          setListening(false);
        }
        return;
      }
      // No MediaRecorder support: fall through to Shruti with 'en' pin below.
    }

    // Auto/Hinglish: Shruti on-device live transcription (snapshots are
    // transliterated to Roman if the model emits Devanagari).
    try {
      if (await startShrutiRecording(mode)) return;
    } catch (e: any) {
      const name = e?.name as string | undefined;
      setVoiceError(
        name === 'NotAllowedError' || name === 'SecurityError'
          ? 'Microphone permission denied — allow microphone access for this site in your browser settings, then try again.'
          : name === 'NotFoundError' || name === 'OverconstrainedError'
            ? 'No microphone found — connect a mic and try again.'
            : 'Could not start the microphone — please try again.',
      );
      voiceModeRef.current = null;
      listeningRef.current = false;
      setListening(false);
      return;
    }

    // Shruti could not load: live SpeechRecognition, then chunked recording.
    if (SR && !srUnavailableRef.current) {
      startSpeechRecognition();
      return;
    }
    const mediaDevices = (navigator as any).mediaDevices;
    if (mediaDevices?.getUserMedia && Boolean((window as any).MediaRecorder)) {
      try {
        await startRecording();
      } catch (e: any) {
        const name = e?.name as string | undefined;
        setVoiceError(
          name === 'NotAllowedError' || name === 'SecurityError'
            ? 'Microphone permission denied — allow microphone access for this site in your browser settings, then try again.'
            : name === 'NotFoundError' || name === 'OverconstrainedError'
              ? 'No microphone found — connect a mic and try again.'
              : 'Could not start the microphone — please try again.',
        );
        voiceModeRef.current = null;
        listeningRef.current = false;
        setListening(false);
      }
      return;
    }
    setVoiceError('Voice input is not supported in this browser. Try Chrome or Edge.');
  };

  const toggleVoiceInput = () => {
    if (transcribing && !listening) return;
    if (listening) { stopVoiceCapture(); return; }
    setVoiceError(null);
    setLangPickerOpen((v) => !v);
  };

  const pickVoiceLang = (mode: VoiceLang) => {
    setLangPickerOpen(false);
    void startVoiceForMode(mode);
  };

  const sendMessage = async (textOverride?: string) => {
    const text = (textOverride ?? input).trim();
    if (!text || sending) return;
    setInput('');
    setSending(true);
    setActiveTool(null);
    nearBottomRef.current = true;
    setShowScrollBtn(false);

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
        const friendly = /429|RESOURCE_EXHAUSTED|quota/i.test(msg)
          ? "Genie's AI service has hit its usage limit. Please try again in a few minutes."
          : /401|unauthorized|invalid or expired|missing authorization/i.test(msg)
            ? 'Your session has expired. Please log in again.'
            : msg;
        setMessages((prev) =>
          prev.map((m) => (m.id === assistantId ? { ...m, content: friendly, streaming: false, error: true } : m))
        );
      },
    });

    setSending(false);
  };

  const [clearing, setClearing] = useState(false);

  const clearHistory = async () => {
    if (clearing) return;
    const prev = messages;
    setMessages([]); // optimistic: clear instantly, reconcile with server below
    setShowScrollBtn(false);
    nearBottomRef.current = true;
    setVoiceError(null);
    setClearing(true);
    try {
      await api.clearChatHistory();
    } catch {
      setMessages(prev);
      setVoiceError('Could not clear chat history — please try again.');
    } finally {
      setClearing(false);
    }
  };

  return (
    <div className="chat-panel">
      <div className="chat-messages" ref={messagesRef} onScroll={handleMessagesScroll}>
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
          <div key={m.id} className={m.error ? 'msg msg-error' : `msg ${m.role === 'user' ? 'msg-user' : 'msg-assistant'}`}>
            {m.error ? (
              <div className="msg-head msg-error-head"><AlertTriangle size={13} /> Something went wrong</div>
            ) : m.role === 'assistant' && (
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

      {showScrollBtn && (
        <button type="button" className="scroll-bottom-btn" onClick={scrollToBottom} aria-label="Scroll to latest message">
          <ChevronDown size={17} />
        </button>
      )}

      {messages.length < 2 && (
        <div className="quick-chips">
          {suggestions.map((s) => (
            <button key={s} className="chip" onClick={() => sendMessage(s)}>{s}</button>
          ))}
          <button type="button" className="chip chip-refresh" title="New suggestions" aria-label="New suggestions" onClick={() => void loadSuggestions()} disabled={suggestionsLoading}>
            <RefreshCw size={13} className={suggestionsLoading ? 'spin' : undefined} />
          </button>
        </div>
      )}

      {langPickerOpen && (
        <div className="lang-picker" role="menu" aria-label="Choose speaking language">
          <div className="lang-picker-title">Speak in</div>
          {([
            { value: 'auto', label: 'Auto', desc: 'Detect English or Hinglish' },
            { value: 'english', label: 'English', desc: 'Best for pure English' },
            { value: 'hinglish', label: 'Hindi / Hinglish', desc: 'Best for mixed Hindi + English' },
          ] as { value: VoiceLang; label: string; desc: string }[]).map((opt) => (
            <button
              key={opt.value}
              type="button"
              className={`lang-option${voiceLang === opt.value ? ' lang-option-active' : ''}`}
              onClick={() => pickVoiceLang(opt.value)}
            >
              <span className="lang-option-label">{opt.label}</span>
              <span className="lang-option-desc">{opt.desc}</span>
              {voiceLang === opt.value && <Check size={15} />}
            </button>
          ))}
        </div>
      )}

      {(listening || transcribing || voiceError || voiceStatus) && (
        <div className={voiceError ? 'voice-error' : 'voice-status'} role="status">
          {voiceError || voiceStatus || (transcribing && !listening ? 'Transcribing your voice…' : 'Listening… speak now in English or Hinglish, then tap the mic to stop.')}
        </div>
      )}

      <div className="chat-input-bar">
        <button className={`btn-ghost${listening ? ' mic-active' : ''}`} title={listening ? 'Stop listening' : `Voice input (${voiceLang === 'english' ? 'English' : voiceLang === 'hinglish' ? 'Hindi/Hinglish' : 'Auto'})`} aria-pressed={listening} disabled={transcribing && !listening} onClick={toggleVoiceInput}>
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
        <button className="btn-ghost" title="Clear chat" onClick={clearHistory} disabled={sending || clearing}>
          {clearing ? <LoaderCircle size={16} className="spin" /> : <Trash2 size={16} />}
        </button>
      </div>
    </div>
  );
}
