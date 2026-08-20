import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { Header } from "@/components/voiceguard/Header";
import { Footer } from "@/components/voiceguard/Footer";
import {
  Mic,
  Square,
  AlertTriangle,
  ShieldCheck,
  AudioLines,
  Radar,
  ScanSearch,
  Volume2,
  VolumeX,
  PhoneCall,
  FileDown,
  Loader2,
} from "lucide-react";
import { analyzeService, type ChunkResponse } from "@/services/analyzeService";
import { toast } from "sonner";

export const Route = createFileRoute("/live")({
  head: () => ({
    meta: [
      { title: "Live Call Analysis — VoiceGuard" },
      { name: "description", content: "Real-time AI vs human voice detection of ongoing calls." },
    ],
  }),
  component: LiveAnalysisPage,
});

type Chunk = {
  time: string;
  ai: number;
  verdict?: string;
  conf: number;
  unavailable?: boolean;
  noSpeech?: boolean;
};

const COLORS = { danger: "#ef4444", warning: "#f59e0b", safe: "#22c55e" };

// Neutral tone shown when the detection engine is offline or no reading
// exists yet — never present a 0% reading as "HUMAN VOICE" unless the
// engine actually classified the audio.
const OFFLINE_TONE = {
  text: "text-muted-foreground",
  bar: "bg-muted",
  hex: "#94a3b8",
  label: "ENGINE OFFLINE",
  chip: "bg-muted text-muted-foreground",
  headline: "Detection engine offline",
  blurb:
    "The AI-detection engine could not score this audio. Check API credits or connectivity, then try again.",
};
const IDLE_TONE = {
  text: "text-muted-foreground",
  bar: "bg-muted",
  hex: "#94a3b8",
  label: "WAITING FOR VOICE",
  chip: "bg-muted text-muted-foreground",
  headline: "Waiting for voice input",
  blurb:
    "Speak or play a call near the laptop mic — the first reading appears after the first chunk is scored.",
};

function aiTone(p: number) {
  if (p >= 60)
    return {
      text: "text-danger",
      bar: "bg-danger",
      hex: COLORS.danger,
      label: "AI-GENERATED VOICE",
      chip: "bg-danger text-white",
      headline: "Deepfake voice detected",
      blurb:
        "This voice is very likely AI-generated. Stay alert — do not share OTPs, money or personal details.",
    };
  if (p >= 40)
    return {
      text: "text-warning-foreground",
      bar: "bg-warning",
      hex: COLORS.warning,
      label: "UNCERTAIN / MIXED",
      chip: "bg-warning text-warning-foreground",
      headline: "Suspicious — cannot confirm",
      blurb:
        "The voice shows mixed signals. Listen carefully and verify the caller's identity before sharing anything.",
    };
  return {
    text: "text-safe",
    bar: "bg-safe",
    hex: COLORS.safe,
    label: "HUMAN VOICE",
    chip: "bg-safe text-safe-foreground",
    headline: "Natural human voice",
    blurb: "No signs of AI generation detected. Conversation sounds like a real person.",
  };
}

function encodeWav(samples: Float32Array, sampleRate: number): Blob {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };
  writeStr(0, "RIFF");
  view.setUint32(4, 36 + samples.length * 2, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, samples.length * 2, true);
  let offset = 44;
  for (let i = 0; i < samples.length; i++, offset += 2) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Blob([buffer], { type: "audio/wav" });
}

function useCountUp(target: number, duration = 800) {
  const [display, setDisplay] = useState(0);
  const prevRef = useRef(0);
  useEffect(() => {
    const from = prevRef.current;
    if (from === target) return;
    const start = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      const v = Math.round(from + (target - from) * eased);
      setDisplay(v);
      prevRef.current = v;
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, duration]);
  return display;
}

// Longer chunks give the voice engine more 5s segments to score, so a verdict is
// far more reliable than a 5–8s clip (it rejects <3s and degrades on
// short, noisy audio).
const CHUNK_SECONDS = 12;

// Full-session audio is kept (rolling cap ~5 minutes ≈ 13M samples) so the
// Live Guard report has a complete recording + transcript.
const SESSION_MAX_SAMPLES = 44100 * 300;

// ── Audible alert (§4.8) — Web Audio beep, no asset files needed ──
let beepCtx: AudioContext | null = null;

