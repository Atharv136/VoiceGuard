/**
 * Server-side evidence DOCX builder with embedded audio (§6.3).
 *
 * Word doesn't natively render inline audio, but it DOES support embedded
 * OLE objects. This builds the evidence DOCX with the original recording
 * embedded as a Packager OLE object, so the audio file travels INSIDE the
 * .docx itself (double-click the icon to play it in the system media player).
 */

import { Document, HeadingLevel, Packer, Paragraph, TextRun, AlignmentType } from "docx";
import JSZip from "jszip";
import cfb from "cfb";
import fs from "fs";
import path from "path";
import { runKeywordEngine } from "./keywordEngine";
import { loadCustodyEvents } from "./custody";
import { TranscriptSegment } from "../types";

export interface DocxEvidenceInput {
  analysisId: string;
  incidentInfo: {
    incidentDate?: string;
    incidentTime?: string;
    description?: string;
    complaintCategory?: string;
    suspectInfo?: string;
    callerNumber?: string;
  };
  detectedAt: string | null;
  detection: {
    verdict: string | null;
    verdictLabel: string;
    score: number | null;
    confidence: number | null;
    model: string | null;
    unavailable: boolean;
  };
  keywordScore: number | null;
  scamCategory: string | null;
  callerNumber: string | null;
  transcript: string;
  transcriptSegments: TranscriptSegment[] | null;
  transcriptModel: string | null;
  flagged: { phrase: string; category: string; context: string | null; timestamp: number | null }[];
  attachments: { filename: string; size_bytes: number; sha256: string }[];
  custodyEvents: { event_type: string; action: string; actor: string; occurred_at: string }[];
  originalSha256: string | null;
  audioUrl: string | null;
  riskLevel: string | null;
  audioBuffer: Buffer;
  audioExt: string;
  audioMime: string;
}

const AUDIO_MIME: Record<string, string> = {
  wav: "audio/x-wav",
  mp3: "audio/mpeg",
  ogg: "audio/ogg",
  m4a: "audio/x-m4a",
  mp4: "audio/mp4",
  webm: "audio/webm",
  aac: "audio/aac",
  flac: "audio/flac",
};

/** Build the embedded OLE Packager object (.bin) wrapping the audio bytes. */
function buildOlePackageBin(fileBytes: Buffer, ext: string): Buffer {
  const filename = `audio1.${ext}`;

  // 1. Build Ole10Native stream
  const labelBuf = Buffer.from(filename + "\0", "ascii");
  const originalPathBuf = Buffer.from(filename + "\0", "ascii");
  const tempPathBuf = Buffer.from(filename + "\0", "ascii");

  // wDirectoryType / Flags (2 bytes): 0x0002
  const flagsBuf = Buffer.from([2, 0]);

  // Unknown/TypeID (8 bytes): 0x00000300, 0x00000000
  const typeIdBuf = Buffer.from([0, 3, 0, 0, 0, 0, 0, 0]);

  // Temp path length (4 bytes)
  const tempPathLenBuf = Buffer.alloc(4);
  tempPathLenBuf.writeUInt32LE(tempPathBuf.length, 0);

  // File size (4 bytes)
  const fileSizeBuf = Buffer.alloc(4);
  fileSizeBuf.writeUInt32LE(fileBytes.length, 0);

  // Construct body of Ole10Native
  const nativeBody = Buffer.concat([
    flagsBuf,
    labelBuf,
    originalPathBuf,
    typeIdBuf,
    tempPathLenBuf,
    tempPathBuf,
    fileSizeBuf,
    fileBytes,
  ]);

  // Prepend the total size (4 bytes)
  const nativeTotalSizeBuf = Buffer.alloc(4);
  nativeTotalSizeBuf.writeUInt32LE(nativeBody.length, 0);
  const ole10NativeBuf = Buffer.concat([nativeTotalSizeBuf, nativeBody]);

  // 2. Build CompObj stream
  const compObjBuf = Buffer.concat([
    Buffer.from([1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]), // Reserved1, 2, 3
    Buffer.from("0C00030000000000C000000000000046", "hex"), // CLSID for Package
    Buffer.from([8, 0, 0, 0]), // AnsiUserType length (including null term)
    Buffer.from("Package\0"),
    Buffer.from([8, 0, 0, 0]), // AnsiProgID length
    Buffer.from("Package\0"),
    Buffer.from([0, 0, 0, 0]) // padding/unused
  ]);

  // 3. Build ObjInfo stream
  const objInfoBuf = Buffer.from([0, 0, 3, 0, 1, 0]);

  const cfbFile = cfb.utils.cfb_new();
  cfb.utils.cfb_add(cfbFile, "/\u0001Ole10Native", ole10NativeBuf);
  cfb.utils.cfb_add(cfbFile, "/\u0001CompObj", compObjBuf);
  cfb.utils.cfb_add(cfbFile, "/\u0003ObjInfo", objInfoBuf);

  return cfb.write(cfbFile, { type: "buffer" }) as unknown as Buffer;
}

