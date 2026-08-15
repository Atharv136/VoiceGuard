import { GoogleGenerativeAI } from "@google/generative-ai";
import { ComplaintPayload } from "../types";

const GEMINI_KEY = process.env.GEMINI_API_KEY ?? "";

const SYSTEM_PROMPT = `You are a legal document assistant helping Indian citizens file cybercrime complaints. Generate a formal complaint in the exact format required by the National Cyber Crime Reporting Portal of India at cybercrime.gov.in. The complaint must include:
1. A formal salutation to the Cyber Crime Cell
2. A clear incident description using the provided details
3. All relevant facts organized chronologically
4. The financial loss if any
5. A request for investigation and action
6. A formal closing with the complainant details

Use formal Hindi-English mixed formal language as is standard in Indian legal documents. Do not add any commentary, only output the complaint text.`;

export async function generateComplaint(payload: ComplaintPayload): Promise<string> {
  if (!GEMINI_KEY) {
    return buildFallbackComplaint(payload);
  }

  try {
    const genAI = new GoogleGenerativeAI(GEMINI_KEY);
    const model = genAI.getGenerativeModel({ model: "gemini-1.5-flash" });

    const userPrompt = `Generate a formal cybercrime complaint for the following incident:
- Incident Type: ${payload.incidentType}
- Caller Number: ${payload.callerNumber}
- Date of Incident: ${payload.date}
- Time: ${payload.time}
- Amount Lost (if any): ₹${payload.amountLost || "0"}
- What happened (in complainant's words): ${payload.description}
- Complainant Name: ${payload.name}
- Address: ${payload.address}
- Contact Number: ${payload.contactNumber}`;

    const result = await model.generateContent([
      { text: SYSTEM_PROMPT },
      { text: userPrompt },
    ]);

    const text = result.response.text();
    return text;
  } catch (err) {
    console.error("[Gemini] Error:", (err as Error).message);
    return buildFallbackComplaint(payload);
  }
}

function buildFallbackComplaint(p: ComplaintPayload): string {
  return `To,
The Cyber Crime Cell,
[Police Station / Cyber Crime Unit]

Subject: Complaint Regarding Cybercrime — ${p.incidentType}

Respected Sir/Madam,

I, ${p.name}, resident of ${p.address}, contact number ${p.contactNumber}, wish to bring to your kind notice the following incident of cybercrime that I have been subjected to.

INCIDENT DETAILS:
On ${p.date} at ${p.time}, I received a fraudulent call from the number ${p.callerNumber}. The caller, posing as a ${p.incidentType} scammer, did the following:

${p.description}

FINANCIAL LOSS:
The total amount involved / lost is ₹${p.amountLost || "0"}.

REQUEST:
I request your good office to kindly register my complaint, initiate investigation against the accused, and take appropriate legal action under the Information Technology Act, 2000, and the Indian Penal Code.

I hereby declare that the above information is true and correct to the best of my knowledge and belief.

Yours faithfully,
${p.name}
${p.address}
${p.contactNumber}
Date: ${p.date}`;
}
