import { sendEmail } from "@services/email";
import { AppError } from "@services/errors";
import { secured } from "@/lib/server/api";

/** Sends a test message to the signed-in admin, so the SMTP details can be checked from the screen. */
export const POST = secured({ permission: "integrations.manage", rateLimit: { limit: 5, windowSeconds: 600 } }, async ({ user }) => {
  try {
    await sendEmail({ to: user.email, subject: "Notify OS test email", paragraphs: ["Email from Notify OS is working."] });
  } catch (error) {
    if (error instanceof AppError) throw error;
    // The SMTP server's own reply can echo credentials, so only the kind of failure is reported.
    const code = (error as { code?: string }).code;
    const hint = code === "EAUTH" ? "The SMTP server refused the username or password"
      : code === "ECONNECTION" || code === "ETIMEDOUT" || code === "ESOCKET" || code === "EDNS" ? "The SMTP server could not be reached. Check the server and port"
      : "The SMTP server did not accept the message. Check the Send from address";
    throw new AppError("email_failed", 502, hint);
  }
  return { sentTo: user.email };
});
