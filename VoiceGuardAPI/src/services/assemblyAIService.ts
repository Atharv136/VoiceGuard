import axios from "axios";

const BASE = "https://api.assemblyai.com/v2";

/**
 * Upload audio buffer to AssemblyAI, transcribe it, and return the text.
 * Falls back to empty string on any failure.
 */
export async function transcribeAudio(
  audioBuffer: Buffer
): Promise<{ transcript: string; unavailable: boolean }> {
  const ASSEMBLY_KEY = process.env.ASSEMBLYAI_API_KEY ?? "";
  
  if (!ASSEMBLY_KEY) {
    console.warn("[AssemblyAI] API key not configured — skipping transcription");
    return { transcript: "", unavailable: true };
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

    // Step 2: Submit transcription job
    console.log("[AssemblyAI] Submitting transcription job...");
    const submitRes = await axios.post(
      `${BASE}/transcript`,
      { 
        audio_url: uploadUrl, 
        language_code: "en",
        speech_models: ["universal-3-pro"] 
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
      };

      if (pollData.status === "completed") {
        return { transcript: pollData.text ?? "", unavailable: false };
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
    return { transcript: "", unavailable: true };
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
