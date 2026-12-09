import nodemailer from "nodemailer";

console.log("[Email] SMTP Config:", {
  host: process.env.SMTP_HOST,
  port: process.env.SMTP_PORT,
  secure: process.env.SMTP_SECURE,
  user: process.env.SMTP_USERNAME,
  from: process.env.SMTP_FROM_ADDRESS,
});

const transporter = nodemailer.createTransport({
  host: process.env.SMTP_HOST,
  port: parseInt(process.env.SMTP_PORT || "587", 10),
  secure: process.env.SMTP_SECURE === "true", // true for 465, false for 587
  auth: {
    user: process.env.SMTP_USERNAME,
    pass: process.env.SMTP_PASSWORD,
  },
  tls: {
    rejectUnauthorized: false,
  },
  debug: true, // Enable debug output
  logger: true, // Log to console
});

const FROM_ADDRESS = process.env.SMTP_FROM_ADDRESS || "noreply@devops-platform.local";
const FROM_NAME = process.env.SMTP_FROM_NAME || "DevOps Platform";
const APP_URL = process.env.APP_URL || "http://localhost:8080";

interface SendEmailOptions {
  to: string;
  subject: string;
  html: string;
  text?: string;
}

export async function sendEmail(options: SendEmailOptions): Promise<boolean> {
  try {
    // If no SMTP host configured, just log (dev mode)
    if (!process.env.SMTP_HOST) {
      console.log(`[Email] Would send to ${options.to}: ${options.subject}`);
      console.log(`[Email] Preview: http://localhost:8025`);
      return true;
    }

    console.log(`[Email] Sending to ${options.to}...`);
    console.log(`[Email] From: "${FROM_NAME}" <${FROM_ADDRESS}>`);

    const info = await transporter.sendMail({
      from: `"${FROM_NAME}" <${FROM_ADDRESS}>`,
      to: options.to,
      subject: options.subject,
      html: options.html,
      text: options.text,
    });

    console.log(`[Email] ✅ Sent successfully to ${options.to}`);
    console.log(`[Email] Message ID: ${info.messageId}`);
    console.log(`[Email] Response: ${info.response}`);
    return true;
  } catch (error: any) {
    console.error(`[Email] ❌ Failed to send to ${options.to}:`);
    console.error(`[Email] Error: ${error.message}`);
    if (error.code) console.error(`[Email] Code: ${error.code}`);
    if (error.response) console.error(`[Email] SMTP Response: ${error.response}`);
    return false;
  }
}

// ── Email Templates ─────────────────────────────────────────────────────────

export function welcomeEmail(userName: string, userEmail: string): { subject: string; html: string } {
  const loginUrl = `${APP_URL}/login`;
  return {
    subject: `Welcome to DevOps Platform, ${userName}!`,
    html: `
      <!DOCTYPE html>
      <html>
      <head><meta charset="utf-8"></head>
      <body style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
        <div style="background: #1e40af; color: white; padding: 20px; border-radius: 8px 8px 0 0;">
          <h1 style="margin: 0; font-size: 24px;">🚀 Welcome to DevOps Platform</h1>
        </div>
        <div style="background: #f8fafc; padding: 20px; border: 1px solid #e2e8f0; border-top: none; border-radius: 0 0 8px 8px;">
          <p>Hi <strong>${userName}</strong>,</p>
          <p>Your account has been created successfully. You can now access the MyWorkPortal2.0 Platform.</p>
          <p><strong>Email:</strong> ${userEmail}</p>
          <div style="text-align: center; margin: 30px 0;">
            <a href="${loginUrl}" style="background: #1e40af; color: white; padding: 12px 24px; text-decoration: none; border-radius: 6px; font-weight: bold;">Login to Platform</a>
          </div>
          <p style="color: #64748b; font-size: 12px;">If you did not expect this email, please contact your administrator.</p>
        </div>
      </body>
      </html>
    `,
  };
}

