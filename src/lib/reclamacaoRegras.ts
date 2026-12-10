import { formatarValorCentavosBRL } from './notificacoes';

/**
 * Regras da reclamação que a tela usa para decidir o que oferecer (RF051,
 * contrato v3 ou maior). O banco é a autoridade: as RPCs conferem tudo de
 * novo (janela, teto, prova, rodada) e recusam com a mensagem delas.
 *
 * Datas em Brasília. O Brasil não tem horário de verão desde 2019, então
 * 00:00 de uma data é sempre UTC−3, como no servidor (America/Sao_Paulo).
 */

export type Papel = 'locador' | 'locatario';
export type MotivoReclamacao = 'nao_funciona' | 'nao_entregue' | 'dano' | 'atraso' | 'nao_devolvido';

export const ROTULO_MOTIVO: Record<MotivoReclamacao, string> = {
  nao_funciona: 'Chegou sem funcionar',
  nao_entregue: 'Não foi entregue',
  dano: 'Voltou com dano',
  atraso: 'Devolvido com atraso',
  nao_devolvido: 'Não foi devolvido',
};

export interface DadosJanela {
  status: string;
  papel: Papel;
  agora: Date;
  /** "AAAA-MM-DD" */
  dataInicio: string;
  /** "AAAA-MM-DD" */
  dataFim: string;
  entregaRegistradaEm: string | null;
  devolucaoInformadaEm: string | null;
}

const HORA_MS = 3_600_000;
const DIA_MS = 24 * HORA_MS;
const OFFSET_BRASILIA_MS = 3 * HORA_MS;
const DATA_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Recebimento confirmado sozinho 48 h depois do mais tardio entre o início e a entrega. */
export const PRAZO_CONFIRMACAO_RECEBIMENTO_MS = 48 * HORA_MS;
/** O locador reclama (ou confirma) até 48 h depois da devolução informada. */
export const PRAZO_RECLAMAR_DEVOLUCAO_MS = 48 * HORA_MS;
/** Sem devolução informada, "não foi devolvido" a partir de 7 dias depois do fim. */
export const DIAS_PARA_NAO_DEVOLVIDO = 7;
/** Contestar a devolução registrada na reclamação, ou acrescentar dano: 48 h. */
export const PRAZO_DEPOIS_DA_DEVOLUCAO_MS = 48 * HORA_MS;
/** Propostas por reclamação; na última só cabe aceitar ou recusar. */
export const MAXIMO_RODADAS = 3;

/** Instante de 00:00 de uma data "AAAA-MM-DD" em Brasília. */
export function inicioDoDiaBrasilia(data: string): number {
  return Date.parse(`${data.slice(0, 10)}T00:00:00-03:00`);
}

/** Data "AAAA-MM-DD" em Brasília de uma data ou de um instante ISO; '' se inválido. */
export function dataBrasilia(valor: string): string {
  if (DATA_RE.test(valor)) return valor;
  const ms = Date.parse(valor);
  if (Number.isNaN(ms)) return '';
  return new Date(ms - OFFSET_BRASILIA_MS).toISOString().slice(0, 10);
}

function instante(valor: string | null): number {
  return valor ? Date.parse(valor) : Number.NaN;
}

/** Fim do prazo da confirmação automática do recebimento (ms), ou NaN sem datas. */
export function fimConfirmacaoRecebimento(dataInicio: string, entregaRegistradaEm: string | null): number {
  const inicio = inicioDoDiaBrasilia(dataInicio);
  const entrega = instante(entregaRegistradaEm);
  const base = Number.isNaN(entrega) ? inicio : Math.max(inicio, entrega);
  return base + PRAZO_CONFIRMACAO_RECEBIMENTO_MS;
}

/** Dias de atraso: dias de calendário (Brasília) entre o fim previsto e a devolução, nunca negativos. */
export function diasAtraso(dataFim: string, dataDevolucao: string): number {
  const fim = dataBrasilia(dataFim);
  const devolucao = dataBrasilia(dataDevolucao);
  if (!fim || !devolucao) return 0;
  const dias = Math.round((Date.parse(`${devolucao}T00:00:00Z`) - Date.parse(`${fim}T00:00:00Z`)) / DIA_MS);
  return Math.max(0, dias);
}

/**
 * Motivos que esta parte pode abrir agora (tabela "Quem abre e quando" do
 * desenho). Locatário: no recebimento ("não funciona") e, a partir do início,
 * "não entregue", até a confirmação automática. Locador: nas 48 h depois da
 * devolução informada ("dano", "atraso" se ela veio depois do fim, "não
 * devolvido"); sem devolução informada, "não devolvido" a partir de 7 dias
 * depois do fim. Com o aluguel já em reclamação (a outra parte abriu antes),
 * a janela conta do mesmo fato.
 */