/** Escape XML text. */
function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function buildDocxBody(input: DocxEvidenceInput): Document {
  const inc = input.incidentInfo;
  const det = input.detection;

  const sectionHeading = (text: string) =>
    new Paragraph({
      heading: HeadingLevel.HEADING_1,
      spacing: { before: 240, after: 120 },
      children: [new TextRun({ text, bold: true })],
    });
  const detailLine = (label: string, value: string | null | undefined) =>
    new Paragraph({
      spacing: { after: 80 },
      children: [
        new TextRun({ text: `${label}: `, bold: true }),
        new TextRun(value || "Not provided"),
      ],
    });
  const bullet = (text: string) =>
    new Paragraph({ bullet: { level: 0 }, spacing: { after: 60 }, children: [new TextRun(text)] });
  const subLine = (text: string) =>
    new Paragraph({
      indent: { left: 360 },
      spacing: { after: 80 },
      children: [new TextRun({ text, italics: true, size: 18 })],
    });

  const flaggedLines = input.flagged.flatMap((f) => [
    new Paragraph({
      bullet: { level: 0 },
      spacing: { after: 40 },
      children: [new TextRun({ text: f.phrase, bold: true }), new TextRun({ text: `  [${f.category}]`, size: 18 })],
    }),
    ...(f.timestamp != null || f.context
      ? [subLine(`${f.timestamp != null ? `~${f.timestamp.toFixed(1)}s into call · ` : ""}context: “${f.context ?? "—"}”`)]
      : []),
  ]);

  const timestampedLines = input.transcriptSegments?.length
    ? input.transcriptSegments.map((s) => {
        const ts = `${s.start.toFixed(1)}s–${s.end.toFixed(1)}s${s.speaker ? ` [${s.speaker}]` : ""}`;
        return new Paragraph({
          spacing: { after: 40 },
          children: [new TextRun({ text: ts, bold: true, size: 18 }), new TextRun({ text: `  ${s.text}` })],
        });
      })
    : [new Paragraph({ spacing: { after: 60 }, children: [new TextRun("No timestamped transcript available.")] })];

  const attachmentLines = input.attachments.length
    ? input.attachments.map((a) =>
        new Paragraph({
          bullet: { level: 0 },
          spacing: { after: 60 },
          children: [
            new TextRun({ text: a.filename, bold: true }),
            new TextRun({ text: `  (${(a.size_bytes / 1024).toFixed(1)} KB)` }),
            new TextRun({ text: `  SHA-256: ${a.sha256}`, size: 16 }),
          ],
        }),
      )
    : [new Paragraph({ spacing: { after: 60 }, children: [new TextRun("None attached.")] })];

  const custodyLines = input.custodyEvents.length
    ? input.custodyEvents.map((c) =>
        new Paragraph({
          bullet: { level: 0 },
          spacing: { after: 40 },
          children: [
            new TextRun({ text: new Date(c.occurred_at).toLocaleString("en-IN"), bold: true, size: 18 }),
            new TextRun({ text: `  ${c.action}  (${c.actor})`, size: 18 }),
          ],
        }),
      )
    : [new Paragraph({ spacing: { after: 60 }, children: [new TextRun("No custody events recorded for this analysis.")] })];

  return new Document({
    creator: "VoiceGuard",
    title: `Evidence Package — ${input.analysisId}`,
    sections: [
      {
        properties: {},
        children: [
          new Paragraph({
            heading: HeadingLevel.TITLE,
            alignment: AlignmentType.CENTER,
            children: [new TextRun({ text: "VOICEGUARD — EVIDENCE PACKAGE" })],
          }),
          new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { after: 200 },
            children: [new TextRun({ text: "For cybercrime complaint registration", italics: true })],
          }),

          sectionHeading("Incident information"),
          detailLine("Analysis ID", input.analysisId),
          detailLine("Incident date", inc.incidentDate),
          detailLine("Incident time", inc.incidentTime),
          detailLine("Complaint category", inc.complaintCategory || input.scamCategory),
          detailLine("Caller number", inc.callerNumber ?? input.callerNumber),
          detailLine("Suspect information", inc.suspectInfo),
          detailLine("Description", inc.description),
          detailLine("Detected at", input.detectedAt),
          detailLine("Risk level", input.riskLevel),

          sectionHeading("Fake voice detection"),
          detailLine("Result", det.verdictLabel),
          detailLine("Score (0–100, higher = more likely AI-generated)", det.score != null ? `${det.score}` : ""),
          detailLine("Confidence", det.confidence != null ? `${det.confidence}%` : ""),
          detailLine("Detection model", det.model),
          detailLine("Keyword score", input.keywordScore != null ? `${input.keywordScore}` : ""),
          detailLine("Scam category", input.scamCategory || "Not determined"),

          sectionHeading("Flagged words / phrases"),
          ...(flaggedLines.length ? flaggedLines : [bullet("None flagged")]),

          sectionHeading("Transcription"),
          new Paragraph({ spacing: { after: 120 }, children: [new TextRun(input.transcript || "No transcript available.")] }),

          sectionHeading("Timestamped transcript"),
          ...timestampedLines,
          detailLine("Transcription model", input.transcriptModel),

          sectionHeading("Supporting evidence (attachments)"),
          ...attachmentLines,

          sectionHeading("Chain of custody"),
          ...custodyLines,

          sectionHeading("Original audio & integrity"),
          ...(input.audioUrl
            ? [new Paragraph({ spacing: { after: 80 }, children: [new TextRun("The call recording is embedded in this document (double-click the icon below to play it)."), new TextRun({ text: `  ${input.audioUrl}`, size: 16 })] })]
            : [new Paragraph({ spacing: { after: 60 }, children: [new TextRun("Audio recording was not retained for this analysis.")] })]),
          detailLine("Original audio SHA-256", input.originalSha256),
          new Paragraph({
            spacing: { before: 120, after: 60 },
            children: [
              new TextRun({
                text: "This document is a summary of the automated analysis and user-provided information. The raw recording and any attachments remain unmodified; hash them (SHA-256) to verify the files you attach to your complaint match what VoiceGuard analyzed.",
                italics: true,
                size: 18,
              }),
            ],
          }),
        ],
      },
    ],
  });
}