export function incidentEmail(
  incidentTitle: string,
  severity: string,
  status: string,
  projectName: string,
  description: string | null,
  incidentId: number
): { subject: string; html: string } {
  const incidentUrl = `${APP_URL}/projects`;
  const severityColors: Record<string, string> = {
    low: "#22c55e",
    medium: "#f59e0b",
    high: "#f97316",
    critical: "#ef4444",
  };
  const color = severityColors[severity] || "#6b7280";

  return {
    subject: `[Incident][${severity.toUpperCase()}] ${incidentTitle}`,
    html: `
      <!DOCTYPE html>
      <html>
      <head><meta charset="utf-8"></head>
      <body style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
        <div style="background: ${color}; color: white; padding: 20px; border-radius: 8px 8px 0 0;">
          <h1 style="margin: 0; font-size: 20px;">⚠️ New Incident Reported</h1>
        </div>
        <div style="background: #f8fafc; padding: 20px; border: 1px solid #e2e8f0; border-top: none; border-radius: 0 0 8px 8px;">
          <table style="width: 100%; border-collapse: collapse;">
            <tr><td style="padding: 8px 0; font-weight: bold; width: 120px;">Title:</td><td style="padding: 8px 0;">${incidentTitle}</td></tr>
            <tr><td style="padding: 8px 0; font-weight: bold;">Severity:</td><td style="padding: 8px 0;"><span style="background: ${color}; color: white; padding: 2px 8px; border-radius: 4px; font-size: 12px;">${severity.toUpperCase()}</span></td></tr>
            <tr><td style="padding: 8px 0; font-weight: bold;">Status:</td><td style="padding: 8px 0;">${status}</td></tr>
            <tr><td style="padding: 8px 0; font-weight: bold;">Project:</td><td style="padding: 8px 0;">${projectName}</td></tr>
            ${description ? `<tr><td style="padding: 8px 0; font-weight: bold;">Description:</td><td style="padding: 8px 0;">${description}</td></tr>` : ""}
          </table>
          <div style="text-align: center; margin: 30px 0;">
            <a href="${incidentUrl}" style="background: #1e40af; color: white; padding: 12px 24px; text-decoration: none; border-radius: 6px; font-weight: bold;">View Incident</a>
          </div>
        </div>
      </body>
      </html>
    `,
  };
}

export function deploymentEmail(
  deploymentName: string,
  status: string,
  projectName: string,
  version: string | null,
  branch: string | null,
  deploymentId: number
): { subject: string; html: string } {
  const deploymentUrl = `${APP_URL}/projects`;
  const statusColors: Record<string, string> = {
    completed: "#22c55e",
    failed: "#ef4444",
    running: "#3b82f6",
    pending: "#f59e0b",
    cancelled: "#6b7280",
  };
  const color = statusColors[status] || "#6b7280";
  const icon = status === "completed" ? "✅" : status === "failed" ? "❌" : "🚀";

  return {
    subject: `[Deployment][${status.toUpperCase()}] ${deploymentName}`,
    html: `
      <!DOCTYPE html>
      <html>
      <head><meta charset="utf-8"></head>
      <body style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
        <div style="background: ${color}; color: white; padding: 20px; border-radius: 8px 8px 0 0;">
          <h1 style="margin: 0; font-size: 20px;">${icon} Deployment ${status.charAt(0).toUpperCase() + status.slice(1)}</h1>
        </div>
        <div style="background: #f8fafc; padding: 20px; border: 1px solid #e2e8f0; border-top: none; border-radius: 0 0 8px 8px;">
          <table style="width: 100%; border-collapse: collapse;">
            <tr><td style="padding: 8px 0; font-weight: bold; width: 120px;">Name:</td><td style="padding: 8px 0;">${deploymentName}</td></tr>
            <tr><td style="padding: 8px 0; font-weight: bold;">Status:</td><td style="padding: 8px 0;"><span style="background: ${color}; color: white; padding: 2px 8px; border-radius: 4px; font-size: 12px;">${status.toUpperCase()}</span></td></tr>
            <tr><td style="padding: 8px 0; font-weight: bold;">Project:</td><td style="padding: 8px 0;">${projectName}</td></tr>
            ${version ? `<tr><td style="padding: 8px 0; font-weight: bold;">Version:</td><td style="padding: 8px 0;">${version}</td></tr>` : ""}
            ${branch ? `<tr><td style="padding: 8px 0; font-weight: bold;">Branch:</td><td style="padding: 8px 0;">${branch}</td></tr>` : ""}
          </table>
          <div style="text-align: center; margin: 30px 0;">
            <a href="${deploymentUrl}" style="background: #1e40af; color: white; padding: 12px 24px; text-decoration: none; border-radius: 6px; font-weight: bold;">View Deployment</a>
          </div>
        </div>
      </body>
      </html>
    `,
  };
}

