import type { PrismaClient } from "@prisma/client";
import nodemailer, { type Transporter } from "nodemailer";
import { notConfigured } from "./errors";
import { configValue } from "./integration-config";

/**
 * Email over SMTP, so any provider works: Google Workspace, Zoho, Brevo, Resend, Mailgun and others.
 * Without SMTP_HOST and EMAIL_FROM nothing is sent and nothing is pretended: callers fall back to showing the link.
 */

export const emailConfigured = () => Boolean(configValue("SMTP_HOST") && configValue("EMAIL_FROM"));

let cached: { signature: string; transport: Transporter } | null = null;

function transport() {
  if (!emailConfigured()) throw notConfigured("Email is not set up. Add SMTP details in Admin → Integrations");
  const host = configValue("SMTP_HOST")!;
  const port = Number(configValue("SMTP_PORT") || 587);
  const user = configValue("SMTP_USER");
  const pass = configValue("SMTP_PASSWORD");
  const signature = [host, port, user, pass].join("|");
  if (cached?.signature !== signature) {
    cached = {
      signature,
      // Port 465 starts encrypted; 587 and 25 upgrade with STARTTLS, which is then required.
      transport: nodemailer.createTransport({ host, port, secure: port === 465, requireTLS: port !== 465, auth: user ? { user, pass } : undefined, connectionTimeout: 15000 }),
    };
  }
  return cached.transport;
}

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** A plain, readable layout. The text version is the source of truth; the HTML only adds a button. */
function layout(paragraphs: string[], action?: { label: string; url: string }) {
  const body = paragraphs.map((p) => `<p style="margin:0 0 16px">${escapeHtml(p)}</p>`).join("");
  const button = action
    ? `<p style="margin:24px 0"><a href="${escapeHtml(action.url)}" style="background:#132D30;color:#ffffff;padding:12px 20px;border-radius:8px;text-decoration:none;display:inline-block">${escapeHtml(action.label)}</a></p><p style="margin:0 0 16px;color:#555;font-size:13px">Or open this address: ${escapeHtml(action.url)}</p>`
    : "";
  return `<!doctype html><html><body style="font-family:Arial,Helvetica,sans-serif;color:#111;line-height:1.5;max-width:560px;margin:0 auto;padding:24px">${body}${button}<p style="margin-top:32px;color:#777;font-size:12px">Notify OS</p></body></html>`;
}

export type EmailMessage = { to: string; subject: string; paragraphs: string[]; action?: { label: string; url: string } };
/** Tests pass their own sender; the app always uses SMTP. */
export type EmailSender = (message: EmailMessage) => Promise<void>;

export async function sendEmail(message: EmailMessage) {
  const text = [...message.paragraphs, ...(message.action ? [`${message.action.label}: ${message.action.url}`] : []), "", "Notify OS"].join("\n\n");
  await transport().sendMail({ from: configValue("EMAIL_FROM"), to: message.to, subject: message.subject, text, html: layout(message.paragraphs, message.action) });
}

/**
 * Sends a sign-up or password link when email is set up. Never throws: the link is still returned to the admin,
 * so a mail problem can't block an invitation. The reason is only the error type, never the server's reply.
 */
export async function deliverLink(kind: "invitation" | "reset", to: string, link: string, expiresAt: Date, inviter?: string | null, send: EmailSender = sendEmail) {
  if (!emailConfigured()) return { emailed: false as const, reason: "Email is not set up" };
  const expires = expiresAt.toLocaleString("en-GB", { timeZone: "Africa/Nairobi", dateStyle: "medium", timeStyle: "short" });
  try {
    await send(kind === "invitation"
      ? {
          to, subject: "You're invited to Notify OS",
          paragraphs: [`${inviter ?? "An administrator"} has invited you to Notify OS.`, `Set your password to finish. The link works once and expires on ${expires} (Nairobi time).`],
          action: { label: "Set up my account", url: link },
        }
      : {
          to, subject: "Reset your Notify OS password",
          paragraphs: ["An administrator started a password reset for your Notify OS account.", `Choose a new password with this link. It works once and expires on ${expires} (Nairobi time). If you weren't expecting this, tell your administrator.`],
          action: { label: "Choose a new password", url: link },
        });
    return { emailed: true as const };
  } catch (error) {
    console.error(`[email] Could not send ${kind}: ${error instanceof Error ? error.name : "unknown error"}`);
    return { emailed: false as const, reason: "The email could not be sent. Check the SMTP details in Admin → Integrations" };
  }
}

/**
 * Emails notifications created in the last day to people who want them, one message per person per run.
 * Each is claimed before sending, so a crash can't send it twice; a failed send is not retried, to avoid floods.
 */
export async function sendNotificationEmails(db: PrismaClient, options: { baseUrl?: string; now?: Date; send?: EmailSender } = {}) {
  const { baseUrl = process.env.AUTH_URL ?? "", now = new Date(), send = sendEmail } = options;
  if (!emailConfigured()) return { sent: 0 };
  const since = new Date(now.getTime() - 86400000);
  const pending = await db.notification.findMany({
    where: { emailedAt: null, readAt: null, createdAt: { gte: since }, user: { status: "ACTIVE", emailNotifications: true } },
    select: { id: true, userId: true, title: true, body: true, href: true, user: { select: { email: true } } },
    orderBy: { createdAt: "asc" }, take: 200,
  });
  const byUser = new Map<string, typeof pending>();
  for (const item of pending) byUser.set(item.userId, [...(byUser.get(item.userId) ?? []), item]);
  const base = baseUrl.replace(/\/$/, "");
  let sent = 0;
  for (const items of byUser.values()) {
    const claimed = await db.notification.updateMany({ where: { id: { in: items.map((i) => i.id) }, emailedAt: null }, data: { emailedAt: now } });
    if (claimed.count === 0) continue;
    const lines = items.map((i) => [i.title, i.body].filter(Boolean).join(": ") + (i.href ? ` (${base}${i.href})` : ""));
    try {
      await send({
        to: items[0].user.email,
        subject: items.length === 1 ? items[0].title : `${items.length} new notifications in Notify OS`,
        paragraphs: [...lines, "You can turn these emails off on your Account page."],
        action: { label: "Open Notify OS", url: `${base}/` },
      });
      sent += 1;
    } catch (error) {
      console.error(`[email] Notification email failed: ${error instanceof Error ? error.name : "unknown error"}`);
    }
  }
  return { sent };
}
