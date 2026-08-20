import axios from "axios";
import { TranscriptSegment } from "../types";

const BASE = "https://api.assemblyai.com/v2";

// Transcription model requested from AssemblyAI. Used to record which model
// produced the transcript (the API itself does not echo a model name).
const TRANSCRIPTION_MODEL = "universal-3-pro";

export interface TranscriptionResult {
  transcript: string;
  /** Word/utterance-level segments with timestamps and speakers, when available. */
  segments: TranscriptSegment[] | null;
  model: string;
  unavailable: boolean;
  /** ISO 639-1 language detected by AssemblyAI (e.g. "hi" for Hindi). */
  language?: string;
}

/**
 * Upload audio buffer to AssemblyAI, transcribe it (with word timestamps and
 * speaker diarization), and return the text plus segments.
 * Falls back to empty transcript on any failure — never fabricates output.
 */
export async function transcribeAudio(
  audioBuffer: Buffer
): Promise<TranscriptionResult> {
  const ASSEMBLY_KEY = process.env.ASSEMBLYAI_API_KEY ?? "";

  if (!ASSEMBLY_KEY) {
    console.warn("[AssemblyAI] API key not configured — skipping transcription");
    return { transcript: "", segments: null, model: TRANSCRIPTION_MODEL, unavailable: true };
  }

  try {
    // Step 1: Upload the raw audio buffer
    console.log("[AssemblyAI] Starting upload... Buffer size:", audioBuffer.length);
    const uploadRes = await axios.post(`${BASE}/upload`, audioBuffer, {
      headers: {
        authorization: ASSEMBLY_KEY,
        "content-type": "application/octet-stream",
      },
      timeout: 60_000,
      maxBodyLength: Infinity,
    });
    console.log("[AssemblyAI] Upload successful. Upload URL returned.");

    const uploadUrl: string = (uploadRes.data as { upload_url: string }).upload_url;
    if (!uploadUrl) throw new Error("No upload_url returned from AssemblyAI");

    // Step 2: Submit transcription job (word timestamps + speaker labels)
    // Auto-detect the language (language_detection) instead of forcing
    // English — Hindi/other-language calls otherwise produce gibberish text.
    console.log("[AssemblyAI] Submitting transcription job...");
    const submitRes = await axios.post(
      `${BASE}/transcript`,
      {
        audio_url: uploadUrl,
        language_detection: true,
        speech_models: [TRANSCRIPTION_MODEL],
        speaker_labels: true,
        punctuate: true,
        format_text: true,
      },
      { headers: { authorization: ASSEMBLY_KEY }, timeout: 15_000 }
    );
    const jobId: string = (submitRes.data as { id: string }).id;
    console.log("[AssemblyAI] Job submitted. ID:", jobId);
    if (!jobId) throw new Error("No transcript ID returned from AssemblyAI");

    // Step 3: Poll until completed (max 3 minutes)
    for (let attempts = 0; attempts < 90; attempts++) {
      await sleep(2000);
      const pollRes = await axios.get(`${BASE}/transcript/${jobId}`, {
        headers: { authorization: ASSEMBLY_KEY },
        timeout: 10_000,
      });
      const pollData = pollRes.data as {
        status: string;
        text?: string;
        error?: string;
        language_code?: string;
        utterances?: Array<{
          text: string;
          start: number;
          end: number;
          speaker?: string;
        }>;
        words?: Array<{
          text: string;
          start: number;
          end: number;
          confidence: number;
          speaker?: string;
        }>;
      };

      if (pollData.status === "completed") {
        // Record which language AssemblyAI actually detected (null when the
        // API omits it) so the UI can show e.g. "Hindi" instead of guessing.
        const detectedLanguage =
          typeof pollData.language_code === "string" ? pollData.language_code : null;
        const segments: TranscriptSegment[] | null = Array.isArray(pollData.utterances)
          ? pollData.utterances.map((u) => ({
              text: u.text,
              start: u.start / 1000,
              end: u.end / 1000,
              speaker: u.speaker ?? null,
            }))
          : Array.isArray(pollData.words) && pollData.words.length > 0
            ? pollData.words.map((w) => ({
                text: w.text,
                start: w.start / 1000,
                end: w.end / 1000,
                speaker: w.speaker ?? null,
              }))
            : null;
        return {
          transcript: pollData.text ?? "",
          segments,
          model: TRANSCRIPTION_MODEL,
          unavailable: false,
          language: detectedLanguage ?? undefined,
        };
      }
      if (pollData.status === "error") {
        throw new Error(`AssemblyAI transcription failed: ${pollData.error}`);
      }
    }
    throw new Error("AssemblyAI transcription timed out");
  } catch (err: any) {
    console.error("[AssemblyAI] Error:", err.message);
    if (err.response) {
      console.error("[AssemblyAI] Details:", JSON.stringify(err.response.data, null, 2));
    }
    return { transcript: "", segments: null, model: TRANSCRIPTION_MODEL, unavailable: true };
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}