export function passwordResetEmail(userName: string, resetToken: string): { subject: string; html: string } {
  const resetUrl = `${APP_URL}/reset-password?token=${resetToken}`;
  return {
    subject: `Password Reset Request - DevOps Platform`,
    html: `
      <!DOCTYPE html>
      <html>
      <head><meta charset="utf-8"></head>
      <body style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
        <div style="background: #7c3aed; color: white; padding: 20px; border-radius: 8px 8px 0 0;">
          <h1 style="margin: 0; font-size: 24px;">🔐 Password Reset</h1>
        </div>
        <div style="background: #f8fafc; padding: 20px; border: 1px solid #e2e8f0; border-top: none; border-radius: 0 0 8px 8px;">
          <p>Hi <strong>${userName}</strong>,</p>
          <p>We received a request to reset your password. Click the button below to set a new password:</p>
          <div style="text-align: center; margin: 30px 0;">
            <a href="${resetUrl}" style="background: #7c3aed; color: white; padding: 12px 24px; text-decoration: none; border-radius: 6px; font-weight: bold;">Reset Password</a>
          </div>
          <p style="color: #64748b; font-size: 12px;">This link expires in 1 hour. If you did not request this, please ignore this email.</p>
        </div>
      </body>
      </html>
    `,
  };
}

