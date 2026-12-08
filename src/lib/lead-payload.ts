import type { LeadEventPayload } from "@/lib/delivery-outbox";

export function buildLeadPayload(input: {
  id: string;
  kind: "order" | "quick_order" | "callback";
  name: string;
  phone: string;
  email?: string;
  address?: string;
  comment?: string;
  total?: number;
  items?: LeadEventPayload["lead"]["items"];
}): LeadEventPayload["lead"] {
  return {
    id: input.id,
    kind: input.kind,
    name: input.name.trim(),
    phone: input.phone.trim(),
    ...(input.email ? { email: input.email.trim().toLowerCase() } : {}),
    ...(input.address ? { address: input.address.trim() } : {}),
    ...(input.comment ? { comment: input.comment.trim() } : {}),
    ...(typeof input.total === "number" ? { total: input.total } : {}),
    ...(input.items ? { items: input.items } : {}),
  };
}
