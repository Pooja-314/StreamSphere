import { prisma } from "../db";
import { logger } from "../logger";

/**
 * SANDBOX email adapter: messages are written to the Notification table (viewable by admins)
 * instead of being delivered. Swap for an SMTP/SES adapter with the same `send` signature.
 */
export const email = {
  name: "sandbox-email (stored in Notification table, not delivered)",
  async send(to: string, subject: string, body: string, userId?: string) {
    try {
      await prisma.notification.create({ data: { to, subject, body, userId } });
    } catch (err) {
      // Notification failure must never break the business operation that triggered it.
      logger.warn({ err, to, subject }, "sandbox email failed");
    }
  },
};