/**
 * Build the evidence DOCX with the audio embedded as an OLE Packager object.
 */
export async function buildEvidenceDocxWithAudio(input: DocxEvidenceInput): Promise<Buffer> {
  const doc = buildDocxBody(input);
  const base = await Packer.toBuffer(doc);

  const zip = await JSZip.loadAsync(base);
  const ext = input.audioExt.toLowerCase() || "wav";
  const mediaName = `audio1.${ext}`;
  const mime = AUDIO_MIME[ext] || input.audioMime || "application/octet-stream";

  // ---- OLE object binary (compound file wrapping the audio) ----
  const oleBin = buildOlePackageBin(input.audioBuffer, ext);
  zip.file("word/embeddings/oleObject1.bin", oleBin);

  // ---- ALSO store the raw recording as a package part so the docx is
  // self-contained evidence (word/media/audio1.wav), and so viewers that
  // can't activate OLE objects still have a link they can click ----
  zip.file(`word/media/${mediaName}`, input.audioBuffer);

  // Load speaker icon image
  let imageBuffer: Buffer;
  try {
    const p1 = path.join(__dirname, "speaker_icon.jpg");
    const p2 = path.join(__dirname, "../../src/utils/speaker_icon.jpg");
    if (fs.existsSync(p1)) {
      imageBuffer = fs.readFileSync(p1);
    } else if (fs.existsSync(p2)) {
      imageBuffer = fs.readFileSync(p2);
    } else {
      // Return dummy 1x1 transparent PNG if not found
      imageBuffer = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64");
    }
  } catch (e) {
    imageBuffer = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64");
  }
  zip.file("word/media/image1.jpg", imageBuffer);

  // ---- Content types ----
  let contentTypes = await zip.file("[Content_Types].xml")!.async("string");
  if (!contentTypes.includes(`Extension="${ext}"`)) {
    contentTypes = contentTypes.replace(
      "</Types>",
      `<Default Extension="${esc(ext)}" ContentType="${esc(mime)}"/></Types>`,
    );
  }
  if (!contentTypes.includes('Extension="bin"')) {
    contentTypes = contentTypes.replace(
      "</Types>",
      '<Default Extension="bin" ContentType="application/vnd.openxmlformats-officedocument.oleObject"/></Types>',
    );
  }
  if (!contentTypes.includes('Extension="jpg"')) {
    contentTypes = contentTypes.replace(
      "</Types>",
      '<Default Extension="jpg" ContentType="image/jpeg"/></Types>',
    );
  }
  zip.file("[Content_Types].xml", contentTypes);

  // ---- Relationships ----
  let rels = await zip.file("word/_rels/document.xml.rels")!.async("string");
  const used = [...rels.matchAll(/Id="rId(\d+)"/g)].map((m) => parseInt(m[1], 10));
  const nextId = Math.max(0, ...used) + 1;
  const relOleId = `rId${nextId}`;
  const relImageId = `rId${nextId + 1}`;
  const relAudioId = `rId${nextId + 2}`;
  const relLinkId = `rId${nextId + 3}`;
  const relsToAdd =
    `<Relationship Id="${relOleId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/oleObject" Target="embeddings/oleObject1.bin"/>` +
    `<Relationship Id="${relImageId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.jpg"/>` +
    `<Relationship Id="${relAudioId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/audio" Target="media/${mediaName}"/>` +
    (input.audioUrl
      ? `<Relationship Id="${relLinkId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${esc(input.audioUrl)}" TargetMode="External"/>`
      : "");
  rels = rels.replace("</Relationships>", `${relsToAdd}</Relationships>`);
  zip.file("word/_rels/document.xml.rels", rels);

  // ---- document.xml: embed the OLE object (before the final sectPr, which
  // must remain the last element of the body) ----
  let docXml = await zip.file("word/document.xml")!.async("string");

  const objectXml =
    `<w:p><w:r><w:rPr><w:b/><w:rFonts w:ascii="Segoe UI" w:hAnsi="Segoe UI"/></w:rPr>` +
    `<w:t xml:space="preserve">Play the call recording (double-click the icon below):</w:t></w:r></w:p>` +
    `<w:p><w:r><w:object w:dxaOrig="1600" w:dyaOrig="1600">` +
    `<v:shape id="_x0000_i1025" style="width:75pt;height:75pt" o:ole="" type="#_x0000_t75">` +
    `<v:imagedata r:id="${relImageId}" o:title="speaker_icon"/>` +
    `</v:shape>` +
    `<o:OLEObject Type="Embed" ProgID="Package" ShapeID="_x0000_i1025" DrawAspect="Content" ObjectID="_1691371400" r:id="${relOleId}"/>` +
    `</w:object></w:r></w:p>` +
    (input.audioUrl
      ? `<w:p><w:hyperlink r:id="${relLinkId}" w:history="1"><w:r><w:rPr><w:color w:val="0563C1"/><w:u w:val="single"/><w:rFonts w:ascii="Segoe UI" w:hAnsi="Segoe UI"/></w:rPr>` +
        `<w:t xml:space="preserve">The recording is also embedded in this document — if double-clicking the icon does not work in your viewer, click here to open the original audio (SHA-256: ${input.originalSha256 ?? "see integrity section"}).</w:t>` +
        `</w:r></w:hyperlink></w:p>`
      : "");

  const lastSectPr = docXml.lastIndexOf("</w:sectPr>");
  if (lastSectPr !== -1) {
    docXml = docXml.slice(0, lastSectPr) + objectXml + docXml.slice(lastSectPr);
  } else {
    docXml = docXml.replace(/<\/w:body>/, `${objectXml}</w:body>`);
  }
  zip.file("word/document.xml", docXml);

  const out = await zip.generateAsync({ type: "nodebuffer", mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" });
  return out;
}

export async function buildEvidenceDocxData(row: any): Promise<Omit<DocxEvidenceInput, "audioBuffer" | "audioExt" | "audioMime">> {
  const segments: TranscriptSegment[] | null = Array.isArray(row.transcript_segments) ? row.transcript_segments : null;
  const storedMatches = Array.isArray(row.flagged_matches) ? row.flagged_matches : null;
  const flagged = storedMatches
    ? storedMatches
    : row.transcript
      ? runKeywordEngine(String(row.transcript), segments).matches
      : [];
  const custodyEvents = await loadCustodyEvents(row.id);
  const ts = row.created_at ? new Date(row.created_at) : new Date();
  const iso = ts.toISOString();
  const verdict = row.aurigin_verdict ?? null;
  const verdictLabel =
    verdict === "spoofed" ? "Likely AI-generated"
      : verdict === "partially_spoofed" ? "Inconclusive (partially spoofed)"
        : verdict === "bonafide" ? "Likely authentic"
          : "Inconclusive";

  return {
    analysisId: row.id,
    incidentInfo: {
      incidentDate: iso.slice(0, 10),
      incidentTime: iso.slice(11, 16),
      complaintCategory: row.scam_category || undefined,
      callerNumber: row.caller_number || undefined,
    },
    detectedAt: row.created_at ? new Date(row.created_at).toISOString() : null,
    detection: { verdict, verdictLabel, score: row.aurigin_score ?? null, confidence: row.aurigin_confidence ?? null, model: row.aurigin_model ?? null, unavailable: !verdict },
    keywordScore: row.keyword_score ?? null,
    scamCategory: row.scam_category ?? null,
    callerNumber: row.caller_number ?? null,
    transcript: row.transcript ?? "",
    transcriptSegments: segments,
    transcriptModel: row.transcript_model ?? null,
    flagged,
    attachments: Array.isArray(row.attachments) ? row.attachments : [],
    custodyEvents,
    originalSha256: row.original_sha256 ?? null,
    audioUrl: row.audio_url ?? null,
    riskLevel: row.risk_level ?? null,
  };
}