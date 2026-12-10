import { supabase } from './supabaseClient';

/**
 * Contrato de cada aluguel (RF049). O texto e o hash saem só do servidor
 * (migration 20261217_contrato_aluguel.sql): o app mostra a prévia, devolve o
 * hash que a pessoa viu e mostra o contrato gravado.
 */

export interface PreviaContrato {
  texto: string;
  hash: string;
  versao: string;
}

export interface ContratoAluguel {
  idsolicitacao: number;
  texto: string;
  hash_sha256: string;
  versao_modelo: string;
  versao_numero: number;
  valor_reposicao_centavos: number;
  /** Item com motor, bateria ou partes móveis: as provas pedem vídeo além da foto (contrato v2 ou maior). */
  exige_video: boolean;
  aceite_locatario_em: string;
  aceite_locador_em: string | null;
  /** Nome completo e CPF mascarado das partes; só existe depois do pagamento. */
  anexo_identificacao: string | null;
}

export type ResumoContrato = Pick<
  ContratoAluguel,
  'idsolicitacao' | 'valor_reposicao_centavos' | 'aceite_locador_em' | 'versao_numero' | 'exige_video'
>;

/**
 * O app lê contrato_aluguel por grant de coluna: os IPs dos aceites e o anexo
 * completo (cifrado e o hash dele) não são liberados, então select('*') falha.
 */
const COLUNAS_CONTRATO =
  'idsolicitacao, texto, hash_sha256, versao_modelo, versao_numero, valor_reposicao_centavos, exige_video, aceite_locatario_em, aceite_locador_em, anexo_identificacao';
const COLUNAS_RESUMO = 'idsolicitacao, valor_reposicao_centavos, aceite_locador_em, versao_numero, exige_video';

/** A partir do contrato v2, entrega, recebimento e devolução exigem as provas novas (RF050). */
export function usaProvasNovas(contrato: Pick<ContratoAluguel, 'versao_numero'> | null | undefined): boolean {
  return Number(contrato?.versao_numero ?? 0) >= 2;
}

export const MENSAGEM_CONTRATO_ATUALIZADO = 'O contrato foi atualizado. Revise e aceite de novo.';
/** Falha ao registrar (aceite do locador ou pedido) por motivo desconhecido. */
const MENSAGEM_ERRO_PADRAO = 'Não foi possível registrar o contrato. Tente novamente.';
/** Falha ao abrir (prévia ou leitura do contrato): rede ou motivo desconhecido. */
export const MENSAGEM_ERRO_ABRIR = 'Não foi possível abrir o contrato. Tente novamente.';

/**
 * Mensagens do servidor sobre o contrato, mostradas como vêm (texto inteiro):
 * as de 20261217_contrato_aluguel.sql e as de calcular_valor_aluguel
 * (20261125_fluxo_aluguel_blindagem.sql), que a prévia chama.
 */
const MENSAGENS_DO_SERVIDOR = [
  MENSAGEM_CONTRATO_ATUALIZADO,
  'Atualize o AlugApp para pedir este aluguel.',
  'Item não encontrado',
  'Período de aluguel inválido',
  'Item inválido ou sem preço diário definido',
  'Locador ou locatário não encontrado.',
  'Este anúncio ainda não tem valor de reposição. O locador precisa completar o anúncio.',
  'O valor de reposição deste anúncio precisa ser de R$ 1,00 a R$ 1.000.000,00. O locador precisa corrigir o anúncio.',
  'Este anúncio ainda não tem o aviso de que o AlugApp não cobra caução. O locador precisa completar o anúncio.',
  'O contrato está indisponível no momento. Tente de novo mais tarde.',
  'Entre na sua conta para ver o contrato.',
  'Entre na sua conta para aceitar o contrato.',
  'Sua conta está bloqueada. Fale com o suporte do AlugApp.',
  'Você não pode alugar o próprio anúncio.',
  'Este anúncio foi removido pelo anunciante',
  'O contrato mudou. Abra de novo e aceite.',
  'Apenas o locador do pedido pode aceitar este contrato.',
  'Este pedido não tem contrato para aceitar.',
  'O contrato só pode ser aceito enquanto o pedido está pendente.',
  'Leia e aceite o contrato antes de aceitar o pedido.',
  'Não é permitido alterar o contrato aceito.',
  // Restrição por acordo descumprido (20261227_restricao_conta.sql): na prévia e no pedido.
  'Sua conta está restrita até você quitar um acordo. Veja no Chat.',
  'Este anúncio não está recebendo pedidos no momento.',
];

