"use client";

import { useState, useEffect, useCallback, useRef, startTransition } from "react";
import Link from "next/link";
import { resolveImageSrc } from "@/lib/image-src";
import AdminMailPanel, { type MailDraft } from "@/components/AdminMailPanel";

interface Category {
  id: string;
  name: string;
  slug: string;
  icon: string;
  order: number;
  parentId?: string | null;
  metaTitle?: string;
  metaDescription?: string;
  seoText?: string;
  _count?: { products: number };
}

interface SitePage {
  id?: string;
  slug: string;
  title: string;
  content: string;
}

interface Product {
  id: string;
  name: string;
  slug: string;
  description: string;
  price: number;
  oldPrice: number | null;
  image: string;
  image2: string;
  image3: string;
  image4: string;
  inStock: number;
  expirationDate: string;
  brand: string;
  color: string;
  productType: string;
  isFeatured: boolean;
  categoryId: string;
  category?: Category;
  packSize: number | null;
  tags: string;
}

interface ImportRow {
  index: number;
  name: string;
  price: number;
  brand: string;
  category: string;
  inStock: number;
  country: string;
  weight: number | null;
}

interface SliderImage {
  id: string;
  title: string;
  subtitle: string;
  imageUrl: string;
  link: string;
  order: number;
  active: boolean;
}

interface NewsItem {
  id: string;
  title: string;
  slug: string;
  excerpt: string;
  content: string;
  image: string;
  type: string;
  published: boolean;
  createdAt: string;
}

interface OrderItem {
  id: string;
  quantity: number;
  price: number;
  productName?: string;
  productSku?: string;
  isPack?: boolean;
  product: { name: string } | null;
}

interface Order {
  id: string;
  status: string;
  total: number;
  name: string;
  phone: string;
  email: string;
  address: string;
  comment: string;
  createdAt: string;
  user: { email: string; name: string } | null;
  items: OrderItem[];
}

const statusLabels: Record<string, string> = {
  new: "Новый",
  processing: "В обработке",
  shipped: "Отправлен",
  delivered: "Доставлен",
  cancelled: "Отменён",
};

type TabType = "analytics" | "categories" | "products" | "popular" | "slider" | "news" | "leads" | "mail" | "settings" | "site-editor" | "crm-dashboard" | "crm-inbox" | "crm-clients" | "crm-deals" | "crm-tasks";

type ComposeOrderMail = (order: { id: string; email: string; name: string }) => void;

interface LeadDelivery {
  id: string;
  channel: string;
  status: string;
  attempts: number;
  lastError: string;
  nextAttemptAt: string;
  deliveredAt: string | null;
}

interface LeadRow {
  id: string;
  kind: "order" | "quick_order" | "callback";
  title: string;
  name: string;
  phone: string;
  email: string;
  status: string;
  total: number | null;
  comment: string;
  address: string;
  items: { name: string; sku?: string; quantity: number; price: number | null }[];
  createdAt: string;
  deliveries: { email: LeadDelivery | null; rucrm: LeadDelivery | null };
}

