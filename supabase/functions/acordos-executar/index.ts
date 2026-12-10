import { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.57.4";
import {
  createServiceClient,
  decimalToCents,
  fetchWithTimeout,
  isAuthorizedInternal,
  isLiveModeCompativel,
  jsonResponse,
  obterAccessTokenLocador,
  processPaymentViaRpc,
} from "../_shared/mp.ts";
import {
  classificarFalhaConta,
  decidirAcordoVencido,
  erroEstornoEhTecnico,
  estornoConfirmadoNoMp,
  estornoEmProcessamentoNoMp,
  estornoHttpIndefinido,
  resultadoEstornoCriado,
} from "../_shared/acordo_regras.ts";

// Executa o dinheiro dos acordos e dos estornos automáticos (só o servidor; nenhum
// valor vem de cliente). Chamada pelo pg_cron com x-internal-secret:
//   { acao: 'estornos' } estorno parcial do acordo (reclamação aberta pelo locatário),
//                        quitação por estorno e estorno total automático
//                        (desistência, pagamento após cancelamento, pagamento duplicado),
//                        sempre com o token OAuth do locador;
//   { acao: 'vencidos' } acordos e estornos com prazo vencido: consulta o Mercado Pago e
//                        só marca descumprimento se o pagamento/estorno não existe lá.
// É a única peça que marca descumprimento (nenhum job SQL faz isso). As duas listas
// do banco reservam cada linha entregue (processando_ate): uma linha que não se
// resolve não volta antes da reserva vencer e não trava o limite da execução.
// Estorno com resultado indefinido não conta tentativa nem muda a chave; com 24 h
// seguidas assim, o banco grava um alerta estorno_indefinido para o Admin.

const LIMITE_POR_EXECUCAO = 20;
const MP_API = "https://api.mercadopago.com";
const STATUS_DISPUTA = new Set(["in_mediation", "charged_back"]);
const STATUS_PENDENTE = new Set(["pending", "in_process", "authorized", "in_mediation"]);

type TipoDivida = "reclamacao" | "estorno_automatico";

interface LinhaParaExecutar {
  tipo: TipoDivida;
  id: number;
  idsolicitacao: number;
  idlocador: number;
  mp_payment_id: string | null;
  valor_centavos: number;
  tentativas: number;
}

interface LinhaVencida {
  tipo: TipoDivida;
  id: number;
  idsolicitacao: number;
  idlocador: number;
  mp_payment_id: string | null;
  valor_centavos: number;
  reembolsado_antes_centavos: number | null;
  /** Estorno automático já descumprido: só confere se saiu fora do app (para quitar). */
  ja_descumprido: boolean | null;
}

type Consulta =
  | { ok: true; pagamento: Record<string, unknown> }
  | { ok: false; httpStatus: number };

type ResultadoEstorno =
  | { resultado: "ok" }
  | { resultado: "recusado"; httpStatus: number; mensagem: string }
  | { resultado: "indefinido" };

function ehTipoDivida(t: unknown): t is TipoDivida {
  return t === "reclamacao" || t === "estorno_automatico";
}

function ehIdPagamento(id: unknown): id is string {
  return typeof id === "string" && /^\d+$/.test(id);
}

async function consultarPagamento(mpPaymentId: string, token: string): Promise<Consulta> {
  try {
    const res = await fetchWithTimeout(
      `${MP_API}/v1/payments/${encodeURIComponent(mpPaymentId)}`,
      { method: "GET", headers: { Authorization: `Bearer ${token}` } },
      6000,
    );
    if (!res.ok) return { ok: false, httpStatus: res.status };
    const pagamento = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (!pagamento || typeof pagamento !== "object") return { ok: false, httpStatus: 0 };
    return { ok: true, pagamento };
  } catch {
    return { ok: false, httpStatus: 0 };
  }
}

/** Texto do erro do Mercado Pago para classificar e registrar (nunca a resposta inteira). */
function resumoErroMp(errBody: Record<string, unknown>, httpStatus: number): string {
  const partes: string[] = [];
  if (typeof errBody.message === "string") partes.push(errBody.message);
  if (typeof errBody.error === "string") partes.push(errBody.error);
  if (Array.isArray(errBody.cause)) {
    for (const c of (errBody.cause as Array<Record<string, unknown>>).slice(0, 3)) {
      const d = c?.description ?? c?.code;
      if (d !== undefined && d !== null) partes.push(String(d));
    }
  }
  const texto = partes.join(" | ").replace(/\s+/g, " ").trim();
  return (texto || `http_${httpStatus}`).slice(0, 200);
}

/**
 * Pede o estorno com a chave de idempotência da tentativa. Resultado "indefinido"
 * (timeout, falha de rede, 5xx, estorno criado ainda em processamento) não conta como
 * tentativa: a próxima execução confere o pagamento e, se for o caso, usa a mesma
 * chave, e o Mercado Pago não repete um estorno que já fez.
 */
async function pedirEstorno(
  mpPaymentId: string,
  token: string,
  chave: string,
  valorCentavos: number | null,
): Promise<ResultadoEstorno> {
  try {
    const res = await fetchWithTimeout(
      `${MP_API}/v1/payments/${encodeURIComponent(mpPaymentId)}/refunds`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
          "X-Idempotency-Key": chave,
        },
        // Estorno parcial do acordo leva amount; o automático (total) vai sem.
        body: JSON.stringify(valorCentavos === null ? {} : { amount: valorCentavos / 100 }),
      },
      10000,
    );
    if (res.ok) {
      // O estorno criado traz o status: approved saiu; rejected/cancelled não saiu
      // (recusa); in_process, pending ou sem status → indefinido (conferir depois).
      const corpo = await res.json().catch(() => null);
      const criado = resultadoEstornoCriado(corpo);
      if (criado === "ok") return { resultado: "ok" };
      if (criado === "recusado") {
        const status = String((corpo as Record<string, unknown> | null)?.status ?? "").toLowerCase();
        return { resultado: "recusado", httpStatus: res.status, mensagem: `refund_${status}`.slice(0, 200) };
      }
      return { resultado: "indefinido" };
    }
    // 408, 409, 429 e 5xx não dizem se o estorno saiu: não são recusa.
    if (estornoHttpIndefinido(res.status)) return { resultado: "indefinido" };
    const errBody = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    return { resultado: "recusado", httpStatus: res.status, mensagem: resumoErroMp(errBody, res.status) };
  } catch {
    return { resultado: "indefinido" };
  }
}

