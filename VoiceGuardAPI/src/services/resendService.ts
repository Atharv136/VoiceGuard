import { Resend } from "resend";
import dotenv from "dotenv";
dotenv.config();

const resend = new Resend(process.env.RESEND_API_KEY);
const FROM_EMAIL = process.env.RESEND_FROM_EMAIL || "onboarding@resend.dev";

interface AlertData {
  userName: string;
  emergencyEmail: string;
  riskLevel: string;
  detectedKeywords: string[];
  reportUrl: string;
}

/**
 * Sends a high-priority emergency alert email to the user's emergency contact.
 */
export async function sendEmergencyAlert(data: AlertData): Promise<void> {
  if (!process.env.RESEND_API_KEY) {
    console.warn("[Resend] API key not configured — skipping email alert");
    return;
  }

  const { userName, emergencyEmail, riskLevel, detectedKeywords, reportUrl } = data;

  try {
    const keywordList = detectedKeywords.length > 0 
      ? `<ul>${detectedKeywords.map(k => `<li>${k}</li>`).join('')}</ul>`
      : "<p>No specific keywords detected, but voice pattern is highly suspicious.</p>";

    await resend.emails.send({
      from: `VoiceGuard Alerts <${FROM_EMAIL}>`,
      to: emergencyEmail,
      subject: `⚠️ VoiceGuard Alert: High Risk Scam Call Detected for ${userName}`,
      html: `
        <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e5e7eb; border-radius: 12px; overflow: hidden;">
          <div style="background-color: #E02424; padding: 24px; text-align: center; color: white;">
            <h1 style="margin: 0; font-size: 24px;">High Risk Alert</h1>
          </div>
          <div style="padding: 24px;">
            <p>Hello,</p>
            <p>VoiceGuard has detected a <strong>Dangerous Scam Call</strong> on <strong>${userName}'s</strong> account.</p>
            
            <div style="background-color: #fef2f2; border-left: 4px solid #E02424; padding: 16px; margin: 20px 0;">
              <p style="margin: 0; color: #991b1b; font-weight: bold;">Risk Level: ${riskLevel}</p>
            </div>

            <p><strong>Detected Scam Indicators:</strong></p>
            ${keywordList}

            <p>We recommend you check in with ${userName} immediately.</p>
            
            <div style="text-align: center; margin: 30px 0;">
              <a href="${reportUrl}" style="background-color: #1A56DB; color: white; padding: 12px 24px; text-decoration: none; border-radius: 8px; font-weight: bold;">View Full Analysis Report</a>
            </div>

            <hr style="border: 0; border-top: 1px solid #e5e7eb; margin: 30px 0;" />
            
            <p style="font-size: 14px; color: #6B7280; text-align: center;">
              <strong>National Emergency Helplines:</strong><br />
              Cyber Crime: 1930 | Women: 1091 | Elder: 14567
            </p>
          </div>
        </div>
      `,
    });
    console.log(`[Resend] Alert email sent to ${emergencyEmail}`);
  } catch (err) {
    console.error("[Resend] Failed to send email alert:", (err as Error).message);
    // We don't throw here to avoid breaking the main analysis flow
  }
}
