import { ImapFlow, type FetchMessageObject } from "imapflow";
import { simpleParser } from "mailparser";

const PAGE_SIZE = 30;
const MAX_SOURCE_BYTES = 2 * 1024 * 1024;
const MAX_TEXT_LENGTH = 60_000;

function inboxConfig() {
  const host = process.env.IMAP_HOST?.trim();
  const user = process.env.IMAP_USER?.trim();
  const pass = process.env.IMAP_PASSWORD;
  const port = Number(process.env.IMAP_PORT?.trim() || 993);
  if (!host || !user || !pass || !Number.isInteger(port) || port < 1 || port > 65535) return null;
  return { host, port, auth: { user, pass } };
}

export function isInboxConfigured() {
  return Boolean(inboxConfig());
}

function summary(message: FetchMessageObject) {
  const envelope = message.envelope;
  const sender = envelope?.from?.[0];
  const date = envelope?.date || message.internalDate;
  return {
    uid: message.uid,
    subject: envelope?.subject?.slice(0, 500) || "Без темы",
    fromName: sender?.name?.slice(0, 300) || "",
    fromEmail: sender?.address?.slice(0, 254) || "",
    date: date instanceof Date ? date.toISOString() : date || "",
    unread: !message.flags?.has("\\Seen"),
  };
}

export async function readAdminInbox(options: { uid?: number; uidValidity?: string; before?: number }) {
  const config = inboxConfig();
  if (!config) return { configured: false } as const;
  const client = new ImapFlow({
    ...config,
    secure: true,
    tls: { rejectUnauthorized: true },
    logger: false,
    disableAutoIdle: true,
    connectionTimeout: 8_000,
    greetingTimeout: 8_000,
    socketTimeout: 12_000,
  });
  // IMAP can emit a socket error as well as reject the command in progress.
  client.on("error", () => {});

  try {
    await client.connect();
    const lock = await client.getMailboxLock("INBOX", { readOnly: true });
    try {
      const mailbox = client.mailbox;
      if (!mailbox) throw new Error("INBOX unavailable");
      const uidValidity = mailbox.uidValidity.toString();
      const fields = { envelope: true, internalDate: true, flags: true };
      if (options.uid !== undefined) {
        if (options.uidValidity !== uidValidity) return { stale: true } as const;
        const row = await client.fetchOne(options.uid, { ...fields, size: true }, { uid: true });
        if (!row) return { missing: true } as const;
        const replyTo = (row.envelope?.replyTo?.[0]?.address || row.envelope?.from?.[0]?.address || "").slice(0, 254);
        if (!row.size || row.size > MAX_SOURCE_BYTES) {
          return { message: { ...summary(row), replyTo, text: "", limited: true } } as const;
        }
        const body = await client.fetchOne(options.uid, {
          source: { start: 0, maxLength: MAX_SOURCE_BYTES + 1 },
        }, { uid: true });
        if (!body || !body.source) return { missing: true } as const;
        if (body.source.length > MAX_SOURCE_BYTES) {
          return { message: { ...summary(row), replyTo, text: "", limited: true } } as const;
        }
        const parsed = await simpleParser(body.source, { skipImageLinks: true, skipTextToHtml: true });
        const text = parsed.text || "";
        return { message: { ...summary(row), replyTo, text: text.slice(0, MAX_TEXT_LENGTH), limited: text.length > MAX_TEXT_LENGTH } } as const;
      }

      const end = Math.min(mailbox.exists, options.before === undefined ? mailbox.exists : options.before - 1);
      const start = Math.max(1, end - PAGE_SIZE + 1);
      const rows = end > 0 ? await client.fetchAll(`${start}:${end}`, fields) : [];
      return {
        configured: true,
        uidValidity,
        nextBefore: start > 1 ? start : null,
        messages: rows.sort((a, b) => b.seq - a.seq).map(summary),
      } as const;
    } finally {
      lock.release();
    }
  } finally {
    client.close();
  }
}
