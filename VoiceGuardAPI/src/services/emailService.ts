import nodemailer from "nodemailer";
import dotenv from "dotenv";
dotenv.config();

/**
 * Gmail SMTP transport (free, no domain required — college-project friendly).
 * Requires a Gmail App Password: Google Account → Security → 2-Step
 * Verification (ON) → App passwords → create one for "VoiceGuard".
 */
let transporter: nodemailer.Transporter | null = null;

function getTransporter(): nodemailer.Transporter {
  if (!transporter) {
    transporter = nodemailer.createTransport({
      service: "gmail",
      auth: {
        user: process.env.GMAIL_USER,
        pass: process.env.GMAIL_APP_PASSWORD,
      },
    });
  }
  return transporter;
}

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
  const gmailUser = process.env.GMAIL_USER;
  const appPassword = process.env.GMAIL_APP_PASSWORD;

  if (!gmailUser || !appPassword) {
    throw new Error("GMAIL_USER / GMAIL_APP_PASSWORD not configured in .env");
  }

  const { userName, emergencyEmail, riskLevel, detectedKeywords, reportUrl } = data;

  try {
    const keywordList = detectedKeywords.length > 0
      ? `<ul>${detectedKeywords.map(k => `<li>${k}</li>`).join('')}</ul>`
      : "<p>No specific keywords detected, but the voice pattern is suspicious.</p>";

    const subject =
      riskLevel === "Dangerous"
        ? `VoiceGuard Alert: High Risk Scam Call Detected for ${userName}`
        : `VoiceGuard Alert: Suspicious Call Detected for ${userName}`;

    await getTransporter().sendMail({
      from: `"VoiceGuard Alerts" <${gmailUser}>`,
      to: emergencyEmail,
      subject,
      html: `
        <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e5e7eb; border-radius: 12px; overflow: hidden;">
          <div style="background-color: ${riskLevel === "Dangerous" ? "#E02424" : "#D97706"}; padding: 24px; text-align: center; color: white;">
            <h1 style="margin: 0; font-size: 24px;">${riskLevel === "Dangerous" ? "High Risk Alert" : "Suspicious Call Alert"}</h1>
          </div>
          <div style="padding: 24px;">
            <p>Hello,</p>
            <p>VoiceGuard has detected a <strong>${riskLevel === "Dangerous" ? "Dangerous Scam Call" : "Suspicious Call"}</strong> on <strong>${userName}'s</strong> account.</p>

            <div style="background-color: #fef2f2; border-left: 4px solid ${riskLevel === "Dangerous" ? "#E02424" : "#D97706"}; padding: 16px; margin: 20px 0;">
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
    console.log(`[Email] Alert email sent to ${emergencyEmail} (${riskLevel})`);
  } catch (err) {
    console.error("[Email] Failed to send email alert:", (err as Error).message);
    throw err;
  }
}