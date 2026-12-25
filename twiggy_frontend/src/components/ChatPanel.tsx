import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  AlertTriangle, BookOpen, ChevronDown, ClipboardCheck, Eye, LoaderCircle, Mic, MicOff, PackageCheck,
  RefreshCw, Search, Send, ShoppingCart, Trash2, Truck, Volume2, VolumeX, Wrench, XCircle,
} from 'lucide-react';
import { BlocksAvatar } from '@winkfold/avatars/blocks';
import { api, streamChat } from '../api/client';
import type { CartState, ChatMessage, Order, OrderPreview, ToolTraceEntry, UserProfile } from '../types';

interface Props {
  user?: UserProfile | null;
  orders?: Order[];
  onCartUpdate: (c: CartState) => void;
  onPreview: (p: OrderPreview) => void;
  onOrderPlaced: (o: Order) => void;
}

// Genie's mascot: a Winkfold Blocks character whose face reflects what
// Genie is doing — thoughtful while streaming, bright-eyed for replies.
// Blocks characters track the cursor when `interactive` (hero only, so
// long histories don't attach dozens of cursor listeners).
const MASCOT_FACES = {
  happy: 'blocks/bright-eyed',
  thinking: 'blocks/thoughtful-hm',
} as const;

// Clicking the hero mascot cycles through these blocks/expressions.
const HERO_FACE_CYCLE = [
  'blocks/bright-eyed',
  'blocks/ecstatic-pop',
  'blocks/wink-swagger',
  'blocks/starry-beam',
  'blocks/curious-tilt',
  'blocks/sunny-grin',
  'blocks/zen-bliss',
  'blocks/shy-glance',
] as const;

function GenieMascot({
  size,
  face = MASCOT_FACES.happy,
  interactive = false,
  motion = 'hover',
}: {
  size: number;
  face?: string;
  interactive?: boolean;
  motion?: 'auto' | 'hover' | 'always' | 'off';
}) {
  return (
    <BlocksAvatar
      avatar={face}
      name="Twiggy Genie"
      title="Twiggy Genie"
      size={size}
      shape="circle"
      interactive={interactive}
      motion={motion}
    />
  );
}

export function MascotButton({
  size,
  faceOverride,
  initialFaceIndex = 0,
}: {
  size: number;
  faceOverride?: string;
  initialFaceIndex?: number;
}) {
  const [faceIndex, setFaceIndex] = useState(initialFaceIndex);
  const face = faceOverride ?? HERO_FACE_CYCLE[faceIndex % HERO_FACE_CYCLE.length];
  return (
    <button
      type="button"
      className="empty-mascot-btn"
      onClick={() => setFaceIndex((i) => i + 1)}
      aria-label="Change Genie's expression"
      title="Click to change Genie's expression"
    >
      <GenieMascot size={size} face={face} interactive motion="auto" />
    </button>
  );
}

