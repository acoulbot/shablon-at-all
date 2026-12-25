"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { MailDraft } from "./AdminMailPanel";

interface InboxSummary {
  uid: number;
  subject: string;
  fromName: string;
  fromEmail: string;
  date: string;
  unread: boolean;
}

interface InboxMessage extends InboxSummary {
  replyTo: string;
  text: string;
  limited: boolean;
}

interface InboxPage {
  messages: InboxSummary[];
  uidValidity: string;
  nextBefore: number | null;
}

export default function AdminInbox({ token, onReply }: { token: string; onReply: (draft: MailDraft) => void }) {
  const [page, setPage] = useState<InboxPage | null>(null);
  const [message, setMessage] = useState<InboxMessage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const pendingRequest = useRef<AbortController | null>(null);

  const get = useCallback(async <T,>(parameters: URLSearchParams, apply: (data: T) => void) => {
    pendingRequest.current?.abort();
    const request = new AbortController();
    pendingRequest.current = request;
    setLoading(true);
    setError("");
    try {
      parameters.set("view", "inbox");
      const response = await fetch(`/api/admin/mail?${parameters}`, {
        headers: { Authorization: `Bearer ${token}` },
        signal: request.signal,
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      if (!request.signal.aborted) apply(data);
    } catch (reason) {
      if (!request.signal.aborted) setError(reason instanceof Error && reason.message ? reason.message : "Не удалось загрузить письма.");
    } finally {
      if (!request.signal.aborted) setLoading(false);
    }
  }, [token]);

  const loadPage = useCallback((before?: number) => {
    const query = new URLSearchParams();
    if (before !== undefined) query.set("before", String(before));
    return get<InboxPage>(query, (data) => {
      setPage(data);
      setMessage(null);
    });
  }, [get]);

  useEffect(() => {
    const start = setTimeout(() => { void loadPage(); }, 0);
    return () => {
      clearTimeout(start);
      pendingRequest.current?.abort();
    };
  }, [loadPage]);

  function open(uid: number) {
    if (!page) return;
    const query = new URLSearchParams({ uid: String(uid), uidValidity: page.uidValidity });
    void get<{ message: InboxMessage }>(query, (data) => setMessage(data.message));
  }

  function reply(opened: InboxMessage) {
    const original = opened.subject.replace(/[\r\n]+/g, " ").trim();
    const subject = (/^Re:/i.test(original) ? original : `Re: ${original}`).slice(0, 200);
    onReply({ to: opened.replyTo, subject, message: "" });
  }

  const button = "rounded-lg border border-border px-3 py-2 text-sm font-medium hover:bg-bg-light disabled:opacity-50";

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        {message && <button type="button" className={button} disabled={loading} onClick={() => setMessage(null)}>К списку писем</button>}
        <button type="button" className={button} disabled={loading} onClick={() => void loadPage()}>Обновить входящие</button>
      </div>
      {loading && <p role="status" className="text-sm text-text-gray">Загрузка писем…</p>}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {message ? (
        <article className="space-y-3 rounded-lg border border-border p-4">
          <h3 className="break-words font-bold">{message.subject}</h3>
          <p className="break-all text-sm text-text-gray">{message.fromName} {message.fromEmail && `<${message.fromEmail}>`}</p>
          {message.date && <p className="text-sm text-text-gray">{new Date(message.date).toLocaleString("ru-RU")}</p>}
          {message.replyTo && <button type="button" className={button} onClick={() => reply(message)}>Ответить</button>}
          {message.text && <div className="whitespace-pre-wrap break-words border-t border-border pt-3 text-sm">{message.text}</div>}
          {message.limited && <p className="text-sm text-text-gray">Письмо показано частично из-за ограничения размера. Полная версия доступна в почтовом ящике.</p>}
          {!message.text && !message.limited && <p className="text-sm text-text-gray">В письме нет текста.</p>}
        </article>
      ) : page && (
        <>
          {page.messages.length === 0 && <p className="text-sm text-text-gray">Входящих писем нет.</p>}
          <ul className="divide-y divide-border">
            {page.messages.map((item) => (
              <li key={item.uid}>
                <button type="button" onClick={() => open(item.uid)} disabled={loading} className="w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-bg-light disabled:opacity-60">
                  <span className={item.unread ? "block break-words font-bold" : "block break-words"}>{item.subject}</span>
                  <span className="block break-all text-text-gray">
                    {item.fromName || item.fromEmail || "Отправитель не указан"}
                    {item.date && ` · ${new Date(item.date).toLocaleString("ru-RU")}`}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {page.nextBefore !== null && <button type="button" className={button} disabled={loading} onClick={() => void loadPage(page.nextBefore ?? undefined)}>Более ранние письма</button>}
        </>
      )}
    </div>
  );
}
