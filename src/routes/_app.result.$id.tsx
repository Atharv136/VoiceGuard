import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { helplines } from "@/data/mock";
import { RiskCircle } from "@/components/voiceguard/RiskCircle";
import { ScoreBar } from "@/components/voiceguard/ScoreBar";
import { Collapsible, CollapsibleContent } from "@/components/ui/collapsible";
import {
  AlertTriangle,
  Share2,
  ThumbsUp,
  ThumbsDown,
  Phone,
  Loader2,
  CheckCircle,
  FileDown,
  ExternalLink,
  ShieldAlert,
  ChevronDown,
  ChevronUp,
  CirclePlay,
  Gavel,
  Mail,
} from "lucide-react";
import { toast } from "sonner";
import { historyService, type AnalysisRecord } from "@/services/historyService";
import { evidenceService, type EvidenceResponse } from "@/services/evidenceService";
import type { ScamProgression, SignalBreakdown } from "@/services/analyzeService";

export const Route = createFileRoute("/_app/result/$id")({
  head: () => ({ meta: [{ title: "Analysis result â€” VoiceGuard" }] }),
  component: Result,
});

const CYBERCRIME_CITIZEN_LOGIN = "https://cybercrime.gov.in/Webform/Crime_AuthoLogin.aspx";

function parseProgression(v: ScamProgression | string | null | undefined): ScamProgression | null {
  if (!v) return null;
  if (typeof v === "string") {
    try {
      return JSON.parse(v) as ScamProgression;
    } catch {
      return null;
    }
  }
  return v;
}

function parseBreakdown(v: SignalBreakdown | string | null | undefined): SignalBreakdown | null {
  if (!v) return null;
  if (typeof v === "string") {
    try {
      return JSON.parse(v) as SignalBreakdown;
    } catch {
      return null;
    }
  }
  return v;
}

