import { supabase } from './supabaseClient';
import { isNativeApp } from './deepLink';
import { extrairDetalhesErroEdgeFunction } from './pagamentos';
import { MotivoReclamacao, Papel } from './reclamacaoRegras';

/**
 * Reclamação no app (RF051, contrato v3 ou maior). Tudo passa por RPCs
 * security definer, que conferem parte, papel, status, janela, teto e prova
 * e recusam com a mensagem delas; o app mostra essa mensagem como veio.
 * Nenhuma chamada manda valor de estorno: o servidor usa o valor acordado.
 */

export type StatusReclamacao =
  | 'aberta'
  | 'pausada_mp'
  | 'aguardando_pagamento'
  | 'aguardando_estorno'
  | 'acordo_cumprido'
  | 'sem_acordo'
  | 'acordo_descumprido'
  | 'resolvida_no_mp';

export interface Reclamacao {
  idreclamacao: number;
  idsolicitacao: number;
  /** Quem abriu; a direção do dinheiro sai daqui (locador abriu: o locatário paga). */
  aberta_por: Papel;
  motivos: MotivoReclamacao[];
  descricao: string;
  teto_centavos: number;
  status: StatusReclamacao;
  valor_acordado_centavos: number | null;
  item_devolvido_em: string | null;
  devolucao_contestada_em: string | null;
  pausada_em: string | null;
  status_antes_pausa: string | null;
  por_fora_disponivel: boolean;
  por_fora_oferecido_em: string | null;
  recebido_confirmado_em: string | null;
  recebimento_negado_em: string | null;
  prazo_pagamento_em: string | null;
  quitacao_pedida_em: string | null;
  quitado_em: string | null;
  aberta_em: string;
  encerrada_em: string | null;
}

export type RespostaProposta = 'aceita' | 'recusada' | 'contraproposta' | 'expirada' | 'substituida';

export interface PropostaReclamacao {
  id: number;
  idreclamacao: number;
  rodada: number;
  /** Quem fez a proposta, pelo papel no aluguel. */
  autor: Papel;
  valor_centavos: number;
  mensagem: string | null;
  criada_em: string;
  prazo_em: string;
  resposta: RespostaProposta | null;
  respondida_em: string | null;
}

export type OrigemEstornoAutomatico = 'desistencia' | 'pagamento_apos_cancelamento' | 'pagamento_duplicado';
export type StatusEstornoAutomatico =
  | 'pendente'
  | 'feito'
  | 'falhou'
  | 'cumprido_por_fora'
  | 'recebimento_negado'
  | 'descumprido';

export interface EstornoAutomatico {
  id: number;
  idsolicitacao: number;
  mp_payment_id: string;
  origem: OrigemEstornoAutomatico;
  status: StatusEstornoAutomatico;
  tentativas: number;
  prazo_em: string | null;
  por_fora_disponivel: boolean;
  por_fora_oferecido_em: string | null;
  recebido_confirmado_em: string | null;
  recebimento_negado_em: string | null;
  quitado_em: string | null;
  criado_em: string;
  /** Valor a devolver, quando o servidor informar (a tabela pode não ter a coluna). */
  valor_centavos?: number | null;
}

/** Mesmo texto do banco (privado.fn_solicitacao_desistencia_pendente). */
export const MENSAGEM_DESISTENCIA_EM_ABERTO =
  'O estorno da desistência deste aluguel ainda não foi resolvido. O aluguel não pode seguir.';

/**
 * Estorno da desistência ainda em aberto (pendente, falhou, recebimento do por
 * fora negado ou descumprido sem quitação): o aluguel não segue, só pode ser
 * cancelado. A mesma regra de privado.desistencia_em_aberto (20261225).
 */
export function desistenciaEmAberto(estornos: EstornoAutomatico[]): boolean {
  return estornos.some(
    (e) =>
      e.origem === 'desistencia' &&
      (e.status === 'pendente' ||
        e.status === 'falhou' ||
        e.status === 'recebimento_negado' ||
        (e.status === 'descumprido' && !e.quitado_em)),
  );
}