export function weeklyReportEmail(
  userName: string,
  stats: {
    totalProjects: number;
    activeProjects: number;
    openIncidents: number;
    deploymentsThisWeek: number;
    sslExpiringCount: number;
  }
): { subject: string; html: string } {
  const dashboardUrl = `${APP_URL}`;
  const today = new Date().toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" });

  return {
    subject: `Weekly Report - DevOps Platform (${today})`,
    html: `
      <!DOCTYPE html>
      <html>
      <head><meta charset="utf-8"></head>
      <body style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
        <div style="background: #0f172a; color: white; padding: 20px; border-radius: 8px 8px 0 0;">
          <h1 style="margin: 0; font-size: 24px;">📊 Weekly Report</h1>
          <p style="margin: 8px 0 0; opacity: 0.8; font-size: 14px;">${today}</p>
        </div>
        <div style="background: #f8fafc; padding: 20px; border: 1px solid #e2e8f0; border-top: none; border-radius: 0 0 8px 8px;">
          <p>Hi <strong>${userName}</strong>,</p>
          <p>Here's your weekly summary of the DevOps Platform:</p>

          <div style="margin: 20px 0;">
            <table style="width: 100%; border-collapse: collapse; background: white; border-radius: 8px; overflow: hidden; border: 1px solid #e2e8f0;">
              <tr>
                <td style="padding: 12px 16px; border-bottom: 1px solid #e2e8f0; font-weight: bold;">📁 Total Projects</td>
                <td style="padding: 12px 16px; border-bottom: 1px solid #e2e8f0; text-align: right; font-size: 18px; font-weight: bold; color: #1e40af;">${stats.totalProjects}</td>
              </tr>
              <tr>
                <td style="padding: 12px 16px; border-bottom: 1px solid #e2e8f0; font-weight: bold;">✅ Active Projects</td>
                <td style="padding: 12px 16px; border-bottom: 1px solid #e2e8f0; text-align: right; font-size: 18px; font-weight: bold; color: #22c55e;">${stats.activeProjects}</td>
              </tr>
              <tr>
                <td style="padding: 12px 16px; border-bottom: 1px solid #e2e8f0; font-weight: bold;">🚨 Open Incidents</td>
                <td style="padding: 12px 16px; border-bottom: 1px solid #e2e8f0; text-align: right; font-size: 18px; font-weight: bold; color: ${stats.openIncidents > 0 ? '#ef4444' : '#22c55e'};">${stats.openIncidents}</td>
              </tr>
              <tr>
                <td style="padding: 12px 16px; border-bottom: 1px solid #e2e8f0; font-weight: bold;">🚀 Deployments This Week</td>
                <td style="padding: 12px 16px; border-bottom: 1px solid #e2e8f0; text-align: right; font-size: 18px; font-weight: bold; color: #3b82f6;">${stats.deploymentsThisWeek}</td>
              </tr>
              <tr>
                <td style="padding: 12px 16px; font-weight: bold;">🔒 SSL Expiring Soon</td>
                <td style="padding: 12px 16px; text-align: right; font-size: 18px; font-weight: bold; color: ${stats.sslExpiringCount > 0 ? '#f59e0b' : '#22c55e'};">${stats.sslExpiringCount}</td>
              </tr>
            </table>
          </div>

          <div style="text-align: center; margin: 30px 0;">
            <a href="${dashboardUrl}" style="background: #1e40af; color: white; padding: 12px 24px; text-decoration: none; border-radius: 6px; font-weight: bold;">View Dashboard</a>
          </div>

          <p style="color: #64748b; font-size: 12px;">You can disable weekly reports in Settings → Notifications.</p>
        </div>
      </body>
      </html>
    `,
  };
}

export function otpEmail(userName: string, otp: string): { subject: string; html: string } {
  return {
    subject: `Your Verification Code - DevOps Platform`,
    html: `
      <!DOCTYPE html>
      <html>
      <head><meta charset="utf-8"></head>
      <body style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
        <div style="background: #1e40af; color: white; padding: 20px; border-radius: 8px 8px 0 0;">
          <h1 style="margin: 0; font-size: 24px;">📧 Email Verification</h1>
        </div>
        <div style="background: #f8fafc; padding: 20px; border: 1px solid #e2e8f0; border-top: none; border-radius: 0 0 8px 8px;">
          <p>Hi <strong>${userName}</strong>,</p>
          <p>Thank you for registering with DevOps Platform. Please use the following verification code to complete your registration:</p>
          <div style="text-align: center; margin: 30px 0;">
            <div style="background: #1e40af; color: white; padding: 20px 40px; border-radius: 8px; font-size: 32px; font-weight: bold; letter-spacing: 8px; display: inline-block;">
              ${otp}
            </div>
          </div>
          <p style="color: #64748b; font-size: 14px;">This code expires in <strong>10 minutes</strong>.</p>
          <p style="color: #64748b; font-size: 12px;">If you did not request this verification, please ignore this email.</p>
        </div>
      </body>
      </html>
    `,
  };
}

/**
 * OTP for the external helpdesk portal — wording is about ticket tracking,
 * deliberately not the registration copy above.
 */