async function registrarResultado(
  service: SupabaseClient,
  tipo: TipoDivida,
  id: number,
  ok: boolean,
  causaTecnica: boolean,
  erro: string | null,
): Promise<boolean> {
  const { error } = await service.rpc("registrar_resultado_estorno_server", {
    p_tipo: tipo,
    p_id: id,
    p_ok: ok,
    p_causa_tecnica: causaTecnica,
    p_erro: erro,
  });
  if (error) {
    console.error("acordos-executar: registrar_resultado_estorno_server falhou", tipo, id, error.code);
    return false;
  }
  return true;
}

/**
 * Resultado indefinido (não se sabe se o estorno saiu): não conta tentativa nem muda a
 * chave de idempotência. O banco grava desde quando a linha está indefinida (cada
 * resultado definido limpa) e, com 24 h seguidas, grava um alerta estorno_indefinido
 * para o Admin. `motivo` é um código curto, sem token nem dado pessoal.
 */
async function registrarIndefinido(
  service: SupabaseClient,
  tipo: TipoDivida,
  id: number,
  motivo: string,
): Promise<void> {
  try {
    const { data, error } = await service.rpc("registrar_estorno_indefinido_server", {
      p_tipo: tipo,
      p_id: id,
      p_motivo: motivo,
    });
    if (error) {
      console.error("acordos-executar: registrar_estorno_indefinido_server falhou", tipo, id, error.code);
    } else if (data === true) {
      console.error("acordos-executar: estorno indefinido há 24 h; alerta estorno_indefinido gravado", tipo, id);
    }
  } catch (err) {
    console.error("acordos-executar: registro do estorno indefinido falhou", tipo, id, err instanceof Error ? err.name : "");
  }
}