/** De onde vem a dívida nas ações de dinheiro. */
export type TipoDivida = 'reclamacao' | 'estorno_automatico';

export type ResultadoAcao = { ok: boolean; erro?: string };

const MENSAGEM_SEM_CONEXAO = 'Não foi possível concluir agora. Confira a internet e tente de novo.';
export const MENSAGEM_ERRO_CARREGAR = 'Não foi possível carregar a reclamação. Tente novamente.';
const MENSAGEM_PAGAR_FALHOU = 'Não foi possível abrir o pagamento. Tente de novo.';

/** A mensagem do banco, como veio; falha de rede vira um texto simples. */
function mensagemDoBanco(error: { message?: string } | null | undefined): string {
  const msg = String(error?.message ?? '').trim();
  if (!msg || /failed to fetch|networkerror|load failed|network request failed/i.test(msg)) return MENSAGEM_SEM_CONEXAO;
  return msg;
}

async function chamarRpc(nome: string, parametros: Record<string, unknown>): Promise<{ ok: boolean; erro?: string; data?: unknown }> {
  try {
    const { data, error } = await supabase.rpc(nome, parametros);
    if (error) return { ok: false, erro: mensagemDoBanco(error) };
    return { ok: true, data };
  } catch {
    return { ok: false, erro: MENSAGEM_SEM_CONEXAO };
  }
}

async function acao(nome: string, parametros: Record<string, unknown>): Promise<ResultadoAcao> {
  const r = await chamarRpc(nome, parametros);
  return r.ok ? { ok: true } : { ok: false, erro: r.erro };
}

const numero = (v: unknown): number => Number(v);
const numeroOuNulo = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));

function lerReclamacao(r: any): Reclamacao {
  return {
    ...r,
    idreclamacao: numero(r.idreclamacao ?? r.id),
    idsolicitacao: numero(r.idsolicitacao),
    motivos: Array.isArray(r.motivos) ? r.motivos : [],
    descricao: String(r.descricao ?? ''),
    teto_centavos: numero(r.teto_centavos ?? 0),
    valor_acordado_centavos: numeroOuNulo(r.valor_acordado_centavos),
    por_fora_disponivel: Boolean(r.por_fora_disponivel),
  };
}

/** Rodada ímpar é de quem abriu; par, da outra parte (os papéis se invertem a cada contraproposta). */
function autorDaRodada(rodada: number, abertaPor: Papel): Papel {
  if (rodada % 2 === 1) return abertaPor;
  return abertaPor === 'locador' ? 'locatario' : 'locador';
}

function lerProposta(p: any, abertaPor: Papel | undefined): PropostaReclamacao {
  const rodada = numero(p.rodada);
  const autor: Papel =
    p.autor === 'locador' || p.autor === 'locatario' ? p.autor : autorDaRodada(rodada, abertaPor ?? 'locador');
  return {
    ...p,
    id: numero(p.id ?? p.idproposta),
    idreclamacao: numero(p.idreclamacao),
    rodada,
    autor,
    valor_centavos: numero(p.valor_centavos),
    mensagem: p.mensagem ?? null,
    resposta: p.resposta ?? null,
  };
}

function lerEstorno(e: any): EstornoAutomatico {
  return {
    ...e,
    id: numero(e.id),
    idsolicitacao: numero(e.idsolicitacao),
    mp_payment_id: String(e.mp_payment_id ?? ''),
    tentativas: numero(e.tentativas ?? 0),
    por_fora_disponivel: Boolean(e.por_fora_disponivel),
    valor_centavos: numeroOuNulo(e.valor_centavos),
  };
}

/**
 * Reclamações, propostas e estornos automáticos do aluguel. Falha de leitura
 * lança erro: quem chama não pode tratar como "nenhuma reclamação".
 */