function HeroMascot() {
  return <MascotButton size={104} />;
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
    const trimmed = line.trim();
    if (trimmed) {
      const isHeading =
        (trimmed.endsWith(':') && trimmed.length <= 34) ||
        (trimmed.length <= 42 && !/[.!?]$/.test(trimmed) && trimmed.split(/\s+/).length <= 6);
      blocks.push(<p key={idx} className={isHeading ? 'rich-h' : 'rich-p'}>{renderInline(line)}</p>);
    }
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
  const [voiceStatus, setVoiceStatus] = useState<string | null>(null);
  const CONNECTING_STATUS = 'Connecting to Gemini Live transcription…';
  const [waveLevels, setWaveLevels] = useState<number[]>(() => Array(28).fill(0.05));
  const [liveInterim, setLiveInterim] = useState('');
  const waveLevelRef = useRef(0);
  const waveLastPushRef = useRef(0);
  const captionBaseRef = useRef('');
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const baseTranscriptRef = useRef('');
  const listeningRef = useRef(false);
  const stopRequestedRef = useRef(false);
  const voiceModeRef = useRef<'live' | null>(null);
  const voiceStartingRef = useRef(false);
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
  const endRef = useRef<HTMLDivElement>(null);
  const messagesRef = useRef<HTMLDivElement>(null);
  const chatInputRef = useRef<HTMLInputElement | null>(null);
  const captionRef = useRef<HTMLSpanElement | null>(null);

  // Keep the latest dictated words visible at the right end of the
  // single-line input (older text scrolls left out of view).
  useEffect(() => {
    if (listening && chatInputRef.current) {
      chatInputRef.current.scrollLeft = chatInputRef.current.scrollWidth;
    }
  }, [input, listening]);

  useEffect(() => {
    const cap = captionRef.current;
    // Only scroll on genuine multi-line overflow; word-animation transforms
    // inflate scrollHeight by a few px and scrolling for those clips line 1.
    if (cap && cap.scrollHeight - cap.clientHeight > 10) cap.scrollTop = cap.scrollHeight;
  }, [liveInterim]);
  const nearBottomRef = useRef(true);
  const [showScrollBtn, setShowScrollBtn] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(true);

  // Warm the Live token cache so the first mic tap connects instantly.
  useEffect(() => { prefetchLiveToken(); }, []);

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
      .catch(() => {})
      .finally(() => setHistoryLoading(false));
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
    try { liveWsRef.current?.close(); } catch { /* already closed */ }
    try { liveNodeRef.current?.port.postMessage('stop'); } catch { /* already stopped */ }
    mediaStreamRef.current?.getTracks().forEach((t) => t.stop());
    try { void liveCtxRef.current?.close(); } catch { /* already closed */ }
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
    // in the recent transcript. This stops duplication when a finalized Live
    // segment re-states words that are already committed — even with filler
    // words in between, e.g. a segment returning "suggest me khanda poha"
    // when "suggest me khanda" is already there.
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
    waveLevelRef.current = 0;
    setWaveLevels(Array(28).fill(0.05));
    setLiveInterim('');
    captionBaseRef.current = '';
    liveStoppingRef.current = false;
  };

  const liveSendChunk = (b64: string) => {
    const ws = liveWsRef.current;
    if (liveSetupDoneRef.current && ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ realtimeInput: { audio: { data: b64, mimeType: 'audio/pcm;rate=16000' } } }));
      return;
    }
    // Not connected yet (token/connect in flight): buffer so speech from the
    // first tap is not lost; flushed wholesale on setupComplete.
    liveQueueRef.current.push(b64);
    if (liveQueueRef.current.length > 900) liveQueueRef.current.shift();
  };

  const liveFeedPcm = (block: Float32Array, inRate: number) => {
    // Speech-wave level from this block's energy, smoothed with decay.
    let sumSq = 0;
    for (let i = 0; i < block.length; i++) sumSq += block[i] * block[i];
    const rms = Math.sqrt(sumSq / Math.max(1, block.length));
    waveLevelRef.current = Math.max(Math.min(1, rms * 8), waveLevelRef.current * 0.78);
    const nowMs = performance.now();
    if (nowMs - waveLastPushRef.current > 70) {
      waveLastPushRef.current = nowMs;
      const lvl = waveLevelRef.current;
      setWaveLevels((prev) => [...prev.slice(1), lvl]);
    }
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

  // Ephemeral Live tokens are single-use but valid ~30 min: cache one in the
  // background (mount/hover prefetch) so a mic tap connects instantly.
  const liveTokenCacheRef = useRef<{ promise: Promise<{ token: string; model: string; setup: Record<string, unknown> }> | null; expiresAt: number }>({ promise: null, expiresAt: 0 });
  const getLiveToken = () => {
    const c = liveTokenCacheRef.current;
    if (c.promise && Date.now() < c.expiresAt) return c.promise;
    const p = api.liveToken().then((t) => { c.expiresAt = Date.now() + 25 * 60 * 1000; return t; }).catch((e) => { c.promise = null; c.expiresAt = 0; throw e; });
    c.promise = p;
    return p;
  };
  const prefetchLiveToken = () => { void getLiveToken().catch(() => { /* minted on demand at tap time */ }); };

  const startLiveTranscription = async (): Promise<boolean> => {
    if (!(window as any).isSecureContext) return false;
    const AC = (window as any).AudioContext || (window as any).webkitAudioContext;
    if (!AC) return false;
    // Optimistic UI: listening state (wave row + mic highlight) shows instantly
    // while token mint, mic open and WS setup run in parallel in the background.
    setVoiceStatus(CONNECTING_STATUS);
    listeningRef.current = true;
    setListening(true);
    const tokenPromise = getLiveToken();
    tokenPromise.catch(() => { /* handled on await below */ });
    const ctx = new AC() as AudioContext;
    liveCtxRef.current = ctx;
    const resumed = ctx.resume().catch(() => { /* resume attempted below */ });
    let media: MediaStream;
    try {
      media = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
    } catch (e) {
      cleanupLiveCapture();
      throw e; // mic permission/no-device: caller surfaces this, no fallback prompt
    }
    if (stopRequestedRef.current) { cleanupLiveCapture(); return false; }
    try {
      await resumed;
      if (stopRequestedRef.current) { cleanupLiveCapture(); return false; }
      await ctx.audioWorklet.addModule('/capture-worklet.js');
      const node = new AudioWorkletNode(ctx, 'mic-capture');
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

    if (stopRequestedRef.current) { cleanupLiveCapture(); return false; }
    voiceModeRef.current = 'live';
    listeningRef.current = true;
    setListening(true);
    liveSetupDoneRef.current = false;
    liveQueueRef.current = [];
    livePendingPcmRef.current = new Int16Array(0);
    liveResampleRef.current = { buf: new Float32Array(0), phase: 0 };
    liveInterimRef.current = '';
    liveStoppingRef.current = false;

    let tok: { token: string; model: string; setup: Record<string, unknown> };
    try {
      tok = await tokenPromise;
    } catch {
      cleanupLiveCapture();
      return false;
    }
    if (stopRequestedRef.current) { cleanupLiveCapture(); return false; }
    // Token is single-use: clear the cache; the next one is minted in the
    // background once this session is established (setupComplete below).
    liveTokenCacheRef.current = { promise: null, expiresAt: 0 };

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
        prefetchLiveToken(); // mint the next single-use token in the background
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
        if (t) {
          const capBase = captionBaseRef.current;
          setLiveInterim(capBase ? `${capBase} ${t}` : t);
        }
      }
      const fin = sc.inputTranscription?.text as string | undefined;
      if (fin !== undefined) {
        liveInterimRef.current = '';
        if (fin.trim()) appendTranscript(transliterateDevanagari(fin));
        // Keep the finalized words in the caption instead of clearing it back
        // to the "Listening…" label during pauses between segments.
        captionBaseRef.current = baseTranscriptRef.current;
        setLiveInterim(captionBaseRef.current);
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
    // Instant UI feedback: mic/wave/captions reset on tap; the finalized
    // transcript is still collected in the background below.
    listeningRef.current = false;
    setListening(false);
    setLiveInterim('');
    waveLevelRef.current = 0;
    setWaveLevels(Array(28).fill(0.05));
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
    stopRequestedRef.current = true;
    if (voiceModeRef.current === 'live') {
      void stopLiveTranscription();
      return;
    }
    voiceModeRef.current = null;
    listeningRef.current = false;
    setListening(false);
  };

  const toggleVoiceInput = async () => {
    if (listening) { stopVoiceCapture(); return; }
    if (voiceStartingRef.current || liveStoppingRef.current) return;
    voiceStartingRef.current = true;
    stopRequestedRef.current = false;
    setVoiceError(null);
    setVoiceStatus(null);
    baseTranscriptRef.current = input.trim();
    captionBaseRef.current = input.trim();
    try {
      const ok = await startLiveTranscription();
      if (!ok && !stopRequestedRef.current) {
        setVoiceError('Voice input is unavailable right now \u2014 please type your order, or try again in a moment.');
      }
    } catch (e: any) {
      const name = e?.name as string | undefined;
      setVoiceError(
        name === 'NotAllowedError' || name === 'SecurityError'
          ? 'Microphone permission denied \u2014 allow microphone access for this site in your browser settings, then try again.'
          : name === 'NotFoundError' || name === 'OverconstrainedError'
            ? 'No microphone found \u2014 connect a mic and try again.'
            : 'Could not start the microphone \u2014 please try again.',
      );
      voiceModeRef.current = null;
      listeningRef.current = false;
      setListening(false);
      setVoiceStatus(null);
    } finally {
      voiceStartingRef.current = false;
    }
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
      <div className="chat-scroll-wrap">
      <div className="chat-messages" ref={messagesRef} onScroll={handleMessagesScroll}>
        {historyLoading && messages.length === 0 ? (
          <div className="chat-skeletons" role="status" aria-label="Loading conversation">
            <div className="skel skel-user-msg" />
            <div className="skel skel-ai-msg" />
            <div className="skel skel-ai-msg short" />
            <div className="chat-loading-note">
              <span className="boot-mascot"><MascotButton size={38} /></span>
              Loading your conversation…
            </div>
          </div>
        ) : messages.length === 0 && (
          <div style={{ color: 'var(--muted)', fontSize: 14, margin: 'auto', textAlign: 'center', maxWidth: 420 }}>
            <div className="empty-mascot"><HeroMascot /></div>
            <div style={{ fontSize: 22, fontWeight: 700, color: 'var(--text)', marginBottom: 6 }}>
              What are you craving today?
            </div>
            Genie respects your diet, allergens, and budget — and always previews before ordering.
          </div>
        )}

        {messages.map((m, mi) => (
          <div key={m.id} className={m.error ? 'msg msg-error' : `msg ${m.role === 'user' ? 'msg-user' : 'msg-assistant'}`}>
            {m.error ? (
              <div className="msg-head msg-error-head"><AlertTriangle size={13} /> Something went wrong</div>
            ) : m.role === 'assistant' && (
              <div className="msg-head"><span className="genie-mascot-sm"><MascotButton size={32} initialFaceIndex={mi} faceOverride={m.streaming ? MASCOT_FACES.thinking : undefined} /></span> Genie</div>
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
      </div>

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

      {(listening || voiceError || voiceStatus) && (
        <div className={voiceError ? 'voice-error' : 'voice-status'} role="status">
          {voiceError || (voiceStatus === CONNECTING_STATUS ? (
            <span className="voice-spinner" aria-label="Connecting to live transcription"><LoaderCircle size={16} className="spin" /></span>
          ) : voiceStatus || (
            <>
              <span className="voice-wave" aria-hidden="true">
                {waveLevels.map((lvl, i) => {
                  const center = (waveLevels.length - 1) / 2;
                  const env = 1 - (Math.abs(i - center) / center) * 0.45;
                  return <span key={i} style={{ height: `${Math.max(4, Math.round((4 + lvl * 24) * env))}px` }} />;
                })}
              </span>
              <span className="voice-caption"><span className="voice-caption-scroll" ref={captionRef}>
                {liveInterim ? (
                  liveInterim.split(/\s+/).filter(Boolean).map((w, i) => (
                    <span key={i} className="forming-word" style={{ animationDelay: `${Math.min(i * 45, 270)}ms` }}>{w}</span>
                  ))
                ) : (
                  <span className="voice-caption-label">Listening… speak now in English or Hinglish, then tap the mic to stop.</span>
                )}
              </span></span>
            </>
          ))}
        </div>
      )}

      <div className="chat-input-bar">
        <div className="input-mascot">
          <MascotButton
            size={40}
            faceOverride={
              listening
                ? 'blocks/curious-tilt'
                : sending || activeTool
                  ? MASCOT_FACES.thinking
                  : undefined
            }
          />
        </div>
        <button className={`btn-ghost${listening ? ' mic-active' : ''}`} title={listening ? 'Stop listening' : 'Voice input'} aria-pressed={listening} onMouseEnter={() => prefetchLiveToken()} onFocus={() => prefetchLiveToken()} style={listening ? { transform: `scale(${1 + (waveLevels[waveLevels.length - 1] ?? 0) * 0.08})` } : undefined} onClick={() => void toggleVoiceInput()}>
          {listening ? <MicOff size={16} color="#ef4444" /> : <Mic size={16} />}
        </button>
        <button className="btn-ghost" title="Speak replies" onClick={() => setSpeakReplies((v) => !v)}>
          {speakReplies ? <Volume2 size={16} color="#ff6b2c" /> : <VolumeX size={16} />}
        </button>
        <input
          ref={chatInputRef}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') sendMessage(); }}
          placeholder="Ask Genie in English or Hinglish..."
          aria-label="Ask Genie in English or Hinglish"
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