export function portalOtpEmail(otp: string): { subject: string; html: string } {
  return {
    subject: `Your Support Ticket Access Code`,
    html: `
      <!DOCTYPE html>
      <html>
      <head><meta charset="utf-8"></head>
      <body style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
        <div style="background: #1e40af; color: white; padding: 20px; border-radius: 8px 8px 0 0;">
          <h1 style="margin: 0; font-size: 24px;">🎫 Support Ticket Access</h1>
        </div>
        <div style="background: #f8fafc; padding: 20px; border: 1px solid #e2e8f0; border-top: none; border-radius: 0 0 8px 8px;">
          <p>Use the following code to view your support tickets:</p>
          <div style="text-align: center; margin: 30px 0;">
            <div style="background: #1e40af; color: white; padding: 20px 40px; border-radius: 8px; font-size: 32px; font-weight: bold; letter-spacing: 8px; display: inline-block;">
              ${otp}
            </div>
          </div>
          <p style="color: #64748b; font-size: 14px;">This code expires in <strong>10 minutes</strong> and can be used up to 5 times.</p>
          <p style="color: #64748b; font-size: 12px;">If you did not request this code, you can safely ignore this email — no changes were made to any ticket.</p>
        </div>
      </body>
      </html>
    `,
  };
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => {
    switch (character) {
      case "&":
        return "&amp;";
      case "<":
        return "&lt;";
      case ">":
        return "&gt;";
      case '"':
        return "&quot;";
      case "'":
        return "&#39;";
      default:
        return character;
    }
  });
}

/**
 * Secure quotation invitation. The link carries a one-vendor token; the raw
 * token is never stored server-side (only its SHA-256 hash is).
 */
export function rfqInvitationEmail(params: {
  vendorName: string;
  rfqNumber: string;
  title: string;
  closingDate: Date | string | null;
  link: string;
}): { subject: string; html: string; text: string } {
  const vendor = escapeHtml(params.vendorName);
  const rfqNumber = escapeHtml(params.rfqNumber);
  const title = escapeHtml(params.title);
  const closing = params.closingDate
    ? new Date(params.closingDate).toLocaleString("en-MY")
    : "Not specified";

  return {
    subject: `${params.rfqNumber} — Request for Quotation: ${params.title}`,
    text: [
      `Dear ${params.vendorName},`,
      "",
      `You are invited to quote for ${params.rfqNumber} — ${params.title}.`,
      `Closing date: ${closing}`,
      "",
      `Submit your quotation here: ${params.link}`,
      "",
      "This link is unique to your company. Do not forward it.",
    ].join("\n"),
    html: `
      <!DOCTYPE html>
      <html>
      <head><meta charset="utf-8"></head>
      <body style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
        <div style="background: #1e40af; color: white; padding: 20px; border-radius: 8px 8px 0 0;">
          <h1 style="margin: 0; font-size: 24px;">Request for Quotation</h1>
        </div>
        <div style="background: #f8fafc; padding: 20px; border: 1px solid #e2e8f0; border-top: none; border-radius: 0 0 8px 8px;">
          <p>Dear <strong>${vendor}</strong>,</p>
          <p>You are invited to submit a quotation for:</p>
          <div style="background: white; border: 1px solid #e2e8f0; border-radius: 6px; padding: 16px; margin: 16px 0;">
            <p style="margin: 0 0 4px;"><strong>${rfqNumber}</strong></p>
            <p style="margin: 0; color: #475569;">${title}</p>
            <p style="margin: 8px 0 0; color: #64748b; font-size: 14px;">Closing: ${escapeHtml(closing)}</p>
          </div>
          <div style="text-align: center; margin: 30px 0;">
            <a href="${params.link}" style="background: #1e40af; color: white; padding: 12px 24px; text-decoration: none; border-radius: 6px; font-weight: bold;">Open Quotation Form</a>
          </div>
          <p style="color: #64748b; font-size: 12px;">This link is unique to your company and expires when the RFQ closes. Please do not forward it.</p>
        </div>
      </body>
      </html>
    `,
  };
}