export function motivosDisponiveis(d: DadosJanela): MotivoReclamacao[] {
  const agora = d.agora.getTime();

  if (d.papel === 'locatario') {
    // Em "aprovado" o locatário usa a desistência; depois do recebimento, a janela dele acabou.
    if (d.status !== 'aguardando_entrega') return [];
    if (agora > fimConfirmacaoRecebimento(d.dataInicio, d.entregaRegistradaEm)) return [];
    return agora >= inicioDoDiaBrasilia(d.dataInicio) ? ['nao_funciona', 'nao_entregue'] : ['nao_funciona'];
  }

  const devolucao = instante(d.devolucaoInformadaEm);
  if (!Number.isNaN(devolucao) && (d.status === 'aguardando_devolucao' || d.status === 'em_reclamacao')) {
    if (agora > devolucao + PRAZO_RECLAMAR_DEVOLUCAO_MS) return [];
    const motivos: MotivoReclamacao[] = ['dano'];
    if (diasAtraso(d.dataFim, d.devolucaoInformadaEm as string) > 0) motivos.push('atraso');
    motivos.push('nao_devolvido');
    return motivos;
  }

  if (d.status === 'em_andamento' || d.status === 'em_reclamacao') {
    const abre = inicioDoDiaBrasilia(d.dataFim) + DIAS_PARA_NAO_DEVOLVIDO * DIA_MS;
    return agora >= abre ? ['nao_devolvido'] : [];
  }
  return [];
}

/** Prova (foto; + vídeo se o contrato exige) é obrigatória em "não funciona" e "dano". */
export function provaObrigatoria(motivos: MotivoReclamacao[]): boolean {
  return motivos.includes('nao_funciona') || motivos.includes('dano');
}

/**
 * Teto do valor pedido, a partir dos valores congelados no contrato.
 * Locador: reposição (se "dano" ou "não devolvido") + diária de atraso × dias.
 * Locatário: o valor do aluguel.
 */
export function tetoCentavos(p: {
  papel: Papel;
  motivos: MotivoReclamacao[];
  valorAluguel: number;
  valorReposicao: number;
  diariaAtraso: number;
  diasAtraso: number;
}): number {
  if (p.papel === 'locatario') return p.valorAluguel;
  const comReposicao = p.motivos.includes('dano') || p.motivos.includes('nao_devolvido');
  return (comReposicao ? p.valorReposicao : 0) + p.diariaAtraso * Math.max(0, p.diasAtraso);
}

/** null quando o valor serve; senão a mensagem (a mesma do servidor para valor fora da faixa). */
export function validarValorProposta(valorCentavos: number, teto: number): string | null {
  if (!Number.isInteger(valorCentavos)) return 'Use um valor em centavos inteiros.';
  if (valorCentavos < 1 || valorCentavos > teto) {
    return `Informe um valor entre R$ 0,01 e o teto de ${formatarValorCentavosBRL(teto)}.`;
  }
  return null;
}

/** Nas rodadas 1 e 2 cabe contraproposta; na 3ª só aceitar ou recusar. */
export function rodadaPermiteContraproposta(rodada: number): boolean {
  return rodada < MAXIMO_RODADAS;
}

/**
 * Valor digitado em reais ("600", "600,00", "1.234,56", "1.234", "R$ 10,5")
 * em centavos. Mais de duas casas decimais dão um número quebrado, que
 * validarValorProposta recusa; texto que não é número dá NaN.
 */
export function reaisTextoParaCentavos(texto: string): number {
  let t = texto.replace(/R\$/gi, '').replace(/\s/g, '');
  // Vírgula é a casa decimal; sem vírgula, "1.234" é milhar e "10.5" é decimal.
  if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, '');
  const m = /^(\d+)(?:\.(\d+))?$/.exec(t);
  if (!m) return Number.NaN;
  const decimais = m[2] ?? '';
  return Number(m[1]) * 100 + Number(`${decimais.slice(0, 2).padEnd(2, '0')}.${decimais.slice(2) || '0'}`);
}

/** "17/01/2027 às 10:00", sempre no horário de Brasília. */
export function formatarPrazo(iso: string): string {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return '';
  const t = new Date(ms - OFFSET_BRASILIA_MS).toISOString();
  return `${t.slice(8, 10)}/${t.slice(5, 7)}/${t.slice(0, 4)} às ${t.slice(11, 16)}`;
}

export interface DadosPorFora {
  por_fora_oferecido_em: string | null;
  recebido_confirmado_em: string | null;
  recebimento_negado_em: string | null;
}

/**
 * Quando quem paga informou o pagamento por fora e quem recebe ainda não
 * respondeu; null se não há o que esperar. Depois de "Não recebi" num acordo
 * ou estorno já descumprido, ou no estorno automático com o recebimento
 * negado, o aviso antigo não conta mais: quem paga pode informar de novo (a
 * mesma regra de public.oferecer_pagamento_por_fora).
 */
export function porForaAguardandoResposta(d: DadosPorFora): string | null {
  if (!d.por_fora_oferecido_em || d.recebido_confirmado_em || d.recebimento_negado_em) return null;
  return d.por_fora_oferecido_em;
}

/** "faltam 2 dias e 3 h", "faltam 5 h", "faltam 20 min" ou "prazo encerrado". */
export function tempoRestante(prazoIso: string, agora: Date): string {
  const falta = Date.parse(prazoIso) - agora.getTime();
  if (!Number.isFinite(falta) || falta <= 0) return 'prazo encerrado';
  const dias = Math.floor(falta / DIA_MS);
  const horas = Math.floor((falta % DIA_MS) / HORA_MS);
  if (dias > 0) return `faltam ${dias} ${dias === 1 ? 'dia' : 'dias'}${horas > 0 ? ` e ${horas} h` : ''}`;
  if (horas > 0) return `faltam ${horas} h`;
  return `faltam ${Math.max(1, Math.ceil(falta / 60_000))} min`;
}
