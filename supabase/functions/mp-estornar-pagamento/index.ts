import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.4";
import {
  corsHeaders,
  createServiceClient,
  fetchWithTimeout,
  jsonResponse,
  processOrderViaRpc,
  processPaymentViaRpc,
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
    if (!token) return jsonResponse({ error: "Não autenticado" }, 401);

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

    const service = createServiceClient();
    const { data: perfil } = await service
      .from("users")
      .select("id, is_banned")
      .eq("auth_id", userData.user.id)
      .single();

    if (!perfil) return jsonResponse({ error: "Perfil não encontrado" }, 404);
    if (perfil.is_banned) {
      return jsonResponse({ error: "Sua conta está bloqueada. Fale com o suporte do AlugApp." }, 403);
    }

    const { data: sol } = await service
      .from("solicitacao_aluguel")
      .select("idsolicitacao, idlocador, idlocatario, status, eh_moderacao")
      .eq("idsolicitacao", idsolicitacao)
      .single();

    if (!sol || sol.eh_moderacao) {
      return jsonResponse({ error: "Solicitação inválida" }, 404);
    }

    // Admin vem do banco (is_admin usa o e-mail confirmado da sessão), nunca do
    // e-mail gravado no perfil, que o próprio usuário escreve.
    const { data: ehAdminRpc } = await userClient.rpc("is_admin");
    const ehAdmin = ehAdminRpc === true;

    if (!ehAdmin && sol.idlocador !== perfil.id && sol.idlocatario !== perfil.id) {
      return jsonResponse({ error: "Sem permissão para estornar este aluguel" }, 403);
    }

    if (!["aprovado", "aguardando_entrega"].includes(sol.status)) {
      return jsonResponse(
        { error: "Estorno automático permitido apenas antes da entrega efetiva do item" },
        409,
      );
    }

    // Depois que o locador preparou o item, só ele ou um admin estornam: o
    // locatário poderia receber o item sem confirmar e pedir o dinheiro de volta.
    if (sol.status === "aguardando_entrega" && !ehAdmin && sol.idlocador !== perfil.id) {
      return jsonResponse(
        { error: "Nesta etapa o estorno é feito pelo locador ou pela equipe do AlugApp" },
        403,
      );
    }

    const { data: trans } = await service
      .from("transacao_aluguel")
      .select("idtransacao, mp_payment_id_aprovado, status_pagamento")
      .eq("idsolicitacao", idsolicitacao)
      .maybeSingle();

    if (!trans?.mp_payment_id_aprovado) {
      return jsonResponse({ error: "Nenhum pagamento aprovado encontrado para estorno" }, 404);
    }

    const mpAccessToken = Deno.env.get("MP_ACCESS_TOKEN") ?? "";
    if (!mpAccessToken) {
      console.error("mp-estornar-pagamento: MP_ACCESS_TOKEN ausente");
      return jsonResponse({ error: "Estorno indisponível no momento. Tente mais tarde." }, 500);
    }

    const approvedId = String(trans.mp_payment_id_aprovado);
    const isOrder = approvedId.toUpperCase().startsWith("ORD");
    const idempotencyKey = `refund-${idsolicitacao}-${approvedId}`.slice(0, 64);

    if (isOrder) {
      const refundRes = await fetchWithTimeout(
        `https://api.mercadopago.com/v1/orders/${encodeURIComponent(approvedId)}/refund`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${mpAccessToken}`,
            "Content-Type": "application/json",
            "X-Idempotency-Key": idempotencyKey,
          },
          body: JSON.stringify({}),
        },
        8000,
      );

      if (!refundRes.ok) {
        console.error("mp-estornar-pagamento: estorno da order falhou", refundRes.status);
        return jsonResponse({ error: "Falha ao solicitar estorno no Mercado Pago" }, 502);
      }

      const orderRes = await fetchWithTimeout(
        `https://api.mercadopago.com/v1/orders/${encodeURIComponent(approvedId)}`,
        {
          method: "GET",
          headers: { Authorization: `Bearer ${mpAccessToken}` },
        },
        5000,
      );

      if (orderRes.ok) {
        const mpOrder = (await orderRes.json()) as Record<string, unknown>;
        await processOrderViaRpc(service, mpOrder);
      }
    } else {
      const refundRes = await fetchWithTimeout(
        `https://api.mercadopago.com/v1/payments/${encodeURIComponent(approvedId)}/refunds`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${mpAccessToken}`,
            "Content-Type": "application/json",
            "X-Idempotency-Key": idempotencyKey,
          },
          body: JSON.stringify({}),
        },
        8000,
      );

      if (!refundRes.ok) {
        console.error("mp-estornar-pagamento: estorno do payment falhou", refundRes.status);
        return jsonResponse({ error: "Falha ao solicitar estorno no Mercado Pago" }, 502);
      }

      const payRes = await fetchWithTimeout(
        `https://api.mercadopago.com/v1/payments/${encodeURIComponent(approvedId)}`,
        {
          method: "GET",
          headers: { Authorization: `Bearer ${mpAccessToken}` },
        },
        5000,
      );

      if (payRes.ok) {
        const mpPayment = (await payRes.json()) as Record<string, unknown>;
        await processPaymentViaRpc(service, mpPayment);
      }
    }

    return jsonResponse({ ok: true, status_pagamento: "reembolsado" });
  } catch (err) {
    console.error("mp-estornar-pagamento: erro interno", err instanceof Error ? err.name : "");
    return jsonResponse({ error: "Erro ao processar estorno" }, 500);
  }
});
