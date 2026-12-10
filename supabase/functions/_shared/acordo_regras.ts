// Regras puras do dinheiro do acordo da reclamação, sem nenhum import: o Deno usa
// este arquivo pelas Edge Functions (_shared/mp.ts, acordos-executar) e o Jest do
// app o importa (src/lib/__tests__/acordoRegras.test.ts).

const PREFIXO_INDENIZACAO = /^ind-\d+$/;

/**
 * `external_reference` de uma indenização: `'ind-' || idreclamacao`.
 * Tudo o que casa aqui vai para `mp_processar_indenizacao_server`, nunca para o
 * processamento do pagamento do aluguel (cujo `external_reference` é um UUID).
 */
export function ehReferenciaIndenizacao(ref: string): boolean {
  return typeof ref === "string" && PREFIXO_INDENIZACAO.test(ref);
}

/** Id da reclamação de uma referência `ind-<id>`; `null` se não for inteiro positivo seguro. */
export function idReclamacaoDaReferencia(ref: string): number | null {
  if (!ehReferenciaIndenizacao(ref)) return null;
  const id = Number(ref.slice(4));
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

/**
 * Erro do `/v1/payments/{id}/refunds` que o app não resolve tentando de novo:
 * token do locador sem acesso (401/403) ou prazo de estorno do Mercado Pago
 * vencido / estorno não permitido. Nesses casos o "pagar por fora" é liberado na
 * hora, sem esperar a terceira tentativa.
 */
export function erroEstornoEhTecnico(httpStatus: number, mensagem: string): boolean {
  if (httpStatus === 401 || httpStatus === 403) return true;
  const m = String(mensagem ?? "").toLowerCase();
  if (!m.includes("refund")) return false;
  return m.includes("expired") || m.includes("deadline") || m.includes("not allowed");
}

/**
 * Resposta do Mercado Pago a um pedido de estorno que não diz se ele saiu: sem
 * resposta (0), 408 (tempo esgotado), 409 (conflito, como outro estorno do mesmo
 * pagamento ainda em processamento), 429 (limite de requisições) e 5xx. Não é
 * recusa: nada é registrado como falha e a próxima execução confere e repete com a
 * mesma chave de idempotência.
 */
export function estornoHttpIndefinido(httpStatus: number): boolean {
  const s = Number(httpStatus);
  if (!Number.isFinite(s)) return true;
  return s === 0 || s === 408 || s === 409 || s === 429 || s >= 500;
}

export type FalhaContaLocador = "sem_conta" | "indefinido" | "tentativa";

/**
 * Por que o token do locador não veio (motivo de `obterAccessTokenLocador`):
 * - sem_conta: conta desconectada, revogada ou com o token vencido (causa técnica:
 *   o "pagar por fora" é liberado);
 * - indefinido: erro ao ler a credencial no banco (`erro_leitura`): nada é
 *   registrado, nem falha nem por fora; a próxima execução tenta de novo;
 * - tentativa: outra falha (renovar o token no Mercado Pago), que conta como uma
 *   tentativa comum.
 */
export function classificarFalhaConta(motivo: string | null | undefined): FalhaContaLocador {
  const m = String(motivo ?? "");
  if (m === "locador_sem_mp" || m === "token_revogado" || m === "token_expirado") return "sem_conta";
  if (m === "erro_leitura") return "indefinido";
  return "tentativa";
}

export type DecisaoAcordoVencido = "cumprido" | "aguardar" | "descumprido";

/**
 * Acordo com prazo vencido, depois de consultar o Mercado Pago. Silêncio nunca vira
 * acordo cumprido, mas também nunca vira descumprimento sem a consulta: pagamento
 * aprovado encontrado → cumprido; só pendente → aguardar o próximo ciclo; nada →
 * descumprido.
 */
export function decidirAcordoVencido(p: {
  pagamentoAprovadoEncontrado: boolean;
  pagamentoPendenteEncontrado: boolean;
}): DecisaoAcordoVencido {
  if (p.pagamentoAprovadoEncontrado) return "cumprido";
  if (p.pagamentoPendenteEncontrado) return "aguardar";
  return "descumprido";
}

/** Status finais de um estorno na lista `refunds` do Mercado Pago. */
const STATUS_ESTORNO_FINAL = new Set(["approved", "rejected", "cancelled", "canceled"]);

/**
 * Algum estorno do pagamento ainda em processamento no Mercado Pago: na resposta de
 * `GET /v1/payments/{id}`, a lista `refunds` tem um estorno com status `pending`,
 * `in_process` ou outro que não é final (`approved`, `rejected`, `cancelled`).
 * Enquanto isso, `transaction_amount_refunded` não diz se o valor voltou: o resultado
 * é indefinido (não pedir outro estorno, não contar tentativa, não dar por feito nem
 * por descumprido). Conservador com o que veio: um estorno da lista sem status (ou com
 * status desconhecido) conta como em processamento. Sem a lista `refunds` não há sinal de
 * estorno em andamento e a conferência segue como antes (`false`); senão uma mudança de
 * formato no MP pararia todos os estornos.
 */
export function estornoEmProcessamentoNoMp(pagamento: unknown): boolean {
  if (!pagamento || typeof pagamento !== "object") return true;
  const refunds = (pagamento as Record<string, unknown>).refunds;
  if (!Array.isArray(refunds)) return false;
  return refunds.some((r) => {
    if (!r || typeof r !== "object") return true;
    const status = (r as Record<string, unknown>).status;
    return typeof status !== "string" || !STATUS_ESTORNO_FINAL.has(status.toLowerCase());
  });
}

/**
 * Resposta 2xx do `POST /v1/payments/{id}/refunds`, pelo status do estorno criado:
 * `approved` → feito; `rejected`/`cancelled` → recusado (nada saiu); outro status ou
 * sem status (`in_process`, `pending`...) → indefinido (conferir depois no pagamento).
 */
export function resultadoEstornoCriado(corpo: unknown): "ok" | "recusado" | "indefinido" {
  const status =
    corpo && typeof corpo === "object" ? (corpo as Record<string, unknown>).status : undefined;
  const s = typeof status === "string" ? status.toLowerCase() : "";
  if (s === "approved") return "ok";
  if (s === "rejected" || s === "cancelled" || s === "canceled") return "recusado";
  return "indefinido";
}

/**
 * O estorno do acordo saiu no Mercado Pago quando o total reembolsado do pagamento
 * cresceu pelo menos o valor acordado desde antes do pedido de estorno.
 */
export function estornoConfirmadoNoMp(
  reembolsadoAgoraCentavos: number,
  reembolsadoAntesCentavos: number,
  valorCentavos: number,
): boolean {
  const agora = Number(reembolsadoAgoraCentavos);
  const antes = Number(reembolsadoAntesCentavos);
  const valor = Number(valorCentavos);
  if (!Number.isFinite(agora) || !Number.isFinite(antes) || !Number.isFinite(valor)) return false;
  if (valor <= 0) return false;
  return agora - antes >= valor;
}
