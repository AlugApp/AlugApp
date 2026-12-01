import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.4";
import {
  computeIsoExpirationDuration,
  corsHeaders,
  createServiceClient,
  decimalToCents,
  fetchWithTimeout,
  isSandboxEnv,
  jsonResponse,
} from "../_shared/mp.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (req.method !== "POST") {
    return jsonResponse({ error: "Método não permitido" }, 405);
  }

  try {
    const authHeader = req.headers.get("authorization") ?? "";
    const token = authHeader.replace(/^Bearer\s+/i, "");
    if (!token) {
      return jsonResponse({ error: "Não autenticado" }, 401);
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: `Bearer ${token}` } },
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data: userData, error: userErr } = await userClient.auth.getUser(token);
    if (userErr || !userData?.user) {
      return jsonResponse({ error: "Sessão inválida" }, 401);
    }

    const body = await req.json().catch(() => null);
    const idsolicitacao = Number(body?.idsolicitacao);
    if (!Number.isInteger(idsolicitacao) || idsolicitacao <= 0) {
      return jsonResponse({ error: "idsolicitacao inválido" }, 400);
    }
    // Só escolhe entre dois destinos de retorno fixos (site ou app Android); nunca uma URL do cliente.
    const origemApp = body?.origem === "app";

    const service = createServiceClient();

    const { data: perfil } = await service
      .from("users")
      .select("id, email, fullName")
      .eq("auth_id", userData.user.id)
      .single();

    if (!perfil) {
      return jsonResponse({ error: "Perfil de usuário não encontrado" }, 404);
    }

    const { data: sol, error: solErr } = await service
      .from("solicitacao_aluguel")
      .select(
        "idsolicitacao, iditem, idlocador, idlocatario, data_inicio_prevista, data_fim_prevista, valor_total_previsto, status, eh_moderacao, codigo_referencia, pagamento_expira_em, item(nome)",
      )
      .eq("idsolicitacao", idsolicitacao)
      .single();

    if (solErr || !sol) {
      return jsonResponse({ error: "Solicitação não encontrada" }, 404);
    }
    if (sol.eh_moderacao || sol.idlocatario !== perfil.id) {
      return jsonResponse({ error: "Acesso negado a esta solicitação" }, 403);
    }
    if (sol.status !== "aguardando_pagamento") {
      return jsonResponse(
        { error: `Solicitação em status '${sol.status}' não aceita novo pagamento` },
        409,
      );
    }
    if (sol.pagamento_expira_em && new Date(sol.pagamento_expira_em) <= new Date()) {
      await service.rpc("mp_expirar_pagamentos_pendentes");
      return jsonResponse({ error: "Prazo de pagamento expirado" }, 409);
    }

    const valorCentavos = decimalToCents(sol.valor_total_previsto);
    if (valorCentavos <= 0) {
      return jsonResponse({ error: "Valor do aluguel inválido" }, 400);
    }

    const externalReference = String(sol.codigo_referencia);
    const { data: existingTrans } = await service
      .from("transacao_aluguel")
      .select("idtransacao, status_pagamento")
      .eq("idsolicitacao", sol.idsolicitacao)
      .maybeSingle();

    if (existingTrans?.status_pagamento === "pago") {
      return jsonResponse({ error: "Este aluguel já foi pago" }, 409);
    }

    if (!existingTrans) {
      const { error: transErr } = await service.from("transacao_aluguel").insert({
        idsolicitacao: sol.idsolicitacao,
        iditem: sol.iditem,
        idlocador: sol.idlocador,
        idlocatario: sol.idlocatario,
        external_reference: externalReference,
        valor_esperado_centavos: valorCentavos,
        moeda: "BRL",
        status_pagamento: "pendente",
        data_inicio_real: sol.data_inicio_prevista,
        data_fim_real: sol.data_fim_prevista,
        valor_final: sol.valor_total_previsto,
      });
      if (transErr) {
        console.error("Erro ao criar transacao_aluguel:", transErr);
        return jsonResponse({ error: "Falha ao registrar transação inicial no servidor" }, 500);
      }
    }

    const mpAccessToken = Deno.env.get("MP_ACCESS_TOKEN");
    if (!mpAccessToken) {
      return jsonResponse({ error: "MP_ACCESS_TOKEN não configurado no servidor" }, 500);
    }

    const appReturnUrl = Deno.env.get("APP_PUBLIC_URL") ?? "https://alugapp.vercel.app";
    const itemNome = (sol.item as { nome?: string } | null)?.nome ?? `Item #${sol.iditem}`;
    const sandbox = isSandboxEnv();
    const amountStr = (valorCentavos / 100).toFixed(2);
    const isPublicHttpsReturn =
      appReturnUrl.startsWith("https://") &&
      !appReturnUrl.includes("localhost") &&
      !appReturnUrl.includes("127.0.0.1");

    const sandboxBuyerEmail = Deno.env.get("MP_SANDBOX_BUYER_EMAIL")?.trim();
    const payerEmail = sandbox ? sandboxBuyerEmail : perfil.email;

    const orderPayload: Record<string, unknown> = {
      type: "online",
      processing_mode: "manual",
      total_amount: amountStr,
      external_reference: externalReference,
      expiration_time: computeIsoExpirationDuration(sol.pagamento_expira_em),
      items: [
        {
          external_code: String(sol.iditem),
          title: `Aluguel AlugApp — ${itemNome}`.slice(0, 256),
          description: `Período ${sol.data_inicio_prevista} a ${sol.data_fim_prevista}`,
          quantity: 1,
          unit_price: amountStr,
        },
      ],
    };

    if (payerEmail) {
      orderPayload.payer = { email: payerEmail };
    }

    if (isPublicHttpsReturn) {
      const returnBounceUrl = `${supabaseUrl.replace(/\/+$/, "")}/functions/v1/mp-retorno-checkout${
        origemApp ? "?origem=app" : ""
      }`;
      orderPayload.config = {
        online: {
          success_url: returnBounceUrl,
          pending_url: returnBounceUrl,
          failure_url: returnBounceUrl,
          auto_return: "approved",
        },
      };
    }

    const idempotencyKey = crypto.randomUUID();
    const mpRes = await fetchWithTimeout(
      "https://api.mercadopago.com/v1/orders",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${mpAccessToken}`,
          "Content-Type": "application/json",
          "X-Idempotency-Key": idempotencyKey,
        },
        body: JSON.stringify(orderPayload),
      },
      8000,
    );

    const mpJson = (await mpRes.json().catch(() => ({}))) as Record<string, unknown>;
    const configObj =
      mpJson.config && typeof mpJson.config === "object"
        ? (mpJson.config as Record<string, unknown>)
        : null;
    const onlineObj =
      configObj?.online && typeof configObj.online === "object"
        ? (configObj.online as Record<string, unknown>)
        : null;
    const checkoutUrl =
      (typeof mpJson.checkout_url === "string" ? mpJson.checkout_url : null) ??
      (typeof onlineObj?.checkout_url === "string" ? onlineObj.checkout_url : null);

    if (!mpRes.ok || !checkoutUrl) {
      console.error("MP /v1/orders erro:", mpRes.status, JSON.stringify(mpJson));
      const errorsArr = Array.isArray(mpJson.errors)
        ? (mpJson.errors as Array<Record<string, unknown>>)
        : [];
      const joinedErrors = errorsArr
        .map((e) => {
          const msg = typeof e?.message === "string" ? e.message : null;
          const details = Array.isArray(e?.details)
            ? e.details.filter((d): d is string => typeof d === "string").join(", ")
            : typeof e?.details === "string"
              ? e.details
              : null;
          return [msg, details].filter(Boolean).join(": ");
        })
        .filter(Boolean)
        .join(" | ");
      const errMsg =
        joinedErrors ||
        (typeof mpJson.message === "string" ? mpJson.message : null) ||
        "Falha ao criar ordem de pagamento no Mercado Pago";
      return jsonResponse({ error: errMsg }, 502);
    }

    return jsonResponse({
      order_id: mpJson.id,
      preference_id: mpJson.id,
      checkout_url: checkoutUrl,
      valor_centavos: valorCentavos,
      expira_em: sol.pagamento_expira_em,
      live_mode: typeof mpJson.live_mode === "boolean" ? mpJson.live_mode : !sandbox,
    });
  } catch (err) {
    return jsonResponse(
      { error: err instanceof Error ? err.message : "Erro interno ao iniciar pagamento" },
      500,
    );
  }
});