function playAlertBeep(times: number) {
  try {
    if (!beepCtx) {
      const Ctx: typeof AudioContext =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      beepCtx = new Ctx();
    }
    if (beepCtx.state === "suspended") beepCtx.resume();
    const now = beepCtx.currentTime;
    for (let i = 0; i < times; i++) {
      const osc = beepCtx.createOscillator();
      const gain = beepCtx.createGain();
      osc.type = "square";
      osc.frequency.value = 880;
      const start = now + i * 0.28;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.12, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.18);
      osc.connect(gain);
      gain.connect(beepCtx.destination);
      osc.start(start);
      osc.stop(start + 0.2);
    }
  } catch {
    /* audio unavailable — visual alert still works */
  }
}

function LiveAnalysisPage() {
  const navigate = useNavigate();
  const [active, setActive] = useState(false);
  const [chunks, setChunks] = useState<Chunk[]>([]);
  const [ai, setAi] = useState(0);
  const [analyzing, setAnalyzing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [soundOn, setSoundOn] = useState(true);
  const [engineDown, setEngineDown] = useState(false);
  const [hasReading, setHasReading] = useState(false);
  const [caller, setCaller] = useState("");
  const [reporting, setReporting] = useState(false);
  const [reportError, setReportError] = useState<string | null>(null);

  const ctxRef = useRef<AudioContext | null>(null);
  const sourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const bufRef = useRef<Float32Array>(new Float32Array(44100 * CHUNK_SECONDS));
  const writtenRef = useRef(0);
  const sampleRateRef = useRef(44100);
  const chunkCountRef = useRef(0);
  const activeRef = useRef(false);
  const sessionRef = useRef(0);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const lastAlertTierRef = useRef(0);
  const lastBeepAtRef = useRef(0);
  const soundOnRef = useRef(true);
  // Full-session audio accumulation (for the report)
  const sessionBlocksRef = useRef<Float32Array[]>([]);
  const sessionLenRef = useRef(0);
  const analyzedCountRef = useRef(0);
  const aiSumRef = useRef(0);
  useEffect(() => {
    soundOnRef.current = soundOn;
  }, [soundOn]);

  const tone = engineDown ? OFFLINE_TONE : !hasReading ? IDLE_TONE : aiTone(ai);
  const displayAi = useCountUp(ai);
  const R = 92;
  const CIRC = 2 * Math.PI * R;

  const writeSample = (s: number) => {
    const buf = bufRef.current;
    buf[writtenRef.current % buf.length] = s;
    writtenRef.current++;
  };

  const currentWindow = (): Float32Array => {
    const buf = bufRef.current;
    const count = Math.min(writtenRef.current, buf.length);
    const out = new Float32Array(count);
    for (let i = 0; i < count; i++) out[i] = buf[(writtenRef.current - count + i) % buf.length];
    return out;
  };

  const analyzeWindow = async () => {
    if (!activeRef.current || analyzing) return;
    const session = sessionRef.current;
    setAnalyzing(true);
    try {
      const wav = encodeWav(currentWindow(), sampleRateRef.current);
      const res = await analyzeService.analyzeChunk(wav, chunkCountRef.current);
      chunkCountRef.current++;
      // Discard results from a previous recording session
      if (session !== sessionRef.current || !activeRef.current) return;

      // Chunk had no real speech — log it, but keep the last real reading.
      if (res.noSpeech) {
        setChunks((prev) => [
          {
            time: new Date().toLocaleTimeString("en-IN"),
            ai: 0,
            verdict: undefined,
            conf: 0,
            noSpeech: true,
          },
          ...prev,
        ]);
        return;
      }

      // aiProbability is the raw deepfake probability: 0 = human, 100 = AI.
      const unavailable = !!res.auriginUnavailable;
      setEngineDown(unavailable);
      setError(
        unavailable
          ? `AI detection engine unavailable: ${res.auriginError || "no reason given"}`
          : null,
      );

      // Never reset the gauge to 0 ("100% human") when the engine couldn't
      // answer — keep the last real reading instead.
      const p = unavailable
        ? 0
        : Math.max(0, Math.min(100, Math.round(res.aiProbability ?? res.auriginScore ?? 0)));
      if (!unavailable) {
        setAi(p);
        setHasReading(true);
        aiSumRef.current += p;
        analyzedCountRef.current++;
      }
      setChunks((prev) => [
        {
          time: new Date().toLocaleTimeString("en-IN"),
          ai: p,
          verdict: res.auriginVerdict,
          conf: res.auriginConfidence || 0,
          unavailable,
        },
        ...prev,
      ]);
      if (!res.auriginUnavailable) {
        if (p >= 70) {
          toast.error("AI-GENERATED VOICE DETECTED", {
            description: `VoiceGuard is ${p}% sure this voice is AI-generated.`,
            duration: 5000,
          });
        } else if (p >= 40) {
          toast.warning("Uncertain voice detected", {
            description: `VoiceGuard rates this voice ${p}% likely AI-generated.`,
            duration: 4000,
          });
        }
        // Audible beep (§4.8) — beep on risk tier changes or once per 30s at the same tier
        const tier = p >= 60 ? 2 : p >= 40 ? 1 : 0;
        const now = Date.now();
        if (
          soundOnRef.current &&
          tier > 0 &&
          (tier > lastAlertTierRef.current || now - lastBeepAtRef.current > 30_000)
        ) {
          playAlertBeep(tier === 2 ? 3 : 1);
          lastBeepAtRef.current = now;
        }
        if (tier !== lastAlertTierRef.current) lastAlertTierRef.current = tier;
      }
    } catch (err) {
      console.error("Analysis error:", err);
      if (activeRef.current && session === sessionRef.current) {
        setEngineDown(true);
        setError("Could not reach the analysis engine. Check that the backend is running.");
      }
    } finally {
      if (session === sessionRef.current) setAnalyzing(false);
    }
  };

  const startRecording = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const Ctx: typeof AudioContext =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx: AudioContext = new Ctx();
      if (ctx.state === "suspended") await ctx.resume();
      ctxRef.current = ctx;

      sampleRateRef.current = ctx.sampleRate;
      bufRef.current = new Float32Array(Math.ceil(ctx.sampleRate * CHUNK_SECONDS));
      writtenRef.current = 0;
      chunkCountRef.current = 0;
      // Fresh recording session — clear everything from the previous one
      sessionRef.current++;
      setChunks([]);
      setAi(0);
      setHasReading(false);
      setEngineDown(false);
      setError(null);
      setElapsed(0);
      setReporting(false);
      setReportError(null);
      sessionBlocksRef.current = [];
      sessionLenRef.current = 0;
      analyzedCountRef.current = 0;
      aiSumRef.current = 0;
      lastAlertTierRef.current = 0;
      lastBeepAtRef.current = 0;

      const source = ctx.createMediaStreamSource(stream);
      const processor = ctx.createScriptProcessor(4096, 1, 1);
      const silence = ctx.createGain();
      silence.gain.value = 0;
      processor.onaudioprocess = (e) => {
        const data = e.inputBuffer.getChannelData(0);
        for (let i = 0; i < data.length; i++) writeSample(data[i]);
        // Accumulate full-session audio (rolling cap) for the report
        const copy = new Float32Array(data);
        sessionBlocksRef.current.push(copy);
        sessionLenRef.current += copy.length;
        while (sessionLenRef.current > SESSION_MAX_SAMPLES && sessionBlocksRef.current.length > 1) {
          const dropped = sessionBlocksRef.current.shift();
          if (dropped) sessionLenRef.current -= dropped.length;
        }
      };
      source.connect(processor);
      processor.connect(silence);
      silence.connect(ctx.destination);
      sourceRef.current = source;
      processorRef.current = processor;

      activeRef.current = true;
      setActive(true);

      intervalRef.current = setInterval(analyzeWindow, CHUNK_SECONDS * 1000);
      // First reading after 8s — gives the engine a decent clip (~1 full 5s
      // segment + change) so the opening verdict is reliable, not a
      // rejected-too-short prediction.
      setTimeout(() => analyzeWindow(), 8000);
    } catch (err) {
      console.error("Mic error:", err);
      toast.error("Microphone access denied", {
        description: "Please allow microphone access to use Live Guard.",
      });
    }
  };

  const stopRecording = (userInitiated = false) => {
    activeRef.current = false;
    if (intervalRef.current) {
      clearInterval(intervalRef.current);
      intervalRef.current = null;
    }
    try {
      processorRef.current?.disconnect();
      sourceRef.current?.disconnect();
      ctxRef.current?.close();
    } catch {
      /* noop */
    }
    streamRef.current?.getTracks().forEach((t) => t.stop());
    setActive(false);
    setAnalyzing(false);
    // Only auto-generate the report when the user actually stopped the guard —
    // never during page unmount cleanup.
    if (userInitiated) generateSessionReport();
  };

  /** Concatenate the whole session into one WAV file */
  function buildSessionWav(): Blob {
    const blocks = sessionBlocksRef.current;
    const total = sessionLenRef.current;
    if (total === 0) return new Blob([], { type: "audio/wav" });
    const samples = new Float32Array(total);
    let off = 0;
    for (const b of blocks) {
      samples.set(b, off);
      off += b.length;
    }
    return encodeWav(samples, sampleRateRef.current);
  }

  /** Full report for the completed session: transcript + complaint + evidence */
  async function generateSessionReport() {
    if (reporting) return;
    setReporting(true);
    setReportError(null);
    try {
      const wav = buildSessionWav();
      const avg =
        analyzedCountRef.current > 0 ? Math.round(aiSumRef.current / analyzedCountRef.current) : 0;
      const res = await analyzeService.analyzeSession(wav, caller, avg, analyzedCountRef.current);
      toast.success("Full report generated");
      navigate({ to: "/result/$id", params: { id: res.sharedReportSlug } });
    } catch (err) {
      console.error("Session report error:", err);
      setReportError((err as Error).message || "Could not reach the backend");
      toast.error("Report generation failed", {
        description: "The session audio could not be processed. Check that the backend is running.",
      });
    } finally {
      setReporting(false);
    }
  }

  useEffect(() => {
    return () => stopRecording();
  }, []);

  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => setElapsed((e) => e + 1), 1000);
    return () => clearInterval(t);
  }, [active]);

  // Live waveform — instant visual proof the mic is capturing
  useEffect(() => {
    if (!active) return;
    let raf = 0;
    const draw = () => {
      const canvas = canvasRef.current;
      const gctx = canvas?.getContext("2d");
      if (canvas && gctx) {
        const dpr = window.devicePixelRatio || 1;
        const w = canvas.clientWidth;
        const h = canvas.clientHeight;
        if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
          canvas.width = Math.floor(w * dpr);
          canvas.height = Math.floor(h * dpr);
        }
        gctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        gctx.clearRect(0, 0, w, h);
        const buf = bufRef.current;
        const count = Math.min(writtenRef.current, buf.length);
        const color = analyzing ? COLORS.warning : tone.hex;
        if (count === 0) {
          gctx.strokeStyle = "rgba(148,163,184,0.35)";
          gctx.setLineDash([6, 8]);
          gctx.beginPath();
          gctx.moveTo(0, h / 2);
          gctx.lineTo(w, h / 2);
          gctx.stroke();
          gctx.setLineDash([]);
        } else {
          const step = Math.max(1, Math.floor(count / w));
          gctx.lineWidth = 2;
          gctx.strokeStyle = color;
          gctx.shadowColor = color;
          gctx.shadowBlur = 12;
          gctx.beginPath();
          for (let x = 0; x <= w; x++) {
            let peak = 0;
            const start = count > 0 ? (writtenRef.current - count + x * step) % buf.length : 0;
            for (let j = 0; j < step; j++) {
              const v = Math.abs(buf[(start + j) % buf.length]);
              if (v > peak) peak = v;
            }
            gctx.lineTo(x, h / 2 - peak * h * 0.44);
          }
          gctx.stroke();
          gctx.shadowBlur = 0;
          gctx.beginPath();
          for (let x = w; x >= 0; x--) {
            let peak = 0;
            const start = count > 0 ? (writtenRef.current - count + x * step) % buf.length : 0;
            for (let j = 0; j < step; j++) {
              const v = Math.abs(buf[(start + j) % buf.length]);
              if (v > peak) peak = v;
            }
            gctx.lineTo(x, h / 2 + peak * h * 0.44);
          }
          gctx.stroke();
        }
      }
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [active, analyzing, tone.hex]);

  const m = `${String(Math.floor(elapsed / 60)).padStart(2, "0")}:${String(elapsed % 60).padStart(2, "0")}`;
  const analyzedChunks = chunks.filter((c) => !c.noSpeech && !c.unavailable);
  const avg = analyzedChunks.length
    ? Math.round(analyzedChunks.reduce((s, c) => s + c.ai, 0) / analyzedChunks.length)
    : 0;
  const lastConf = chunks[0]?.conf ?? 0;

  return (
    <div className="min-h-screen bg-background">
      <Header />
      <div
        className="border-b transition-colors duration-1000"
        style={{
          background: active
            ? `linear-gradient(90deg, color-mix(in oklab, ${tone.hex} 12%, transparent), transparent)`
            : undefined,
          borderColor: `color-mix(in oklab, ${tone.hex} 35%, transparent)`,
        }}
      >
        <div className="mx-auto max-w-7xl px-4 py-3 text-sm font-semibold md:px-6 flex items-center justify-between gap-2">
          <span
            className="flex items-center gap-2"
            style={{ color: active ? tone.hex : undefined }}
          >
            <Radar
              className={`h-4 w-4 ${active ? "animate-spin" : ""}`}
              style={{ animationDuration: "3s" }}
            />
            {active
              ? `LIVE — listening via laptop microphone, analyzing every ${CHUNK_SECONDS} seconds`
              : "Live Voice Guard — AI vs human voice detection"}
          </span>
          {active && (
            <span className="font-mono text-xs tabular-nums" style={{ color: tone.hex }}>
              {m}
            </span>
          )}
          <button
            onClick={() => setSoundOn((s) => !s)}
            className={`tap-target inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-bold transition-colors ${
              soundOn ? "text-foreground hover:bg-muted" : "text-muted-foreground hover:bg-muted"
            }`}
            title={
              soundOn ? "Sound alerts on — click to mute" : "Sound alerts off — click to enable"
            }
          >
            {soundOn ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
            {soundOn ? "Sound on" : "Muted"}
          </button>
        </div>
      </div>

      <main className="mx-auto max-w-6xl px-4 py-10 md:px-6">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div>
            <h1 className="font-display text-4xl font-extrabold md:text-5xl tracking-tight">
              Real-time <span className="text-primary">Voice Guard</span>
            </h1>
            <p className="mt-2 text-muted-foreground max-w-xl">
              Point your laptop mic at the call. Every {CHUNK_SECONDS} seconds VoiceGuard sends
              fresh audio to the AI-detection engine and rates it on a 1–100 scale.
            </p>
          </div>
          <div className="flex items-center gap-3 rounded-2xl border bg-card p-4 shadow-sm">
            <div
              className={`h-3 w-3 rounded-full ${active ? "animate-pulse" : "bg-muted"}`}
              style={{ backgroundColor: active ? tone.hex : undefined }}
            />
            <span className="text-sm font-bold uppercase tracking-wider">
              {active ? (analyzing ? "Analyzing…" : "Monitoring") : "Standby"}
            </span>
          </div>
        </div>

        <div className="mt-8 grid gap-6 lg:grid-cols-[1fr_360px]">
          {/* ── Stage ── */}
          <div
            className={`relative overflow-hidden rounded-[32px] border p-6 sm:p-10 text-center shadow-xl transition-all duration-1000 ${ai >= 60 && active ? "alert-shake" : ""}`}
            style={{
              background: active
                ? `radial-gradient(1200px 600px at 50% -10%, color-mix(in oklab, ${tone.hex} 14%, var(--card)), var(--card) 60%)`
                : "var(--card)",
              borderColor: `color-mix(in oklab, ${tone.hex} 30%, transparent)`,
            }}
          >
            {/* Scanning sweep when active */}
            {active && (
              <div className="pointer-events-none absolute inset-0 overflow-hidden rounded-[32px]">
                <div
                  className="scan-sweep absolute inset-y-0 w-1/3"
                  style={{
                    background: `linear-gradient(90deg, transparent, color-mix(in oklab, ${tone.hex} 12%, transparent))`,
                  }}
                />
              </div>
            )}
            {ai >= 60 && active && (
              <div
                className="pointer-events-none absolute inset-0 rounded-[32px] alert-vignette"
                style={{
                  boxShadow: `inset 0 0 120px color-mix(in oklab, ${tone.hex} 45%, transparent)`,
                }}
              />
            )}

            <div className="relative">
              {/* Waveform */}
              <div className="relative mx-auto h-24 w-full max-w-xl overflow-hidden rounded-2xl border bg-background/60">
                <canvas ref={canvasRef} className="h-full w-full" />
                <div className="absolute left-3 top-2 flex items-center gap-1.5 rounded-full bg-background/80 px-2 py-0.5 text-[10px] font-black uppercase tracking-widest text-muted-foreground">
                  <span
                    className="h-1.5 w-1.5 rounded-full"
                    style={{
                      backgroundColor: active ? (analyzing ? COLORS.warning : tone.hex) : "#94a3b8",
                    }}
                  />
                  {active ? (analyzing ? "Analyzing…" : "Live mic input") : "Mic off"}
                </div>
              </div>

              {/* Gauge */}
              <div className="relative mx-auto mt-8 h-64 w-64">
                <svg viewBox="0 0 220 220" className="h-full w-full -rotate-90">
                  <circle
                    cx="110"
                    cy="110"
                    r={R}
                    fill="none"
                    stroke="color-mix(in oklab, var(--color-muted) 60%, transparent)"
                    strokeWidth="13"
                  />
                  <circle
                    cx="110"
                    cy="110"
                    r={R}
                    fill="none"
                    stroke={tone.hex}
                    strokeWidth="13"
                    strokeLinecap="round"
                    strokeDasharray={CIRC}
                    strokeDashoffset={CIRC - (ai / 100) * CIRC}
                    style={{
                      transition:
                        "stroke-dashoffset 1.1s cubic-bezier(0.22, 1, 0.36, 1), stroke 0.6s ease",
                      filter: `drop-shadow(0 0 10px color-mix(in oklab, ${tone.hex} 70%, transparent))`,
                    }}
                  />
                </svg>
                <div className="absolute inset-0 grid place-items-center">
                  <div>
                    <div
                      className="font-display text-6xl font-black tabular-nums leading-none"
                      style={{
                        color: tone.hex,
                        textShadow: `0 0 30px color-mix(in oklab, ${tone.hex} 55%, transparent)`,
                      }}
                    >
                      {engineDown ? "—" : displayAi}
                      <span className="text-2xl text-muted-foreground">%</span>
                    </div>
                    <div
                      className={`mt-2 text-xs font-black uppercase tracking-[0.2em] ${tone.text}`}
                    >
                      {tone.label}
                    </div>
                  </div>
                </div>
              </div>

              {/* Headline / blurb */}
              <div className="mt-6 min-h-[88px]">
                {active ? (
                  <>
                    {analyzing ? (
                      <h3 className="font-display text-2xl font-bold animate-pulse text-warning-foreground">
                        Deep-scanning this voice…
                      </h3>
                    ) : (
                      <h3 className="font-display text-2xl font-bold" style={{ color: tone.hex }}>
                        {ai >= 60 ? <AlertTriangle className="mr-2 inline h-6 w-6" /> : null}
                        {error
                          ? "Detection engine offline"
                          : ai === 0
                            ? "Listening for a voice…"
                            : tone.headline}
                      </h3>
                    )}
                    <p className="mt-1 text-sm text-muted-foreground">
                      {error
                        ? "The VoiceGuard Engine could not score this audio. Check your plan or API credits."
                        : ai === 0
                          ? "Speak or play a call near the laptop mic."
                          : tone.blurb}
                    </p>
                  </>
                ) : (
                  <>
                    <h3 className="font-display text-2xl font-bold">Ready to protect</h3>
                    <p className="mt-1 text-sm text-muted-foreground">
                      Press start — the engine will score every {CHUNK_SECONDS} seconds of audio.
                    </p>
                  </>
                )}
              </div>

              {/* Controls */}
              <div className="mt-6 flex items-center justify-center gap-4">
                <button
                  onClick={active ? () => stopRecording(true) : startRecording}
                  className={`tap-target inline-flex items-center gap-3 rounded-full px-10 py-4 text-lg font-bold shadow-xl transition-all hover:scale-105 active:scale-95 ${
                    active
                      ? "border-2 bg-card text-danger hover:bg-danger/5"
                      : "bg-primary text-white hover:bg-primary/90"
                  }`}
                  style={active ? { borderColor: tone.hex, color: tone.hex } : undefined}
                >
                  {active ? (
                    <Square className="h-5 w-5 fill-current" />
                  ) : (
                    <Mic className="h-5 w-5" />
                  )}
                  {active ? "Stop Guard" : "Start Live Guard"}
                </button>
                {active && (
                  <button
                    onClick={analyzeWindow}
                    disabled={analyzing}
                    className="tap-target inline-flex items-center gap-2 rounded-full border bg-card px-6 py-4 text-sm font-bold text-primary hover:bg-primary/5 disabled:opacity-50"
                  >
                    <ScanSearch className="h-4 w-4" />
                    {analyzing ? "Scanning…" : "Analyze now"}
                  </button>
                )}
              </div>

              {error && (
                <div className="mt-5 rounded-xl border border-danger/40 bg-danger/10 px-4 py-3 text-sm font-semibold text-danger">
                  {error}
                </div>
              )}

              {/* Stats row */}
              <div className="mt-8 grid grid-cols-3 gap-3 border-t pt-6">
                <div>
                  <p className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">
                    Engine confidence
                  </p>
                  <p className={`mt-1 font-display text-xl font-black ${tone.text}`}>
                    {lastConf > 0 ? `${lastConf}%` : "—"}
                  </p>
                </div>
                <div>
                  <p className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">
                    Segments analyzed
                  </p>
                  <p className={`mt-1 font-display text-xl font-black ${tone.text}`}>
                    {chunks.length}
                  </p>
                </div>
                <div>
                  <p className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">
                    Live duration
                  </p>
                  <p className={`mt-1 font-display text-xl font-black tabular-nums ${tone.text}`}>
                    {active ? m : "—"}
                  </p>
                </div>
              </div>
            </div>
          </div>

          {/* ── Side panel ── */}
          <div className="flex flex-col gap-6">
            <div className="rounded-[24px] border bg-card p-6 shadow-sm">
              <h4 className="flex items-center gap-2 text-sm font-bold uppercase tracking-wider text-muted-foreground">
                <ShieldCheck className="h-4 w-4" /> Live Analysis Log
              </h4>
              <div className="mt-4 space-y-3 max-h-[420px] overflow-auto pr-2 custom-scrollbar">
                {chunks.length === 0 && (
                  <div className="py-10 text-center border-2 border-dashed rounded-2xl">
                    <AudioLines className="mx-auto h-8 w-8 text-muted-foreground/50" />
                    <p className="mt-2 text-sm text-muted-foreground">
                      No data yet. Start the guard to see live AI probability.
                    </p>
                  </div>
                )}
                {chunks.map((c, i) => {
                  const ct = aiTone(c.ai);
                  return (
                    <div
                      key={i}
                      className="rounded-xl border bg-muted/30 p-4 transition-all hover:bg-muted/50"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-mono text-xs font-bold text-muted-foreground">
                          {c.time}
                        </span>
                        <span
                          className={`rounded-full px-2 py-0.5 text-xs font-black ${c.unavailable ? "bg-muted text-muted-foreground" : c.noSpeech ? "bg-warning text-warning-foreground" : ct.chip}`}
                        >
                          {c.unavailable
                            ? "ENGINE OFFLINE"
                            : c.noSpeech
                              ? "NO VOICE DETECTED"
                              : `${c.ai}% AI · ${100 - c.ai}% human`}
                        </span>
                      </div>
                      <div className="mt-1 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                        {c.unavailable
                          ? "AI detection engine unavailable (credits exhausted / offline)"
                          : c.noSpeech
                            ? "Silent or too quiet — mic muted? Nothing was sent to the engine."
                            : `${c.verdict && c.verdict !== "unknown" ? `Model: ${c.verdict} · ` : ""}Confidence ${c.conf}%`}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Caller number — included in the report */}
            <div className="flex items-center gap-3 rounded-[24px] border bg-card p-5 shadow-sm">
              <PhoneCall className="h-5 w-5 text-primary shrink-0" />
              <input
                value={caller}
                onChange={(e) => setCaller(e.target.value)}
                placeholder="Caller number (optional) — included in the report"
                inputMode="tel"
                className="w-full bg-transparent text-sm outline-none placeholder:text-muted-foreground"
              />
            </div>

            {!active &&
              chunks.length > 0 &&
              (analyzedChunks.length === 0 ? (
                <div className="rounded-[24px] border bg-card p-6 shadow-lg">
                  <h4 className="font-display text-xl font-bold flex items-center gap-2">
                    <AlertTriangle className="text-muted-foreground" />
                    Session Verdict
                  </h4>
                  <p className="mt-3 text-sm font-semibold text-muted-foreground">
                    No voice segments were scored — the detection engine was unavailable during this
                    session. Nothing was reported as human.
                  </p>
                </div>
              ) : (
                <div
                  className={`rounded-[24px] border-2 p-6 shadow-lg animate-in fade-in slide-in-from-bottom-4 ${aiTone(avg).chip.includes("text-danger") ? "border-danger bg-danger/5" : aiTone(avg).chip.includes("text-warning") ? "border-warning bg-warning/5" : "border-safe bg-safe/5"}`}
                >
                  <h4 className="font-display text-xl font-bold flex items-center gap-2">
                    <AlertTriangle className={aiTone(avg).text} />
                    Session Verdict
                  </h4>
                  <div className="mt-3">
                    <p className={`text-3xl font-black tabular-nums ${aiTone(avg).text}`}>
                      {avg}% Avg AI Probability
                    </p>
                    <p className={`mt-1 text-sm font-semibold ${aiTone(avg).text}`}>
                      {aiTone(avg).label}
                    </p>
                    <p className="mt-1 text-sm text-muted-foreground">
                      Based on {analyzedChunks.length} analyzed segments.
                    </p>
                  </div>
                </div>
              ))}

            {/* Full report — available after every session that captured audio */}
            {!active && sessionLenRef.current > 0 && (
              <div className="rounded-[24px] border-2 border-primary/30 bg-card p-6 shadow-lg animate-in fade-in">
                <h4 className="font-display text-lg font-bold flex items-center gap-2">
                  <FileDown className="text-primary" /> Full Report
                </h4>
                <p className="mt-2 text-sm text-muted-foreground">
                  {reporting
                    ? "Transcribing the session and building your report…"
                    : "The report includes the call recording, transcript, caller number, scam progression, offences under Indian law, an auto-drafted complaint and a downloadable evidence package."}
                </p>
                {reporting && (
                  <div className="mt-3 flex items-center gap-2 text-sm font-semibold text-primary">
                    <Loader2 className="h-4 w-4 animate-spin" /> Generating…
                  </div>
                )}
                {reportError && !reporting && (
                  <p className="mt-3 rounded-lg bg-danger/10 px-3 py-2 text-xs font-semibold text-danger">
                    {reportError}
                  </p>
                )}
                {!reporting && (
                  <button
                    onClick={generateSessionReport}
                    className="tap-target mt-4 inline-flex w-full items-center justify-center gap-2 rounded-md bg-primary px-5 py-3 text-sm font-bold text-primary-foreground hover:bg-primary/90 shadow-md"
                  >
                    <FileDown className="h-4 w-4" />{" "}
                    {reportError ? "Try again" : "Generate full report"}
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </main>
      <Footer />
      <style>{`
        .custom-scrollbar::-webkit-scrollbar { width: 4px; }
        .custom-scrollbar::-webkit-scrollbar-thumb { background: #e5e7eb; border-radius: 10px; }
        @keyframes scan-sweep {
          from { transform: translateX(-110%); }
          to { transform: translateX(420%); }
        }
        .scan-sweep { animation: scan-sweep 2.6s linear infinite; }
        @keyframes alert-shake {
          0%, 100% { transform: translateX(0); }
          20% { transform: translateX(-6px); }
          40% { transform: translateX(6px); }
          60% { transform: translateX(-4px); }
          80% { transform: translateX(4px); }
        }
        .alert-shake { animation: alert-shake 0.5s ease-in-out 2; }
        @keyframes alert-vignette-pulse {
          0%, 100% { opacity: 0.5; }
          50% { opacity: 1; }
        }
        .alert-vignette { animation: alert-vignette-pulse 1.2s ease-in-out infinite; }
      `}</style>
    </div>
  );
}
