"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import AdminInbox from "./AdminInbox";

export interface MailDraft {
  to: string;
  subject: string;
  message: string;
}

interface MailSettings {
  configured: boolean;
  senderEmail: string;
  notificationEmail: string;
  inboxConfigured: boolean;
}

export default function AdminMailPanel({ token, draft: initialDraft }: { token: string; draft: MailDraft | null }) {
  const [view, setView] = useState<"inbox" | "compose">(initialDraft ? "compose" : "inbox");
  const [draft, setDraft] = useState(initialDraft);
  const [draftVersion, setDraftVersion] = useState(0);
  const [settings, setSettings] = useState<MailSettings | null>(null);
  const [settingsError, setSettingsError] = useState("");
  const [notice, setNotice] = useState<{ text: string; success: boolean } | null>(null);
  const [sending, setSending] = useState(false);
  const sendingRef = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/admin/mail", {
      headers: { Authorization: `Bearer ${token}` },
      cache: "no-store",
      signal: controller.signal,
    }).then(async (response) => {
      if (!response.ok) throw new Error();
      const data: MailSettings = await response.json();
      if (!controller.signal.aborted) setSettings(data);
    }).catch(() => {
      if (!controller.signal.aborted) setSettingsError("Не удалось загрузить настройки почты.");
    });
    return () => controller.abort();
  }, [token]);

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sendingRef.current || !settings?.configured) return;
    const form = event.currentTarget;
    const fields = Object.fromEntries(new FormData(form));
    sendingRef.current = true;
    setSending(true);
    setNotice(null);
    try {
      const response = await fetch("/api/admin/mail", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify(fields),
      });
      const result = await response.json();
      if (!response.ok || !result.success) {
        setNotice({ text: result.error || "Не удалось отправить письмо.", success: false });
        return;
      }
      const message = form.elements.namedItem("message");
      if (message instanceof HTMLTextAreaElement) message.value = "";
      setNotice({ text: "Письмо отправлено.", success: true });
    } catch {
      setNotice({ text: "Нет подтверждения отправки. Проверьте доставку перед повтором.", success: false });
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  }

  const field = "w-full rounded-lg border border-border px-3 py-2 text-sm";

  return (
    <section className="space-y-5 rounded-xl border border-border bg-bg-white p-5">
      {settingsError && <p role="alert" className="text-sm text-red-700">{settingsError}</p>}
      {!settings && !settingsError && <p role="status" className="text-sm text-text-gray">Загрузка настроек почты…</p>}
      {settings && (
        <dl className="grid gap-3 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-text-gray">Уведомления о заказах</dt>
            <dd className="break-all font-medium">{settings.notificationEmail || "Адрес не задан"}</dd>
          </div>
          <div>
            <dt className="text-text-gray">Отправитель</dt>
            <dd className="break-all font-medium">{settings.senderEmail || "Адрес не задан"}</dd>
          </div>
        </dl>
      )}
      <div className="flex gap-2">
        <button type="button" aria-pressed={view === "inbox"} onClick={() => setView("inbox")} className="rounded-lg border border-border px-3 py-2 text-sm aria-pressed:bg-bg-light aria-pressed:font-bold">Входящие</button>
        <button type="button" aria-pressed={view === "compose"} onClick={() => setView("compose")} className="rounded-lg border border-border px-3 py-2 text-sm aria-pressed:bg-bg-light aria-pressed:font-bold">Написать письмо</button>
      </div>
      {view === "inbox" && settings && (settings.inboxConfigured ? (
        <AdminInbox token={token} onReply={(replyDraft) => {
          setDraft(replyDraft);
          setDraftVersion((version) => version + 1);
          setNotice(null);
          setView("compose");
        }} />
      ) : <p className="text-sm text-text-gray">Входящий ящик не подключён. Чтобы получать письма, задайте настройки IMAP на сервере.</p>)}
      <div hidden={view !== "compose"}>
      {settings && !settings.configured && <p role="alert" className="mb-3 text-sm text-red-700">Отправка почты не настроена.</p>}
      <form key={draftVersion} onSubmit={send} className="space-y-4">
        <fieldset disabled={sending} className="space-y-4">
          <label className="block space-y-1 text-sm font-medium">
            <span>Кому</span>
            <input name="to" type="email" required maxLength={254} defaultValue={draft?.to} className={field} />
          </label>
          <label className="block space-y-1 text-sm font-medium">
            <span>Тема</span>
            <input name="subject" required maxLength={200} defaultValue={draft?.subject} className={field} />
          </label>
          <label className="block space-y-1 text-sm font-medium">
            <span>Письмо</span>
            <textarea name="message" required maxLength={10_000} rows={10} defaultValue={draft?.message} className={field} />
          </label>
          <button type="submit" disabled={!settings?.configured} className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
            {sending ? "Отправка…" : "Отправить письмо"}
          </button>
        </fieldset>
        {notice && <p role={notice.success ? "status" : "alert"} className={`text-sm ${notice.success ? "text-emerald-700" : "text-red-700"}`}>{notice.text}</p>}
      </form>
      </div>
    </section>
  );
}
