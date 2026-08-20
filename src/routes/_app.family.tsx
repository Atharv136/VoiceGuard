import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { familyService, type FamilySummary } from "@/services/familyService";
import { phoneService } from "@/services/phoneService";
import { useAuth } from "@/store/auth";
import {
  Loader2, Users, Phone, Siren, Ban, FileWarning, ShieldAlert,
  ShieldCheck, Mail, BadgeCheck, ExternalLink,
} from "lucide-react";
import { toast } from "sonner";

export const Route = createFileRoute("/_app/family")({
  head: () => ({ meta: [{ title: "Family alerts — VoiceGuard" }] }),
  component: FamilyAlerts,
});

function FamilyAlerts() {
  const { user } = useAuth();
  const [data, setData] = useState<FamilySummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [blocking, setBlocking] = useState<string | null>(null);

  useEffect(() => {
    familyService.getSummary().then(setData).finally(() => setLoading(false));
  }, []);

  async function blockNumber(number: string) {
    setBlocking(number);
    try {
      const res = await phoneService.block(number);
      toast.success(res.message || "Number blocked");
      familyService.getSummary().then(setData);
    } catch (err) {
      toast.error("Could not block number", { description: (err as Error).message });
    } finally {
      setBlocking(null);
    }
  }

  async function reportNumber(number: string) {
    try {
      const res = await phoneService.report(number, "Scam call (reported from family dashboard)");
      toast.success(res.message || "Number reported");
    } catch (err) {
      toast.error("Could not report number", { description: (err as Error).message });
    }
  }

  if (loading) {
    return (
      <div className="flex h-64 items-center justify-center">
        <Loader2 className="h-10 w-10 animate-spin text-primary" />
      </div>
    );
  }

  const d = data ?? {
    member: { id: "", name: user?.name ?? "Protected member", lastRiskLevel: null, lastAnalyzedAt: null },
    contact: { email: user?.emergencyContact ?? null, phone: user?.emergencyPhone ?? null },
    totals: { total: 0, dangerous: 0, suspicious: 0, safe: 0 },
    riskTrend: [],
    recentAlerts: [],
    blockedNumbers: [],
    lastBlocked: null,
  };

  const alerts = d.recentAlerts;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-3xl font-extrabold">Family alerts</h1>
          <p className="mt-1 text-muted-foreground">Watch over protected members and act fast when a dangerous call is detected.</p>
        </div>
        <Link to="/settings" className="tap-target inline-flex items-center gap-2 rounded-md border px-4 py-2 text-sm font-semibold hover:bg-muted">
          <Users className="h-4 w-4" /> Manage emergency contact
        </Link>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        <StatCard label="Total analyzed" value={d.totals.total} tone="default" />
        <StatCard label="Dangerous calls" value={d.totals.dangerous} tone="danger" />
        <StatCard label="Suspicious calls" value={d.totals.suspicious} tone="warning" />
        <StatCard label="Blocked numbers" value={d.blockedNumbers.length} tone="default" />
      </div>

      <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
        {/* Protected members */}
        <div className="space-y-6">
          <section className="rounded-[16px] border bg-card p-6">
            <h2 className="font-display text-lg font-bold">Protected members</h2>
            <div className="mt-4 flex flex-col gap-4 rounded-[12px] border bg-muted/20 p-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-3">
                <span className="grid h-12 w-12 place-items-center rounded-full bg-primary/10 text-primary">
                  <ShieldCheck className="h-6 w-6" />
                </span>
                <div>
                  <p className="font-display font-bold">{d.member.name}</p>
                  <p className="text-xs text-muted-foreground">
                    {d.member.lastRiskLevel
                      ? <>Last analysis: <RiskPill risk={d.member.lastRiskLevel} /> · {d.member.lastAnalyzedAt ? new Date(d.member.lastAnalyzedAt).toLocaleDateString("en-IN") : ""}</>
                      : "No analyses yet"}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <a
                  href={d.contact.phone ? `tel:+91${d.contact.phone.replace(/\D/g, "")}` : undefined}
                  onClick={(e) => { if (!d.contact.phone) { e.preventDefault(); toast.info("Set an emergency contact phone in Settings to call directly"); } }}
                  className="tap-target inline-flex items-center gap-1.5 rounded-md border px-3 py-2 text-xs font-bold hover:bg-muted"
                >
                  <Phone className="h-3.5 w-3.5" /> Call user
                </a>
                <a href="tel:112" className="tap-target inline-flex items-center gap-1.5 rounded-md border border-danger/40 px-3 py-2 text-xs font-bold text-danger hover:bg-danger/5">
                  <Siren className="h-3.5 w-3.5" /> Alert police
                </a>
              </div>
            </div>
            <div className="mt-4 rounded-[12px] border bg-background/60 p-4">
              <p className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-muted-foreground">
                <Users className="h-3.5 w-3.5" /> Emergency contact
              </p>
              <div className="mt-2 flex flex-wrap gap-4 text-sm">
                <span className="flex items-center gap-1.5">
                  <Mail className="h-4 w-4 text-primary" />
                  {d.contact.email ? <a className="hover:underline" href={`mailto:${d.contact.email}`}>{d.contact.email}</a> : <span className="text-muted-foreground">Not set</span>}
                </span>
                <span className="flex items-center gap-1.5">
                  <Phone className="h-4 w-4 text-primary" />
                  {d.contact.phone ? <span>{d.contact.phone}</span> : <span className="text-muted-foreground">Not set</span>}
                </span>
              </div>
            </div>
          </section>

          {/* Recent alerts */}
          <section className="rounded-[16px] border bg-card p-6">
            <h2 className="font-display text-lg font-bold">Recent alerts</h2>
            <p className="mt-1 text-sm text-muted-foreground">Dangerous calls that triggered a family notification.</p>
            <div className="mt-4 space-y-3">
              {alerts.length === 0 && (
                <div className="rounded-[12px] border-2 border-dashed p-8 text-center">
                  <BadgeCheck className="mx-auto h-8 w-8 text-safe" />
                  <p className="mt-2 text-sm font-semibold text-safe">No dangerous calls detected yet.</p>
                  <p className="mt-1 text-xs text-muted-foreground">When a high-risk call is flagged, it will appear here with quick actions.</p>
                </div>
              )}
              {alerts.map((a) => (
                <div key={a.id} className="flex flex-col gap-3 rounded-[12px] border border-danger/30 bg-danger/5 p-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <ShieldAlert className="h-4 w-4 text-danger" />
                      <p className="text-sm font-bold text-danger">Dangerous call</p>
                      <span className="rounded-full bg-danger/15 px-2 py-0.5 text-[10px] font-black text-danger">
                        {new Date(a.createdAt).toLocaleString("en-IN")}
                      </span>
                      {a.combinedScore != null && (
                        <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-bold text-primary">score {a.combinedScore}/100</span>
                      )}
                    </div>
                    {a.keywords.length > 0 && (
                      <div className="mt-1.5 flex flex-wrap gap-1">
                        {a.keywords.slice(0, 4).map((k) => (
                          <span key={k} className="rounded-full bg-danger/10 px-2 py-0.5 text-[10px] font-bold text-danger">{k}</span>
                        ))}
                      </div>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Link to="/result/$id" params={{ id: a.slug || a.id }} className="tap-target inline-flex items-center gap-1 rounded-md bg-primary px-3 py-2 text-xs font-bold text-primary-foreground hover:bg-primary/90">
                      View report <ExternalLink className="h-3 w-3" />
                    </Link>
                    <Link
                      to="/complaint"
                      search={{ description: a.transcript ? `Analyzed call (Dangerous):\n\n${a.transcript.slice(0, 1500)}` : "" }}
                      className="tap-target inline-flex items-center gap-1 rounded-md border-2 border-danger px-3 py-2 text-xs font-bold text-danger hover:bg-danger/5"
                    >
                      <FileWarning className="h-3 w-3" /> Report
                    </Link>
                    <button
                      onClick={() => reportNumber(a.id)}
                      className="tap-target inline-flex items-center gap-1 rounded-md border px-3 py-2 text-xs font-bold hover:bg-muted"
                      title="Report caller number to the community database"
                    >
                      <Users className="h-3 w-3" /> Report number
                    </button>
                    <button
                      onClick={() => blockNumber(a.id)}
                      disabled={blocking === a.id}
                      className="tap-target inline-flex items-center gap-1 rounded-md border px-3 py-2 text-xs font-bold text-muted-foreground hover:bg-muted disabled:opacity-50"
                    >
                      {blocking === a.id ? <Loader2 className="h-3 w-3 animate-spin" /> : <Ban className="h-3 w-3" />} Block
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Blocked numbers */}
          {d.blockedNumbers.length > 0 && (
            <section className="rounded-[16px] border bg-card p-6">
              <h2 className="font-display text-lg font-bold">Blocked numbers</h2>
              <div className="mt-3 flex flex-wrap gap-2">
                {d.blockedNumbers.map((n) => (
                  <span key={n} className="flex items-center gap-1.5 rounded-full bg-muted px-3 py-1 font-mono text-xs font-bold">{n}</span>
                ))}
              </div>
            </section>
          )}
        </div>

        {/* Risk trend sidebar */}
        <aside className="space-y-4">
          <section className="rounded-[16px] border bg-card p-6">
            <h3 className="text-sm font-bold uppercase tracking-wider text-muted-foreground">Risk trend (last 7 days)</h3>
            {d.riskTrend.length === 0 ? (
              <p className="mt-4 text-sm text-muted-foreground">No data yet. Analyze a call to start building the trend.</p>
            ) : (
              <div className="mt-4 flex h-32 items-end gap-2">
                {d.riskTrend.map((t) => {
                  const max = Math.max(1, ...d.riskTrend.map((x) => x.total));
                  const h = Math.round((t.total / max) * 100);
                  return (
                    <div key={t.date} className="flex flex-1 flex-col items-center gap-1">
                      <div className="flex w-full flex-col justify-end rounded-t-md overflow-hidden" style={{ height: `${h}%` }}>
                        <div className="w-full bg-danger" style={{ height: `${t.dangerous > 0 ? Math.max(8, (t.dangerous / Math.max(1, t.total)) * 100) : 0}%` }} />
                        <div className="w-full bg-primary/60" style={{ flex: 1 }} />
                      </div>
                      <span className="text-[9px] font-bold text-muted-foreground">
                        {new Date(t.date).toLocaleDateString("en-IN", { weekday: "short" })}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          <section className="rounded-[16px] border bg-sidebar p-6 text-sm">
            <p className="font-bold">What triggers an alert?</p>
            <ul className="mt-2 space-y-1.5 text-muted-foreground">
              <li>• A call is rated <span className="font-semibold text-danger">Dangerous</span></li>
              <li>• The protected member's emergency contact gets an email alert</li>
              <li>• The full report is shared automatically</li>
            </ul>
          </section>
        </aside>
      </div>
    </div>
  );
}

function RiskPill({ risk }: { risk: "Safe" | "Suspicious" | "Dangerous" }) {
  const cls =
    risk === "Dangerous" ? "bg-danger/15 text-danger"
      : risk === "Suspicious" ? "bg-warning/15 text-warning-foreground"
        : "bg-safe/15 text-safe";
  return <span className={`rounded-full px-2 py-0.5 text-[10px] font-black ${cls}`}>{risk}</span>;
}

function StatCard({ label, value, tone }: { label: string; value: number; tone: "default" | "danger" | "warning" }) {
  const cls = tone === "danger" ? "text-danger" : tone === "warning" ? "text-warning-foreground" : "text-foreground";
  return (
    <div className="rounded-[14px] border bg-card p-5 shadow-sm">
      <p className={`font-display text-3xl font-extrabold tabular-nums ${cls}`}>{value.toLocaleString("en-IN")}</p>
      <p className="mt-1 text-xs font-bold uppercase tracking-tight text-muted-foreground">{label}</p>
    </div>
  );
}