function downloadFile(name: string, content: string, type = "text/plain") {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

async function downloadEvidenceDocx(evidence: EvidenceResponse) {
  try {
    const blob = await evidenceService.downloadDocx(evidence.analysisId);
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `voiceguard-evidence-${evidence.analysisId}.docx`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch (err) {
    toast.error((err as Error).message);
  }
}

function highlight(text: string, keywords: string[]) {
  if (!text || !keywords.length) return text || "No transcript available.";
  const re = new RegExp(
    `(${keywords.map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`,
    "gi",
  );
  return text.split(re).map((p, i) =>
    keywords.some((k) => k.toLowerCase() === p.toLowerCase()) ? (
      <span key={i} className="scam-phrase">
        {p}
      </span>
    ) : (
      <span key={i}>{p}</span>
    ),
  );
}

function Result() {
  const { id } = Route.useParams();
  const [record, setRecord] = useState<AnalysisRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [wrong, setWrong] = useState(false);
  const [evidence, setEvidence] = useState<EvidenceResponse | null>(null);
  const [complaintDraft, setComplaintDraft] = useState<string>("");
  const [reportLoading, setReportLoading] = useState(true);
  const [reportError, setReportError] = useState<string | null>(null);
  const [draftOpen, setDraftOpen] = useState(false);
  const draftRef = useRef<HTMLElement>(null);

  useEffect(() => {
    historyService
      .getOne(id)
      .then(setRecord)
      .catch(() => toast.error("Report not found"))
      .finally(() => setLoading(false));
  }, [id]);

  async function loadReport() {
    setReportLoading(true);
    setReportError(null);
    try {
      const res = await evidenceService.generate(id);
      setEvidence(res);
      setComplaintDraft(res.complaintText ?? "");
    } catch (err) {
      setReportError((err as Error).message);
      toast.error("Report generation failed", { description: (err as Error).message });
    } finally {
      setReportLoading(false);
    }
  }

  // The full report (complaint draft + evidence package) is generated
  // automatically after every analysis.
  useEffect(() => {
    if (!record) return;
    loadReport();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [record]);

  if (loading) {
    return (
      <div className="flex h-screen items-center justify-center">
        <Loader2 className="h-12 w-12 animate-spin text-primary" />
      </div>
    );
  }

  if (!record) {
    return (
      <div className="py-20 text-center">
        <h2 className="text-2xl font-bold">Report not found</h2>
        <Link to="/dashboard" className="text-primary hover:underline">
          Back to Dashboard
        </Link>
      </div>
    );
  }

  const risk = record.risk_level.toLowerCase() as "safe" | "suspicious" | "dangerous";
  const combinedScore =
    record.combined_score ?? Math.max(record.aurigin_score, record.keyword_score);
  const category = record.scam_category;
  const actions = record.recommended_actions;
  const signals = parseBreakdown(record.signal_breakdown);
  const progression = parseProgression(record.scam_progression);
  const complaintPrefill = {
    caller: record.caller_number ?? "",
    date: record.created_at ? new Date(record.created_at).toISOString().slice(0, 10) : "",
    time: record.created_at ? new Date(record.created_at).toTimeString().slice(0, 5) : "",
    amount: "",
    description: record.transcript
      ? `Transcript of analyzed call (risk: ${record.risk_level}):\n\n${record.transcript.slice(0, 1500)}`
      : "",
  };

  const plain =
    risk === "dangerous"
      ? "This call uses many tricks scammers use. Whoever called you is most likely trying to steal money or personal information. Do not call them back. Tell a family member."
      : risk === "suspicious"
        ? "This call has some warning signs. Be careful. Do not share OTPs, PINs or money. If they say they are from a bank or government office, hang up and call the official number yourself."
        : "This call looks normal. We did not find scam language or signs of a fake voice. Stay alert and trust your gut.";
  const hindi =
    risk === "dangerous"
      ? "यह कॉल बहुत खतरनाक लग रही है। पैसे या OTP कभी मत दें। तुरंत 1930 पर शिकायत करें और परिवार को बताएं।"
      : risk === "suspicious"
        ? "यह कॉल संदिग्ध है। OTP, PIN या पैसे साझा न करें। आधिकारिक नंबर से बैंक से दोबारा संपर्क करें।"
        : "यह कॉल सामान्य लगती है। फिर भी सतर्क रहें।";

  return (
    <div className="space-y-6">
      <div className="grid gap-6 lg:grid-cols-[320px_1fr]">
        <RiskCircle risk={risk} score={combinedScore} />
        <div className="grid gap-4 sm:grid-cols-2">
          <ScoreBar
            label="AI voice risk (VoiceGuard Engine)"
            value={record.aurigin_score}
            helper="How likely the voice is AI-generated or deepfake (Higher = More Risk)"
            tone={
              record.aurigin_score >= 70
                ? "danger"
                : record.aurigin_score >= 40
                  ? "primary"
                  : "safe"
            }
          />
          <ScoreBar
            label="Scam language score"
            value={record.keyword_score}
            helper="Detected known scam phrases in the conversation."
            tone={
              record.keyword_score >= 60
                ? "danger"
                : record.keyword_score >= 30
                  ? "primary"
                  : "safe"
            }
          />
        </div>
      </div>

      {risk === "dangerous" && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-[12px] border border-danger/30 bg-danger/10 p-4 text-danger animate-in fade-in slide-in-from-top-2">
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
            <p className="text-sm font-semibold">
              Emergency alert has been sent to your family contact.
            </p>
          </div>
          <button
            onClick={async () => {
              try {
                await evidenceService.resendAlert(id);
                toast.success("Emergency alert email resent");
              } catch (err) {
                toast.error("Failed to resend alert", {
                  description: (err as Error).message,
                });
              }
            }}
            className="tap-target inline-flex items-center gap-1.5 rounded-md border border-danger/40 bg-danger/10 px-3 py-1.5 text-xs font-semibold text-danger hover:bg-danger/20 disabled:opacity-50"
          >
            <Mail className="h-3.5 w-3.5" /> Resend email
          </button>
        </div>
      )}

      {/* Multi-signal breakdown (Â§4.5) */}
      {signals && (
        <section className="rounded-[14px] border bg-card p-5 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-display text-lg font-bold">Detailed risk analysis</h2>
            <span className="font-display text-2xl font-extrabold tabular-nums">
              {combinedScore}
              <span className="text-sm text-muted-foreground">/100</span>
            </span>
          </div>
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <SignalRow label="Voice anti-spoof" pts={signals.voice ?? 0} max={25} />
            <SignalRow label="Scam keywords" pts={signals.keywords ?? 0} max={25} />
            <SignalRow label="Intent analysis" pts={signals.intent ?? 0} max={20} />
            <SignalRow label="Caller reputation" pts={signals.reputation ?? 0} max={15} />
            <SignalRow label="Pattern detection" pts={signals.pattern ?? 0} max={15} />
          </div>
        </section>
      )}

      {/* Scam progression timeline (Â§4.10) */}
      {progression && !progression.unavailable && progression.stages.length > 0 && (
        <section className="rounded-[14px] border bg-card p-5 shadow-sm">
          <h2 className="font-display text-lg font-bold">How the scam unfolded</h2>
          <p className="mt-1 text-sm font-semibold text-danger">{progression.pattern}</p>
          <ol className="mt-4 space-y-3">
            {progression.stages.map((s, i) => (
              <li key={i} className="rounded-lg border bg-background/60 p-3">
                <div className="flex items-baseline justify-between gap-2">
                  <p className="text-sm font-bold">
                    <span className="mr-2 inline-grid h-5 w-5 place-items-center rounded-full bg-danger/10 text-xs font-black text-danger">
                      {i + 1}
                    </span>
                    {s.stage}
                  </p>
                  {s.timestamp && (
                    <span className="font-mono text-xs text-muted-foreground">{s.timestamp}</span>
                  )}
                </div>
                <p className="mt-1 text-sm text-foreground/80">{s.description}</p>
                {s.crime && (
                  <p className="mt-1.5 text-xs font-semibold text-danger/90">
                    <Gavel className="mr-1 inline h-3.5 w-3.5" />
                    {s.crime}
                  </p>
                )}
                {s.signals.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {s.signals.map((sig) => (
                      <span
                        key={sig}
                        className="rounded-full bg-warning/15 px-2 py-0.5 text-[11px] font-semibold text-warning-foreground"
                      >
                        {sig}
                      </span>
                    ))}
                  </div>
                )}
              </li>
            ))}
          </ol>
          {progression.escalation && (
            <p className="mt-3 text-sm text-muted-foreground">{progression.escalation}</p>
          )}
        </section>
      )}

      {/* Scam category + recommended actions (Â§4.13) */}
      {(category || (actions && actions.length > 0)) && (
        <section className="rounded-[14px] border bg-card p-5 shadow-sm">
          {category && (
            <>
              <h2 className="font-display text-lg font-bold">What kind of scam is this?</h2>
              <p className="mt-1 text-base font-semibold text-danger">{category}</p>
            </>
          )}
          {actions && actions.length > 0 && (
            <ul className="mt-3 space-y-2">
              {actions.map((a) => (
                <li key={a} className="flex items-start gap-2 text-sm text-foreground/85">
                  <CheckCircle className="mt-0.5 h-4 w-4 shrink-0 text-safe" />
                  {a}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <section className="rounded-[14px] border bg-card p-5 shadow-sm">
        <h2 className="font-display text-lg font-bold">Full transcript</h2>

        {record.aurigin_segments && record.aurigin_segments.length > 0 && (
          <div className="mt-4 mb-4 rounded-md border border-primary/20 bg-primary/5 p-4 text-sm font-mono text-muted-foreground">
            <div className="font-semibold text-primary mb-2 border-b border-primary/10 pb-2">
              [VoiceGuard Engine analysis â€” {record.aurigin_verdict || "unknown"}]
            </div>
            {record.aurigin_segments.map((seg, i) => (
              <div key={i} className="mb-1">
                <span className="text-foreground/70">
                  [{seg.start.toFixed(1)}s - {seg.end.toFixed(1)}s]
                </span>{" "}
                <span
                  className={
                    seg.result === "spoofed"
                      ? "text-danger font-semibold"
                      : seg.result === "partially_spoofed"
                        ? "text-warning font-semibold"
                        : "text-safe font-semibold"
                  }
                >
                  {seg.result}
                </span>{" "}
                (confidence: {seg.confidence}%)
              </div>
            ))}
          </div>
        )}

        <div className="mt-3 text-base leading-relaxed text-foreground/90 whitespace-pre-wrap">
          {highlight(record.transcript, record.detected_keywords)}
        </div>
      </section>

      <section className="rounded-[14px] border border-warning/40 bg-warning/10 p-5">
        <h2 className="font-display text-lg font-bold">What this means</h2>
        <p className="mt-2 text-base">{plain}</p>
        <p className="mt-3 text-sm font-bold text-warning-foreground">{hindi}</p>
      </section>

      {/* Full report (Â§6) â€” auto-generated after every analysis */}
      <section className="rounded-[14px] border border-danger/30 bg-card p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="grid h-10 w-10 place-items-center rounded-full bg-danger/15 text-danger">
              <ShieldAlert className="h-5 w-5" />
            </span>
            <div>
              <h2 className="font-display text-lg font-bold">Full report & evidence</h2>
              <p className="text-sm text-muted-foreground">
                Complaint draft Â· offences under Indian law Â· downloadable evidence package
              </p>
            </div>
          </div>
          {reportError && (
            <button
              onClick={loadReport}
              disabled={reportLoading}
              className="tap-target inline-flex items-center gap-2 rounded-md border px-4 py-2 text-sm font-semibold hover:bg-muted disabled:opacity-50"
            >
              {reportLoading ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <FileDown className="h-4 w-4" />
              )}
              Retry
            </button>
          )}
        </div>

        {reportLoading && !evidence && (
          <div className="mt-4 flex items-center gap-3 rounded-lg bg-muted/40 p-4 text-sm font-semibold text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin text-primary" />
            Generating complaint draft and evidence packageâ€¦
          </div>
        )}

        {reportError && !evidence && (
          <div className="mt-4 rounded-lg bg-danger/10 p-4 text-sm font-semibold text-danger">
            Could not generate the report: {reportError}.{" "}
            <button onClick={loadReport} className="underline">
              Try again
            </button>
          </div>
        )}

        {/* Caller number + recording metadata */}
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-muted px-3 py-1 text-xs font-bold text-foreground">
            <Phone className="h-3.5 w-3.5" />
            Caller: {record.caller_number || "not provided"}
          </span>
          {evidence?.evidence.audioUrl && (
            <a
              href={evidence.evidence.audioUrl}
              target="_blank"
              rel="noreferrer"
              className="tap-target inline-flex items-center gap-1.5 rounded-full bg-primary/10 px-3 py-1 text-xs font-bold text-primary hover:bg-primary/20"
            >
              <FileDown className="h-3.5 w-3.5" /> Download call recording (audio)
            </a>
          )}
          {!evidence?.evidence.audioUrl && !reportLoading && (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-muted px-3 py-1 text-xs font-semibold text-muted-foreground">
              Audio recording not retained for this analysis
            </span>
          )}
        </div>
      </section>

      {/* Offences under Indian law */}
      {(risk !== "safe" || (combinedScore ?? 0) > 20) &&
        (evidence?.evidence.crimeSections?.length ?? progression?.applicableCrimes?.length ?? 0) >
          0 && (
          <section className="rounded-[14px] border bg-card p-5 shadow-sm">
            <h2 className="font-display text-lg font-bold flex items-center gap-2">
              <Gavel className="h-5 w-5 text-danger" /> Offences under Indian law
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
              The crimes this scam amounts to, depending on how it unfolded.
            </p>
            <ul className="mt-4 space-y-2">
              {(evidence?.evidence.crimeSections?.length
                ? evidence.evidence.crimeSections
                : (progression?.applicableCrimes ?? [])
              ).map((c) => (
                <li
                  key={`${c.section}-${c.law}`}
                  className="flex items-start gap-3 rounded-lg border bg-background/60 p-3"
                >
                  <span className="mt-0.5 shrink-0 rounded-md bg-danger/10 px-2 py-1 font-mono text-xs font-black text-danger">
                    {c.section}
                  </span>
                  <div>
                    <p className="text-sm font-bold">{c.law}</p>
                    <p className="mt-0.5 text-xs text-muted-foreground">{c.description}</p>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        )}

      {/* Tutorial video: how to file a cyber crime complaint */}
      {evidence && (
        <section className="rounded-[14px] border border-danger/30 bg-card p-5 shadow-sm">
          <div className="flex items-center gap-3">
            <span className="grid h-10 w-10 place-items-center rounded-full bg-danger/15 text-danger">
              <CirclePlay className="h-5 w-5" />
            </span>
            <div>
              <h2 className="font-display text-lg font-bold">
                How to file a cyber crime complaint
              </h2>
              <p className="text-sm text-muted-foreground">
                Watch this short tutorial before filing your complaint on the National Cyber Crime
                Reporting Portal.
              </p>
            </div>
          </div>
          <video
            controls
            preload="metadata"
            className="mt-4 aspect-video w-full rounded-lg border bg-black"
          >
            <source src="/videos/cybercrime-tutorial.mp4" type="video/mp4" />
            Your browser does not support the video tag.
          </video>
          <div className="mt-4 flex justify-center">
            <button
              onClick={() => {
                setDraftOpen((v) => !v);
                if (!draftOpen) {
                  requestAnimationFrame(() =>
                    draftRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }),
                  );
                }
              }}
              className="tap-target inline-flex items-center gap-2 rounded-md bg-danger px-6 py-2.5 text-sm font-semibold text-white shadow-md hover:bg-danger/90"
            >
              {draftOpen ? "Hide complaint draft" : "I want to report"}
              {draftOpen ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
            </button>
          </div>
        </section>
      )}

      {/* Generated complaint draft + evidence package (dropdown) */}
      {evidence && (
        <Collapsible open={draftOpen} onOpenChange={setDraftOpen}>
          <CollapsibleContent>
            <section
              ref={draftRef}
              className="space-y-4 rounded-[14px] border border-danger/30 bg-card p-5 shadow-sm"
            >
              {evidence.complaintText ? (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <h2 className="font-display text-lg font-bold">Cybercrime complaint draft</h2>
                    <div className="flex flex-wrap gap-2">
                      <button
                        onClick={() => {
                          navigator.clipboard?.writeText(complaintDraft);
                          toast.success("Complaint copied to clipboard");
                        }}
                        className="tap-target inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-semibold hover:bg-muted"
                      >
                        Copy complaint
                      </button>
                      <button
                        onClick={() =>
                          downloadFile(
                            `voiceguard-complaint-${evidence.analysisId}.txt`,
                            complaintDraft,
                          )
                        }
                        className="tap-target inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-semibold hover:bg-muted"
                      >
                        <FileDown className="h-3.5 w-3.5" /> Download draft
                      </button>
                    </div>
                  </div>
                  {/\[your (?:name|address|contact(?: number)?)\]/i.test(complaintDraft) && (
                    <div className="flex flex-wrap items-center gap-2 rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm">
                      <AlertTriangle className="h-4 w-4 shrink-0 text-warning" />
                      <p className="text-muted-foreground">
                        Add your name, address and contact number in{" "}
                        <Link to="/settings" className="font-semibold text-primary hover:underline">
                          Settings
                        </Link>{" "}
                        to auto-fill these fields.
                      </p>
                    </div>
                  )}
                  <textarea
                    value={complaintDraft}
                    onChange={(e) => setComplaintDraft(e.target.value)}
                    rows={12}
                    className="w-full rounded-md border bg-background p-3 text-sm leading-relaxed"
                  />
                </>
              ) : (
                <div className="flex items-start gap-3 rounded-lg bg-muted/40 p-4">
                  <CheckCircle className="mt-0.5 h-5 w-5 shrink-0 text-safe" />
                  <div>
                    <h3 className="font-display text-base font-bold">No complaint required</h3>
                    <p className="mt-1 text-sm text-muted-foreground">
                      No scam indicators were flagged in this call, so no cybercrime complaint was
                      drafted.
                    </p>
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
                <div>
                  <h3 className="font-display text-base font-bold">Evidence package</h3>
                  <p className="text-xs text-muted-foreground">
                    Incident details Â· detection results Â· flagged words with context Â·
                    timestamped transcript Â· attachments Â· chain of custody Â· audio SHA-256
                    {evidence.evidence.timestamp
                      ? ` (${new Date(evidence.evidence.timestamp).toLocaleString("en-IN")})`
                      : ""}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {evidence.evidence.audioUrl && (
                    <a
                      href={evidence.evidence.audioUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="tap-target inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-semibold hover:bg-muted"
                    >
                      <Phone className="h-3.5 w-3.5" /> Download recording
                    </a>
                  )}
                  <button
                    onClick={() => downloadEvidenceDocx(evidence)}
                    className="tap-target inline-flex items-center gap-1.5 rounded-md bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground hover:bg-primary/90"
                  >
                    <FileDown className="h-3.5 w-3.5" /> Download evidence package (.docx)
                  </button>
                </div>
              </div>

              <ol className="space-y-1.5 border-t pt-4 text-sm text-muted-foreground">
                <li>
                  <span className="font-semibold text-foreground">1.</span> Review the draft and
                  paste it into the portal's description field.
                </li>
                <li>
                  <span className="font-semibold text-foreground">2.</span> Attach the evidence
                  package and the call recording.
                </li>
                <li>
                  <span className="font-semibold text-foreground">3.</span> Submit and save the
                  acknowledgement number.
                </li>
              </ol>
              <a
                href={CYBERCRIME_CITIZEN_LOGIN}
                target="_blank"
                rel="noreferrer"
                className="tap-target inline-flex items-center gap-2 rounded-md border-2 border-danger px-4 py-2 text-sm font-semibold text-danger hover:bg-danger/5"
              >
                Open National Cyber Crime Reporting Portal â€” Citizen Login{" "}
                <ExternalLink className="h-4 w-4" />
              </a>
            </section>
          </CollapsibleContent>
        </Collapsible>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <button
          onClick={() => toast.success("Thanks for your feedback")}
          className="tap-target inline-flex items-center gap-2 rounded-md border-2 border-safe px-4 text-sm font-semibold text-safe hover:bg-safe/5 transition-colors"
        >
          <ThumbsUp className="h-4 w-4" /> This was helpful
        </button>
        <button
          onClick={() => setWrong((v) => !v)}
          className="tap-target inline-flex items-center gap-2 rounded-md border px-4 text-sm font-semibold text-muted-foreground hover:bg-muted transition-colors"
        >
          <ThumbsDown className="h-4 w-4" /> This seems wrong
        </button>
        <button
          onClick={() => {
            navigator.clipboard?.writeText(window.location.href);
            toast.success("Report link copied");
          }}
          className="tap-target inline-flex items-center gap-2 rounded-md bg-primary px-4 text-sm font-semibold text-primary-foreground hover:bg-primary/90 shadow-md transition-all"
        >
          <Share2 className="h-4 w-4" /> Share report
        </button>
        <Link
          to="/complaint"
          search={complaintPrefill}
          className="tap-target inline-flex items-center gap-2 rounded-md border-2 border-danger px-4 text-sm font-semibold text-danger hover:bg-danger/5 transition-all"
        >
          <AlertTriangle className="h-4 w-4" /> File cybercrime complaint
        </Link>
      </div>

      {wrong && (
        <div className="rounded-[14px] border bg-card p-4 animate-in slide-in-from-top-4">
          <textarea
            placeholder="Tell us briefly what looked wrong (optional)"
            className="w-full rounded-md border bg-background p-3 text-sm focus:ring-2 focus:ring-primary/20"
            rows={3}
            onBlur={() => toast.success("Feedback received")}
          />
        </div>
      )}

      <div className="sticky bottom-14 -mx-4 mt-8 grid gap-2 border-t bg-card p-4 sm:grid-cols-3 md:bottom-0 md:-mx-8 md:px-8 shadow-[0_-4px_10px_-5px_rgba(0,0,0,0.1)]">
        {helplines.map((h) => (
          <a
            key={h.number}
            href={`tel:${h.number}`}
            className="tap-target flex items-center justify-between rounded-md bg-danger/10 px-4 py-3 text-danger hover:bg-danger/15 transition-colors"
          >
            <span className="font-semibold">{h.label}</span>
            <span className="font-display text-lg font-bold flex items-center gap-1">
              <Phone className="h-4 w-4" />
              {h.number}
            </span>
          </a>
        ))}
      </div>

      <Link to="/dashboard" className="text-sm text-muted-foreground hover:underline">
        â† Back to dashboard
      </Link>
    </div>
  );
}

function SignalRow({ label, pts, max }: { label: string; pts: number; max: number }) {
  const pct = Math.round((pts / max) * 100);
  const tone = pct >= 60 ? "bg-danger" : pct >= 30 ? "bg-warning" : "bg-safe";
  return (
    <div className="rounded-lg border bg-background/60 p-3">
      <div className="flex items-baseline justify-between gap-2">
        <p className="text-xs font-semibold text-muted-foreground">{label}</p>
        <p className="font-mono text-xs font-bold">
          {pts}/{max}
        </p>
      </div>
      <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-muted">
        <div
          className={`h-full ${tone} transition-[width] duration-700`}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}