/** Sincroniza a transação do aluguel com o pagamento consultado (mesmo caminho do webhook). */
async function sincronizarPagamento(service: SupabaseClient, pagamento: Record<string, unknown>) {
  const { error } = await processPaymentViaRpc(service, pagamento);
  if (error) console.error("acordos-executar: sincronização do pagamento falhou", error.code);
}

interface Contagem {
  feitos: number;
  falhas: number;
  indefinidos: number;
  pulados: number;
  inconsistentes: number;
}

/**
 * Confere no banco, antes de mover dinheiro, que a linha devolvida pela RPC bate com
 * a reclamação, o aluguel e o pagamento. Devolve o mp_payment_id a estornar e, no
 * estorno automático, a origem; `null` = não estornar.
 */
async function conferirLinhaParaEstorno(
  service: SupabaseClient,
  l: LinhaParaExecutar,
): Promise<{ origem: string | null } | null> {
  const { data: sol } = await service
    .from("solicitacao_aluguel")
    .select("idsolicitacao, idlocador, status, eh_moderacao")
    .eq("idsolicitacao", l.idsolicitacao)
    .maybeSingle();
  const { data: trans } = await service
    .from("transacao_aluguel")
    .select("mp_payment_id_aprovado, status_pagamento")
    .eq("idsolicitacao", l.idsolicitacao)
    .maybeSingle();
  if (!sol || sol.eh_moderacao || Number(sol.idlocador) !== Number(l.idlocador)) return null;

  if (l.tipo === "reclamacao") {
    const { data: rec } = await service
      .from("reclamacao")
      .select("idreclamacao, idsolicitacao, aberta_por, status, valor_acordado_centavos, quitado_em")
      .eq("idreclamacao", l.id)
      .maybeSingle();
    if (!rec) return null;
    // Só o acordo de reclamação aberta pelo locatário devolve dinheiro do aluguel, no
    // valor acordado, do pagamento aprovado do próprio aluguel.
    const estadoValido =
      rec.status === "aguardando_estorno" || (rec.status === "acordo_descumprido" && !rec.quitado_em);
    if (
      rec.aberta_por !== "locatario" ||
      !estadoValido ||
      Number(rec.idsolicitacao) !== Number(l.idsolicitacao) ||
      Number(rec.valor_acordado_centavos) !== Number(l.valor_centavos) ||
      !trans?.mp_payment_id_aprovado ||
      String(trans.mp_payment_id_aprovado) !== l.mp_payment_id
    ) {
      return null;
    }
    return { origem: null };
  }

  const { data: est } = await service
    .from("estorno_automatico")
    .select("id, idsolicitacao, mp_payment_id, origem, status")
    .eq("id", l.id)
    .maybeSingle();
  if (
    !est ||
    est.status !== "pendente" ||
    Number(est.idsolicitacao) !== Number(l.idsolicitacao) ||
    String(est.mp_payment_id) !== l.mp_payment_id
  ) {
    return null;
  }
  const aprovado = trans?.mp_payment_id_aprovado ? String(trans.mp_payment_id_aprovado) : null;
  if (est.origem === "pagamento_duplicado") {
    // Nunca o pagamento que vale para o aluguel.
    if (!aprovado || aprovado === l.mp_payment_id) return null;
  } else if (est.origem === "pagamento_apos_cancelamento") {
    if (!(["cancelado", "rejeitado"].includes(String(sol.status)) || trans?.status_pagamento === "cancelado")) {
      return null;
    }
  } else if (est.origem === "desistencia") {
    // Desistência: sempre o pagamento aprovado do aluguel. Vale em qualquer status do
    // aluguel (com ela em aberto, o banco não deixa o aluguel seguir).
    if (aprovado !== l.mp_payment_id) {
      return null;
    }
  } else {
    return null;
  }
  return { origem: String(est.origem) };
}