function LeadsPanel({ token, composeOrderMail }: { token: string; composeOrderMail: ComposeOrderMail }) {
  const [items, setItems] = useState<LeadRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState("");
  const [integrationConfigured, setIntegrationConfigured] = useState(false);
  const [notificationConfigured, setNotificationConfigured] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const response = await fetch("/api/admin/leads", { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Не удалось загрузить заявки");
      setItems(data.items || []);
      setIntegrationConfigured(Boolean(data.integrationConfigured));
      setNotificationConfigured(Boolean(data.notificationConfigured));
      setMessage("");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Ошибка загрузки заявок");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void load(); }, []);

  const updateStatus = async (lead: LeadRow, status: string) => {
    const response = await fetch("/api/admin/leads", {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ id: lead.id, kind: lead.kind, status }),
    });
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      setMessage(data.error || "Не удалось изменить статус");
      return;
    }
    await load();
  };

  const retryDelivery = async (delivery: LeadDelivery) => {
    const response = await fetch("/api/admin/leads", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ outboxId: delivery.id }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) setMessage(data.error || "Не удалось повторить доставку");
    else if (!data.success) setMessage(data.error || "Повторная доставка не удалась; событие осталось в очереди");
    await load();
  };

  const deliveryLabel = (delivery: LeadDelivery | null) => {
    if (!delivery) return "Нет записи";
    if (delivery.status === "delivered") return "Доставлено";
    if (delivery.status === "processing") return "Отправляется";
    if (delivery.status === "failed") return "Ошибка";
    return "В очереди";
  };
  const deliveryClass = (delivery: LeadDelivery | null) => {
    if (!delivery) return "bg-gray-100 text-gray-600";
    if (delivery.status === "delivered") return "bg-emerald-100 text-emerald-700";
    if (delivery.status === "failed") return "bg-red-100 text-red-700";
    return "bg-amber-100 text-amber-700";
  };
  const statusOptions: Record<LeadRow["kind"], Record<string, string>> = {
    order: { new: "Новый", confirmed: "Подтверждён", processing: "В обработке", shipped: "Отправлен", delivered: "Доставлен", cancelled: "Отменён" },
    quick_order: { new: "Новая", processing: "В работе", done: "Выполнена", cancelled: "Отменена" },
    callback: { new: "Новая", processing: "В работе", done: "Выполнена", cancelled: "Отменена" },
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h2 className="text-xl font-bold text-text-dark">Единый центр заявок</h2>
          <p className="text-sm text-text-gray mt-1">Заказы, быстрые заявки и обратные звонки с контролем доставки в почту и CRM.</p>
        </div>
        <button onClick={() => void load()} className="px-4 py-2 rounded-lg border border-border bg-bg-white text-sm hover:border-primary">Обновить</button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div className={`rounded-xl border p-4 ${notificationConfigured ? "border-emerald-200 bg-emerald-50" : "border-amber-200 bg-amber-50"}`}>
          <p className="font-semibold text-sm">Email администрации</p>
          <p className="text-xs mt-1">{notificationConfigured ? "Настройки SMTP и получателя заданы" : "Не заданы ADMIN_EMAIL, SMTP_SERVICE_URL и/или SMTP_API_KEY"}</p>
        </div>
        <div className={`rounded-xl border p-4 ${integrationConfigured ? "border-emerald-200 bg-emerald-50" : "border-amber-200 bg-amber-50"}`}>
          <p className="font-semibold text-sm">CRM-синхронизация</p>
          <p className="text-xs mt-1">{integrationConfigured ? "Адрес CRM и ключ интеграции заданы" : "Не заданы RUCRM_API_URL и/или CLOUDSTUFF_INTEGRATION_SECRET"}</p>
        </div>
      </div>

      {message && <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">{message}</div>}
      {loading ? <p className="text-sm text-text-gray py-8 text-center">Загрузка заявок…</p> : items.length === 0 ? (
        <div className="rounded-xl border border-border bg-bg-white p-8 text-center text-sm text-text-gray">Заявок пока нет</div>
      ) : (
        <div className="space-y-3">
          {items.map((lead) => (
            <article key={`${lead.kind}:${lead.id}`} className="rounded-xl border border-border bg-bg-white p-4 md:p-5 space-y-3">
              <div className="flex items-start justify-between gap-3 flex-wrap">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-xs rounded-full bg-primary/10 text-primary px-2.5 py-1 font-semibold">{lead.title}</span>
                    <span className="text-xs text-text-gray">{new Date(lead.createdAt).toLocaleString("ru-RU")}</span>
                  </div>
                  <h3 className="font-semibold text-text-dark mt-2">{lead.name}</h3>
                  <a href={`tel:${lead.phone}`} className="text-sm text-primary hover:underline">{lead.phone}</a>
                  {lead.email && <p className="text-xs text-text-gray">{lead.email}</p>}
                </div>
                <div className="flex items-center gap-2">
                  {lead.email?.trim() && (
                    <button type="button" onClick={() => composeOrderMail(lead)} className="rounded-lg border border-border px-3 py-2 text-sm text-primary hover:underline">
                      Написать письмо
                    </button>
                  )}
                  {lead.total !== null && <span className="font-bold text-text-dark">{lead.total.toLocaleString("ru-RU")} ₽</span>}
                  <select value={lead.status} onChange={(event) => void updateStatus(lead, event.target.value)} className="border border-border rounded-lg px-3 py-2 text-sm">
                    {Object.entries(statusOptions[lead.kind]).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  </select>
                </div>
              </div>
              {lead.items.length > 0 && <div className="text-sm text-text-gray space-y-1">{lead.items.map((item, index) => <p key={`${item.name}:${index}`}>{item.name} × {item.quantity}{item.sku ? ` · ${item.sku}` : ""}</p>)}</div>}
              {lead.address && <p className="text-xs text-text-gray">Адрес: {lead.address}</p>}
              {lead.comment && <p className="text-sm text-text-gray">Комментарий: {lead.comment}</p>}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2 border-t border-border pt-3">
                {([ ["email", "Почта администрации", lead.deliveries.email], ["rucrm", "CRM", lead.deliveries.rucrm] ] as const).map(([key, label, delivery]) => (
                  <div key={key} className="rounded-lg bg-bg-light p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-text-dark">{label}</span>
                      <span className={`text-xs rounded-full px-2 py-1 ${deliveryClass(delivery)}`}>{deliveryLabel(delivery)}</span>
                    </div>
                    {delivery && <div className="flex items-center justify-between gap-2 mt-2">
                      <span className="text-xs text-text-gray">Попыток: {delivery.attempts}{delivery.lastError ? ` · ${delivery.lastError}` : ""}</span>
                      {delivery.status !== "delivered" && delivery.status !== "processing" && <button onClick={() => void retryDelivery(delivery)} className="text-xs font-semibold text-primary hover:underline">Повторить</button>}
                    </div>}
                  </div>
                ))}
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}

interface AnalyticsData {
  period: string;
  data: { date: string; label: string; views: number; unique: number }[];
  totalViews: number;
  totalUniqueVisitors: number;
  topPages: { path: string; views: number }[];
}

interface MsgItem { id: string; senderId: string; senderRole: string; text: string; createdAt: string; }

function OrdersPanel({ orders, statusLabels, updateOrderStatus, token, composeOrderMail }: {
  orders: Order[]; statusLabels: Record<string, string>;
  updateOrderStatus: (id: string, status: string) => void; token: string;
  composeOrderMail: ComposeOrderMail;
}) {
  const [openChat, setOpenChat] = useState<string | null>(null);
  const [messages, setMessages] = useState<MsgItem[]>([]);
  const [msgText, setMsgText] = useState("");
  const [sending, setSending] = useState(false);

  const loadMessages = async (orderId: string) => {
    const res = await fetch(`/api/admin/messages?orderId=${orderId}`, { headers: { Authorization: `Bearer ${token}` } });
    if (res.ok) setMessages(await res.json());
  };

  const toggleChat = (orderId: string) => {
    if (openChat === orderId) { setOpenChat(null); return; }
    setOpenChat(orderId);
    setMsgText("");
    loadMessages(orderId);
  };

  const sendMessage = async () => {
    if (!msgText.trim() || !openChat) return;
    setSending(true);
    await fetch("/api/admin/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ orderId: openChat, text: msgText.trim() }),
    });
    setMsgText("");
    setSending(false);
    loadMessages(openChat);
  };

  return (
    <div className="bg-bg-white rounded-xl border border-border p-5">
      <h2 className="font-bold text-text-dark mb-4">Заказы ({orders.length})</h2>
      {orders.length === 0 ? <p className="text-text-gray text-sm">Заказов пока нет</p> : (
        <div className="space-y-4">
          {orders.map((order) => (
            <div key={order.id} className="p-4 bg-bg-light rounded-lg">
              <div className="flex items-center justify-between mb-3 flex-wrap gap-2">
                <div>
                  <span className="font-medium text-text-dark">#{order.id.slice(0, 8)}</span>
                  <span className="text-sm text-text-gray ml-2">{new Date(order.createdAt).toLocaleString("ru-RU")}</span>
                  <span className="text-sm text-text-gray ml-2">— {order.user ? `${order.user.name} (${order.user.email})` : `${order.name} (${order.email || order.phone})`}</span>
                </div>
                <div className="flex items-center gap-2">
                  {(order.email?.trim() || order.user?.email?.trim()) && (
                    <button
                      type="button"
                      onClick={() => composeOrderMail({
                        id: order.id,
                        email: order.email?.trim() || order.user?.email || "",
                        name: order.name?.trim() || order.user?.name || "",
                      })}
                      className="rounded-lg border border-border px-3 py-1 text-sm text-primary hover:underline"
                    >
                      Написать письмо
                    </button>
                  )}
                  <button onClick={() => toggleChat(order.id)} className={`text-sm px-3 py-1 rounded-lg border ${openChat === order.id ? "bg-primary text-white border-primary" : "border-border text-text-gray hover:text-primary"}`}>
                    💬 Сообщения
                  </button>
                  <select value={order.status} onChange={(e) => updateOrderStatus(order.id, e.target.value)}
                    className="border border-border rounded-lg px-3 py-1 text-sm focus:outline-none focus:border-primary">
                    {Object.entries(statusLabels).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                  </select>
                </div>
              </div>
              <div className="text-sm space-y-1">
                {order.items.map((item) => (
                  <div key={item.id} className="flex justify-between text-text-gray">
                    <span>{item.productName || item.product?.name || "Товар из архива"}{item.productSku ? ` · ${item.productSku}` : ""} × {item.quantity}</span>
                    <span>{(item.price * item.quantity * (item.isPack ? 0.9 : 1)).toLocaleString("ru-RU")} ₽</span>
                  </div>
                ))}
              </div>
              <div className="mt-2 pt-2 border-t border-border/50 flex justify-between text-sm">
                <span className="text-text-gray">Адрес: {order.address} | Тел: {order.phone}</span>
                <span className="font-bold text-primary">{order.total.toLocaleString("ru-RU")} ₽</span>
              </div>
              {order.comment && <p className="text-xs text-text-gray mt-1">Комментарий: {order.comment}</p>}

              {openChat === order.id && (
                <div className="mt-3 pt-3 border-t border-border">
                  <div className="max-h-48 overflow-y-auto space-y-2 mb-3">
                    {messages.length === 0 && <p className="text-xs text-text-gray italic">Нет сообщений</p>}
                    {messages.map((msg) => (
                      <div key={msg.id} className={`text-sm p-2 rounded-lg max-w-[80%] ${msg.senderRole === "admin" ? "bg-primary/10 text-primary ml-auto" : "bg-bg-white border border-border"}`}>
                        <p className="text-xs text-text-gray mb-0.5">{msg.senderRole === "admin" ? "Вы" : "Клиент"} — {new Date(msg.createdAt).toLocaleString("ru-RU")}</p>
                        <p>{msg.text}</p>
                      </div>
                    ))}
                  </div>
                  <div className="flex gap-2">
                    <input type="text" value={msgText} onChange={(e) => setMsgText(e.target.value)} placeholder="Написать клиенту..."
                      onKeyDown={(e) => { if (e.key === "Enter") sendMessage(); }}
                      className="flex-1 border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-primary" />
                    <button onClick={sendMessage} disabled={sending || !msgText.trim()}
                      className="bg-primary text-white px-4 py-2 rounded-lg text-sm hover:bg-primary-dark disabled:opacity-50">
                      {sending ? "..." : "Отправить"}
                    </button>
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function OperationsPanel({ orders, token, updateOrderStatus, composeOrderMail }: {
  orders: Order[];
  token: string;
  updateOrderStatus: (id: string, status: string) => void;
  composeOrderMail: ComposeOrderMail;
}) {
  const [view, setView] = useState<"leads" | "orders">("leads");

  return (
    <section className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-slate-800">Заявки и заказы</h2>
          <p className="mt-1 text-sm text-slate-500">Единое рабочее пространство для входящих обращений и подробной истории заказов.</p>
        </div>
        <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1 shadow-sm self-start">
          <button type="button" onClick={() => setView("leads")} className={`rounded-lg px-4 py-2 text-sm font-semibold transition-colors ${view === "leads" ? "bg-slate-800 text-white" : "text-slate-500 hover:text-slate-800"}`}>Все заявки</button>
          <button type="button" onClick={() => setView("orders")} className={`rounded-lg px-4 py-2 text-sm font-semibold transition-colors ${view === "orders" ? "bg-slate-800 text-white" : "text-slate-500 hover:text-slate-800"}`}>Заказы и сообщения <span className="ml-1 rounded-full bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600">{orders.length}</span></button>
        </div>
      </div>
      {view === "leads" ? <LeadsPanel token={token} composeOrderMail={composeOrderMail} /> : <OrdersPanel orders={orders} statusLabels={statusLabels} updateOrderStatus={updateOrderStatus} token={token} composeOrderMail={composeOrderMail} />}
    </section>
  );
}


const CRM_ROUTES: Record<Extract<TabType, `crm-${string}`>, string> = {
  "crm-dashboard": "/", "crm-inbox": "/inbox", "crm-clients": "/contacts",
  "crm-deals": "/deals", "crm-tasks": "/tasks",
};

function CrmWorkspace({ token, route }: { token: string; route: string }) {
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  const routeRef = useRef(route);
  const ssoInFlightRef = useRef(false);
  const [connectionError, setConnectionError] = useState("");

  useEffect(() => {
    routeRef.current = route;
    frameRef.current?.contentWindow?.postMessage({ type: "CLOUDSTUFF_CRM_NAVIGATE", path: route }, window.location.origin);
  }, [route]);

  useEffect(() => {
    let disposed = false;
    const onMessage = async (event: MessageEvent) => {
      if (event.origin !== window.location.origin || event.source !== frameRef.current?.contentWindow) return;
      if (event.data?.type !== "CLOUDSTUFF_CRM_READY" || ssoInFlightRef.current) return;
      ssoInFlightRef.current = true;
      try {
        const response = await fetch("/api/admin/crm-sso", {
          method: "POST", headers: { Authorization: `Bearer ${token}` }, cache: "no-store",
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || !data.assertion) throw new Error(data.error || "Не удалось подтвердить администратора CloudStuff");
        if (disposed) return;
        setConnectionError("");
        frameRef.current?.contentWindow?.postMessage({
          type: "CLOUDSTUFF_CRM_SSO", assertion: data.assertion, path: routeRef.current,
        }, window.location.origin);
      } catch (error) {
        if (!disposed) setConnectionError(error instanceof Error ? error.message : "Ошибка подключения CRM");
      } finally {
        ssoInFlightRef.current = false;
      }
    };
    window.addEventListener("message", onMessage);
    frameRef.current?.contentWindow?.postMessage({ type: "CLOUDSTUFF_PARENT_PING" }, window.location.origin);
    return () => { disposed = true; window.removeEventListener("message", onMessage); };
  }, [token]);

  const pingCrmFrame = () => {
    frameRef.current?.contentWindow?.postMessage({ type: "CLOUDSTUFF_PARENT_PING" }, window.location.origin);
  };

  return (
    <section className="space-y-3">
      {connectionError && <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{connectionError}</div>}
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-[0_8px_28px_rgba(38,59,71,.035)]">
        <iframe ref={frameRef} title="Рабочее пространство CloudStuff" src="/admin/workspace/" onLoad={pingCrmFrame}
          className="block w-full border-0" style={{ height: "calc(100vh - 190px)", minHeight: 680 }} referrerPolicy="same-origin" />
      </div>
    </section>
  );
}

export default function AdminPage() {
  const [token, setToken] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [loginError, setLoginError] = useState("");
  const [activeTab, setActiveTab] = useState<TabType>("analytics");
  const [mailDraft, setMailDraft] = useState<MailDraft | null>(null);

  const composeOrderMail: ComposeOrderMail = ({ id, email, name }) => {
    const number = id.slice(0, 8).toUpperCase();
    const greeting = name.trim() ? `Здравствуйте, ${name.trim()}!` : "Здравствуйте!";
    setMailDraft({
      to: email.trim(),
      subject: `Заказ №${number} — CloudStuff`,
      message: `${greeting}\n\nПишем по поводу вашего заказа №${number}.\n\n`,
    });
    setActiveTab("mail");
  };

  const [categories, setCategories] = useState<Category[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [slides, setSlides] = useState<SliderImage[]>([]);
  const [slideBusy, setSlideBusy] = useState(false);
  const [slideError, setSlideError] = useState("");
  const [slideNotice, setSlideNotice] = useState("");
  const [news, setNews] = useState<NewsItem[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);

  const [catName, setCatName] = useState("");
  const [catIcon, setCatIcon] = useState("");
  const [catOrder, setCatOrder] = useState(0);
  const [catParentId, setCatParentId] = useState("");
  const [catMetaTitle, setCatMetaTitle] = useState("");
  const [uploadingCatIcon, setUploadingCatIcon] = useState(false);
  const [catMetaDesc, setCatMetaDesc] = useState("");
  const [catSeoText, setCatSeoText] = useState("");
  const [editingCat, setEditingCat] = useState<Category | null>(null);
  const [sitePages, setSitePages] = useState<Record<string, SitePage>>({});
  const [editingPage, setEditingPage] = useState<string | null>(null);
  const [pageForm, setPageForm] = useState({ title: "", content: "" });
  const [pageSaveMsg, setPageSaveMsg] = useState("");

  const [prodForm, setProdForm] = useState({
    name: "", description: "", price: "0", oldPrice: "", image: "", image2: "", image3: "", image4: "",
    inStock: "0", packSize: "", expirationDate: "", brand: "", color: "", productType: "", categoryId: "", isFeatured: false, tags: "",
  });
  const [showMetaTags, setShowMetaTags] = useState(false);
  const [editingProd, setEditingProd] = useState<Product | null>(null);
  const [selectedProducts, setSelectedProducts] = useState<Set<string>>(new Set());
  const [filterCategory, setFilterCategory] = useState("");
  const [hideOutOfStock, setHideOutOfStock] = useState(false);
  const [productSearch, setProductSearch] = useState("");
  const [featuredSearch, setFeaturedSearch] = useState("");
  const [featuredUpdating, setFeaturedUpdating] = useState(false);
  const [featuredError, setFeaturedError] = useState("");
  const [prodPage, setProdPage] = useState(1);
  const PROD_PER_PAGE = 10;
  const [bulkCategoryId, setBulkCategoryId] = useState("");
  const [uploadingImage, setUploadingImage] = useState<string | null>(null);
  const [autoCatLoading, setAutoCatLoading] = useState(false);
  const [bulkAutoCatLoading, setBulkAutoCatLoading] = useState(false);
  const [autoCatResult, setAutoCatResult] = useState("");
  const [adminSettings, setAdminSettings] = useState({ newUsername: "", currentPassword: "", newPassword: "" });
  const [adminSettingsMsg, setAdminSettingsMsg] = useState("");

  const [slideForm, setSlideForm] = useState({
    title: "", subtitle: "", imageUrl: "", link: "", order: "0", active: true,
  });
  const [editingSlide, setEditingSlide] = useState<SliderImage | null>(null);

  const [newsForm, setNewsForm] = useState({ title: "", excerpt: "", content: "", image: "", type: "article", published: false });
  const [editingNews, setEditingNews] = useState<NewsItem | null>(null);

  const [importStatus, setImportStatus] = useState("");
  const [importPreview, setImportPreview] = useState<ImportRow[]>([]);
  const [importSelected, setImportSelected] = useState<Set<number>>(new Set());
  const [importLoading, setImportLoading] = useState(false);
  const [importHeaders, setImportHeaders] = useState<string[]>([]);
  const [importColumnMap, setImportColumnMap] = useState<Record<string, string>>({});
  const [importSample, setImportSample] = useState<Record<string, string>[]>([]);
  const [importRawRows, setImportRawRows] = useState<Record<string, string>[]>([]);
  const [importStep, setImportStep] = useState<"idle" | "mapping" | "preview">("idle");

  const hdrs = useCallback(() => ({
    "Content-Type": "application/json",
    Authorization: `Bearer ${token}`,
  }), [token]);

  const fetchData = useCallback(async () => {
    if (!token) return;
    const [catRes, prodRes, slideRes, newsRes, ordersRes, pagesRes] = await Promise.all([
      fetch("/api/admin/categories", { headers: hdrs() }),
      fetch("/api/admin/products", { headers: hdrs() }),
      fetch("/api/admin/slider", { headers: hdrs(), cache: "no-store" }),
      fetch("/api/admin/news", { headers: hdrs() }),
      fetch("/api/admin/orders", { headers: hdrs() }),
      fetch("/api/admin/pages", { headers: hdrs() }),
    ]);
    if (catRes.ok) setCategories(await catRes.json());
    if (prodRes.ok) setProducts(await prodRes.json());
    if (slideRes.ok) setSlides(await slideRes.json());
    else setSlideError("Не удалось загрузить сохранённые слайды.");
    if (newsRes.ok) setNews(await newsRes.json());
    if (ordersRes.ok) setOrders(await ordersRes.json());
    if (pagesRes.ok) {
      const pages: SitePage[] = await pagesRes.json();
      const map: Record<string, SitePage> = {};
      for (const p of pages) map[p.slug] = p;
      setSitePages(map);
    }
  }, [token, hdrs]);

  useEffect(() => {
    const saved = localStorage.getItem("admin_token");
    if (saved) startTransition(() => setToken(saved));
  }, []);

  useEffect(() => {
    startTransition(() => { fetchData(); });
  }, [fetchData]);

  const login = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError("");
    const res = await fetch("/api/admin/auth", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    });
    const data = await res.json();
    if (res.ok) {
      setToken(data.token);
      localStorage.setItem("admin_token", data.token);
    } else {
      setLoginError(data.error);
    }
  };

  const logout = () => {
    setToken("");
    localStorage.removeItem("admin_token");
    localStorage.removeItem("rucrm.token");
  };

  // Category CRUD
  const uploadCatIcon = async (file: File) => {
    setUploadingCatIcon(true);
    const fd = new FormData();
    fd.append("file", file);
    const res = await fetch("/api/admin/upload", { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: fd });
    if (res.ok) { const { url } = await res.json(); setCatIcon(url); }
    setUploadingCatIcon(false);
  };

  const saveCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    const method = editingCat ? "PUT" : "POST";
    const seoFields = { metaTitle: catMetaTitle, metaDescription: catMetaDesc, seoText: catSeoText };
    const body = editingCat
      ? { id: editingCat.id, name: catName, icon: catIcon, order: catOrder, parentId: catParentId || null, ...seoFields }
      : { name: catName, icon: catIcon, order: catOrder, parentId: catParentId || null, ...seoFields };
    await fetch("/api/admin/categories", { method, headers: hdrs(), body: JSON.stringify(body) });
    setCatName(""); setCatIcon(""); setCatOrder(0); setCatParentId(""); setCatMetaTitle(""); setCatMetaDesc(""); setCatSeoText(""); setEditingCat(null);
    fetchData();
  };

  // Site pages
  const saveSitePage = async (slug: string) => {
    setPageSaveMsg("");
    const res = await fetch("/api/admin/pages", {
      method: "PUT",
      headers: hdrs(),
      body: JSON.stringify({ slug, ...pageForm }),
    });
    if (res.ok) {
      const page = await res.json();
      setSitePages((prev) => ({ ...prev, [slug]: page }));
      setPageSaveMsg("Сохранено");
      setTimeout(() => setPageSaveMsg(""), 3000);
    }
  };

  const deleteCategory = async (id: string) => {
    if (!confirm("Удалить категорию? Все товары в ней также будут удалены.")) return;
    await fetch("/api/admin/categories", { method: "DELETE", headers: hdrs(), body: JSON.stringify({ id }) });
    fetchData();
  };

  // Product CRUD
  const saveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    const method = editingProd ? "PUT" : "POST";
    const body = editingProd ? { id: editingProd.id, ...prodForm } : prodForm;
    await fetch("/api/admin/products", { method, headers: hdrs(), body: JSON.stringify(body) });
    setProdForm({ name: "", description: "", price: "0", oldPrice: "", image: "", image2: "", image3: "", image4: "", inStock: "0", packSize: "", expirationDate: "", brand: "", color: "", productType: "", categoryId: "", isFeatured: false, tags: "" });
    setEditingProd(null); setShowMetaTags(false); fetchData();
  };

  const deleteProduct = async (id: string) => {
    if (!confirm("Удалить товар?")) return;
    await fetch("/api/admin/products", { method: "DELETE", headers: hdrs(), body: JSON.stringify({ id }) });
    setSelectedProducts((prev) => { const next = new Set(prev); next.delete(id); return next; });
    fetchData();
  };

  const toggleProductSelection = (id: string) => {
    setSelectedProducts((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleAllProducts = () => {
    const visible = paginatedProducts;
    const allSelected = visible.every((p) => selectedProducts.has(p.id));
    if (allSelected && visible.length > 0) {
      const next = new Set(selectedProducts);
      visible.forEach((p) => next.delete(p.id));
      setSelectedProducts(next);
    } else {
      const next = new Set(selectedProducts);
      visible.forEach((p) => next.add(p.id));
      setSelectedProducts(next);
    }
  };

  const bulkDeleteProducts = async () => {
    if (selectedProducts.size === 0) return;
    if (!confirm(`Удалить ${selectedProducts.size} товар(ов)?`)) return;
    await fetch("/api/admin/products", {
      method: "DELETE",
      headers: hdrs(),
      body: JSON.stringify({ ids: Array.from(selectedProducts) }),
    });
    setSelectedProducts(new Set());
    fetchData();
  };

  const bulkAssignCategory = async () => {
    if (selectedProducts.size === 0 || !bulkCategoryId) return;
    await fetch("/api/admin/products", {
      method: "PUT",
      headers: hdrs(),
      body: JSON.stringify({ ids: Array.from(selectedProducts), categoryId: bulkCategoryId }),
    });
    setSelectedProducts(new Set());
    setBulkCategoryId("");
    fetchData();
  };

  const exportProducts = async () => {
    if (selectedProducts.size === 0) return;
    const res = await fetch("/api/admin/export", {
      method: "POST",
      headers: hdrs(),
      body: JSON.stringify({ ids: Array.from(selectedProducts) }),
    });
    if (!res.ok) return;
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `products_export_${new Date().toISOString().slice(0, 10)}.xlsx`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const exportNoTags = async () => {
    const res = await fetch("/api/admin/export", {
      method: "POST",
      headers: hdrs(),
      body: JSON.stringify({ filter: "no-tags" }),
    });
    if (!res.ok) {
      const data = await res.json();
      alert(data.error || "Ошибка экспорта");
      return;
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `products_no_tags_${new Date().toISOString().slice(0, 10)}.xlsx`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const bulkSetStock = async (stock: number) => {
    if (!confirm(`Установить остаток ${stock.toLocaleString()} на ВСЕ товары (${products.length} шт)?`)) return;
    const res = await fetch("/api/admin/products", {
      method: "PUT",
      headers: hdrs(),
      body: JSON.stringify({ bulkStock: stock }),
    });
    if (res.ok) {
      const data = await res.json();
      alert(`Обновлено ${data.updated} товаров`);
      fetchData();
    }
  };

  const autoCategorizeSingle = async () => {
    if (!prodForm.name.trim()) return;
    setAutoCatLoading(true);
    setAutoCatResult("");
    try {
      const res = await fetch("/api/admin/auto-categorize", {
        method: "POST",
        headers: hdrs(),
        body: JSON.stringify({ name: prodForm.name, tags: prodForm.tags }),
      });
      if (res.ok) {
        const data = await res.json();
        const updates: Partial<typeof prodForm> = {};
        if (data.suggestedCategoryId) updates.categoryId = data.suggestedCategoryId;
        if (data.suggestedBrand) updates.brand = data.suggestedBrand;
        if (Object.keys(updates).length > 0) {
          setProdForm((prev) => ({ ...prev, ...updates }));
          const parts = [];
          if (data.suggestedCategory) parts.push(data.suggestedCategory);
          if (data.suggestedBrand) parts.push(data.suggestedBrand);
          setAutoCatResult(parts.join(" / "));
        } else {
          setAutoCatResult("Не удалось определить");
        }
      }
    } catch { setAutoCatResult("Ошибка"); }
    setAutoCatLoading(false);
    setTimeout(() => setAutoCatResult(""), 4000);
  };

  const bulkAutoCategorize = async () => {
    const ids = selectedProducts.size > 0 ? Array.from(selectedProducts) : undefined;
    const count = ids ? ids.length : products.length;
    if (!confirm(`Автокатегоризация ${count} товар(ов)? Категория и бренд будут определены автоматически по названию. Недостающие категории будут созданы.`)) return;
    setBulkAutoCatLoading(true);
    try {
      const res = await fetch("/api/admin/auto-categorize", {
        method: "PUT",
        headers: hdrs(),
        body: JSON.stringify({ ids, createMissingCategories: true }),
      });
      if (res.ok) {
        const data = await res.json();
        alert(`Обработано: ${data.total}\nОбновлено: ${data.updated}\nПропущено: ${data.skipped}\nСоздано категорий: ${data.categoriesCreated}`);
        fetchData();
      }
    } catch { alert("Ошибка автокатегоризации"); }
    setBulkAutoCatLoading(false);
  };

  const uploadImage = async (file: File, field: string) => {
    setUploadingImage(field);
    const formData = new FormData();
    formData.append("file", file);
    const res = await fetch("/api/admin/upload", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: formData,
    });
    if (res.ok) {
      const data = await res.json();
      setProdForm((prev) => ({ ...prev, [field]: data.url }));
    }
    setUploadingImage(null);
  };

  const updateAdminSettings = async () => {
    setAdminSettingsMsg("");
    const res = await fetch("/api/admin/auth", {
      method: "PUT",
      headers: hdrs(),
      body: JSON.stringify(adminSettings),
    });
    const data = await res.json();
    if (res.ok) {
      if (data.token) {
        setToken(data.token);
        localStorage.setItem("admin_token", data.token);
      }
      setAdminSettings({ newUsername: "", currentPassword: "", newPassword: "" });
      setAdminSettingsMsg("Данные обновлены");
      setTimeout(() => setAdminSettingsMsg(""), 3000);
    } else {
      setAdminSettingsMsg(data.error || "Ошибка");
    }
  };

  const filteredProducts = products.filter((p) => {
    if (filterCategory && p.categoryId !== filterCategory) return false;
    if (hideOutOfStock && p.inStock <= 0) return false;
    if (productSearch && !p.name.toLowerCase().includes(productSearch.toLowerCase()) && !p.brand.toLowerCase().includes(productSearch.toLowerCase())) return false;
    return true;
  });
  const prodTotalPages = Math.ceil(filteredProducts.length / PROD_PER_PAGE);
  const paginatedProducts = filteredProducts.slice((prodPage - 1) * PROD_PER_PAGE, prodPage * PROD_PER_PAGE);

  // Slider CRUD
  const saveSlide = async (e: React.FormEvent) => {
    e.preventDefault();
    if (slideBusy || uploadingImage === "slider") return;
    setSlideError("");
    setSlideNotice("");
    if (!slideForm.imageUrl.trim()) {
      setSlideError("Загрузите изображение или укажите его адрес.");
      return;
    }
    const method = editingSlide ? "PUT" : "POST";
    const newOrder = editingSlide ? editingSlide.order : (slides.length > 0 ? Math.max(...slides.map((s) => s.order)) + 1 : 0);
    const body = editingSlide
      ? { id: editingSlide.id, ...slideForm, order: editingSlide.order }
      : { ...slideForm, order: newOrder };
    setSlideBusy(true);
    try {
      const response = await fetch("/api/admin/slider", { method, headers: hdrs(), body: JSON.stringify(body) });
      if (!response.ok) {
        const result = await response.json().catch(() => null);
        setSlideError(result?.error || "Не удалось сохранить слайд.");
        return;
      }
      const saved: SliderImage = await response.json();
      setSlides((previous) => previous.some((slide) => slide.id === saved.id)
        ? previous.map((slide) => slide.id === saved.id ? saved : slide)
        : [...previous, saved]);
      setSlideForm({ title: "", subtitle: "", imageUrl: "", link: "", order: "0", active: true });
      setEditingSlide(null);
      setSlideNotice(saved.active ? "Слайд сохранён и опубликован на главной." : "Слайд сохранён как скрытый.");
    } catch {
      setSlideError("Не удалось подтвердить сохранение. Проверьте список слайдов перед повтором.");
    } finally {
      setSlideBusy(false);
    }
  };

  const deleteSlide = async (id: string) => {
    if (!confirm("Удалить слайд?")) return;
    await fetch("/api/admin/slider", { method: "DELETE", headers: hdrs(), body: JSON.stringify({ id }) });
    fetchData();
  };

  const moveSlide = async (index: number, direction: "up" | "down") => {
    const sorted = [...slides].sort((a, b) => a.order - b.order);
    const targetIndex = direction === "up" ? index - 1 : index + 1;
    if (targetIndex < 0 || targetIndex >= sorted.length) return;
    const ids = sorted.map((s) => s.id);
    [ids[index], ids[targetIndex]] = [ids[targetIndex], ids[index]];
    const res = await fetch("/api/admin/slider", { method: "PATCH", headers: hdrs(), body: JSON.stringify({ orderedIds: ids }) });
    if (res.ok) setSlides(await res.json());
  };

  // Target fields for column mapping
  const targetFields: { value: string; label: string }[] = [
    { value: "", label: "— Пропустить —" },
    { value: "name", label: "Название" },
    { value: "category", label: "Категория" },
    { value: "brand", label: "Бренд" },
    { value: "country", label: "Страна" },
    { value: "price", label: "Цена" },
    { value: "weight", label: "Вес (кг)" },
    { value: "inStock", label: "Кол-во" },
    { value: "barcode", label: "Штрихкод" },
    { value: "code", label: "Код/Артикул" },
    { value: "image", label: "Изображение" },
    { value: "volume", label: "Объём" },
    { value: "packSize", label: "Кол-во в упаковке" },
    { value: "expirationDate", label: "Годен до" },
    { value: "description", label: "Описание" },
    { value: "oldPrice", label: "Старая цена" },
    { value: "color", label: "Цвет" },
    { value: "productType", label: "Тип/Вид" },
    { value: "tags", label: "Теги" },
  ];

  // Import — step 1: upload file to server for fast parsing
  const handleImportUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportLoading(true);
    setImportStatus("Обработка файла...");
    setImportPreview([]);
    setImportStep("idle");

    try {
      const formData = new FormData();
      formData.append("file", file);
      const res = await fetch("/api/admin/import", {
        method: "PUT",
        headers: { Authorization: `Bearer ${token}` },
        body: formData,
      });
      const text = await res.text();
      let data;
      try {
        data = JSON.parse(text);
      } catch {
        setImportStatus("Ошибка: файл слишком большой или сервер не ответил. Попробуйте файл поменьше.");
        setImportLoading(false);
        e.target.value = "";
        return;
      }
      if (!res.ok || !data.headers) {
        setImportStatus(`Ошибка: ${data.error || "Не удалось обработать файл"}`);
        setImportLoading(false);
        e.target.value = "";
        return;
      }

      setImportHeaders(data.headers);
      setImportColumnMap(data.autoMap || {});
      setImportSample(data.sample || []);
      setImportRawRows(data.rows || []);
      setImportStep("mapping");
      setImportStatus(`Найдено ${data.totalRows} товаров`);
    } catch (err) {
      setImportStatus(`Ошибка: ${err instanceof Error ? err.message : "неизвестная ошибка"}`);
    }
    setImportLoading(false);
    e.target.value = "";
  };

  // Import — step 2: apply mapping client-side (no server call)
  const handleImportPreview = () => {
    const preview: ImportRow[] = importRawRows.map((row, i) => {
      const mapped: Record<string, string> = {};
      for (const [sourceCol, targetField] of Object.entries(importColumnMap)) {
        if (targetField && row[sourceCol] !== undefined) {
          mapped[targetField] = row[sourceCol];
        }
      }
      return {
        index: i,
        name: mapped.name || "",
        price: mapped.price ? Number(mapped.price) : 0,
        brand: mapped.brand || "",
        category: mapped.category || "",
        inStock: mapped.inStock ? Number(mapped.inStock) : 0,
        country: mapped.country || "",
        weight: mapped.weight ? Number(mapped.weight) : null,
      };
    });
    setImportPreview(preview);
    const all = new Set<number>(preview.map((r) => r.index));
    setImportSelected(all);
    setImportStep("preview");
  };

  // Import — step 3: send mapped data as JSON (no file re-upload)
  const handleImportSelected = async () => {
    if (importSelected.size === 0) return;
    setImportLoading(true);
    setImportStatus("Импорт...");

    // Apply mapping to selected raw rows and send as JSON
    const products = importRawRows
      .filter((_, i) => importSelected.has(i))
      .map((row) => {
        const mapped: Record<string, string> = {};
        for (const [sourceCol, targetField] of Object.entries(importColumnMap)) {
          if (targetField && row[sourceCol] !== undefined) {
            mapped[targetField] = row[sourceCol];
          }
        }
        return mapped;
      });

    const res = await fetch("/api/admin/import", {
      method: "POST",
      headers: { ...hdrs() },
      body: JSON.stringify({ products }),
    });
    const text = await res.text();
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      setImportStatus("Ошибка: слишком много товаров для одной загрузки. Разбейте файл на части.");
      setImportLoading(false);
      return;
    }
    setImportLoading(false);
    if (res.ok) {
      setImportStatus(`Новых: ${data.imported}, обновлено: ${data.updated || 0} из ${data.total}`);
      resetImport();
      fetchData();
    } else {
      setImportStatus(`Ошибка: ${data.error}`);
    }
    setTimeout(() => setImportStatus(""), 5000);
  };

  const resetImport = () => {
    setImportPreview([]);
    setImportSelected(new Set());
    setImportHeaders([]);
    setImportColumnMap({});
    setImportSample([]);
    setImportRawRows([]);
    setImportStep("idle");
    setImportStatus("");
  };

  const toggleImportRow = (index: number) => {
    setImportSelected((prev) => {
      const next = new Set(prev);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
  };

  const toggleImportAll = () => {
    if (importSelected.size === importPreview.length) {
      setImportSelected(new Set());
    } else {
      setImportSelected(new Set(importPreview.map((r) => r.index)));
    }
  };

  const searchProduct = (name: string) => {
    window.open(`https://www.google.com/search?q=${encodeURIComponent(name + " товар описание фото")}&tbm=isch`, "_blank");
  };

  // News CRUD
  const saveNews = async (e: React.FormEvent) => {
    e.preventDefault();
    const method = editingNews ? "PUT" : "POST";
    const body = editingNews ? { id: editingNews.id, ...newsForm } : newsForm;
    await fetch("/api/admin/news", { method, headers: hdrs(), body: JSON.stringify(body) });
    setNewsForm({ title: "", excerpt: "", content: "", image: "", type: "article", published: false });
    setEditingNews(null); fetchData();
  };

  const deleteNews = async (id: string) => {
    if (!confirm("Удалить новость?")) return;
    await fetch("/api/admin/news", { method: "DELETE", headers: hdrs(), body: JSON.stringify({ id }) });
    fetchData();
  };

  // Order status update
  const updateOrderStatus = async (id: string, status: string) => {
    await fetch("/api/admin/orders", { method: "PUT", headers: hdrs(), body: JSON.stringify({ id, status }) });
    fetchData();
  };

  if (!token) {
    return (
      <div className="cs-admin-login min-h-screen flex items-center justify-center px-4">
        <div className="cs-admin-login-card bg-bg-white rounded-xl shadow-lg p-8 w-full max-w-md">
          <div className="text-center mb-6">
            <div className="w-14 h-14 bg-primary rounded-2xl flex items-center justify-center mx-auto mb-3 shadow-lg shadow-sky-900/10">
              <span className="text-white font-extrabold text-lg tracking-tight">CS</span>
            </div>
            <h1 className="text-xl font-bold text-text-dark">Админ-панель CloudStuff</h1>
            <p className="text-sm text-text-gray mt-1">Введите данные для входа</p>
          </div>
          <form onSubmit={login} className="space-y-4">
            <input type="text" placeholder="Логин" value={username} onChange={(e) => setUsername(e.target.value)}
              className="w-full border border-border rounded-lg px-4 py-3 focus:outline-none focus:border-primary" />
            <input type="password" placeholder="Пароль" value={password} onChange={(e) => setPassword(e.target.value)}
              className="w-full border border-border rounded-lg px-4 py-3 focus:outline-none focus:border-primary" />
            {loginError && <p className="text-danger text-sm">{loginError}</p>}
            <button type="submit" className="w-full bg-primary hover:bg-primary-dark text-white font-medium py-3 rounded-lg transition-colors">Войти</button>
          </form>
          <div className="mt-4 text-center">
            <Link href="/" className="text-sm text-primary hover:underline">← На главную</Link>
          </div>
        </div>
      </div>
    );
  }

  const featuredProducts = products.filter((product) => product.isFeatured);
  const featuredQuery = featuredSearch.trim().toLocaleLowerCase("ru-RU");
  const featuredCandidates = activeTab === "popular" ? products.filter((product) =>
    !product.isFeatured && [product.name, product.brand, product.category?.name].some((value) =>
      value?.toLocaleLowerCase("ru-RU").includes(featuredQuery),
    ),
  ).slice(0, 40) : [];

  async function updateFeatured(id: string, isFeatured: boolean) {
    setFeaturedUpdating(true);
    setFeaturedError("");
    try {
      const response = await fetch("/api/admin/products", {
        method: "PATCH",
        headers: hdrs(),
        body: JSON.stringify({ id, isFeatured }),
      });
      if (!response.ok) {
        const data = await response.json();
        throw new Error(data.error || "Не удалось изменить подборку.");
      }
      setProducts((current) => current.map((product) => product.id === id ? { ...product, isFeatured } : product));
    } catch (error) {
      setFeaturedError(error instanceof Error ? error.message : "Не удалось изменить подборку.");
    } finally {
      setFeaturedUpdating(false);
    }
  }

  const topCategories = categories.filter((c) => !c.parentId);
  const navGroups: { title: string; items: { id: TabType; label: string; hint: string; icon: string }[] }[] = [
    { title: "РАБОЧИЙ СТОЛ", items: [{ id: "analytics", label: "Обзор", hint: "Состояние магазина и продаж", icon: "⌂" }] },
    { title: "CRM", items: [
      { id: "crm-dashboard", label: "Рабочее пространство", hint: "Общий обзор CRM", icon: "◇" },
      { id: "crm-inbox", label: "Диалоги", hint: "Входящие обращения и каналы", icon: "▤" },
      { id: "crm-clients", label: "Клиенты", hint: "Контакты и история", icon: "♙" },
      { id: "crm-deals", label: "Сделки", hint: "Воронки и этапы", icon: "⊞" },
      { id: "crm-tasks", label: "Задачи", hint: "Поручения и напоминания", icon: "✓" },
    ] },
    { title: "ПРОДАЖИ", items: [
      { id: "leads", label: "Заявки и заказы", hint: "Заказы магазина и контроль доставки", icon: "↗" },
      { id: "mail", label: "Почта", hint: "Письма клиентам", icon: "✉" },
    ] },
    { title: "КАТАЛОГ", items: [
      { id: "products", label: "Товары", hint: "Карточки и остатки", icon: "▦" },
      { id: "categories", label: "Категории", hint: "Структура каталога", icon: "▤" },
      { id: "popular", label: "Главные товары", hint: "Подборка для главной страницы", icon: "✧" },
    ] },
    { title: "ВИТРИНА", items: [
      { id: "slider", label: "Главная страница", hint: "Слайды и порядок показа", icon: "▣" },
      { id: "news", label: "Публикации", hint: "Новости и материалы", icon: "◷" },
      { id: "site-editor", label: "Страницы", hint: "Тексты и информация", icon: "¶" },
    ] },
    { title: "СИСТЕМА", items: [{ id: "settings", label: "Настройки", hint: "Доступ и параметры", icon: "⚙" }] },
  ];
  const activeNavItem = navGroups.flatMap((group) => group.items).find((item) => item.id === activeTab);

  return (
    <div className="cs-admin-shell min-h-screen bg-[#F4F7F9] text-slate-800">
      <header className="sticky top-0 z-30 border-b border-slate-200/80 bg-white/95 backdrop-blur">
        <div className="mx-auto flex h-[68px] max-w-[1680px] items-center justify-between gap-4 px-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[#6F97AA] text-sm font-extrabold tracking-tight text-white shadow-sm">CS</div>
            <div className="min-w-0"><p className="truncate text-[15px] font-extrabold tracking-tight text-slate-800">CloudStuff</p><p className="text-[10px] font-medium uppercase tracking-[.14em] text-slate-400">Панель управления</p></div>
          </div>
          <div className="flex items-center gap-2 sm:gap-3">
            <Link href="/" className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-600 transition hover:border-[#9bb8c7] hover:text-[#527e92]">Открыть сайт ↗</Link>
            <button onClick={logout} className="rounded-lg px-3 py-2 text-xs font-semibold text-rose-600 transition hover:bg-rose-50">Выйти</button>
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-[1680px] px-4 py-5 sm:px-6 lg:py-7">
        <div className="grid items-start gap-5 lg:grid-cols-[250px_minmax(0,1fr)] xl:gap-7">
          <aside className="rounded-2xl border border-slate-200 bg-white p-3 shadow-[0_8px_28px_rgba(38,59,71,.035)] lg:sticky lg:top-[88px]">
            <div className="mb-3 hidden px-3 pt-2 lg:block"><p className="text-[10px] font-bold uppercase tracking-[.16em] text-slate-400">Навигация</p></div>
            <nav className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-1 lg:gap-4" aria-label="Разделы панели управления">
              {navGroups.map((group) => (
                <div key={group.title} className="min-w-0">
                  <p className="mb-1.5 px-3 pt-1 text-[9px] font-extrabold tracking-[.15em] text-slate-400">{group.title}</p>
                  <div className="space-y-1">
                    {group.items.map((item) => (
                      <button key={item.id} type="button" onClick={() => {
                        if (item.id === "mail" && activeTab !== "mail") setMailDraft(null);
                        setActiveTab(item.id);
                      }} aria-current={activeTab === item.id ? "page" : undefined}
                        className={`group flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition ${activeTab === item.id ? "bg-[#edf4f7] text-[#426f84] ring-1 ring-inset ring-[#dce9ef]" : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"}`}>
                        <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg text-base ${activeTab === item.id ? "bg-white text-[#638da1] shadow-sm" : "bg-slate-100 text-slate-500 group-hover:bg-white"}`} aria-hidden="true">{item.icon}</span>
                        <span className="min-w-0 flex-1"><span className="block truncate text-[12px] font-bold">{item.label}</span><span className={`mt-0.5 hidden truncate text-[9px] sm:block ${activeTab === item.id ? "text-[#7896a5]" : "text-slate-400"}`}>{item.hint}</span></span>
                        {activeTab === item.id && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#6f97aa]" />}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </nav>
            <div className="mt-4 hidden rounded-xl bg-[#f5f8fa] p-3 lg:block">
              <p className="text-[10px] font-bold text-slate-600">Единое рабочее пространство</p>
              <p className="mt-1 text-[9px] leading-relaxed text-slate-400">Клиенты, диалоги, сделки и задачи доступны прямо в панели CloudStuff.</p>
            </div>
          </aside>

          <main className="min-w-0 space-y-5">
            <div className="flex flex-col gap-2 border-b border-slate-200/80 pb-4 sm:flex-row sm:items-end sm:justify-between">
              <div><p className="text-[10px] font-bold uppercase tracking-[.16em] text-[#7898a8]">CLOUDSTUFF / ADMIN</p><h1 className="mt-1 text-2xl font-extrabold tracking-tight text-slate-800">{activeNavItem?.label || "Панель управления"}</h1><p className="mt-1 text-xs text-slate-500">{activeNavItem?.hint || "Управление магазином"}</p></div>
              <span className="text-[10px] text-slate-400">Единая платформа CloudStuff</span>
            </div>
            <div className="min-w-0 space-y-5">
              {/* Overview */}
              {activeTab === "analytics" && (
                <>
                  <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
                    {[
                      { label: "Товаров в каталоге", value: products.length.toLocaleString("ru-RU"), note: "Все записи каталога", mark: "▦" },
                      { label: "Категорий", value: categories.length.toLocaleString("ru-RU"), note: "Разделы и подкатегории", mark: "▤" },
                      { label: "Заказов", value: orders.length.toLocaleString("ru-RU"), note: "История магазина", mark: "↗" },
                      { label: "Активных баннеров", value: slides.filter((slide) => slide.active).length.toLocaleString("ru-RU"), note: "На главной странице", mark: "▣" },
                    ].map((metric) => (
                      <div key={metric.label} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-[0_5px_18px_rgba(38,59,71,.035)] sm:p-5">
                        <div className="flex items-center justify-between gap-2"><span className="text-[11px] font-semibold text-slate-500">{metric.label}</span><span className="grid h-8 w-8 place-items-center rounded-lg bg-[#edf4f7] text-sm text-[#638da1]">{metric.mark}</span></div>
                        <p className="mt-3 text-2xl font-extrabold tracking-tight text-slate-800">{metric.value}</p>
                        <p className="mt-1 text-[9px] text-slate-400">{metric.note}</p>
                      </div>
                    ))}
                  </div>
                  <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-[0_5px_18px_rgba(38,59,71,.035)] sm:p-5">
                    <div className="mb-3 flex items-center justify-between"><div><h2 className="text-sm font-bold text-slate-700">Быстрые действия</h2><p className="mt-1 text-[10px] text-slate-400">Переход к часто используемым разделам</p></div></div>
                    <div className="flex flex-wrap gap-2">
                      <button onClick={() => setActiveTab("products")} className="rounded-lg bg-[#edf4f7] px-3 py-2 text-[10px] font-bold text-[#557f93] hover:bg-[#e2edf2]">+ Добавить / изменить товар</button>
                      <button onClick={() => setActiveTab("categories")} className="rounded-lg bg-slate-100 px-3 py-2 text-[10px] font-bold text-slate-600 hover:bg-slate-200">Структура категорий</button>
                      <button onClick={() => setActiveTab("leads")} className="rounded-lg bg-slate-100 px-3 py-2 text-[10px] font-bold text-slate-600 hover:bg-slate-200">Проверить заявки</button>
                    </div>
                  </div>
                  <AnalyticsPanel token={token} />
                </>
              )}

              {/* CRM-разделы встроены в общую навигацию и используют SSO администратора CloudStuff. */}
              {activeTab.startsWith("crm-") && <CrmWorkspace token={token} route={CRM_ROUTES[activeTab as Extract<TabType, `crm-${string}`>]} />}

              {/* Единое рабочее пространство продаж */}
              {activeTab === "leads" && <OperationsPanel orders={orders} token={token} updateOrderStatus={updateOrderStatus} composeOrderMail={composeOrderMail} />}
              {activeTab === "mail" && <AdminMailPanel token={token} draft={mailDraft} />}

        {/* Categories */}
        {activeTab === "categories" && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="bg-bg-white rounded-xl border border-border p-5">
              <h2 className="font-bold text-text-dark mb-4">{editingCat ? "Редактировать" : "Добавить"} категорию</h2>
              <form onSubmit={saveCategory} className="space-y-3">
                <input type="text" placeholder="Название" value={catName} onChange={(e) => setCatName(e.target.value)} required
                  className="w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-primary" />
                <div>
                  <label className="text-xs text-text-gray mb-1 block">Изображение категории (256x256)</label>
                  <div className="flex gap-2 items-center">
                    <input type="text" placeholder="URL или эмодзи (напр. 📦)" value={catIcon} onChange={(e) => setCatIcon(e.target.value)}
                      className="flex-1 border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-primary" />
                    <label className="px-3 py-2 bg-bg-light border border-border rounded-lg text-sm cursor-pointer hover:bg-primary/5">
                      {uploadingCatIcon ? "..." : "Файл"}
                      <input type="file" accept="image/*" className="hidden" onChange={(e) => { if (e.target.files?.[0]) uploadCatIcon(e.target.files[0]); }} />
                    </label>
                  </div>
                  {catIcon && catIcon.startsWith("/") && (
                    <img src={catIcon} alt="Превью" className="mt-2 w-16 h-16 object-cover rounded-lg border border-border" />
                  )}
                </div>
                <select value={catParentId} onChange={(e) => setCatParentId(e.target.value)}
                  className="w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-primary">
                  <option value="">Корневая категория</option>
                  {topCategories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
                <input type="number" placeholder="Порядок" value={catOrder} onChange={(e) => setCatOrder(Number(e.target.value))}
                  className="w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-primary" />
                <div className="border-t border-border pt-3 mt-3">
                  <p className="text-xs text-text-gray mb-2 font-medium">SEO настройки</p>
                  <input type="text" placeholder="Meta Title (для поисковиков)" value={catMetaTitle} onChange={(e) => setCatMetaTitle(e.target.value)}
                    className="w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-primary mb-2" />
                  <input type="text" placeholder="Meta Description" value={catMetaDesc} onChange={(e) => setCatMetaDesc(e.target.value)}
                    className="w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-primary mb-2" />
                  <textarea placeholder="SEO-текст (описание категории)" value={catSeoText} onChange={(e) => setCatSeoText(e.target.value)}
                    className="w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-primary" rows={3} />
                </div>
                <div className="flex gap-2">
                  <button type="submit" className="flex-1 bg-primary hover:bg-primary-dark text-white text-sm py-2 rounded-lg">{editingCat ? "Сохранить" : "Добавить"}</button>
                  {editingCat && <button type="button" onClick={() => { setEditingCat(null); setCatName(""); setCatIcon(""); setCatOrder(0); setCatParentId(""); setCatMetaTitle(""); setCatMetaDesc(""); setCatSeoText(""); }} className="px-4 bg-bg-light text-text-gray text-sm py-2 rounded-lg">Отмена</button>}
                </div>
              </form>
            </div>
            <div className="lg:col-span-2 bg-bg-white rounded-xl border border-border p-5">
              <h2 className="font-bold text-text-dark mb-4">Все категории ({categories.length})</h2>
              {categories.length === 0 ? <p className="text-text-gray text-sm">Категорий пока нет</p> : (
                <div className="space-y-2">
                  {categories.map((cat) => (
                    <div key={cat.id} className={`flex items-center justify-between p-3 rounded-lg ${cat.parentId ? "bg-bg-light/50 ml-6 border-l-2 border-primary/20" : "bg-bg-light"}`}>
                      <div className="flex items-center gap-2">
                        {cat.icon && (cat.icon.startsWith("/") || cat.icon.startsWith("http")) ? (
                          <img src={cat.icon} alt="" className="w-8 h-8 object-cover rounded" />
                        ) : (
                          <span className="text-lg">{cat.icon || "📦"}</span>
                        )}
                        <div>
                          <span className="font-medium text-text-dark">{cat.name}</span>
                          {cat.parentId && <span className="text-xs text-primary ml-2">подкатегория</span>}
                          <span className="text-text-light text-sm ml-2">({cat._count?.products || 0} товаров)</span>
                        </div>
                      </div>
                      <div className="flex gap-2">
                        <button onClick={() => { setEditingCat(cat); setCatName(cat.name); setCatIcon(cat.icon || ""); setCatOrder(cat.order); setCatParentId(cat.parentId || ""); setCatMetaTitle(cat.metaTitle || ""); setCatMetaDesc(cat.metaDescription || ""); setCatSeoText(cat.seoText || ""); }} className="text-primary hover:underline text-sm">Изменить</button>
                        <button onClick={() => deleteCategory(cat.id)} className="text-danger hover:underline text-sm">Удалить</button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Products */}
        {activeTab === "products" && (
          <div className="space-y-6">
            {/* Import section */}
            <div className="bg-bg-white rounded-xl border border-border p-5">
              <h2 className="font-bold text-text-dark mb-3">Импорт товаров</h2>
              <p className="text-sm text-text-gray mb-3">
                Загрузите CSV, XLSX или XLS файл для импорта товаров.
              </p>
              <div className="flex flex-col sm:flex-row items-start sm:items-center gap-3">
                <label className="inline-flex items-center gap-2 bg-primary hover:bg-primary-dark text-white text-sm px-4 py-2 rounded-lg cursor-pointer transition-colors">
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12" /></svg>
                  {importStep !== "idle" ? "Загрузить другой файл" : "Выбрать файл"}
                  <input type="file" accept=".csv,.xlsx,.xls" onChange={handleImportUpload} className="hidden" />
                </label>
                {importStep !== "idle" && (
                  <button onClick={resetImport} className="text-sm text-danger hover:underline">Отмена</button>
                )}
                {importLoading && <span className="text-sm text-text-gray">Загрузка...</span>}
                {importStatus && <span className={`text-sm ${importStatus.startsWith("Ошибка") ? "text-danger" : "text-success"}`}>{importStatus}</span>}
              </div>

              {/* Step 1: Column mapping */}
              {importStep === "mapping" && importHeaders.length > 0 && (
                <div className="mt-4">
                  <h3 className="text-sm font-bold text-text-dark mb-2">Шаг 1: Настройте соответствие колонок</h3>
                  <p className="text-xs text-text-gray mb-3">Для каждой колонки файла выберите поле товара. Автоматически определённые поля уже выбраны.</p>
                  <div className="overflow-x-auto border border-border rounded-lg">
                    <table className="w-full text-sm">
                      <thead className="bg-gray-50">
                        <tr>
                          <th className="px-3 py-2 text-left">Колонка файла</th>
                          <th className="px-3 py-2 text-left">Поле товара</th>
                          <th className="px-3 py-2 text-left">Пример данных</th>
                        </tr>
                      </thead>
                      <tbody>
                        {importHeaders.map((header) => (
                          <tr key={header} className="border-t border-border">
                            <td className="px-3 py-2 font-medium">{header}</td>
                            <td className="px-3 py-2">
                              <select
                                value={importColumnMap[header] || ""}
                                onChange={(e) => setImportColumnMap({ ...importColumnMap, [header]: e.target.value })}
                                className="border border-border rounded px-2 py-1 text-sm w-full max-w-[200px] focus:outline-none focus:border-primary"
                              >
                                {targetFields.map((f) => (
                                  <option key={f.value} value={f.value}>{f.label}</option>
                                ))}
                              </select>
                            </td>
                            <td className="px-3 py-2 text-text-gray text-xs max-w-[200px] truncate">
                              {importSample.map((s, i) => (
                                <span key={i}>{i > 0 && " | "}{s[header] || "—"}</span>
                              ))}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="mt-3 flex gap-2">
                    <button
                      onClick={handleImportPreview}
                      disabled={importLoading || !Object.values(importColumnMap).some((v) => v === "name")}
                      className="bg-primary hover:bg-primary-dark disabled:opacity-50 text-white text-sm px-4 py-2 rounded-lg transition-colors"
                    >
                      Предпросмотр
                    </button>
                    {!Object.values(importColumnMap).some((v) => v === "name") && (
                      <span className="text-xs text-danger self-center">Выберите колонку для &quot;Название&quot;</span>
                    )}
                  </div>
                </div>
              )}

              {/* Step 2: Preview & select rows */}
              {importStep === "preview" && importPreview.length > 0 && (
                <div className="mt-4">
                  <h3 className="text-sm font-bold text-text-dark mb-2">Шаг 2: Выберите товары для импорта</h3>
                  <div className="flex items-center justify-between mb-3">
                    <p className="text-sm text-text-dark">
                      Найдено: {importPreview.length} | Выбрано: {importSelected.size}
                    </p>
                    <div className="flex gap-2">
                      <button onClick={() => setImportStep("mapping")} className="text-sm text-primary hover:underline">
                        Назад к маппингу
                      </button>
                      <button onClick={toggleImportAll} className="text-sm text-primary hover:underline">
                        {importSelected.size === importPreview.length ? "Снять все" : "Выбрать все"}
                      </button>
                      <button
                        onClick={handleImportSelected}
                        disabled={importSelected.size === 0 || importLoading}
                        className="bg-success hover:bg-green-600 disabled:opacity-50 text-white text-sm px-4 py-1.5 rounded-lg transition-colors"
                      >
                        Импортировать ({importSelected.size})
                      </button>
                    </div>
                  </div>
                  <div className="overflow-x-auto max-h-96 overflow-y-auto border border-border rounded-lg">
                    <table className="w-full text-sm">
                      <thead className="bg-gray-50 sticky top-0">
                        <tr>
                          <th className="px-2 py-2 text-left">
                            <input type="checkbox" checked={importSelected.size === importPreview.length} onChange={toggleImportAll} />
                          </th>
                          <th className="px-2 py-2 text-left">Название</th>
                          <th className="px-2 py-2 text-left">Категория</th>
                          <th className="px-2 py-2 text-left">Бренд</th>
                          <th className="px-2 py-2 text-left">Страна</th>
                          <th className="px-2 py-2 text-right">Цена</th>
                          <th className="px-2 py-2 text-right">Вес (кг)</th>
                          <th className="px-2 py-2 text-right">Кол-во</th>
                        </tr>
                      </thead>
                      <tbody>
                        {importPreview.map((row) => (
                          <tr
                            key={row.index}
                            className={`border-t border-border hover:bg-gray-50 cursor-pointer ${importSelected.has(row.index) ? "bg-blue-50" : ""}`}
                            onClick={() => toggleImportRow(row.index)}
                          >
                            <td className="px-2 py-1.5">
                              <input type="checkbox" checked={importSelected.has(row.index)} onChange={() => toggleImportRow(row.index)} />
                            </td>
                            <td className="px-2 py-1.5 max-w-[200px] truncate" title={row.name}>{row.name || "—"}</td>
                            <td className="px-2 py-1.5">{row.category || "—"}</td>
                            <td className="px-2 py-1.5">{row.brand || "—"}</td>
                            <td className="px-2 py-1.5">{row.country || "—"}</td>
                            <td className="px-2 py-1.5 text-right">{row.price || "—"}</td>
                            <td className="px-2 py-1.5 text-right">{row.weight ?? "—"}</td>
                            <td className="px-2 py-1.5 text-right">{row.inStock || "—"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>

            <div className="bg-bg-white rounded-xl border border-border p-5">
              <h2 className="font-bold text-text-dark mb-4">{editingProd ? "Редактировать" : "Добавить"} товар</h2>
              <form onSubmit={saveProduct} className="space-y-3">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div className="flex gap-2">
                    <input type="text" placeholder="Название *" value={prodForm.name} onChange={(e) => setProdForm({ ...prodForm, name: e.target.value })} required
                      className="flex-1 border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-primary" />
                    <button type="button" onClick={autoCategorizeSingle} disabled={autoCatLoading || !prodForm.name.trim()}
                      title="Автоопределение категории и бренда по названию"
                      className="bg-gradient-to-r from-accent to-primary hover:from-accent-dark hover:to-primary-dark disabled:opacity-40 text-white text-sm px-3 py-2 rounded-lg transition-all whitespace-nowrap flex items-center gap-1">
                      {autoCatLoading ? (
                        <svg className="w-4 h-4 animate-spin" fill="none" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"/><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"/></svg>
                      ) : (
                        <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M9.813 15.904L9 18.75l-.813-2.846a4.5 4.5 0 00-3.09-3.09L2.25 12l2.846-.813a4.5 4.5 0 003.09-3.09L9 5.25l.813 2.846a4.5 4.5 0 003.09 3.09L15.75 12l-2.846.813a4.5 4.5 0 00-3.09 3.09zM18.259 8.715L18 9.75l-.259-1.035a3.375 3.375 0 00-2.455-2.456L14.25 6l1.036-.259a3.375 3.375 0 002.455-2.456L18 2.25l.259 1.035a3.375 3.375 0 002.455 2.456L21.75 6l-1.036.259a3.375 3.375 0 00-2.455 2.456z" /></svg>
                      )}
                      Авто
                    </button>
                  </div>
                  <select value={prodForm.categoryId} onChange={(e) => setProdForm({ ...prodForm, categoryId: e.target.value })}
                    className="border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-primary">
                    <option value="">Категория (авто)</option>
                    {categories.map((cat) => <option key={cat.id} value={cat.id}>{cat.parentId ? `  └ ${cat.name}` : cat.name}</option>)}
                  </select>
                </div>
                {autoCatResult && (
                  <p className={`text-xs ${autoCatResult === "Не удалось определить" || autoCatResult === "Ошибка" ? "text-danger" : "text-success"}`}>
                    {autoCatResult === "Не удалось определить" || autoCatResult === "Ошибка" ? autoCatResult : `Определено: ${autoCatResult}`}
                  </p>
                )}
                <div className="border border-border rounded-lg px-3 py-2 text-sm">
                  <label className="text-text-gray text-xs block mb-1">Фото товара</label>
                  <div className="flex gap-2 items-center">
                    <input type="text" placeholder="URL или загрузите файл" value={prodForm.image} onChange={(e) => setProdForm({ ...prodForm, image: e.target.value })}
                      className="flex-1 border border-border rounded px-2 py-1 text-sm focus:outline-none focus:border-primary" />
                    <label className="cursor-pointer bg-bg-light hover:bg-gray-200 text-text-gray text-xs px-2 py-1 rounded transition-colors">
                      {uploadingImage === "image" ? "..." : "Файл"}
                      <input type="file" accept="image/*" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) uploadImage(f, "image"); e.target.value = ""; }} />
                    </label>
                  </div>
                  {prodForm.image && <img src={prodForm.image} alt="" className="mt-1 w-12 h-12 object-cover rounded" />}
                </div>
                <div className="relative">
                  <textarea placeholder="Описание" value={prodForm.description} onChange={(e) => setProdForm({ ...prodForm, description: e.target.value })}
                    className="w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-primary pr-10" rows={3} />
                  {prodForm.name && (
                    <button type="button" title="Сгенерировать описание через ИИ-поиск" onClick={() => {
                      const query = `Напиши короткое SEO-описание товара "${prodForm.name}" для интернет-магазина, 2-3 предложения`;
                      window.open(`https://www.google.com/search?q=${encodeURIComponent(query)}`, "_blank");
                    }} className="absolute top-2 right-2 w-7 h-7 flex items-center justify-center rounded-lg bg-gradient-to-r from-primary to-primary-light hover:from-primary-dark hover:to-primary text-white shadow-md transition-all hover:scale-110 cursor-pointer">
                      <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M9.813 15.904L9 18.75l-.813-2.846a4.5 4.5 0 00-3.09-3.09L2.25 12l2.846-.813a4.5 4.5 0 003.09-3.09L9 5.25l.813 2.846a4.5 4.5 0 003.09 3.09L15.75 12l-2.846.813a4.5 4.5 0 00-3.09 3.09zM18.259 8.715L18 9.75l-.259-1.035a3.375 3.375 0 00-2.455-2.456L14.25 6l1.036-.259a3.375 3.375 0 002.455-2.456L18 2.25l.259 1.035a3.375 3.375 0 002.455 2.456L21.75 6l-1.036.259a3.375 3.375 0 00-2.455 2.456z" /></svg>
                    </button>
                  )}
                </div>
                <div className="border border-border rounded-lg overflow-hidden">
                  <button type="button" onClick={() => setShowMetaTags(!showMetaTags)}
                    className="w-full flex items-center justify-between px-3 py-2 text-sm text-text-gray hover:bg-bg-light transition-colors">
                    <span>Метатеги (SEO)</span>
                    <svg className={`w-4 h-4 transition-transform ${showMetaTags ? "rotate-180" : ""}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                    </svg>
                  </button>
                  {showMetaTags && (
                    <div className="px-3 pb-3">
                      <input type="text" placeholder="Теги / ключевые слова (через запятую)" value={prodForm.tags} onChange={(e) => setProdForm({ ...prodForm, tags: e.target.value })}
                        className="w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-primary" />
                      <p className="text-xs text-text-gray mt-1">Мета-теги для поисковиков. Не видны клиентам на сайте.</p>
                    </div>
                  )}
                </div>
                <div className="flex items-center gap-4">
                  <button type="submit" className="bg-primary hover:bg-primary-dark text-white text-sm px-6 py-2 rounded-lg">{editingProd ? "Сохранить" : "Добавить"}</button>
                  {editingProd && <button type="button" onClick={() => { setEditingProd(null); setProdForm({ name: "", description: "", price: "0", oldPrice: "", image: "", image2: "", image3: "", image4: "", inStock: "0", packSize: "", expirationDate: "", brand: "", color: "", productType: "", categoryId: "", isFeatured: false, tags: "" }); setShowMetaTags(false); }} className="px-4 bg-bg-light text-text-gray text-sm py-2 rounded-lg">Отмена</button>}
                </div>
              </form>
            </div>
            <div className="bg-bg-white rounded-xl border border-border p-5">
              <div className="flex items-center justify-between mb-4 flex-wrap gap-2">
                <h2 className="font-bold text-text-dark">Все товары ({filteredProducts.length}{filterCategory || hideOutOfStock || productSearch ? ` из ${products.length}` : ""})</h2>
                <div className="flex items-center gap-2 flex-wrap">
                  {selectedProducts.size > 0 && (
                    <>
                      <select value={bulkCategoryId} onChange={(e) => setBulkCategoryId(e.target.value)}
                        className="border border-border rounded-lg px-2 py-1.5 text-sm">
                        <option value="">Назначить категорию...</option>
                        {categories.map((cat) => <option key={cat.id} value={cat.id}>{cat.name}</option>)}
                      </select>
                      {bulkCategoryId && (
                        <button onClick={bulkAssignCategory} className="bg-primary hover:bg-primary-dark text-white text-sm px-3 py-1.5 rounded-lg transition-colors">
                          Применить ({selectedProducts.size})
                        </button>
                      )}
                      <button onClick={exportProducts} className="bg-accent hover:bg-blue-600 text-white text-sm px-3 py-1.5 rounded-lg transition-colors flex items-center gap-1">
                        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 10v6m0 0l-3-3m3 3l3-3m2 8H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" /></svg>
                        Выгрузить ({selectedProducts.size})
                      </button>
                      <button onClick={bulkDeleteProducts} className="bg-danger hover:bg-red-700 text-white text-sm px-3 py-1.5 rounded-lg transition-colors">
                        Удалить ({selectedProducts.size})
                      </button>
                    </>
                  )}
                  <button onClick={() => bulkSetStock(10000)} className="bg-emerald-500 hover:bg-emerald-600 text-white text-sm px-3 py-1.5 rounded-lg transition-colors flex items-center gap-1" title="Установить остаток 10 000 на все товары">
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4" /></svg>
                    Остаток 10 000
                  </button>
                  <button onClick={bulkAutoCategorize} disabled={bulkAutoCatLoading}
                    className="bg-gradient-to-r from-accent to-primary hover:from-accent-dark hover:to-primary-dark disabled:opacity-50 text-white text-sm px-3 py-1.5 rounded-lg transition-all flex items-center gap-1"
                    title={selectedProducts.size > 0 ? `Автокатегоризация ${selectedProducts.size} выбранных` : "Автокатегоризация всех товаров"}>
                    {bulkAutoCatLoading ? (
                      <svg className="w-4 h-4 animate-spin" fill="none" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"/><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"/></svg>
                    ) : (
                      <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M9.813 15.904L9 18.75l-.813-2.846a4.5 4.5 0 00-3.09-3.09L2.25 12l2.846-.813a4.5 4.5 0 003.09-3.09L9 5.25l.813 2.846a4.5 4.5 0 003.09 3.09L15.75 12l-2.846.813a4.5 4.5 0 00-3.09 3.09zM18.259 8.715L18 9.75l-.259-1.035a3.375 3.375 0 00-2.455-2.456L14.25 6l1.036-.259a3.375 3.375 0 002.455-2.456L18 2.25l.259 1.035a3.375 3.375 0 002.455 2.456L21.75 6l-1.036.259a3.375 3.375 0 00-2.455 2.456z" /></svg>
                    )}
                    {selectedProducts.size > 0 ? `Авто (${selectedProducts.size})` : "Автокатегоризация"}
                  </button>
                  {(() => {
                    const noTagsCount = products.filter((p) => !p.tags).length;
                    return noTagsCount > 0 ? (
                      <button onClick={exportNoTags} className="bg-orange-500 hover:bg-orange-600 text-white text-sm px-3 py-1.5 rounded-lg transition-colors flex items-center gap-1" title="Скачать товары без мета-тегов">
                        <span className="inline-flex items-center justify-center w-4 h-4 bg-white text-orange-600 rounded-full text-xs font-bold">!</span>
                        Без тегов ({noTagsCount})
                      </button>
                    ) : null;
                  })()}
                </div>
              </div>
              <div className="flex items-center gap-3 mb-3 flex-wrap">
                <div className="relative">
                  <svg className="w-4 h-4 text-text-gray absolute left-3 top-1/2 -translate-y-1/2" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" /></svg>
                  <input type="text" value={productSearch} onChange={(e) => { setProductSearch(e.target.value); setProdPage(1); setSelectedProducts(new Set()); }}
                    placeholder="Поиск по названию..."
                    className="border border-border rounded-lg pl-9 pr-8 py-1.5 text-sm w-64 focus:outline-none focus:border-primary" />
                  {productSearch && <button onClick={() => { setProductSearch(""); setProdPage(1); }} className="absolute right-2 top-1/2 -translate-y-1/2 text-text-gray hover:text-text-dark text-lg">&times;</button>}
                </div>
                <select value={filterCategory} onChange={(e) => { setFilterCategory(e.target.value); setProdPage(1); setSelectedProducts(new Set()); }}
                  className="border border-border rounded-lg px-3 py-1.5 text-sm">
                  <option value="">Все категории</option>
                  {categories.map((cat) => <option key={cat.id} value={cat.id}>{cat.name}</option>)}
                </select>
                <label className="flex items-center gap-1.5 text-sm text-text-gray cursor-pointer">
                  <input type="checkbox" checked={hideOutOfStock} onChange={(e) => { setHideOutOfStock(e.target.checked); setProdPage(1); setSelectedProducts(new Set()); }} className="w-4 h-4 rounded" />
                  Скрыть отсутствующие (0 шт)
                </label>
              </div>
              {filteredProducts.length === 0 ? <p className="text-text-gray text-sm">Товаров не найдено</p> : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead><tr className="border-b border-border">
                      <th className="py-2 px-2 w-8">
                        <input type="checkbox" checked={selectedProducts.size === paginatedProducts.length && paginatedProducts.length > 0} onChange={toggleAllProducts} className="w-4 h-4 rounded border-border cursor-pointer" />
                      </th>
                      <th className="text-left py-2 px-2 text-text-gray font-medium w-12">Фото</th>
                      <th className="text-left py-2 px-2 text-text-gray font-medium">Название</th>
                      <th className="text-left py-2 px-2 text-text-gray font-medium">Описание</th>
                      <th className="text-left py-2 px-2 text-text-gray font-medium">Бренд</th>
                      <th className="text-left py-2 px-2 text-text-gray font-medium">Категория</th>
                      <th className="text-right py-2 px-2 text-text-gray font-medium">Действия</th>
                    </tr></thead>
                    <tbody>
                      {paginatedProducts.map((prod) => (
                        <tr key={prod.id} className={`border-b border-border/50 hover:bg-bg-light ${selectedProducts.has(prod.id) ? "bg-blue-50" : ""}`}>
                          <td className="py-2 px-2">
                            <input type="checkbox" checked={selectedProducts.has(prod.id)} onChange={() => toggleProductSelection(prod.id)} className="w-4 h-4 rounded border-border cursor-pointer" />
                          </td>
                          <td className="py-2 px-2">
                            {prod.image ? (
                              <img src={prod.image} alt="" className="w-10 h-10 rounded object-cover border border-border" />
                            ) : (
                              <div className="w-10 h-10 rounded bg-bg-light border border-border flex items-center justify-center text-text-gray text-xs">—</div>
                            )}
                          </td>
                          <td className="py-2 px-2 text-text-dark">
                            {!prod.tags && <span title="Нет мета-тегов" className="inline-flex items-center justify-center w-4 h-4 bg-orange-100 text-orange-600 rounded-full text-xs font-bold mr-1 cursor-help">!</span>}
                            {prod.name}
                          </td>
                          <td className="py-2 px-2 text-text-gray text-sm max-w-xs truncate">{prod.description || "—"}</td>
                          <td className="py-2 px-2 text-text-gray text-sm">{prod.brand || "—"}</td>
                          <td className="py-2 px-2 text-text-gray">{prod.category?.name}</td>
                          <td className="py-2 px-2 text-right whitespace-nowrap">
                            <button onClick={() => searchProduct(prod.name)} className="text-accent hover:underline mr-2" title="Поиск в интернете">
                              <svg className="w-4 h-4 inline" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" /></svg>
                            </button>
                            <button onClick={() => { setEditingProd(prod); setProdForm({ name: prod.name, description: prod.description, price: String(prod.price), oldPrice: prod.oldPrice ? String(prod.oldPrice) : "", image: prod.image, image2: prod.image2 || "", image3: prod.image3 || "", image4: prod.image4 || "", inStock: String(prod.inStock), packSize: prod.packSize ? String(prod.packSize) : "", expirationDate: prod.expirationDate || "", brand: prod.brand, color: prod.color, productType: prod.productType, categoryId: prod.categoryId, isFeatured: prod.isFeatured || false, tags: prod.tags || "" }); setShowMetaTags(!!prod.tags); }} className="text-primary hover:underline mr-2">Изменить</button>
                            <button onClick={() => deleteProduct(prod.id)} className="text-danger hover:underline">Удалить</button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {prodTotalPages > 1 && (() => {
                const pages: (number | "...")[] = [];
                for (let i = 1; i <= prodTotalPages; i++) {
                  if (i === 1 || i === prodTotalPages || (i >= prodPage - 1 && i <= prodPage + 1)) {
                    pages.push(i);
                  } else if (pages[pages.length - 1] !== "...") {
                    pages.push("...");
                  }
                }
                return (
                  <div className="flex items-center justify-center gap-1 mt-4 pt-3 border-t border-border">
                    <button onClick={() => setProdPage(p => Math.max(1, p - 1))} disabled={prodPage === 1}
                      className="px-3 py-1.5 text-sm border border-border rounded-lg hover:bg-bg-light disabled:opacity-40 disabled:cursor-not-allowed">← Назад</button>
                    {pages.map((p, idx) => p === "..." ? (
                      <span key={`dots-${idx}`} className="px-2 py-1.5 text-text-gray text-sm">...</span>
                    ) : (
                      <button key={p} onClick={() => setProdPage(p as number)}
                        className={`w-8 h-8 text-sm rounded-lg ${p === prodPage ? "bg-primary text-white" : "border border-border hover:bg-bg-light text-text-gray"}`}>{p}</button>
                    ))}
                    <button onClick={() => setProdPage(p => Math.min(prodTotalPages, p + 1))} disabled={prodPage === prodTotalPages}
                      className="px-3 py-1.5 text-sm border border-border rounded-lg hover:bg-bg-light disabled:opacity-40 disabled:cursor-not-allowed">Вперёд →</button>
                  </div>
                );
              })()}
            </div>
          </div>
        )}

        {/* Slider */}
        {activeTab === "slider" && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="bg-bg-white rounded-xl border border-border p-5">
              <h2 className="font-bold text-text-dark mb-4">{editingSlide ? "Редактировать" : "Добавить"} слайд</h2>
              {slideError && <p role="alert" className="mb-3 text-sm text-danger">{slideError}</p>}
              {slideNotice && <p role="status" className="mb-3 text-sm text-text-gray">{slideNotice}</p>}
              <form onSubmit={saveSlide} className="space-y-3">
                <input type="text" placeholder="Заголовок" value={slideForm.title} onChange={(e) => setSlideForm({ ...slideForm, title: e.target.value })} className="w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-primary" />
                <input type="text" placeholder="Подзаголовок" value={slideForm.subtitle} onChange={(e) => setSlideForm({ ...slideForm, subtitle: e.target.value })} className="w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-primary" />
                <div>
                  <div className="flex gap-2">
                    <input type="text" placeholder="URL изображения" value={slideForm.imageUrl} onChange={(e) => setSlideForm({ ...slideForm, imageUrl: e.target.value })} className="flex-1 border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-primary" />
                    <label className={`px-3 py-2 border border-border rounded-lg text-sm cursor-pointer transition-colors flex items-center gap-1 ${uploadingImage === "slider" ? "bg-primary/10 text-primary border-primary" : "bg-bg-light text-text-gray hover:text-primary"}`}>
                      {uploadingImage === "slider" ? (
                        <><svg className="w-4 h-4 animate-spin" fill="none" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"/><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"/></svg> Загрузка...</>
                      ) : (
                        <><svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" /></svg> Файл</>
                      )}
                      <input type="file" accept=".jpg,.jpeg,.png,.webp,.svg" className="hidden" disabled={uploadingImage === "slider"} onChange={async (e) => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        if (file.size > 10 * 1024 * 1024) { setSlideError("Максимальный размер файла — 10 МБ."); e.target.value = ""; return; }
                        setSlideError("");
                        setSlideNotice("");
                        setUploadingImage("slider");
                        try {
                          const fd = new FormData();
                          fd.append("file", file);
                          const res = await fetch("/api/admin/upload", { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: fd });
                          const data = await res.json().catch(() => null);
                          if (res.ok && typeof data?.url === "string") {
                            setSlideForm((prev) => ({ ...prev, imageUrl: data.url }));
                            setSlideNotice("Изображение загружено. Сохраните слайд, чтобы добавить его в список.");
                          } else setSlideError(data?.error || "Не удалось загрузить изображение.");
                        } catch { setSlideError("Не удалось загрузить изображение. Проверьте соединение."); }
                        finally { setUploadingImage(null); e.target.value = ""; }
                      }} />
                    </label>
                  </div>
                  <p className="text-xs text-text-light mt-1">Рекомендуемый размер: 1920×600px. Форматы: JPG, PNG, WEBP, SVG. Макс. 10 МБ</p>
                  {slideForm.imageUrl && (
                    <div className="mt-2 rounded-lg overflow-hidden border border-border">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={resolveImageSrc(slideForm.imageUrl)} alt="Превью" className="w-full h-24 object-cover" />
                    </div>
                  )}
                </div>
                <input type="text" placeholder="Ссылка на товар или раздел" value={slideForm.link} onChange={(e) => setSlideForm({ ...slideForm, link: e.target.value })} className="w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-primary" />
                <label className="flex items-center gap-2 text-sm text-text-gray">
                  <input type="checkbox" checked={slideForm.active} onChange={(e) => setSlideForm({ ...slideForm, active: e.target.checked })} className="accent-primary" /> Активен
                </label>
                <div className="flex gap-2">
                  <button type="submit" disabled={slideBusy || uploadingImage === "slider"} className="flex-1 bg-primary hover:bg-primary-dark text-white text-sm py-2 rounded-lg disabled:opacity-50">{slideBusy ? "Сохранение…" : "Сохранить слайд"}</button>
                  {editingSlide && <button type="button" onClick={() => { setEditingSlide(null); setSlideForm({ title: "", subtitle: "", imageUrl: "", link: "", order: "0", active: true }); }} className="px-4 bg-bg-light text-text-gray text-sm py-2 rounded-lg">Отмена</button>}
                </div>
              </form>
            </div>
            <div className="lg:col-span-2 bg-bg-white rounded-xl border border-border p-5">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-bold text-text-dark">Сохранённые слайды ({slides.length})</h2>
                {slides.some((slide) => slide.active) && <Link href="/#home-slider" target="_blank" rel="noopener" className="text-sm text-primary hover:underline">Открыть слайдер на сайте ↗</Link>}
              </div>
              {slides.length === 0 ? <p className="text-text-gray text-sm">Слайдов пока нет</p> : (
                <div className="space-y-2">
                  {[...slides].sort((a, b) => a.order - b.order).map((slide, idx) => (
                    <div key={slide.id} className={`flex items-center gap-3 p-3 rounded-lg border ${slide.active ? "bg-bg-light border-border" : "bg-red-50/50 border-red-200/50"}`}>
                      <div className="flex flex-col gap-1 flex-shrink-0">
                        <button
                          onClick={() => moveSlide(idx, "up")}
                          disabled={idx === 0}
                          className={`w-7 h-7 flex items-center justify-center rounded transition-colors ${idx === 0 ? "text-border cursor-not-allowed" : "text-text-gray hover:bg-primary hover:text-white"}`}
                          title="Вверх"
                        >
                          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 15l7-7 7 7" /></svg>
                        </button>
                        <button
                          onClick={() => moveSlide(idx, "down")}
                          disabled={idx === slides.length - 1}
                          className={`w-7 h-7 flex items-center justify-center rounded transition-colors ${idx === slides.length - 1 ? "text-border cursor-not-allowed" : "text-text-gray hover:bg-primary hover:text-white"}`}
                          title="Вниз"
                        >
                          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" /></svg>
                        </button>
                      </div>
                      <span className="w-8 h-8 bg-primary/10 text-primary rounded-full flex items-center justify-center text-sm font-bold flex-shrink-0">{idx + 1}</span>
                      <a href={resolveImageSrc(slide.imageUrl)} target="_blank" rel="noopener" className="w-20 h-14 bg-border rounded overflow-hidden flex-shrink-0" aria-label="Открыть изображение слайда">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={resolveImageSrc(slide.imageUrl)} alt={slide.title ? `${slide.title} — слайд` : `Слайд ${idx + 1}`} className="w-full h-full object-cover" />
                      </a>
                      <div className="flex-1 min-w-0">
                        <p className="font-medium text-text-dark text-sm truncate">{slide.title || "Без названия"}</p>
                        <p className="text-xs text-text-gray truncate">{slide.subtitle}</p>
                        {slide.link && <p className="truncate text-xs text-text-gray" title={slide.link}>{slide.link}</p>}
                        <span className={`text-xs ${slide.active ? "text-success" : "text-danger"}`}>{slide.active ? "Активен" : "Скрыт"}</span>
                      </div>
                      <div className="flex gap-2 flex-shrink-0">
                        <button onClick={() => { setEditingSlide(slide); setSlideForm({ title: slide.title, subtitle: slide.subtitle, imageUrl: slide.imageUrl, link: slide.link, order: String(slide.order), active: slide.active }); }} className="text-primary hover:underline text-sm">Изменить</button>
                        <button onClick={() => deleteSlide(slide.id)} className="text-danger hover:underline text-sm">Удалить</button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* News */}
        {activeTab === "news" && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="bg-bg-white rounded-xl border border-border p-5">
              <h2 className="font-bold text-text-dark mb-4">{editingNews ? "Редактировать" : "Создать"} новость</h2>
              <form onSubmit={saveNews} className="space-y-3">
                <div>
                  <label className="text-xs text-text-gray mb-1 block">Заголовок *</label>
                  <input type="text" placeholder="Введите заголовок" value={newsForm.title} onChange={(e) => setNewsForm({ ...newsForm, title: e.target.value })} required
                    className="w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-primary" />
                </div>
                <div>
                  <label className="text-xs text-text-gray mb-1 block">Изображение</label>
                  <div className="flex gap-2">
                    <input type="text" placeholder="URL изображения" value={newsForm.image} onChange={(e) => setNewsForm({ ...newsForm, image: e.target.value })}
                      className="flex-1 border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-primary" />
                    <label className={`px-3 py-2 border border-border rounded-lg text-sm cursor-pointer transition-colors flex items-center gap-1 ${uploadingImage === "news" ? "bg-primary/10 text-primary border-primary" : "bg-bg-light text-text-gray hover:text-primary"}`}>
                      {uploadingImage === "news" ? (
                        <><svg className="w-4 h-4 animate-spin" fill="none" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"/><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"/></svg> ...</>
                      ) : (
                        <><svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" /></svg> Файл</>
                      )}
                      <input type="file" accept=".jpg,.jpeg,.png,.webp,.svg" className="hidden" disabled={uploadingImage === "news"} onChange={async (e) => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        if (file.size > 10 * 1024 * 1024) { alert("Макс. 10 МБ"); e.target.value = ""; return; }
                        setUploadingImage("news");
                        try {
                          const fd = new FormData(); fd.append("file", file);
                          const res = await fetch("/api/admin/upload", { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: fd });
                          if (res.ok) { const data = await res.json(); setNewsForm((prev) => ({ ...prev, image: data.url })); }
                          else { alert("Ошибка загрузки"); }
                        } catch { alert("Ошибка соединения"); }
                        finally { setUploadingImage(null); e.target.value = ""; }
                      }} />
                    </label>
                  </div>
                  {newsForm.image && (
                    <div className="mt-2 w-20 h-14 rounded overflow-hidden border border-border">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={newsForm.image} alt="Превью" className="w-full h-full object-cover" />
                    </div>
                  )}
                </div>
                <select value={newsForm.type} onChange={(e) => setNewsForm({ ...newsForm, type: e.target.value })}
                  className="w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-primary">
                  <option value="article">Статья</option>
                  <option value="delivery">Поставка</option>
                </select>
                <div>
                  <label className="text-xs text-text-gray mb-1 block">Краткое описание</label>
                  <textarea placeholder="Короткий текст для карточки новости (1-2 предложения)" value={newsForm.excerpt} onChange={(e) => setNewsForm({ ...newsForm, excerpt: e.target.value })}
                    className="w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-primary" rows={2} />
                </div>
                <div>
                  <label className="text-xs text-text-gray mb-1 block">Полный текст</label>
                  <textarea placeholder="Полный текст новости..." value={newsForm.content} onChange={(e) => setNewsForm({ ...newsForm, content: e.target.value })}
                    className="w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-primary" rows={8} />
                </div>
                <label className="flex items-center gap-2 text-sm text-text-gray">
                  <input type="checkbox" checked={newsForm.published} onChange={(e) => setNewsForm({ ...newsForm, published: e.target.checked })} className="accent-primary" /> Опубликовать
                </label>
                <div className="flex gap-2">
                  <button type="submit" className="flex-1 bg-primary hover:bg-primary-dark text-white text-sm py-2 rounded-lg">{editingNews ? "Сохранить" : "Создать"}</button>
                  {editingNews && <button type="button" onClick={() => { setEditingNews(null); setNewsForm({ title: "", excerpt: "", content: "", image: "", type: "article", published: false }); }} className="px-4 bg-bg-light text-text-gray text-sm py-2 rounded-lg">Отмена</button>}
                </div>
              </form>
            </div>
            <div className="lg:col-span-2 bg-bg-white rounded-xl border border-border p-5">
              <h2 className="font-bold text-text-dark mb-4">Все новости ({news.length})</h2>
              {news.length === 0 ? <p className="text-text-gray text-sm">Новостей пока нет</p> : (
                <div className="space-y-3">
                  {news.map((item) => (
                    <div key={item.id} className="flex items-center justify-between p-3 bg-bg-light rounded-lg">
                      <div className="flex-1 min-w-0">
                        <p className="font-medium text-text-dark truncate">{item.title}</p>
                        <div className="flex items-center gap-2 text-xs text-text-gray">
                          <span>{new Date(item.createdAt).toLocaleDateString("ru-RU")}</span>
                          <span className="bg-primary/10 text-primary px-1.5 py-0.5 rounded">{item.type === "delivery" ? "Поставка" : "Статья"}</span>
                          <span className={item.published ? "text-success" : "text-danger"}>{item.published ? "Опубликовано" : "Черновик"}</span>
                        </div>
                      </div>
                      <div className="flex gap-2 flex-shrink-0 ml-4">
                        <button onClick={() => { setEditingNews(item); setNewsForm({ title: item.title, excerpt: item.excerpt || "", content: item.content, image: item.image, type: item.type || "article", published: item.published }); }} className="text-primary hover:underline text-sm">Изменить</button>
                        <button onClick={() => deleteNews(item.id)} className="text-danger hover:underline text-sm">Удалить</button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {activeTab === "popular" && (
          <section className="space-y-5 rounded-xl border border-border bg-bg-white p-5">
            <div>
              <h2 className="font-bold text-text-dark">На главной · {featuredProducts.length}/8</h2>
              {featuredProducts.length === 0 && <p className="mt-1 text-sm text-text-gray">Пока подборка пуста, на главной видны новинки с фотографиями.</p>}
            </div>
            {featuredError && <p role="alert" className="text-sm text-red-700">{featuredError}</p>}
            {featuredProducts.length > 0 && (
              <ul className="divide-y divide-border rounded-lg border border-border">
                {featuredProducts.map((product) => (
                  <li key={product.id} className="flex items-center gap-3 p-3">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    {product.image && <img src={resolveImageSrc(product.image)} alt="" className="h-10 w-10 rounded object-contain" />}
                    <span className="min-w-0 flex-1 text-sm font-medium">{product.name}</span>
                    <button type="button" disabled={featuredUpdating} onClick={() => void updateFeatured(product.id, false)} className="text-sm text-danger hover:underline disabled:opacity-50">Убрать</button>
                  </li>
                ))}
              </ul>
            )}
            {featuredProducts.length < 8 && (
              <div className="space-y-2">
                <label className="block text-sm font-medium">
                  Найти товар для главной
                  <input type="search" value={featuredSearch} onChange={(event) => setFeaturedSearch(event.target.value)} className="mt-1 block w-full rounded-lg border border-border px-3 py-2" />
                </label>
                {featuredCandidates.length ? (
                  <ul className="max-h-80 divide-y divide-border overflow-y-auto rounded-lg border border-border">
                    {featuredCandidates.map((product) => (
                      <li key={product.id} className="flex items-center justify-between gap-3 p-3 text-sm">
                        <span>{product.name}</span>
                        <button type="button" disabled={featuredUpdating} onClick={() => void updateFeatured(product.id, true)} className="shrink-0 font-semibold text-primary hover:underline disabled:opacity-50">Добавить</button>
                      </li>
                    ))}
                  </ul>
                ) : <p className="text-sm text-text-gray">Товары не найдены.</p>}
              </div>
            )}
          </section>
        )}

        {/* Site Editor */}
        {activeTab === "site-editor" && (
          <div className="space-y-6">
            <div className="bg-bg-white rounded-xl border border-border p-5">
              <h2 className="font-bold text-text-dark mb-4">Редактирование разделов сайта</h2>
              <p className="text-text-gray text-sm mb-4">Выберите раздел для редактирования. Контент обновится на сайте после сохранения.</p>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                {[
                  { slug: "about", label: "О компании" },
                  { slug: "delivery", label: "Доставка" },
                  { slug: "contacts", label: "Контакты" },
                  { slug: "wholesale", label: "Оптовые продажи" },
                ].map((p) => (
                  <button key={p.slug} onClick={() => {
                    setEditingPage(p.slug);
                    const existing = sitePages[p.slug];
                    setPageForm({ title: existing?.title || "", content: existing?.content || "" });
                    setPageSaveMsg("");
                  }} className={`p-4 rounded-lg border text-left transition-colors ${editingPage === p.slug ? "border-primary bg-primary/5" : "border-border hover:border-primary/50"}`}>
                    <p className="font-medium text-text-dark text-sm">{p.label}</p>
                    <p className="text-xs text-text-gray mt-1">{sitePages[p.slug] ? "Редактировано" : "По умолчанию"}</p>
                  </button>
                ))}
              </div>
            </div>

            {editingPage && (
              <div className="bg-bg-white rounded-xl border border-border p-5">
                <div className="flex items-center justify-between mb-4">
                  <h3 className="font-bold text-text-dark">
                    Редактирование: {editingPage === "about" ? "О компании" : editingPage === "delivery" ? "Доставка" : editingPage === "contacts" ? "Контакты" : "Оптовые продажи"}
                  </h3>
                  {pageSaveMsg && <span className="text-sm text-success font-medium">{pageSaveMsg}</span>}
                </div>
                <div className="space-y-3">
                  <div>
                    <label className="text-sm text-text-gray mb-1 block">Заголовок раздела</label>
                    <input type="text" value={pageForm.title} onChange={(e) => setPageForm({ ...pageForm, title: e.target.value })}
                      placeholder="Заголовок страницы" className="w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-primary" />
                  </div>
                  <div>
                    <label className="text-sm text-text-gray mb-1 block">Содержимое (HTML поддерживается)</label>
                    <textarea value={pageForm.content} onChange={(e) => setPageForm({ ...pageForm, content: e.target.value })}
                      placeholder={"Введите текст раздела...\n\nПоддерживается HTML разметка:\n<p>Параграф</p>\n<h3>Подзаголовок</h3>\n<ul><li>Пункт</li></ul>\n<strong>Жирный</strong>"}
                      className="w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-primary font-mono" rows={15} />
                  </div>
                  <div className="flex gap-2">
                    <button onClick={() => saveSitePage(editingPage)} className="bg-primary hover:bg-primary-dark text-white px-6 py-2.5 rounded-lg transition-colors font-medium text-sm">
                      Сохранить
                    </button>
                    <button onClick={() => { setEditingPage(null); setPageSaveMsg(""); }} className="bg-bg-light text-text-gray px-4 py-2.5 rounded-lg text-sm">
                      Закрыть
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Settings */}
        {activeTab === "settings" && (
          <div className="max-w-lg">
            <div className="bg-bg-white rounded-xl border border-border p-5">
              <h2 className="font-bold text-text-dark mb-4">Настройки аккаунта</h2>
              {adminSettingsMsg && (
                <p className={`text-sm mb-4 ${adminSettingsMsg.includes("Ошибка") || adminSettingsMsg.includes("Неверный") || adminSettingsMsg.includes("занят") ? "text-danger" : "text-success"}`}>{adminSettingsMsg}</p>
              )}
              <div className="space-y-3">
                <div>
                  <label className="text-sm text-text-gray mb-1 block">Новый логин</label>
                  <input type="text" placeholder="Оставьте пустым, если не менять" value={adminSettings.newUsername}
                    onChange={(e) => setAdminSettings({ ...adminSettings, newUsername: e.target.value })}
                    className="w-full border border-border rounded-lg px-4 py-2.5 focus:outline-none focus:border-primary" />
                </div>
                <div>
                  <label className="text-sm text-text-gray mb-1 block">Текущий пароль</label>
                  <input type="password" placeholder="Для смены пароля или логина" value={adminSettings.currentPassword}
                    onChange={(e) => setAdminSettings({ ...adminSettings, currentPassword: e.target.value })}
                    className="w-full border border-border rounded-lg px-4 py-2.5 focus:outline-none focus:border-primary" />
                </div>
                <div>
                  <label className="text-sm text-text-gray mb-1 block">Новый пароль</label>
                  <input type="password" placeholder="Минимум 6 символов" value={adminSettings.newPassword}
                    onChange={(e) => setAdminSettings({ ...adminSettings, newPassword: e.target.value })}
                    className="w-full border border-border rounded-lg px-4 py-2.5 focus:outline-none focus:border-primary" />
                </div>
                <button onClick={updateAdminSettings} className="bg-primary hover:bg-primary-dark text-white px-6 py-2.5 rounded-lg transition-colors font-medium">
                  Сохранить
                </button>
              </div>
            </div>
          </div>
        )}
            </div>
          </main>
        </div>
      </div>
    </div>
  );
}

function AnalyticsPanel({ token }: { token: string }) {
  const [period, setPeriod] = useState<"day" | "week" | "month">("week");
  const [data, setData] = useState<AnalyticsData | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    fetch(`/api/admin/analytics?period=${period}`, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then((r) => r.json())
      .then((d) => { setData(d); setLoading(false); })
      .catch(() => setLoading(false));
  }, [period, token]);

  const maxViews = data ? Math.max(...data.data.map((d) => d.views), 1) : 1;
  const maxUnique = data ? Math.max(...data.data.map((d) => d.unique), 1) : 1;
  const maxVal = Math.max(maxViews, maxUnique, 1);

  const periodLabels = { day: "Сегодня", week: "Неделя", month: "Месяц" };
  const avgLabel = period === "day" ? "в час" : "в день";

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <h2 className="text-xl font-bold text-text-dark">Статистика посещений</h2>
        <div className="flex gap-2">
          {(["day", "week", "month"] as const).map((p) => (
            <button
              key={p}
              onClick={() => setPeriod(p)}
              className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors ${
                period === p ? "bg-primary text-white" : "bg-bg-white border border-border text-text-gray hover:text-primary"
              }`}
            >
              {periodLabels[p]}
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <div className="text-center py-12 text-text-gray">Загрузка...</div>
      ) : data ? (
        <>
          <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
            <div className="bg-bg-white rounded-xl border border-border p-5">
              <p className="text-sm text-text-gray mb-1">Всего просмотров</p>
              <p className="text-3xl font-bold text-text-dark">{data.totalViews.toLocaleString("ru-RU")}</p>
              <p className="text-xs text-text-light mt-1">за {periodLabels[period].toLowerCase()}</p>
            </div>
            <div className="bg-bg-white rounded-xl border border-border p-5">
              <p className="text-sm text-text-gray mb-1">Уникальные посетители</p>
              <p className="text-3xl font-bold text-accent">{data.totalUniqueVisitors.toLocaleString("ru-RU")}</p>
              <p className="text-xs text-text-light mt-1">за {periodLabels[period].toLowerCase()}</p>
            </div>
            <div className="bg-bg-white rounded-xl border border-border p-5">
              <p className="text-sm text-text-gray mb-1">Среднее {avgLabel}</p>
              <p className="text-3xl font-bold text-text-dark">
                {data.data.length > 0 ? Math.round(data.totalViews / data.data.length).toLocaleString("ru-RU") : 0}
              </p>
              <p className="text-xs text-text-light mt-1">просмотров</p>
            </div>
            <div className="bg-bg-white rounded-xl border border-border p-5">
              <p className="text-sm text-text-gray mb-1">Популярных страниц</p>
              <p className="text-3xl font-bold text-text-dark">{data.topPages.length}</p>
              <p className="text-xs text-text-light mt-1">уникальных URL</p>
            </div>
          </div>

          <div className="bg-bg-white rounded-xl border border-border p-5">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-bold text-text-dark">График посещений</h3>
              <div className="flex items-center gap-4 text-xs">
                <span className="flex items-center gap-1.5"><span className="w-3 h-3 rounded-sm bg-primary/80 inline-block"></span> Просмотры</span>
                <span className="flex items-center gap-1.5"><span className="w-3 h-3 rounded-sm bg-accent/80 inline-block"></span> Уникальные</span>
              </div>
            </div>
            <div className="flex items-end gap-1 h-52">
              {data.data.map((d, i) => {
                const viewsH = Math.max((d.views / maxVal) * 100, d.views > 0 ? 4 : 0);
                const uniqueH = Math.max((d.unique / maxVal) * 100, d.unique > 0 ? 4 : 0);
                return (
                  <div key={i} className="flex-1 flex flex-col items-center gap-1 min-w-0">
                    <span className="text-[10px] text-text-gray font-medium">{d.views || ""}</span>
                    <div className="w-full flex gap-px justify-center items-end" style={{ height: `${Math.max(viewsH, uniqueH, 2)}%` }}>
                      <div
                        className="flex-1 bg-primary/80 hover:bg-primary rounded-t transition-colors"
                        style={{ height: `${viewsH > 0 ? Math.max((d.views / Math.max(d.views, d.unique, 1)) * 100, 8) : 2}%`, minHeight: "2px" }}
                        title={`${d.label}: ${d.views} просмотров`}
                      />
                      <div
                        className="flex-1 bg-accent/80 hover:bg-accent rounded-t transition-colors"
                        style={{ height: `${uniqueH > 0 ? Math.max((d.unique / Math.max(d.views, d.unique, 1)) * 100, 8) : 2}%`, minHeight: "2px" }}
                        title={`${d.label}: ${d.unique} уникальных`}
                      />
                    </div>
                    <span className="text-[9px] text-text-light truncate w-full text-center">{d.label}</span>
                  </div>
                );
              })}
            </div>
            {data.data.length === 0 && (
              <p className="text-center text-text-gray text-sm py-8">Нет данных за выбранный период</p>
            )}
          </div>

          {data.topPages.length > 0 && (
            <div className="bg-bg-white rounded-xl border border-border p-5">
              <h3 className="font-bold text-text-dark mb-4">Популярные страницы</h3>
              <div className="space-y-2">
                {data.topPages.map((page, i) => (
                  <div key={i} className="flex items-center gap-3">
                    <span className="text-sm text-text-light w-6 text-right">{i + 1}.</span>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm text-text-dark truncate">{page.path}</span>
                        <span className="text-sm font-medium text-text-gray flex-shrink-0">{page.views} просм.</span>
                      </div>
                      <div className="mt-1 h-1.5 bg-bg-light rounded-full overflow-hidden">
                        <div
                          className="h-full bg-primary/60 rounded-full"
                          style={{ width: `${(page.views / data.topPages[0].views) * 100}%` }}
                        />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="bg-bg-white rounded-xl border border-border p-5">
            <h3 className="font-bold text-text-dark mb-2">Яндекс.Метрика и Google Analytics</h3>
            <p className="text-sm text-text-gray mb-3">
              Для детальной аналитики используйте внешние сервисы:
            </p>
            <div className="flex flex-wrap gap-3">
              <a href="https://metrika.yandex.ru/dashboard?id=109025489" target="_blank" rel="noopener noreferrer"
                className="inline-flex items-center gap-2 px-4 py-2 bg-bg-light border border-border rounded-lg text-sm text-text-dark hover:text-primary hover:border-primary transition-colors">
                <svg className="w-4 h-4" viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="12" r="10"/></svg>
                Яндекс.Метрика
              </a>
              <a href="https://analytics.google.com/analytics/web/#/report-home/a0p0" target="_blank" rel="noopener noreferrer"
                className="inline-flex items-center gap-2 px-4 py-2 bg-bg-light border border-border rounded-lg text-sm text-text-dark hover:text-primary hover:border-primary transition-colors">
                <svg className="w-4 h-4" viewBox="0 0 24 24" fill="currentColor"><path d="M22 12c0-5.52-4.48-10-10-10S2 6.48 2 12s4.48 10 10 10 10-4.48 10-10z"/></svg>
                Google Analytics
              </a>
            </div>
          </div>
        </>
      ) : (
        <p className="text-text-gray">Не удалось загрузить данные</p>
      )}
    </div>
  );
}
