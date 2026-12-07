import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.4";
import {
  corsHeaders,
  createServiceClient,
  fetchWithTimeout,
  isAuthorizedInternal,
  jsonResponse,
} from "../_shared/mp.ts";

async function autorizarChamada(req: Request, service: ReturnType<typeof createServiceClient>) {
  if (isAuthorizedInternal(req)) return { ok: true, email: "cron@alugapp" };

  const authHeader = req.headers.get("authorization") ?? "";
  const token = authHeader.replace(/^Bearer\s+/i, "");
  if (!token) return { ok: false };

  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: userData, error: userErr } = await userClient.auth.getUser(token);
  const email = userData?.user?.email?.toLowerCase() ?? "";
  if (userErr || !email) return { ok: false };

  const { data: adminRow } = await service
    .from("admins")
    .select("email")
    .eq("email", email)
    .maybeSingle();

  return { ok: Boolean(adminRow), email };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (req.method !== "POST") {
    return jsonResponse({ error: "Método não permitido" }, 405);
  }

  const service = createServiceClient();
  const auth = await autorizarChamada(req, service);
  if (!auth.ok) {
    return jsonResponse({ error: "Acesso restrito a administradores ou rotina interna" }, 403);
  }

  const mpAccessToken = Deno.env.get("MP_ACCESS_TOKEN")?.trim() ?? "";
  let meiosAtivosApi: string[] = [];
  let maxParcelasApi: number | null = null;

  if (mpAccessToken) {
    try {
      const methodsRes = await fetchWithTimeout(
        "https://api.mercadopago.com/v1/payment_methods",
        {
          method: "GET",
          headers: { Authorization: `Bearer ${mpAccessToken}` },
        },
        6000,
      );
      if (methodsRes.ok) {
        const list = (await methodsRes.json().catch(() => [])) as Array<Record<string, unknown>>;
        meiosAtivosApi = Array.from(
          new Set(
            list
              .filter((m) => String(m?.status ?? "") === "active")
              .map((m) => String(m?.payment_type_id ?? "")),
          ),
        ).filter(Boolean);
      }
    } catch {
      // Consulta informativa; segue auditoria interna
    }

    try {
      const instRes = await fetchWithTimeout(
        "https://api.mercadopago.com/v1/payment_methods/installments?amount=100.00&payment_method_id=visa",
        {
          method: "GET",
          headers: { Authorization: `Bearer ${mpAccessToken}` },
        },
        6000,
      );
      if (instRes.ok) {
        const arr = (await instRes.json().catch(() => [])) as Array<Record<string, unknown>>;
        const payerCosts = Array.isArray(arr?.[0]?.payer_costs)
          ? (arr[0].payer_costs as Array<Record<string, unknown>>)
          : [];
        if (payerCosts.length > 0) {
          maxParcelasApi = Math.max(...payerCosts.map((p) => Number(p?.installments ?? 1)));
        }
      }
    } catch {
      // Consulta informativa
    }
  }

  const { data: tarifas } = await service
    .from("config_tarifas_pagamento")
    .select("*")
    .eq("gateway", "mercadopago");

  const janela30Dias = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
  const { data: transRecentes } = await service
    .from("transacao_aluguel")
    .select("metodo_escolhido, valor_pago_centavos, taxa_gateway_real_centavos")
    .eq("gateway", "mercadopago")
    .eq("status_pagamento", "pago")
    .gt("taxa_gateway_real_centavos", 0)
    .gte("atualizado_em", janela30Dias)
    .limit(200);

  const amostrasPorMetodo = new Map<string, number[]>();
  for (const t of transRecentes ?? []) {
    const metodo = String(t.metodo_escolhido ?? "");
    const pago = Number(t.valor_pago_centavos ?? 0);
    const taxa = Number(t.taxa_gateway_real_centavos ?? 0);
    if (!metodo || pago <= 0 || taxa <= 0) continue;
    const bpsObs = Math.round((taxa * 10000) / pago);
    const arr = amostrasPorMetodo.get(metodo) ?? [];
    arr.push(bpsObs);
    amostrasPorMetodo.set(metodo, arr);
  }

  const divergencias: Array<Record<string, unknown>> = [];
  for (const cfg of tarifas ?? []) {
    const amostras = amostrasPorMetodo.get(cfg.metodo) ?? [];
    if (amostras.length >= 3) {
      amostras.sort((a, b) => a - b);
      const medianaBps = amostras[Math.floor(amostras.length / 2)];
      if (Math.abs(medianaBps - Number(cfg.aliquota_gateway_bps)) > 10) {
        divergencias.push({
          tarifa_id: cfg.id,
          metodo: cfg.metodo,
          configurado_bps: cfg.aliquota_gateway_bps,
          observado_bps: medianaBps,
          amostras: amostras.length,
        });
      }
    }
  }

  const agoraIso = new Date().toISOString();
  await service
    .from("config_tarifas_pagamento")
    .update({ sincronizado_em: agoraIso })
    .eq("gateway", "mercadopago");

  for (const div of divergencias) {
    await service.from("mp_alertas").insert({
      tipo: "divergencia_tarifa_diaria",
      severidade: "warning",
      detalhes: {
        ...div,
        meios_ativos_api: meiosAtivosApi,
        max_parcelas_api: maxParcelasApi,
      },
    });
  }

  return jsonResponse({
    ok: true,
    sincronizado_em: agoraIso,
    meios_ativos_api: meiosAtivosApi,
    max_parcelas_api: maxParcelasApi,
    divergencias_detectadas: divergencias,
  });
});