async function executarEstornos(service: SupabaseClient) {
  const { data, error } = await service.rpc("acordos_para_executar_server", {
    p_limite: LIMITE_POR_EXECUCAO,
  });
  if (error) {
    console.error("acordos-executar: acordos_para_executar_server falhou", error.code);
    return jsonResponse({ error: "Falha ao listar estornos pendentes" }, 500);
  }

  const linhas = (Array.isArray(data) ? data : []) as LinhaParaExecutar[];
  const c: Contagem = { feitos: 0, falhas: 0, indefinidos: 0, pulados: 0, inconsistentes: 0 };

  for (const l of linhas) {
    try {
      const tipo = l.tipo;
      const id = Number(l.id);
      if (!ehTipoDivida(tipo) || !Number.isSafeInteger(id) || id <= 0) {
        c.inconsistentes++;
        continue;
      }
      // Id que não é de pagamento do Checkout Pro (ex.: Order legada): o app não estorna.
      if (!ehIdPagamento(l.mp_payment_id)) {
        console.error("acordos-executar: pagamento sem id estornável", tipo, id);
        c.inconsistentes++;
        continue;
      }
      const mpPaymentId = l.mp_payment_id;
      const valor = Number(l.valor_centavos);
      if (tipo === "reclamacao" && (!Number.isSafeInteger(valor) || valor <= 0)) {
        console.error("acordos-executar: valor do acordo inválido", id);
        c.inconsistentes++;
        continue;
      }

      const conferida = await conferirLinhaParaEstorno(service, l);
      if (!conferida) {
        console.error("acordos-executar: linha não confere com o banco; estorno não pedido", tipo, id);
        c.inconsistentes++;
        continue;
      }

      const cred = await obterAccessTokenLocador(service, Number(l.idlocador));
      if (!cred.ok || !cred.accessToken) {
        const falhaConta = classificarFalhaConta(cred.motivo);
        if (falhaConta === "indefinido") {
          // Erro ao ler a conta no banco: nenhuma tentativa é registrada; a próxima
          // execução tenta.
          await registrarIndefinido(service, tipo, id, "conta_erro_leitura");
          c.indefinidos++;
          continue;
        }
        // Conta desconectada/revogada: causa técnica (por fora já). Falha ao renovar o
        // token no Mercado Pago: conta como tentativa comum.
        await registrarResultado(
          service,
          tipo,
          id,
          false,
          falhaConta === "sem_conta",
          `conta_mp_${cred.motivo ?? "indisponivel"}`,
        );
        c.falhas++;
        continue;
      }
      const token = cred.accessToken;

      const consulta = await consultarPagamento(mpPaymentId, token);
      if (!consulta.ok) {
        if ([401, 403, 404].includes(consulta.httpStatus)) {
          // O token do locador não enxerga o pagamento: o app não consegue estornar.
          await registrarResultado(service, tipo, id, false, true, `consulta_http_${consulta.httpStatus}`);
          c.falhas++;
        } else {
          await registrarIndefinido(service, tipo, id, `consulta_http_${consulta.httpStatus}`);
          c.indefinidos++;
        }
        continue;
      }
      const pagamento = consulta.pagamento;
      const statusPg = String(pagamento.status ?? "").toLowerCase();

      if (STATUS_DISPUTA.has(statusPg)) {
        // Disputa no Mercado Pago: o estorno espera. Para o pagamento do aluguel, a
        // sincronização leva a transação a em_disputa e pausa a reclamação.
        if (tipo === "reclamacao") await sincronizarPagamento(service, pagamento);
        c.pulados++;
        continue;
      }

      if (estornoEmProcessamentoNoMp(pagamento)) {
        // Estorno do pagamento ainda em processamento no Mercado Pago (pelo app ou
        // direto no painel): o reembolsado ainda não diz se o valor voltou. Sem novo
        // pedido e sem tentativa; a próxima execução confere de novo.
        await registrarIndefinido(service, tipo, id, "estorno_em_processamento");
        c.indefinidos++;
        continue;
      }

      const reembolsadoAgora = decimalToCents(pagamento.transaction_amount_refunded ?? 0);
      const chave = `${tipo}-${id}-${Number(l.tentativas ?? 0)}`;
      let resultado: ResultadoEstorno;
      let reembolsadoAntes = 0;

      if (tipo === "reclamacao") {
        // Base do estorno do acordo: o reembolsado do pagamento quando o acordo foi
        // fechado (reclamacao.estorno_reembolsado_antes_centavos) ou o já gravado no
        // registro do estorno. Se o valor acordado já voltou ao locatário (numa
        // execução anterior ou pelo locador direto no Mercado Pago), não estorna de novo.
        const { data: anterior, error: antErr } = await service
          .from("reclamacao_pagamento")
          .select("id, reembolsado_antes_centavos")
          .eq("idreclamacao", id)
          .eq("tipo", "estorno_acordo")
          .order("criado_em", { ascending: true })
          .limit(1)
          .maybeSingle();
        if (antErr) {
          console.error("acordos-executar: leitura do estorno anterior falhou", id, antErr.code);
          await registrarIndefinido(service, tipo, id, "leitura_banco");
          c.indefinidos++;
          continue;
        }
        if (anterior) {
          reembolsadoAntes = Number(anterior.reembolsado_antes_centavos ?? 0);
        } else {
          const { data: recBase, error: baseErr } = await service
            .from("reclamacao")
            .select("estorno_reembolsado_antes_centavos")
            .eq("idreclamacao", id)
            .maybeSingle();
          if (baseErr) {
            console.error("acordos-executar: leitura da base do estorno falhou", id, baseErr.code);
            await registrarIndefinido(service, tipo, id, "leitura_banco");
            c.indefinidos++;
            continue;
          }
          const base = recBase?.estorno_reembolsado_antes_centavos;
          reembolsadoAntes = base === null || base === undefined ? reembolsadoAgora : Number(base);
        }
        if (!Number.isSafeInteger(reembolsadoAntes) || reembolsadoAntes < 0) {
          console.error("acordos-executar: base do estorno do acordo inválida", id);
          c.inconsistentes++;
          continue;
        }
        if (estornoConfirmadoNoMp(reembolsadoAgora, reembolsadoAntes, valor)) {
          if (await registrarResultado(service, tipo, id, true, false, null)) c.feitos++;
          await sincronizarPagamento(service, pagamento);
          continue;
        }
        if (!anterior) {
          const { error: insErr } = await service.from("reclamacao_pagamento").insert({
            idreclamacao: id,
            tipo: "estorno_acordo",
            mp_payment_id: mpPaymentId,
            valor_centavos: valor,
            reembolsado_antes_centavos: reembolsadoAntes,
            status: "pendente",
          });
          if (insErr) {
            // Sem o reembolsado de antes gravado, não dá para conferir depois: não pede.
            console.error("acordos-executar: registro do estorno do acordo falhou", id, insErr.code);
            await registrarIndefinido(service, tipo, id, "gravacao_banco");
            c.indefinidos++;
            continue;
          }
        }
        // Só o que falta do valor acordado (o locador pode ter devolvido uma parte
        // direto no Mercado Pago). Valor do banco e do Mercado Pago, nunca do cliente.
        const falta = Math.min(valor, reembolsadoAntes + valor - reembolsadoAgora);
        resultado = await pedirEstorno(mpPaymentId, token, chave, falta);
      } else {
        if (statusPg === "refunded") {
          if (await registrarResultado(service, tipo, id, true, false, null)) c.feitos++;
          continue;
        }
        resultado = await pedirEstorno(mpPaymentId, token, chave, null);
      }

      if (resultado.resultado === "indefinido") {
        // Confere se o estorno saiu; se não deu para saber, a próxima execução repete
        // com a mesma chave de idempotência.
        const conf = await consultarPagamento(mpPaymentId, token);
        const saiu =
          conf.ok &&
          !estornoEmProcessamentoNoMp(conf.pagamento) &&
          (tipo === "reclamacao"
            ? estornoConfirmadoNoMp(
                decimalToCents(conf.pagamento.transaction_amount_refunded ?? 0),
                reembolsadoAntes,
                valor,
              )
            : String(conf.pagamento.status ?? "").toLowerCase() === "refunded");
        if (!saiu) {
          await registrarIndefinido(
            service,
            tipo,
            id,
            conf.ok && estornoEmProcessamentoNoMp(conf.pagamento) ? "estorno_em_processamento" : "estorno_sem_confirmacao",
          );
          c.indefinidos++;
          continue;
        }
        resultado = { resultado: "ok" };
      }

      if (resultado.resultado === "ok") {
        if (await registrarResultado(service, tipo, id, true, false, null)) c.feitos++;
        // Pagamento do aluguel: sincroniza (reembolso parcial do acordo; desistência e
        // pagamento após cancelamento levam a transação a reembolsado). Pagamento
        // duplicado não passa por aqui: não é o pagamento que vale para o aluguel.
        if (tipo === "reclamacao" || conferida.origem === "desistencia" || conferida.origem === "pagamento_apos_cancelamento") {
          const depois = await consultarPagamento(mpPaymentId, token);
          if (depois.ok) await sincronizarPagamento(service, depois.pagamento);
        }
        continue;
      }

      const tecnico = erroEstornoEhTecnico(resultado.httpStatus, resultado.mensagem);
      console.error("acordos-executar: estorno recusado pelo Mercado Pago", tipo, id, resultado.httpStatus);
      await registrarResultado(service, tipo, id, false, tecnico, resultado.mensagem);
      c.falhas++;
    } catch (err) {
      console.error("acordos-executar: erro no estorno", l?.tipo, l?.id, err instanceof Error ? err.name : "");
      const idErro = Number(l?.id);
      if (ehTipoDivida(l?.tipo) && Number.isSafeInteger(idErro) && idErro > 0) {
        await registrarIndefinido(service, l.tipo, idErro, "erro_inesperado");
      }
      c.indefinidos++;
    }
  }

  return jsonResponse({ ok: true, acao: "estornos", verificados: linhas.length, ...c });
}