/** Winner notification — sent when a quotation is awarded, before the PO exists. */
export function rfqAwardedEmail(params: {
  vendorName: string;
  rfqNumber: string;
  title: string;
}): { subject: string; html: string; text: string } {
  const vendor = escapeHtml(params.vendorName);
  const rfqNumber = escapeHtml(params.rfqNumber);
  const title = escapeHtml(params.title);

  return {
    subject: `${params.rfqNumber} — You have been selected`,
    text: [
      `Dear ${params.vendorName},`,
      "",
      `Thank you for your quotation for ${params.rfqNumber} — ${params.title}.`,
      "",
      "We are pleased to inform you that your quotation has been selected.",
      "A purchase order will be issued to you shortly. Please treat this email as an",
      "intent to award and do not commence supply until the purchase order is received.",
      "",
      "If you have any questions, reply quoting the RFQ number above.",
      "",
      "Best regards,",
      "Procurement Team",
    ].join("\n"),
    html: `
      <!DOCTYPE html>
      <html>
      <head><meta charset="utf-8"></head>
      <body style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
        <div style="background: #1e40af; color: white; padding: 20px; border-radius: 8px 8px 0 0;">
          <h1 style="margin: 0; font-size: 24px;">Quotation Selected</h1>
        </div>
        <div style="background: #f8fafc; padding: 20px; border: 1px solid #e2e8f0; border-top: none; border-radius: 0 0 8px 8px;">
          <p>Dear <strong>${vendor}</strong>,</p>
          <p>Thank you for your quotation for:</p>
          <div style="background: white; border: 1px solid #e2e8f0; border-radius: 6px; padding: 16px; margin: 16px 0;">
            <p style="margin: 0 0 4px;"><strong>${rfqNumber}</strong></p>
            <p style="margin: 0; color: #475569;">${title}</p>
          </div>
          <p>We are pleased to inform you that <strong>your quotation has been selected</strong>.</p>
          <p>A purchase order will be issued to you shortly. Please treat this email as an intent to award and do not commence supply until the purchase order is received.</p>
          <p style="color: #64748b; font-size: 14px;">If you have any questions, reply to this email quoting the RFQ number above.</p>
          <p style="margin-bottom: 0;">Best regards,<br /><strong>Procurement Team</strong></p>
        </div>
      </body>
      </html>
    `,
  };
}

/** Courteous decline for vendors who quoted but were not selected. */
export function rfqNotSelectedEmail(params: {
  vendorName: string;
  rfqNumber: string;
  title: string;
}): { subject: string; html: string; text: string } {
  const vendor = escapeHtml(params.vendorName);
  const rfqNumber = escapeHtml(params.rfqNumber);
  const title = escapeHtml(params.title);

  return {
    subject: `${params.rfqNumber} — Thank you for your quotation`,
    text: [
      `Dear ${params.vendorName},`,
      "",
      `Thank you for taking the time to quote for ${params.rfqNumber} — ${params.title}.`,
      "",
      "After evaluating the submissions, we have decided to proceed with another vendor",
      "on this occasion.",
      "",
      "We appreciate the effort you put into your quotation and would like to keep you",
      "informed of future opportunities. We hope to work with you on a future requirement.",
      "",
      "Best regards,",
      "Procurement Team",
    ].join("\n"),
    html: `
      <!DOCTYPE html>
      <html>
      <head><meta charset="utf-8"></head>
      <body style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
        <div style="background: #334155; color: white; padding: 20px; border-radius: 8px 8px 0 0;">
          <h1 style="margin: 0; font-size: 22px;">Thank You for Your Quotation</h1>
        </div>
        <div style="background: #f8fafc; padding: 20px; border: 1px solid #e2e8f0; border-top: none; border-radius: 0 0 8px 8px;">
          <p>Dear <strong>${vendor}</strong>,</p>
          <p>Thank you for taking the time to quote for:</p>
          <div style="background: white; border: 1px solid #e2e8f0; border-radius: 6px; padding: 16px; margin: 16px 0;">
            <p style="margin: 0 0 4px;"><strong>${rfqNumber}</strong></p>
            <p style="margin: 0; color: #475569;">${title}</p>
          </div>
          <p>After evaluating the submissions, we have decided to proceed with another vendor on this occasion.</p>
          <p>We appreciate the effort you put into your quotation and would like to keep you informed of future opportunities. We hope to work with you on a future requirement.</p>
          <p style="margin-bottom: 0;">Best regards,<br /><strong>Procurement Team</strong></p>
        </div>
      </body>
      </html>
    `,
  };
}

