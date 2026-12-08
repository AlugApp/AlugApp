import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.4";
import {
  calcularSplitServerCentavos,
  corsHeaders,
  createServiceClient,
  decimalToCents,
  fetchWithTimeout,
  isSandboxEnv,
  jsonResponse,
  montarPaymentMethodsCheckoutPro,
  obterAccessTokenLocador,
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

    // Zero Trust: lê APENAS idsolicitacao, metodo_escolhido e origem do cliente.
    const body = await req.json().catch(() => null);
    const idsolicitacao = Number(body?.idsolicitacao);
    const metodoEscolhido = typeof body?.metodo_escolhido === "string"
      ? body.metodo_escolhido.trim().toLowerCase()
      : "";
    const origemApp = body?.origem === "app";

    if (!Number.isInteger(idsolicitacao) || idsolicitacao <= 0) {
      return jsonResponse({ error: "idsolicitacao inválido" }, 400);
    }
    if (!metodoEscolhido) {
      return jsonResponse({ error: "Escolha uma forma de pagamento válida" }, 400);
    }

    const service = createServiceClient();

    const { data: tarifa, error: tarifaErr } = await service
      .from("config_tarifas_pagamento")
      .select("*")
      .eq("gateway", "mercadopago")
      .eq("metodo", metodoEscolhido)
      .eq("ativo", true)
      .maybeSingle();

    if (tarifaErr || !tarifa) {
      return jsonResponse({ error: "Forma de pagamento indisponível ou inválida" }, 400);
    }

    const { data: perfil } = await service
      .from("users")
      .select("id, email, is_banned")
      .eq("auth_id", userData.user.id)
      .single();

    if (!perfil) {
      return jsonResponse({ error: "Perfil de usuário não encontrado" }, 404);
    }
    if (perfil.is_banned) {
      return jsonResponse({ error: "Sua conta está bloqueada. Fale com o suporte do AlugApp." }, 403);
    }

    const { data: sol, error: solErr } = await service
      .from("solicitacao_aluguel")
      .select(
        "idsolicitacao, iditem, idlocador, idlocatario, data_inicio_prevista, data_fim_prevista, valor_total_previsto, status, eh_moderacao, codigo_referencia, pagamento_expira_em, item(nome, permite_parcelamento, max_parcelas)",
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

    // Valor do anúncio combinado no pedido (B). Nunca vem do cliente.
    const valorAnuncioCentavos = decimalToCents(sol.valor_total_previsto);
    if (valorAnuncioCentavos <= 0) {
      return jsonResponse({ error: "Valor do aluguel inválido" }, 400);
    }

    // Split Marketplace exige token OAuth ativo do LOCADOR: o dinheiro cai direto na conta dele e o
    // Mercado Pago desconta dele a tarifa do meio de pagamento e o marketplace_fee (taxa do AlugApp).
    const credLocador = await obterAccessTokenLocador(service, Number(sol.idlocador));
    if (!credLocador.ok || !credLocador.accessToken) {
      return jsonResponse(
        {
          error:
            "O locador precisa conectar ou reconectar sua conta do Mercado Pago antes de receber o pagamento.",
          codigo: "locador_sem_mp",
        },
        409,
      );
    }

    const split = calcularSplitServerCentavos(
      valorAnuncioCentavos,
      Number(tarifa.aliquota_plataforma_bps),
      Number(tarifa.aliquota_gateway_bps),
      Number(tarifa.tarifa_fixa_centavos ?? 0),
    );

    const externalReference = String(sol.codigo_referencia);
    const { data: existingTrans } = await service
      .from("transacao_aluguel")
      .select("idtransacao, status_pagamento")
      .eq("idsolicitacao", sol.idsolicitacao)
      .maybeSingle();

    if (existingTrans?.status_pagamento === "pago") {
      return jsonResponse({ error: "Este aluguel já foi pago" }, 409);
    }

    let idTransacao = existingTrans?.idtransacao ?? null;
    if (!existingTrans) {
      const { data: novaTrans, error: transErr } = await service
        .from("transacao_aluguel")
        .insert({
          idsolicitacao: sol.idsolicitacao,
          iditem: sol.iditem,
          idlocador: sol.idlocador,
          idlocatario: sol.idlocatario,
          external_reference: externalReference,
          gateway: "mercadopago",
          metodo_escolhido: metodoEscolhido,
          valor_locador_centavos: split.valorLocadorCentavos,
          taxa_alugapp_centavos: split.taxaAlugappCentavos,
          taxa_gateway_estimada_centavos: split.taxaGatewayEstimadaCentavos,
          valor_esperado_centavos: split.valorTotalCentavos,
          moeda: "BRL",
          status_pagamento: "pendente",
          data_inicio_real: sol.data_inicio_prevista,
          data_fim_real: sol.data_fim_prevista,
          valor_final: sol.valor_total_previsto,
        })
        .select("idtransacao")
        .single();
      if (transErr || !novaTrans) {
        console.error("Erro ao criar transacao_aluguel:", transErr?.code);
        return jsonResponse({ error: "Falha ao registrar transação inicial no servidor" }, 500);
      }
      idTransacao = novaTrans.idtransacao;
    } else {
      // Enquanto pendente, permite o locatário trocar Pix <-> Cartão recalculando o esperado no servidor
      const { error: updErr } = await service
        .from("transacao_aluguel")
        .update({
          gateway: "mercadopago",
          metodo_escolhido: metodoEscolhido,
          valor_locador_centavos: split.valorLocadorCentavos,
          taxa_alugapp_centavos: split.taxaAlugappCentavos,
          taxa_gateway_estimada_centavos: split.taxaGatewayEstimadaCentavos,
          valor_esperado_centavos: split.valorTotalCentavos,
          atualizado_em: new Date().toISOString(),
        })
        .eq("idtransacao", existingTrans.idtransacao)
        .eq("status_pagamento", "pendente");
      if (updErr) {
        return jsonResponse({ error: "Falha ao atualizar opção de pagamento no servidor" }, 500);
      }
    }

    const itemObj = sol.item as {
      nome?: string;
      permite_parcelamento?: boolean;
      max_parcelas?: number;
    } | null;
    const itemNome = itemObj?.nome ?? `Item #${sol.iditem}`;
    const sandbox = isSandboxEnv();
    // Locatário paga anúncio + tarifa do meio; o marketplace_fee (10% do anúncio) sai do locador.
    const totalUnitPrice = Number((split.valorTotalCentavos / 100).toFixed(2));
    const marketplaceFee = Number((split.taxaAlugappCentavos / 100).toFixed(2));
    const appReturnUrl = Deno.env.get("APP_PUBLIC_URL") ?? "https://alugapp.vercel.app";
    const isPublicHttpsReturn =
      appReturnUrl.startsWith("https://") &&
      !appReturnUrl.includes("localhost") &&
      !appReturnUrl.includes("127.0.0.1");

    const sandboxBuyerEmail = Deno.env.get("MP_SANDBOX_BUYER_EMAIL")?.trim();
    const payerEmail = sandbox ? sandboxBuyerEmail : perfil.email;
    const paymentMethods = montarPaymentMethodsCheckoutPro(
      metodoEscolhido,
      Boolean(itemObj?.permite_parcelamento),
      Number(itemObj?.max_parcelas ?? 1),
    );

    const prefPayload: Record<string, unknown> = {
      items: [
        {
          id: String(sol.iditem),
          title: `Aluguel AlugApp — ${itemNome}`.slice(0, 256),
          description: `Período ${sol.data_inicio_prevista} a ${sol.data_fim_prevista}`,
          quantity: 1,
          currency_id: "BRL",
          unit_price: totalUnitPrice,
        },
      ],
      marketplace_fee: marketplaceFee,
      external_reference: externalReference,
      payment_methods: paymentMethods,
      notification_url: `${supabaseUrl.replace(/\/+$/, "")}/functions/v1/mp-webhook-ingest`,
      expires: Boolean(sol.pagamento_expira_em),
      expiration_date_to: sol.pagamento_expira_em ?? undefined,
    };

    if (payerEmail) {
      prefPayload.payer = { email: payerEmail };
    }

    if (isPublicHttpsReturn) {
      const returnBounceUrl = `${supabaseUrl.replace(/\/+$/, "")}/functions/v1/mp-retorno-checkout${
        origemApp ? "?origem=app" : ""
      }`;
      prefPayload.back_urls = {
        success: returnBounceUrl,
        pending: returnBounceUrl,
        failure: returnBounceUrl,
      };
      prefPayload.auto_return = "approved";
    }

    const idempotencyKey = crypto.randomUUID();
    const mpRes = await fetchWithTimeout(
      "https://api.mercadopago.com/checkout/preferences",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${credLocador.accessToken}`,
          "Content-Type": "application/json",
          "X-Idempotency-Key": idempotencyKey,
        },
        body: JSON.stringify(prefPayload),
      },
      8000,
    );

    const mpJson = (await mpRes.json().catch(() => ({}))) as Record<string, unknown>;
    const checkoutUrl =
      (typeof mpJson.init_point === "string" && mpJson.init_point.trim()
        ? mpJson.init_point
        : null) ??
      (typeof mpJson.sandbox_init_point === "string" && mpJson.sandbox_init_point.trim()
        ? mpJson.sandbox_init_point
        : null);

    if (!mpRes.ok || !checkoutUrl || !mpJson.id) {
      const errCode = typeof mpJson.error === "string" ? mpJson.error : "";
      console.error("MP /checkout/preferences erro:", mpRes.status, errCode);
      return jsonResponse({ error: "Falha ao criar preferência de pagamento no Mercado Pago" }, 502);
    }

    await service.from("pagamento").insert({
      idtransacao: idTransacao,
      idsolicitacao: sol.idsolicitacao,
      idlocatario: sol.idlocatario,
      mp_preference_id: String(mpJson.id),
      idempotency_key: idempotencyKey,
      gateway: "mercadopago",
      metodo_escolhido: metodoEscolhido,
      valor_locador_centavos: split.valorLocadorCentavos,
      taxa_alugapp_centavos: split.taxaAlugappCentavos,
      taxa_gateway_estimada_centavos: split.taxaGatewayEstimadaCentavos,
      status_mp: "pending",
      valor_centavos: split.valorTotalCentavos,
      moeda: "BRL",
      live_mode: !sandbox,
    });

    return jsonResponse({
      preference_id: String(mpJson.id),
      checkout_url: checkoutUrl,
      metodo_escolhido: metodoEscolhido,
      valor_anuncio_centavos: split.valorAnuncioCentavos,
      valor_locador_centavos: split.valorLocadorCentavos,
      taxa_alugapp_centavos: split.taxaAlugappCentavos,
      taxa_gateway_estimada_centavos: split.taxaGatewayEstimadaCentavos,
      valor_centavos: split.valorTotalCentavos,
      expira_em: sol.pagamento_expira_em,
      live_mode: !sandbox,
    });
  } catch (err) {
    console.error("mp-criar-pagamento: erro interno", err instanceof Error ? err.name : "");
    return jsonResponse({ error: "Erro interno ao iniciar pagamento" }, 500);
  }
});