/** Indenização vencida: procura no Mercado Pago, com o token do locador, ind-<id>. */
async function verificarIndenizacao(
  service: SupabaseClient,
  l: LinhaVencida,
): Promise<"cumprido" | "aguardar" | "descumprido" | "sem_consulta"> {
  const cred = await obterAccessTokenLocador(service, Number(l.idlocador));
  if (!cred.ok || !cred.accessToken) {
    if (classificarFalhaConta(cred.motivo) === "sem_conta") {
      // Sem a conta do locador o app não consulta nem recebe: libera o "por fora".
      // Ninguém fica restrito por limite técnico. Erro ao ler o banco não libera.
      const { error } = await service.rpc("liberar_por_fora_server", { p_idreclamacao: l.id });
      if (error) console.error("acordos-executar: liberar_por_fora_server falhou", l.id, error.code);
    }
    return "sem_consulta";
  }

  const ref = `ind-${l.id}`;
  let res: Response;
  try {
    res = await fetchWithTimeout(
      `${MP_API}/v1/payments/search?external_reference=${encodeURIComponent(ref)}&sort=date_created&criteria=desc`,
      { method: "GET", headers: { Authorization: `Bearer ${cred.accessToken}` } },
      8000,
    );
  } catch {
    return "sem_consulta";
  }
  if (!res.ok) return "sem_consulta";
  const body = (await res.json().catch(() => null)) as { results?: Array<Record<string, unknown>> } | null;
  if (!body || !Array.isArray(body.results)) return "sem_consulta";

  let aprovado = false;
  let pendente = false;
  for (const pagamento of body.results) {
    if (String(pagamento.external_reference ?? "") !== ref) continue;
    if (typeof pagamento.live_mode === "boolean" && !isLiveModeCompativel(pagamento.live_mode)) continue;
    // Mesmo caminho do webhook (idempotente): aprovado com o valor certo cumpre o acordo.
    const { error } = await processPaymentViaRpc(service, pagamento);
    if (error) console.error("acordos-executar: processamento da indenização falhou", l.id, error.code);
    const s = String(pagamento.status ?? "").toLowerCase();
    if (s === "approved") aprovado = true;
    else if (STATUS_PENDENTE.has(s)) pendente = true;
  }
  return decidirAcordoVencido({ pagamentoAprovadoEncontrado: aprovado, pagamentoPendenteEncontrado: pendente });
}