export async function listarReclamacoes(idsolicitacao: number): Promise<{
  reclamacoes: Reclamacao[];
  propostas: PropostaReclamacao[];
  estornos: EstornoAutomatico[];
}> {
  const [rec, est] = await Promise.all([
    supabase.from('reclamacao').select('*').eq('idsolicitacao', idsolicitacao).order('aberta_em', { ascending: true }),
    supabase.from('estorno_automatico').select('*').eq('idsolicitacao', idsolicitacao).order('criado_em', { ascending: true }),
  ]);
  if (rec.error || est.error) throw new Error(MENSAGEM_ERRO_CARREGAR);
  const reclamacoes = ((rec.data as any[] | null) ?? []).map(lerReclamacao);
  const estornos = ((est.data as any[] | null) ?? []).map(lerEstorno);

  let propostas: PropostaReclamacao[] = [];
  if (reclamacoes.length > 0) {
    const abertaPor = new Map(reclamacoes.map((r) => [r.idreclamacao, r.aberta_por]));
    const prop = await supabase
      .from('reclamacao_proposta')
      .select('*')
      .in('idreclamacao', reclamacoes.map((r) => r.idreclamacao))
      .order('criada_em', { ascending: true });
    if (prop.error) throw new Error(MENSAGEM_ERRO_CARREGAR);
    propostas = ((prop.data as any[] | null) ?? []).map((p) => lerProposta(p, abertaPor.get(numero(p.idreclamacao))));
  }
  return { reclamacoes, propostas, estornos };
}

/** Valores congelados no contrato que a reclamação usa (teto e provas), ou null sem contrato. */
export interface ValoresContrato {
  versaoNumero: number;
  valorAluguel: number;
  valorReposicao: number;
  diariaAtraso: number;
  exigeVideo: boolean;
}

/** Lê contrato_aluguel pelas colunas liberadas ao app (select('*') falha por grant de coluna). */
export async function buscarValoresContrato(idsolicitacao: number): Promise<ValoresContrato | null> {
  const { data, error } = await supabase
    .from('contrato_aluguel')
    .select('idsolicitacao, versao_numero, valor_aluguel_centavos, valor_reposicao_centavos, diaria_atraso_centavos, exige_video')
    .eq('idsolicitacao', idsolicitacao)
    .maybeSingle();
  if (error) throw new Error(MENSAGEM_ERRO_CARREGAR);
  if (!data) return null;
  const c = data as any;
  return {
    versaoNumero: numero(c.versao_numero),
    valorAluguel: numero(c.valor_aluguel_centavos),
    valorReposicao: numero(c.valor_reposicao_centavos),
    diariaAtraso: numero(c.diaria_atraso_centavos),
    exigeVideo: Boolean(c.exige_video),
  };
}

export interface ProvaSemReclamacao {
  id: string;
  tipo: 'foto' | 'video';
}

/**
 * Provas que eu registrei neste momento e que ainda não estão em nenhuma
 * reclamação: são as que vão junto ao abrir, acrescentar dano ou registrar
 * a devolução. Falha de leitura lança erro.
 */
export async function buscarProvasSemReclamacao(
  idsolicitacao: number,
  autor: number,
  momento: 'reclamacao' | 'devolucao_reclamacao'
): Promise<ProvaSemReclamacao[]> {
  const { data, error } = await supabase
    .from('evidencia')
    .select('id, tipo')
    .eq('idsolicitacao', idsolicitacao)
    .eq('momento', momento)
    .eq('autor', autor)
    .is('idreclamacao', null)
    .not('registrado_em', 'is', null)
    .order('registrado_em', { ascending: true });
  if (error) throw new Error('Não foi possível carregar as provas. Tente novamente.');
  return ((data as any[] | null) ?? []).map((p) => ({ id: String(p.id), tipo: p.tipo === 'video' ? 'video' : 'foto' }));
}

export async function abrirReclamacao(p: {
  idsolicitacao: number;
  motivos: MotivoReclamacao[];
  descricao: string;
  valorCentavos: number;
  mensagem: string;
  evidencias: string[];
}): Promise<{ ok: boolean; erro?: string; id?: number }> {
  const r = await chamarRpc('abrir_reclamacao', {
    p_idsolicitacao: p.idsolicitacao,
    p_motivos: p.motivos,
    p_descricao: p.descricao,
    p_valor_centavos: p.valorCentavos,
    p_mensagem: p.mensagem,
    p_evidencias: p.evidencias,
  });
  if (!r.ok) return { ok: false, erro: r.erro };
  const id = Number(r.data);
  return Number.isFinite(id) && id > 0 ? { ok: true, id } : { ok: true };
}