/** A mensagem pode vir com prefixo ou contexto junto; basta conter uma das conhecidas. */
function mensagemConhecida(msg: string): string | null {
  const texto = String(msg ?? '');
  return MENSAGENS_DO_SERVIDOR.find((m) => texto.includes(m)) ?? null;
}

/** true quando o erro veio das regras do contrato (e não, por exemplo, das datas do pedido). */
export function ehErroContrato(msg: string): boolean {
  return mensagemConhecida(msg) !== null;
}

/** true quando o texto mudou entre a prévia e o pedido: o app reabre a prévia. */
export function contratoFoiAtualizado(msg: string): boolean {
  return mensagemConhecida(msg) === MENSAGEM_CONTRATO_ATUALIZADO;
}

/** Erro no aceite ou no pedido: a mensagem do servidor, se for uma das conhecidas; senão uma genérica. */
export function mensagemErroContrato(msg: string): string {
  return mensagemConhecida(msg) ?? MENSAGEM_ERRO_PADRAO;
}

/** Erro na prévia: a mensagem do servidor, se for uma das conhecidas; senão "não foi possível abrir". */
export function mensagemErroPrevia(msg: string): string {
  return mensagemConhecida(msg) ?? MENSAGEM_ERRO_ABRIR;
}

/** Texto e hash do contrato que valeria para este anúncio e estas datas. */
export async function buscarPreviaContrato(
  iditem: number,
  inicio: string,
  fim: string,
): Promise<{ ok: true; previa: PreviaContrato } | { ok: false; erro: string }> {
  try {
    const { data, error } = await supabase.rpc('previa_contrato', {
      p_iditem: iditem,
      p_inicio: inicio,
      p_fim: fim,
    });
    if (error || !data?.texto || !data?.hash) {
      return { ok: false, erro: mensagemErroPrevia(error?.message ?? '') };
    }
    return { ok: true, previa: { texto: data.texto, hash: data.hash, versao: data.versao } };
  } catch {
    return { ok: false, erro: MENSAGEM_ERRO_ABRIR };
  }
}

/** Aceite do locador; data, hora e IP ficam no servidor. Repetir não muda nada. */
export async function aceitarContrato(idsolicitacao: number, hash: string): Promise<{ ok: boolean; erro?: string }> {
  const { error } = await supabase.rpc('aceitar_contrato', { p_idsolicitacao: idsolicitacao, p_hash: hash });
  if (error) return { ok: false, erro: mensagemErroContrato(error.message) };
  return { ok: true };
}

/**
 * Contrato gravado do pedido, ou null quando o pedido não tem contrato.
 * Se a leitura falhar (rede, permissão), lança erro: quem chama não pode
 * tratar a falha como "pedido sem contrato".
 */
export async function buscarContrato(idsolicitacao: number): Promise<ContratoAluguel | null> {
  const { data, error } = await supabase
    .from('contrato_aluguel')
    .select(COLUNAS_CONTRATO)
    .eq('idsolicitacao', idsolicitacao)
    .maybeSingle();
  if (error) throw new Error(error.message || MENSAGEM_ERRO_ABRIR);
  return (data as unknown as ContratoAluguel | null) ?? null;
}

/** Valor de reposição, aceite do locador e versão dos pedidos com contrato, por id do pedido. */
export async function buscarResumosContratos(ids: number[]): Promise<Record<number, ResumoContrato>> {
  if (ids.length === 0) return {};
  try {
    const { data, error } = await supabase
      .from('contrato_aluguel')
      .select(COLUNAS_RESUMO)
      .in('idsolicitacao', ids);
    if (error || !Array.isArray(data)) return {};
    const resumos: Record<number, ResumoContrato> = {};
    for (const linha of data as unknown as ResumoContrato[]) resumos[Number(linha.idsolicitacao)] = linha;
    return resumos;
  } catch {
    return {};
  }
}