/** Estorno vencido (do acordo ou automático): confere o pagamento no Mercado Pago. */
async function verificarEstorno(
  service: SupabaseClient,
  l: LinhaVencida,
): Promise<"cumprido" | "aguardar" | "descumprido" | "sem_consulta"> {
  if (!ehIdPagamento(l.mp_payment_id)) return "sem_consulta";
  const valor = Number(l.valor_centavos);
  const valorValido = Number.isSafeInteger(valor) && valor > 0;
  // O estorno do acordo é conferido pelo valor; o automático (total) também pelo status.
  if (l.tipo === "reclamacao" && !valorValido) return "sem_consulta";

  // Leitura apenas: com o token do locador; se ele não servir, com o token do AlugApp.
  // Sem resposta do Mercado Pago com o pagamento, nada é marcado.
  const cred = await obterAccessTokenLocador(service, Number(l.idlocador));
  let consulta: Consulta = { ok: false, httpStatus: 0 };
  if (cred.ok && cred.accessToken) {
    consulta = await consultarPagamento(l.mp_payment_id, cred.accessToken);
  }
  const tokenAlugapp = Deno.env.get("MP_ACCESS_TOKEN") ?? "";
  if (!consulta.ok && tokenAlugapp && [0, 401, 403, 404].includes(consulta.httpStatus)) {
    consulta = await consultarPagamento(l.mp_payment_id, tokenAlugapp);
  }
  if (!consulta.ok) return "sem_consulta";

  const pagamento = consulta.pagamento;
  const statusPg = String(pagamento.status ?? "").toLowerCase();
  if (STATUS_DISPUTA.has(statusPg)) {
    if (l.tipo === "reclamacao") await sincronizarPagamento(service, pagamento);
    return "aguardar";
  }
  // Estorno ainda em processamento no Mercado Pago (ou lista de estornos em formato
  // inesperado): o reembolsado ainda não diz se o valor voltou. Nem cumprido nem
  // descumprido; o próximo ciclo confere de novo.
  if (estornoEmProcessamentoNoMp(pagamento)) return "aguardar";

  const reembolsadoAgora = decimalToCents(pagamento.transaction_amount_refunded ?? 0);
  // Estorno do acordo: a base vem do banco (reembolsado quando o acordo foi fechado).
  // Sem base conhecida, não dá para dizer se o estorno saiu: nada é marcado.
  if (l.tipo === "reclamacao" && (l.reembolsado_antes_centavos === null || l.reembolsado_antes_centavos === undefined)) {
    return "sem_consulta";
  }
  const antes = Number(l.reembolsado_antes_centavos ?? 0);
  const confirmado =
    (valorValido && estornoConfirmadoNoMp(reembolsadoAgora, Number.isFinite(antes) ? antes : 0, valor)) ||
    (l.tipo === "estorno_automatico" && statusPg === "refunded");

  const decisao = decidirAcordoVencido({
    pagamentoAprovadoEncontrado: confirmado,
    pagamentoPendenteEncontrado: false,
  });
  if (decisao === "cumprido") {
    await registrarResultado(service, l.tipo, l.id, true, false, null);
    if (l.tipo === "reclamacao") await sincronizarPagamento(service, pagamento);
  }
  return decisao;
}

