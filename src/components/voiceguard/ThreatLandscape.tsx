import { useEffect, useRef, useState } from "react";

type Stat = {
  value: number;
  prefix?: string;
  suffix?: string;
  comma?: boolean;
  label: string;
  desc?: string;
  source: string;
  size: "xl" | "lg" | "md" | "sm";
  red?: boolean;
};

const SIZES: Record<Stat["size"], string> = {
  xl: "text-5xl md:text-6xl",
  lg: "text-4xl md:text-5xl",
  md: "text-3xl md:text-4xl",
  sm: "text-2xl md:text-3xl",
};

const LEFT: Stat[] = [
  {
    value: 22364,
    comma: true,
    label: "AI-related cybercrime complaints",
    desc: "Received by the FBI's IC3 in 2025 alone.",
    source: "FBI IC3 2025 Annual Report",
    size: "xl",
  },
  {
    value: 1210,
    prefix: "+",
    suffix: "%",
    comma: true,
    label: "Surge in AI fraud during 2025",
    source: "Pindrop, The Year Trust Broke (2025)",
    size: "md",
    red: true,
  },
  {
    value: 127,
    prefix: "1 in ",
    label: "Retail calls were fraudulent",
    source: "Pindrop 2025 Voice Intelligence & Security Report",
    size: "md",
  },
  {
    value: 475,
    prefix: "+",
    suffix: "%",
    label: "Synthetic voice fraud in insurance",
    source: "Pindrop 2025 Voice Intelligence & Security Report",
    size: "sm",
  },
  {
    value: 60,
    suffix: "%+",
    label: "Consumers highly concerned about deepfakes",
    source: "Pindrop Deepfake & Voice Clone Consumer Sentiment Report",
    size: "sm",
  },
];

const RIGHT: Stat[] = [
  {
    value: 893,
    prefix: "$",
    suffix: "M+",
    label: "Reported losses tied to AI complaints",
    desc: "Reported losses from AI-related cybercrime exceeded $893 million.",
    source: "FBI IC3 2025 Annual Report",
    size: "lg",
    red: true,
  },
  {
    value: 680,
    prefix: "+",
    suffix: "%",
    label: "Rise in deepfake activity, year over year",
    source: "Pindrop 2025 Voice Intelligence & Security Report",
    size: "md",
  },
  {
    value: 67,
    suffix: "%",
    label: "Of deepfakes are under 30 seconds of speech",
    source: "Pindrop 2025 Voice Intelligence & Security Report",
    size: "sm",
  },
  {
    value: 5,
    prefix: "$",
    suffix: "M+",
    label: "Losses from AI-linked distress scams",
    source: "FBI IC3 2025 Annual Report",
    size: "sm",
    red: true,
  },
];

function CountUp({
  value,
  prefix = "",
  suffix = "",
  comma = false,
  duration = 900,
}: {
  value: number;
  prefix?: string;
  suffix?: string;
  comma?: boolean;
  duration?: number;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const [display, setDisplay] = useState(0);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const io = new IntersectionObserver(
      (entries) => {
        if (!entries[0].isIntersecting) return;
        io.disconnect();
        if (reduce) {
          setDisplay(value);
          return;
        }
        const start = performance.now();
        const tick = (now: number) => {
          const t = Math.min(1, (now - start) / duration);
          const eased = 1 - Math.pow(1 - t, 3);
          setDisplay(Math.round(value * eased));
          if (t < 1) requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      },
      { threshold: 0.4 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [value, duration]);

  const formatted = comma ? display.toLocaleString("en-IN") : String(display);
  return (
    <span ref={ref} className="tabular-nums">
      {prefix}
      {formatted}
      {suffix}
    </span>
  );
}

function StatBlock({ stat }: { stat: Stat }) {
  return (
    <div>
      <p
        className={`font-display font-extrabold tracking-tight ${SIZES[stat.size]} ${
          stat.red ? "text-red-600" : "text-slate-900"
        }`}
      >
        <CountUp value={stat.value} prefix={stat.prefix} suffix={stat.suffix} comma={stat.comma} />
      </p>
      <p
        className={`mt-2 text-sm font-semibold ${stat.red ? "text-red-700/80" : "text-slate-700"}`}
      >
        {stat.label}
      </p>
      {stat.desc && (
        <p className="mt-1 max-w-sm text-xs leading-relaxed text-slate-500">{stat.desc}</p>
      )}
    </div>
  );
}

export function ThreatLandscape() {
  return (
    <section className="border-b bg-[#c8ced7]">
      <div className="bg-[radial-gradient(100%_100%_at_50%_50%,#ffffff_18%,transparent_60%)]">
        <div className="mx-auto max-w-7xl px-4 py-16 md:px-6 md:py-24">
          <div className="max-w-2xl">
            <p className="text-xs font-bold uppercase tracking-[0.22em] text-red-600">
              The state of AI scams
            </p>
            <h2 className="mt-3 font-display text-3xl font-extrabold tracking-tight text-slate-900 md:text-5xl">
              Deepfake cases. Stolen voices. <span className="text-red-600">Money lost.</span>
            </h2>
            <div className="mt-4 h-1 w-20 rounded-full bg-gradient-to-r from-red-600 to-orange-400" />
            <p className="mt-5 max-w-xl text-sm text-muted-foreground md:text-base">
              The numbers behind the wave of AI-powered call scams, from the industry reports that
              track them.
            </p>
          </div>

          <div className="mt-14 grid gap-x-16 gap-y-12 md:grid-cols-2 md:gap-y-0">
            <div className="space-y-12 md:space-y-20 md:pr-10">
              {LEFT.map((s) => (
                <StatBlock key={s.label} stat={s} />
              ))}
            </div>
            <div className="space-y-12 md:mt-24 md:space-y-20 md:pl-10">
              {RIGHT.map((s) => (
                <StatBlock key={s.label} stat={s} />
              ))}
            </div>
          </div>

          <p className="mt-14 text-[11px] leading-relaxed text-muted-foreground/70">
            Sources: FBI Internet Crime Complaint Center (IC3), 2025 Annual Report · Pindrop, The
            Year Trust Broke (2025) · Pindrop 2025 Voice Intelligence and Security Report · Pindrop
            Deepfake and Voice Clone Consumer Sentiment Report
          </p>
        </div>
      </div>
    </section>
  );
}