/** Confirmation sent to an external reporter right after their ticket lands. */
export function portalTicketAckEmail(  contactName: string,
  ticketNumber: string,
  title: string,
  portalBaseUrl: string
): { subject: string; html: string } {
  const trackUrl = `${portalBaseUrl}/portal/track`;
  return {
    subject: `${ticketNumber} — We received your support ticket`,
    html: `
      <!DOCTYPE html>
      <html>
      <head><meta charset="utf-8"></head>
      <body style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
        <div style="background: #1e40af; color: white; padding: 20px; border-radius: 8px 8px 0 0;">
          <h1 style="margin: 0; font-size: 24px;">✅ Ticket Received</h1>
        </div>
        <div style="background: #f8fafc; padding: 20px; border: 1px solid #e2e8f0; border-top: none; border-radius: 0 0 8px 8px;">
          <p>Hi <strong>${contactName || "there"}</strong>,</p>
          <p>We have received your support request:</p>
          <div style="background: white; border: 1px solid #e2e8f0; border-radius: 6px; padding: 16px; margin: 16px 0;">
            <p style="margin: 0 0 4px;"><strong>${ticketNumber}</strong></p>
            <p style="margin: 0; color: #475569;">${title}</p>
          </div>
          <p>Our support team will pick it up shortly. Keep this email — the ticket number identifies your request.</p>
          <div style="text-align: center; margin: 30px 0;">
            <a href="${trackUrl}" style="background: #1e40af; color: white; padding: 12px 24px; text-decoration: none; border-radius: 6px; font-weight: bold;">Track Your Ticket</a>
          </div>
          <p style="color: #64748b; font-size: 12px;">To follow up, open the tracking page, enter the email you submitted the ticket with, and we will send you an access code.</p>
        </div>
      </body>
      </html>
    `,
  };
}

export function careersOtpEmail(otp: string): { subject: string; html: string } {
  return {
    subject: "Your Careers Portal access code",
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <h2>Careers Portal</h2>
        <p>Use this code to submit your job application:</p>
        <p style="font-size: 28px; letter-spacing: 6px; font-weight: bold;">${otp}</p>
        <p style="color: #64748b; font-size: 12px;">The code expires in 10 minutes. If you did not request it, ignore this email.</p>
      </div>
    `,
  };
}

export function careersApplicationAckEmail(
  contactName: string,
  applicationNumber: string,
  jobTitle: string
): { subject: string; html: string } {
  return {
    subject: `${applicationNumber} — Application received`,
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <h2>Application received</h2>
        <p>Hi ${contactName || "there"},</p>
        <p>We received your application for <strong>${jobTitle}</strong>.</p>
        <p>Reference: <strong>${applicationNumber}</strong></p>
        <p style="color: #64748b; font-size: 12px;">No further action is needed. HR will contact you if your application moves forward.</p>
      </div>
    `,
  };
}

export function hiringOnboardingEmail(
  name: string,
  employeeId: string,
  setupUrl: string,
  email: string
): { subject: string; html: string } {
  return {
    subject: "Welcome — set up your MyWork account",
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <h2>Welcome aboard, ${name}</h2>
        <p>Your employee number is <strong>${employeeId}</strong>.</p>
        <p>Use the link below to set your password and sign in. The link is single-use.</p>
        <p><a href="${setupUrl}" style="background:#1e40af;color:white;padding:10px 18px;text-decoration:none;border-radius:6px;">Set up my account</a></p>
        <p style="color: #64748b; font-size: 12px;">Sign in with ${email} after setting your password.</p>
        <p style="color: #64748b; font-size: 12px;">If you did not expect this invitation, contact HR.</p>
      </div>
    `,
  };
}
