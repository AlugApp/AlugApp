import { createClient, SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.57.4";
import {
  corsHeaders,
  createServiceClient,
  fetchWithTimeout,
  jsonResponse,
  obterAccessTokenLocador,
  processOrderViaRpc,
  processPaymentViaRpc,
} from "../_shared/mp.ts";
import { classificarFalhaConta, estornoHttpIndefinido } from "../_shared/acordo_regras.ts";

// Desistência cujo estorno falhou na conta do locador: o cancelamento fica travado, o
// Admin vê o alerta (só leitura; ele não estorna) e o estorno vira um estorno
// automático "falhou": o locador é avisado e tem 72 h para tentar de novo pelo app ou
// pagar por fora (mesmo mecanismo do acordo; depois, restrição).
// contaDesconectada: o estorno não foi pedido porque a conta Mercado Pago do locador
// está desconectada (revogada ou ausente); muda só o texto quando o estorno
// automático não é registrado (o estorno sai quando ele reconectar).
async function travarERegistrarFalhaEstorno(
  service: SupabaseClient,
  idsolicitacao: number,
  approvedId: string,
  motivo: string,
  detalhes: Record<string, unknown>,
  contaDesconectada = false,
) {
  await service.from("mp_alertas").insert({
    tipo: "estorno_falhou_recebedor",
    severidade: "critical",
    idsolicitacao,
    mp_payment_id: approvedId,
    detalhes: { motivo, ...detalhes },
  });

  const { data: idEstorno, error: regErr } = await service.rpc("registrar_falha_estorno_server", {
    p_idsolicitacao: idsolicitacao,
    p_mp_payment_id: approvedId,
    p_origem: "desistencia",
    p_erro: motivo,
  });

  if (regErr || idEstorno === null || idEstorno === undefined) {
    if (regErr) console.error("mp-estornar-pagamento: registrar_falha_estorno_server falhou", regErr.code);
    return jsonResponse(
      {
        error: contaDesconectada
          ? "A conta do Mercado Pago do locador está desconectada. O estorno só pode ser feito depois que ele reconectar. O pedido não foi cancelado."
          : "Não foi possível concluir o estorno na conta do locador. O pedido não foi cancelado. Tente de novo mais tarde.",
        codigo: "estorno_bloqueado_moderacao",
      },
      409,
    );
  }

  return jsonResponse(
    {
      error: "O estorno falhou na conta do locador. O locador foi avisado e tem 72 h para resolver.",
      codigo: "estorno_bloqueado_moderacao",
    },
    409,
  );
}

/** Mensagem do 409 quando o pagamento já tem estorno automático registrado. */
function mensagemEstornoJaRegistrado(status: string): string {
  switch (status) {
    case "pendente":
      return "O estorno deste pagamento já está sendo feito pelo app. Acompanhe no Chat.";
    case "falhou":
    case "descumprido":
      return "O estorno deste pagamento já falhou na conta do locador. No Chat, o locador pode usar \"Tentar de novo\" ou pagar por fora.";
    case "feito":
      return "Este pagamento já foi estornado.";
    case "cumprido_por_fora":
      return "O valor deste pagamento já foi devolvido por fora.";
    case "recebimento_negado":
      return "O estorno deste pagamento continua em aberto: o locatário respondeu que não recebeu o valor por fora. No Chat, o locador pode usar \"Tentar de novo\".";
    default:
      return "Já existe um estorno registrado para este pagamento. Veja no Chat.";
  }
}

/**
 * O estorno saiu: um estorno automático do mesmo pagamento que ainda conste em aberto (pendente,
 * falhou, recebimento negado ou descumprido sem quitação) fica feito.
 */
async function marcarEstornoAutomaticoFeito(service: SupabaseClient, idsolicitacao: number, approvedId: string) {
  const { data: est, error } = await service
    .from("estorno_automatico")
    .select("id, status, quitado_em")
    .eq("idsolicitacao", idsolicitacao)
    .eq("mp_payment_id", approvedId)
    .maybeSingle();
  if (error) {
    console.error("mp-estornar-pagamento: leitura do estorno automático falhou", error.code);
    return;
  }
  const emAberto =
    est &&
    (est.status === "pendente" ||
      est.status === "falhou" ||
      est.status === "recebimento_negado" ||
      (est.status === "descumprido" && !est.quitado_em));
  if (!emAberto) return;
  const { error: regErr } = await service.rpc("registrar_resultado_estorno_server", {
    p_tipo: "estorno_automatico",
    p_id: est.id,
    p_ok: true,
    p_causa_tecnica: false,
    p_erro: null,
  });
  if (regErr) console.error("mp-estornar-pagamento: registrar_resultado_estorno_server falhou", regErr.code);
}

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

    // Só as partes do aluguel estornam: o Admin não move dinheiro.
    if (sol.idlocador !== perfil.id && sol.idlocatario !== perfil.id) {
      return jsonResponse({ error: "Sem permissão para estornar este aluguel" }, 403);
    }

    if (!["aprovado", "aguardando_entrega"].includes(sol.status)) {
      return jsonResponse(
        { error: "Estorno automático permitido apenas antes da entrega efetiva do item" },
        409,
      );
    }

    // Depois que o locador registrou a entrega, só ele estorna: o locatário poderia
    // receber o item sem confirmar e pedir o dinheiro de volta.
    if (sol.status === "aguardando_entrega" && sol.idlocador !== perfil.id) {
      return jsonResponse({ error: "Nesta etapa o estorno é feito pelo locador." }, 403);
    }

    const { data: trans } = await service
      .from("transacao_aluguel")
      .select("idtransacao, mp_payment_id_aprovado, status_pagamento, metodo_escolhido")
      .eq("idsolicitacao", idsolicitacao)
      .maybeSingle();

    if (!trans?.mp_payment_id_aprovado) {
      return jsonResponse({ error: "Nenhum pagamento aprovado encontrado para estorno" }, 404);
    }

    const mpAccessToken = Deno.env.get("MP_ACCESS_TOKEN") ?? "";
    const approvedId = String(trans.mp_payment_id_aprovado);

    // Este pagamento já tem estorno automático (uma desistência que falhou, por
    // exemplo): pedir de novo aqui poderia devolver o mesmo dinheiro duas vezes. A
    // nova tentativa é só pelo "Tentar de novo" do Chat (tentar_estorno_de_novo).
    const { data: estornoExistente, error: estornoErr } = await service
      .from("estorno_automatico")
      .select("id, status")
      .eq("idsolicitacao", idsolicitacao)
      .eq("mp_payment_id", approvedId)
      .maybeSingle();
    if (estornoErr) {
      console.error("mp-estornar-pagamento: leitura do estorno automático falhou", estornoErr.code);
      return jsonResponse(
        { error: "Não foi possível conferir o estorno agora. Tente de novo em alguns minutos." },
        503,
      );
    }
    if (estornoExistente) {
      return jsonResponse(
        { error: mensagemEstornoJaRegistrado(String(estornoExistente.status)), codigo: "estorno_ja_registrado" },
        409,
      );
    }
    const isOrder = approvedId.toUpperCase().startsWith("ORD");
    const idempotencyKey = `refund-${idsolicitacao}-${approvedId}`.slice(0, 64);

    if (isOrder) {
      // Fallback legado pré-V1 (API de Orders sem split)
      if (!mpAccessToken) {
        console.error("mp-estornar-pagamento: MP_ACCESS_TOKEN ausente");
        return jsonResponse({ error: "Estorno indisponível no momento. Tente mais tarde." }, 500);
      }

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
      // Pagamento Split Marketplace: exige token OAuth do locador para estornar direto da carteira dele + marketplace_fee
      const credLocador = await obterAccessTokenLocador(service, Number(sol.idlocador));
      if (!credLocador.ok && classificarFalhaConta(credLocador.motivo) === "indefinido") {
        // Erro ao ler a conta do locador no banco: não é falha do estorno (nada é
        // registrado nem liberado); o pedido continua como estava.
        return jsonResponse(
          { error: "Não foi possível conferir a conta do locador agora. Tente de novo em alguns minutos." },
          503,
        );
      }
      const tokenEstorno =
        credLocador.ok && credLocador.accessToken
          ? credLocador.accessToken
          : !trans.metodo_escolhido && mpAccessToken
            ? mpAccessToken
            : null;

      if (!tokenEstorno) {
        return await travarERegistrarFalhaEstorno(
          service,
          idsolicitacao,
          approvedId,
          credLocador.motivo ?? "conta_mp_revogada_ou_ausente",
          { idlocador: sol.idlocador },
          classificarFalhaConta(credLocador.motivo) === "sem_conta",
        );
      }

      const refundRes = await fetchWithTimeout(
        `https://api.mercadopago.com/v1/payments/${encodeURIComponent(approvedId)}/refunds`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${tokenEstorno}`,
            "Content-Type": "application/json",
            "X-Idempotency-Key": idempotencyKey,
          },
          body: JSON.stringify({}),
        },
        8000,
      );

      if (!refundRes.ok) {
        console.error("mp-estornar-pagamento: estorno do payment falhou", refundRes.status);
        if (estornoHttpIndefinido(refundRes.status)) {
          // 408, 409, 429 e 5xx não dizem se o estorno saiu: não registra falha. Pedir de
          // novo usa a mesma chave de idempotência (o Mercado Pago não estorna duas vezes).
          return jsonResponse(
            { error: "O Mercado Pago não confirmou o estorno agora. Tente de novo em alguns minutos." },
            503,
          );
        }
        const errBody = (await refundRes.json().catch(() => ({}))) as Record<string, unknown>;
        // No alerta vão só os códigos do erro, nunca a resposta inteira do Mercado Pago.
        const codigosCausa = Array.isArray(errBody?.cause)
          ? (errBody.cause as Array<Record<string, unknown>>)
              .map((c) => String(c?.code ?? ""))
              .filter(Boolean)
              .slice(0, 5)
          : [];
        return await travarERegistrarFalhaEstorno(
          service,
          idsolicitacao,
          approvedId,
          String(errBody?.error ?? errBody?.message ?? `http_${refundRes.status}`).slice(0, 120),
          { http_status: refundRes.status, codigos_mp: codigosCausa, idlocador: sol.idlocador },
        );
      }

      const payRes = await fetchWithTimeout(
        `https://api.mercadopago.com/v1/payments/${encodeURIComponent(approvedId)}`,
        {
          method: "GET",
          headers: { Authorization: `Bearer ${tokenEstorno}` },
        },
        5000,
      );

      if (payRes.ok) {
        const mpPayment = (await payRes.json()) as Record<string, unknown>;
        await processPaymentViaRpc(service, mpPayment);
      }
      // Se, entre a conferência acima e o estorno, um estorno automático deste
      // pagamento foi registrado, ele fica feito (o dinheiro já voltou).
      await marcarEstornoAutomaticoFeito(service, idsolicitacao, approvedId);
    }

    return jsonResponse({ ok: true, status_pagamento: "reembolsado" });
  } catch (err) {
    console.error("mp-estornar-pagamento: erro interno", err instanceof Error ? err.name : "");
    return jsonResponse({ error: "Erro ao processar estorno" }, 500);
  }
});
