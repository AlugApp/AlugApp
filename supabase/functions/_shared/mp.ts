import { createClient, SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.57.4";

export const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-internal-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

export function createServiceClient(): SupabaseClient {
  const url = Deno.env.get("SUPABASE_URL")!;
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  return createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export function isSandboxEnv(): boolean {
  return (Deno.env.get("MP_ENV") ?? "sandbox").toLowerCase() !== "production";
}

export function isAuthorizedInternal(req: Request): boolean {
  const internalSecret = Deno.env.get("MP_WORKER_INTERNAL_SECRET") ?? "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  const headerSecret = req.headers.get("x-internal-secret") ?? "";
  const authBearer = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");

  if (internalSecret && timingSafeEqual(headerSecret, internalSecret)) return true;
  if (serviceKey && timingSafeEqual(authBearer, serviceKey)) return true;
  return false;
}

export function timingSafeEqual(a: string, b: string): boolean {
  if (!a || !b) return false;
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  if (ab.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < ab.length; i++) {
    diff |= ab[i] ^ bb[i];
  }
  return diff === 0;
}

export async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(message));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function parseSignatureHeader(
  header: string | null,
): { ts: number; v1: string } | null {
  if (!header) return null;
  let tsRaw: string | null = null;
  let v1: string | null = null;

  for (const part of header.split(",")) {
    const [k, v] = part.split("=").map((s) => s.trim());
    if (k === "ts" && v) tsRaw = v;
    if (k === "v1" && v) v1 = v.toLowerCase();
  }

  if (!tsRaw || !v1 || !/^\d+$/.test(tsRaw) || !/^[a-f0-9]{64}$/.test(v1)) {
    return null;
  }

  return { ts: Number(tsRaw), v1 };
}

export function normalizeTsSeconds(ts: number): number {
  return ts > 1e12 ? Math.floor(ts / 1000) : Math.floor(ts);
}

export function buildManifest(params: {
  dataId?: string | null;
  requestId?: string | null;
  ts?: number | string | null;
}): string {
  const parts: string[] = [];
  if (params.dataId) {
    const normalizedId = /^[0-9]+$/.test(params.dataId)
      ? params.dataId
      : params.dataId.toLowerCase();
    parts.push(`id:${normalizedId};`);
  }
  if (params.requestId) {
    parts.push(`request-id:${params.requestId};`);
  }
  if (params.ts !== undefined && params.ts !== null && String(params.ts) !== "") {
    parts.push(`ts:${params.ts};`);
  }
  return parts.join("");
}

/** Converte decimal (número ou string) para centavos inteiros sem ponto flutuante. */
export function decimalToCents(val: unknown): number {
  if (val === null || val === undefined) return 0;
  const raw = typeof val === "number" ? val.toFixed(2) : String(val).trim().replace(",", ".");
  if (!/^-?\d+(\.\d+)?$/.test(raw)) {
    throw new Error(`Valor monetário inválido: ${String(val)}`);
  }
  const neg = raw.startsWith("-");
  const abs = neg ? raw.slice(1) : raw;
  const [intPart, decPart = ""] = abs.split(".");
  const cents = Number(intPart) * 100 + Number((decPart + "00").slice(0, 2));
  return neg ? -cents : cents;
}

export async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = 5000,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/** Extrai estritamente os 4 últimos dígitos do cartão (PCI-DSS), ou null se inválido. */
export function extractLastFourDigits(val: unknown): string | null {
  if (val === null || val === undefined) return null;
  const s = String(val).trim();
  return /^\d{4}$/.test(s) ? s : null;
}

/** Busca last_four_digits via /v1/payments/{reference_id} quando a Order usa cartão. */
export async function fetchCardLastFourByReferenceId(
  referenceId: string | null,
  accessToken: string,
): Promise<string | null> {
  if (!referenceId || !/^\d+$/.test(referenceId) || !accessToken) return null;
  try {
    const res = await fetchWithTimeout(
      `https://api.mercadopago.com/v1/payments/${encodeURIComponent(referenceId)}`,
      {
        method: "GET",
        headers: { Authorization: `Bearer ${accessToken}` },
      },
      3000,
    );
    if (!res.ok) return null;
    const payJson = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    const card =
      payJson?.card && typeof payJson.card === "object"
        ? (payJson.card as Record<string, unknown>)
        : null;
    return extractLastFourDigits(card?.last_four_digits);
  } catch {
    return null;
  }
}

export async function processPaymentViaRpc(
  supabase: SupabaseClient,
  mpPayment: Record<string, unknown>,
) {
  const amountCents = decimalToCents(mpPayment.transaction_amount ?? 0);
  const refundedCents = decimalToCents(mpPayment.transaction_amount_refunded ?? 0);
  const pagoEm =
    typeof mpPayment.date_approved === "string" ? mpPayment.date_approved : null;
  const cardObj =
    mpPayment.card && typeof mpPayment.card === "object"
      ? (mpPayment.card as Record<string, unknown>)
      : null;
  const lastFour = extractLastFourDigits(cardObj?.last_four_digits);

  return await supabase.rpc("mp_processar_pagamento_server", {
    p_external_reference: String(mpPayment.external_reference ?? ""),
    p_mp_payment_id: String(mpPayment.id ?? ""),
    p_mp_status: String(mpPayment.status ?? ""),
    p_status_detail: mpPayment.status_detail ? String(mpPayment.status_detail) : null,
    p_amount_centavos: amountCents,
    p_refunded_centavos: refundedCents,
    p_currency_id: String(mpPayment.currency_id ?? "BRL"),
    p_metodo_pagamento: mpPayment.payment_method_id
      ? String(mpPayment.payment_method_id)
      : null,
    p_tipo_pagamento: mpPayment.payment_type_id
      ? String(mpPayment.payment_type_id)
      : null,
    p_live_mode: Boolean(mpPayment.live_mode),
    p_pago_em: pagoEm,
    p_cartao_ultimos4: lastFour,
  });
}

/** Calcula duração ISO 8601 (clamped entre PT15M e P1D) para `expiration_time` na Orders API. */
export function computeIsoExpirationDuration(expiraEm: string | null): string {
  if (!expiraEm) return "P1D";
  const diffMinutes = Math.ceil((new Date(expiraEm).getTime() - Date.now()) / 60000);
  if (!Number.isFinite(diffMinutes) || diffMinutes <= 0) return "PT15M";
  if (diffMinutes >= 1440) return "P1D";
  return `PT${Math.max(15, diffMinutes)}M`;
}

/** Mapeia o status de uma Order (/v1/orders) para o status canônico esperado pela RPC SQL. */
export function mapOrderStatusToCanonical(
  orderStatus: string,
  amountCents: number,
  refundedCents: number,
): string {
  const s = String(orderStatus ?? "").toLowerCase();
  if (s === "processed") {
    if (refundedCents > 0 && amountCents > 0 && refundedCents >= amountCents) {
      return "refunded";
    }
    return "approved";
  }
  if (s === "refunded") return "refunded";
  if (s === "failed") return "rejected";
  if (s === "canceled" || s === "cancelled" || s === "expired") return "cancelled";
  if (s === "charged_back") return "charged_back";
  if (s === "in_mediation" || s === "disputed") return "in_mediation";
  if (s === "processing") return "in_process";
  return "pending";
}

/** Extrai o total reembolsado em centavos a partir da Order e suas transações. */
export function extractOrderRefundedCents(
  mpOrder: Record<string, unknown>,
  amountCents: number,
): number {
  if (
    mpOrder.total_refunded_amount !== undefined &&
    mpOrder.total_refunded_amount !== null
  ) {
    return decimalToCents(mpOrder.total_refunded_amount);
  }

  const transactions =
    mpOrder.transactions && typeof mpOrder.transactions === "object"
      ? (mpOrder.transactions as Record<string, unknown>)
      : undefined;

  const payments = Array.isArray(transactions?.payments)
    ? (transactions.payments as Array<Record<string, unknown>>)
    : [];
  const refunds = Array.isArray(transactions?.refunds)
    ? (transactions.refunds as Array<Record<string, unknown>>)
    : [];

  let sumPayments = 0;
  for (const p of payments) {
    sumPayments += decimalToCents(p?.refunded_amount ?? 0);
  }

  let sumRefunds = 0;
  for (const r of refunds) {
    const rStatus = String(r?.status ?? "").toLowerCase();
    if (rStatus === "processed" || rStatus === "approved") {
      sumRefunds += decimalToCents(r?.amount ?? 0);
    }
  }

  const maxRefunded = Math.max(sumPayments, sumRefunds);
  if (String(mpOrder.status ?? "").toLowerCase() === "refunded" && maxRefunded === 0) {
    return amountCents;
  }
  return maxRefunded;
}

/** Normaliza uma Order da API /v1/orders e delega à RPC atômica mp_processar_pagamento_server. */
export async function processOrderViaRpc(
  supabase: SupabaseClient,
  mpOrder: Record<string, unknown>,
  fallbackLiveMode?: boolean,
) {
  const rawStatus = String(mpOrder.status ?? "").toLowerCase();
  const amountSource =
    rawStatus === "processed" || rawStatus === "refunded"
      ? mpOrder.total_paid_amount ?? mpOrder.total_amount ?? 0
      : mpOrder.total_amount ?? 0;

  const amountCents = decimalToCents(amountSource);
  const refundedCents = extractOrderRefundedCents(mpOrder, amountCents);
  const canonicalStatus = mapOrderStatusToCanonical(rawStatus, amountCents, refundedCents);

  const transactions =
    mpOrder.transactions && typeof mpOrder.transactions === "object"
      ? (mpOrder.transactions as Record<string, unknown>)
      : undefined;
  const payments = Array.isArray(transactions?.payments)
    ? (transactions.payments as Array<Record<string, unknown>>)
    : [];

  const primaryPayment =
    payments.find((p) => {
      const ps = String(p?.status ?? "").toLowerCase();
      return ps === "processed" || ps === "approved";
    }) ??
    payments[0] ??
    null;

  const paymentMethodObj =
    primaryPayment?.payment_method && typeof primaryPayment.payment_method === "object"
      ? (primaryPayment.payment_method as Record<string, unknown>)
      : null;

  const metodo = paymentMethodObj?.id ?? primaryPayment?.payment_method_id ?? null;
  const tipo = paymentMethodObj?.type ?? primaryPayment?.payment_type_id ?? null;

  const pagoEm =
    canonicalStatus === "approved" || canonicalStatus === "refunded"
      ? typeof primaryPayment?.date_approved === "string"
        ? primaryPayment.date_approved
        : typeof mpOrder.last_updated_date === "string"
          ? mpOrder.last_updated_date
          : null
      : null;

  const liveMode =
    typeof mpOrder.live_mode === "boolean"
      ? mpOrder.live_mode
      : Boolean(fallbackLiveMode ?? !isSandboxEnv());

  const primaryCard =
    primaryPayment?.card && typeof primaryPayment.card === "object"
      ? (primaryPayment.card as Record<string, unknown>)
      : null;

  let lastFour =
    extractLastFourDigits(primaryCard?.last_four_digits) ??
    extractLastFourDigits(paymentMethodObj?.last_four_digits);

  if (
    !lastFour &&
    String(tipo ?? "").toLowerCase().includes("card") &&
    primaryPayment?.reference_id
  ) {
    lastFour = await fetchCardLastFourByReferenceId(
      String(primaryPayment.reference_id),
      Deno.env.get("MP_ACCESS_TOKEN") ?? "",
    );
  }

  return await supabase.rpc("mp_processar_pagamento_server", {
    p_external_reference: String(mpOrder.external_reference ?? ""),
    p_mp_payment_id: String(mpOrder.id ?? ""),
    p_mp_status: canonicalStatus,
    p_status_detail: mpOrder.status_detail ? String(mpOrder.status_detail) : null,
    p_amount_centavos: amountCents,
    p_refunded_centavos: refundedCents,
    p_currency_id: String(mpOrder.currency ?? mpOrder.currency_id ?? "BRL").toUpperCase(),
    p_metodo_pagamento: metodo ? String(metodo) : null,
    p_tipo_pagamento: tipo ? String(tipo) : null,
    p_live_mode: liveMode,
    p_pago_em: pagoEm,
    p_cartao_ultimos4: lastFour,
  });
}