export function responderProposta(
  idproposta: number,
  resposta: 'aceita' | 'recusada' | 'contraproposta',
  valorCentavos?: number,
  mensagem?: string
): Promise<ResultadoAcao> {
  return acao('responder_proposta', {
    p_idproposta: idproposta,
    p_resposta: resposta,
    p_valor_centavos: valorCentavos ?? null,
    p_mensagem: mensagem ?? null,
  });
}

export function acrescentarDano(
  idreclamacao: number,
  valorCentavos: number,
  mensagem: string,
  evidencias: string[]
): Promise<ResultadoAcao> {
  return acao('acrescentar_dano', {
    p_idreclamacao: idreclamacao,
    p_valor_centavos: valorCentavos,
    p_mensagem: mensagem,
    p_evidencias: evidencias,
  });
}

export function registrarDevolucaoReclamacao(idreclamacao: number, evidencias: string[]): Promise<ResultadoAcao> {
  return acao('registrar_devolucao_reclamacao', { p_idreclamacao: idreclamacao, p_evidencias: evidencias });
}

export function contestarDevolucao(idreclamacao: number): Promise<ResultadoAcao> {
  return acao('contestar_devolucao', { p_idreclamacao: idreclamacao });
}

/** Meios aceitos pela indenização (o valor final soma a tarifa do meio escolhido). */
export type MetodoIndenizacao = 'pix' | 'cartao_credito';

/**
 * Checkout do Mercado Pago para o locatário pagar o acordo (ou quitar um
 * acordo descumprido). Respostas 409 do servidor: codigo 'por_fora' (conta do
 * locador sem Mercado Pago: o pagamento por fora foi liberado) e
 * 'por_fora_aguardando' (já há pagamento por fora informado esperando a
 * resposta de quem recebe; não se paga de novo).
 */
export async function pagarIndenizacao(
  idreclamacao: number,
  metodo: MetodoIndenizacao = 'pix'
): Promise<{ ok: true; checkoutUrl: string } | { ok: false; porFora: boolean; erro: string; codigo?: string }> {
  try {
    const { data, error } = await supabase.functions.invoke('mp-criar-pagamento-indenizacao', {
      body: { idreclamacao, origem: isNativeApp() ? 'app' : 'web', metodo_escolhido: metodo },
    });
    if (error || !data?.checkout_url) {
      const det = error
        ? await extrairDetalhesErroEdgeFunction(error, MENSAGEM_PAGAR_FALHOU)
        : {
            mensagem: data?.error ? String(data.error) : MENSAGEM_PAGAR_FALHOU,
            codigo: data?.codigo ? String(data.codigo) : null,
          };
      return {
        ok: false,
        porFora: det.codigo === 'por_fora',
        erro: det.mensagem,
        ...(det.codigo ? { codigo: det.codigo } : {}),
      };
    }
    return { ok: true, checkoutUrl: String(data.checkout_url) };
  } catch {
    return { ok: false, porFora: false, erro: MENSAGEM_PAGAR_FALHOU };
  }
}

export function tentarEstornoDeNovo(tipo: TipoDivida, id: number): Promise<ResultadoAcao> {
  return acao('tentar_estorno_de_novo', { p_tipo: tipo, p_id: id });
}

export function oferecerPorFora(tipo: TipoDivida, id: number): Promise<ResultadoAcao> {
  return acao('oferecer_pagamento_por_fora', { p_tipo: tipo, p_id: id });
}

export function confirmarRecebimentoPorFora(tipo: TipoDivida, id: number): Promise<ResultadoAcao> {
  return acao('confirmar_recebimento_por_fora', { p_tipo: tipo, p_id: id });
}

export function negarRecebimentoPorFora(tipo: TipoDivida, id: number): Promise<ResultadoAcao> {
  return acao('negar_recebimento_por_fora', { p_tipo: tipo, p_id: id });
}
