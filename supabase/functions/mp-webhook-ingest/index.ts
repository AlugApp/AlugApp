import {
  buildManifest,
  createServiceClient,
  hmacSha256Hex,
  isSandboxEnv,
  jsonResponse,
  normalizeTsSeconds,
  parseSignatureHeader,
  timingSafeEqual,
} from "../_shared/mp.ts";

declare const EdgeRuntime:
  | { waitUntil: (promise: Promise<unknown>) => void }
  | undefined;

async function logSecurityAlert(
  tipo: string,
  severidade: "info" | "warning" | "critical",
  detalhes: Record<string, unknown>,
) {
  try {
    const supabase = createServiceClient();
    await supabase.from("mp_alertas").insert({ tipo, severidade, detalhes });
  } catch {
    // Nunca impede resposta HTTP da borda
  }
}

Deno.serve(async (req) => {
  // Borda HTTP síncrona (meta < 500 ms): Etapas 1 a 3
  if (req.method !== "POST") {
    return jsonResponse({ error: "Método não permitido" }, 405);
  }

  const webhookSecret = Deno.env.get("MP_WEBHOOK_SECRET") ?? "";
  if (!webhookSecret) {
    return jsonResponse({ error: "MP_WEBHOOK_SECRET não configurado" }, 500);
  }

  const url = new URL(req.url);
  const queryDataId = url.searchParams.get("data.id");
  const requestId = req.headers.get("x-request-id");
  const xSignature = req.headers.get("x-signature");

  // Etapa 1: Autenticar a origem (HMAC SHA-256 em tempo constante)
  const parsedSig = parseSignatureHeader(xSignature);
  if (!parsedSig) {
    await logSecurityAlert("webhook_401", "warning", {
      motivo: "x-signature ausente ou malformado",
      x_request_id: requestId,
      data_id: queryDataId,
    });
    return jsonResponse({ error: "Assinatura inválida" }, 401);
  }

  const manifest = buildManifest({
    dataId: queryDataId,
    requestId,
    ts: parsedSig.ts,
  });
  const expectedHex = await hmacSha256Hex(webhookSecret, manifest);
  if (!timingSafeEqual(expectedHex, parsedSig.v1)) {
    await logSecurityAlert("webhook_401", "critical", {
      motivo: "HMAC v1 inválido",
      x_request_id: requestId,
      data_id: queryDataId,
    });
    return jsonResponse({ error: "Assinatura inválida" }, 401);
  }

  // Etapa 2: Proteção contra replay (janela configurável, padrão 300s / 5 minutos)
  const maxAge = Number(Deno.env.get("MP_WEBHOOK_MAX_AGE_SECONDS") ?? "300");
  const tsSeconds = normalizeTsSeconds(parsedSig.ts);
  const nowSeconds = Math.floor(Date.now() / 1000);
  if (tsSeconds > nowSeconds + 60 || nowSeconds - tsSeconds > maxAge) {
    await logSecurityAlert("webhook_401", "warning", {
      motivo: "Timestamp fora da janela de replay",
      ts: tsSeconds,
      now: nowSeconds,
      data_id: queryDataId,
    });
    return jsonResponse({ error: "Webhook expirado" }, 401);
  }

  // Etapa 3: Filtrar (somente Webhooks modernos), conferir live_mode, enfileirar e responder 200
  const payload = await req.json().catch(() => null) as Record<string, unknown> | null;
  if (!payload) {
    return jsonResponse({ error: "JSON inválido" }, 400);
  }

  // Nunca aceitar IPN legado (que envia topic/resource em vez de type + data.id)
  const mpType = typeof payload.type === "string" ? payload.type : null;
  const dataObj =
    payload.data && typeof payload.data === "object"
      ? (payload.data as Record<string, unknown>)
      : null;
  const bodyDataId = dataObj?.id !== undefined ? String(dataObj.id) : null;
  const dataId = bodyDataId ?? queryDataId;

  if (!mpType || !dataId) {
    // Formato inválido/IPN legado: responde 200 para evitar retry infinito sem processar
    return jsonResponse({ ok: true, ignored: "non_webhook_format" }, 200);
  }

  // Confere live_mode contra o ambiente (Etapa 8 — anti-cruzamento Sandbox/Produção)
  const expectedLiveMode = !isSandboxEnv();
  const payloadLiveMode = Boolean(payload.live_mode);
  if (payloadLiveMode !== expectedLiveMode) {
    await logSecurityAlert("live_mode_mismatch", "warning", {
      esperado: expectedLiveMode,
      recebido: payloadLiveMode,
      data_id: dataId,
      type: mpType,
    });
    return jsonResponse({ ok: true, ignored: "live_mode_mismatch" }, 200);
  }

  // Aceita apenas 'order' (Orders API) e 'payment' (compatibilidade); descarta os demais com 200
  if (mpType !== "order" && mpType !== "payment") {
    return jsonResponse({ ok: true, ignored: mpType }, 200);
  }

  // Publica na fila durável (PostgreSQL). Se falhar, retorna 500 para o MP reenviar.
  const supabase = createServiceClient();
  const { error: queueErr } = await supabase.from("mp_webhook_queue").insert({
    mp_event_id: payload.id !== undefined ? String(payload.id) : null,
    mp_type: mpType,
    mp_action: typeof payload.action === "string" ? payload.action : null,
    mp_data_id: dataId,
    x_request_id: requestId,
    signature_ts: tsSeconds,
    live_mode: payloadLiveMode,
    payload,
    status: "pendente",
  });

  if (queueErr) {
    return jsonResponse({ error: "Falha ao enfileirar evento" }, 500);
  }

  // Dispara worker assíncrono sem bloquear a resposta (< 500ms)
  const workerUrl = `${Deno.env.get("SUPABASE_URL")}/functions/v1/mp-webhook-worker`;
  const internalSecret =
    Deno.env.get("MP_WORKER_INTERNAL_SECRET") ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

  const triggerWorker = fetch(workerUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-internal-secret": internalSecret,
    },
    body: JSON.stringify({ trigger: "ingest" }),
  }).catch(() => {});

  if (typeof EdgeRuntime !== "undefined" && EdgeRuntime?.waitUntil) {
    EdgeRuntime.waitUntil(triggerWorker);
  }

  return jsonResponse({ ok: true, queued: true }, 200);
});