async function executarVencidos(service: SupabaseClient) {
  const { data, error } = await service.rpc("acordos_vencidos_server", {
    p_limite: LIMITE_POR_EXECUCAO,
  });
  if (error) {
    console.error("acordos-executar: acordos_vencidos_server falhou", error.code);
    return jsonResponse({ error: "Falha ao listar acordos vencidos" }, 500);
  }

  const linhas = (Array.isArray(data) ? data : []) as LinhaVencida[];
  let cumpridos = 0;
  let aguardando = 0;
  let descumpridos = 0;
  let semConsulta = 0;

  for (const l of linhas) {
    try {
      const id = Number(l.id);
      if (!ehTipoDivida(l.tipo) || !Number.isSafeInteger(id) || id <= 0) {
        semConsulta++;
        continue;
      }

      let decisao: "cumprido" | "aguardar" | "descumprido" | "sem_consulta";
      if (l.tipo === "reclamacao") {
        // A direção do dinheiro vem de quem abriu: locador abriu → locatário paga a
        // indenização; locatário abriu → locador estorna.
        const { data: rec } = await service
          .from("reclamacao")
          .select("idreclamacao, aberta_por, status")
          .eq("idreclamacao", id)
          .maybeSingle();
        if (rec?.aberta_por === "locador" && rec.status === "aguardando_pagamento") {
          decisao = await verificarIndenizacao(service, { ...l, id });
        } else if (rec?.aberta_por === "locatario" && rec.status === "aguardando_estorno") {
          decisao = await verificarEstorno(service, { ...l, id });
        } else {
          decisao = "sem_consulta";
        }
      } else {
        decisao = await verificarEstorno(service, { ...l, id });
      }

      if (decisao === "descumprido" && l.ja_descumprido === true) {
        // Já descumprido e o estorno ainda não saiu: nada muda (a restrição continua).
        aguardando++;
      } else if (decisao === "descumprido") {
        const { error: marcarErr } = await service.rpc("marcar_descumprido_server", {
          p_tipo: l.tipo,
          p_id: id,
        });
        if (marcarErr) {
          console.error("acordos-executar: marcar_descumprido_server falhou", l.tipo, id, marcarErr.code);
          semConsulta++;
        } else {
          descumpridos++;
        }
      } else if (decisao === "cumprido") {
        cumpridos++;
      } else if (decisao === "aguardar") {
        aguardando++;
      } else {
        semConsulta++;
      }
    } catch (err) {
      console.error("acordos-executar: erro no vencido", l?.tipo, l?.id, err instanceof Error ? err.name : "");
      semConsulta++;
    }
  }

  return jsonResponse({
    ok: true,
    acao: "vencidos",
    verificados: linhas.length,
    cumpridos,
    aguardando,
    descumpridos,
    sem_consulta: semConsulta,
  });
}

Deno.serve(async (req) => {
  if (req.method !== "POST") {
    return jsonResponse({ error: "Método não permitido" }, 405);
  }
  if (!isAuthorizedInternal(req)) {
    return jsonResponse({ error: "Acesso interno não autorizado" }, 401);
  }

  const body = await req.json().catch(() => null);
  const acao = body?.acao;
  const service = createServiceClient();

  try {
    if (acao === "estornos") return await executarEstornos(service);
    if (acao === "vencidos") return await executarVencidos(service);
    return jsonResponse({ error: "acao deve ser 'estornos' ou 'vencidos'" }, 400);
  } catch (err) {
    console.error("acordos-executar: erro interno", err instanceof Error ? err.name : "");
    return jsonResponse({ error: "Erro interno" }, 500);
  }
});
