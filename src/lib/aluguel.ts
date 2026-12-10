// ─── Regras de negócio de preço, datas e máquina de estados do aluguel ─────────

const DIA_MS = 86400000;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const DIAS_SEMANA_PLURAL = [
  'Domingos',
  'Segundas-feiras',
  'Terças-feiras',
  'Quartas-feiras',
  'Quintas-feiras',
  'Sextas-feiras',
  'Sábados',
];

export interface ReservaAtiva {
  data_inicio_prevista: string;
  data_fim_prevista: string;
}

export const STATUS_ATIVOS_FLUXO = [
  'aguardando_pagamento',
  'aprovado',
  'aguardando_entrega',
  'em_andamento',
  'aguardando_devolucao',
  // Reclamação aberta (RF051): o aluguel continua em andamento até ela acabar.
  'em_reclamacao',
] as const;

export const STATUS_ALUGUEL_ATIVOS_E_PENDENTES = [
  'pendente',
  ...STATUS_ATIVOS_FLUXO,
] as const;

export const STATUS_DASHBOARD_ATIVOS = [
  'aprovado',
  'aguardando_entrega',
  'em_andamento',
  'aguardando_devolucao',
  'em_reclamacao',
  'concluido',
] as const;

export const STATUS_CHAT_ATIVO = new Set<string>([
  'pendente',
  'aguardando_pagamento',
  'aprovado',
  'aguardando_entrega',
  'em_andamento',
  'aguardando_devolucao',
  // Durante a reclamação as partes negociam pelo Chat (RF051).
  'em_reclamacao',
  'moderacao',
]);

export const STATUS_TERMINAIS = new Set<string>(['concluido', 'cancelado', 'rejeitado']);

export const STATUS_ACAO_LOCADOR = new Set<string>([
  'pendente',
  'aprovado',
  'aguardando_devolucao',
]);

export const STATUS_ACAO_LOCATARIO = new Set<string>([
  'aguardando_pagamento',
  'aguardando_entrega',
]);

export const STATUS_ALUGUEL_CONFIG: Record<
  string,
  { label: string; color: string; bg: string; badgeCls: string }
> = {
  pendente:             { label: 'Pendente',       color: 'text-yellow-700', bg: 'bg-yellow-50',  badgeCls: 'bg-yellow-100 text-yellow-700' },
  aguardando_pagamento: { label: 'Ag. Pagamento',  color: 'text-amber-700',  bg: 'bg-amber-50',   badgeCls: 'bg-amber-100 text-amber-700' },
  aprovado:             { label: 'Aprovado',       color: 'text-blue-700',   bg: 'bg-blue-50',    badgeCls: 'bg-blue-100 text-blue-700' },
  aguardando_entrega:   { label: 'Ag. Entrega',    color: 'text-orange-600', bg: 'bg-orange-50',  badgeCls: 'bg-orange-100 text-orange-700' },
  em_andamento:         { label: 'Em Andamento',   color: 'text-indigo-600', bg: 'bg-indigo-50',  badgeCls: 'bg-indigo-100 text-indigo-700' },
  aguardando_devolucao: { label: 'Ag. Devolução',  color: 'text-purple-700', bg: 'bg-purple-50',  badgeCls: 'bg-purple-100 text-purple-700' },
  em_reclamacao:        { label: 'Em reclamação', color: 'text-orange-700', bg: 'bg-orange-50',  badgeCls: 'bg-orange-100 text-orange-800' },
  concluido:            { label: 'Concluído',     color: 'text-green-700',  bg: 'bg-green-50',   badgeCls: 'bg-green-100 text-green-700' },
  rejeitado:            { label: 'Rejeitado',      color: 'text-red-600',    bg: 'bg-red-50',     badgeCls: 'bg-red-100 text-red-600' },
  cancelado:            { label: 'Cancelado',      color: 'text-gray-500',   bg: 'bg-gray-100',   badgeCls: 'bg-gray-100 text-gray-500' },
  moderacao:            { label: 'Moderação',      color: 'text-slate-700',  bg: 'bg-slate-100',  badgeCls: 'bg-slate-100 text-slate-700' },
};

export function precisaAcaoUsuario(status: string, role: 'locador' | 'locatario'): boolean {
  return role === 'locador' ? STATUS_ACAO_LOCADOR.has(status) : STATUS_ACAO_LOCATARIO.has(status);
}

/** Formata Date no fuso local como "AAAA-MM-DD" (sem desvio UTC de toISOString). */
export function formatarDataLocal(date: Date = new Date()): string {
  const ano = date.getFullYear();
  const mes = String(date.getMonth() + 1).padStart(2, '0');
  const dia = String(date.getDate()).padStart(2, '0');
  return `${ano}-${mes}-${dia}`;
}

/** Valida formato estrito "AAAA-MM-DD" e existência real no calendário (ex.: rejeita 2026-02-31). */
export function ehDataISOValida(data: string): boolean {
  if (!ISO_DATE_RE.test(data)) return false;
  const [ano, mes, dia] = data.split('-').map(Number);
  const dt = new Date(Date.UTC(ano, mes - 1, dia));
  return (
    dt.getUTCFullYear() === ano &&
    dt.getUTCMonth() === mes - 1 &&
    dt.getUTCDate() === dia
  );
}

function isoParaUtcMs(data: string): number {
  const [ano, mes, dia] = data.split('-').map(Number);
  return Date.UTC(ano, mes - 1, dia);
}

/** Diferença em dias civis (fim - inicio). Retorna null se alguma data for inválida. */
export function diferencaDiasISO(inicio: string, fim: string): number | null {
  if (!ehDataISOValida(inicio) || !ehDataISOValida(fim)) return null;
  return Math.round((isoParaUtcMs(fim) - isoParaUtcMs(inicio)) / DIA_MS);
}

/** Extrai os dias da semana bloqueados de forma recorrente (sentinelas "REC:<0-6>"). */
export function parseSentinels(datas: string[]): number[] {
  return datas
    .filter((d) => d.startsWith('REC:'))
    .map((d) => Number(d.split(':')[1]))
    .filter((n) => Number.isInteger(n) && n >= 0 && n <= 6);
}

/** Remove datas pontuais anteriores a `hoje`, preservando regras recorrentes ("REC:*"). */
export function limparDatasPassadas(datas: string[], hoje: string = formatarDataLocal()): string[] {
  return datas.filter((d) => d.startsWith('REC:') || (ehDataISOValida(d) && d >= hoje));
}

/** Gera legenda legível para qualquer combinação de dias da semana recorrentes bloqueados. */
export function descreverDiasRecorrentes(datas: string[]): string | null {
  const dias = Array.from(new Set(parseSentinels(datas))).sort((a, b) => a - b);
  if (dias.length === 0) return null;
  if (dias.length === 2 && dias[0] === 0 && dias[1] === 6) {
    return 'Finais de semana sempre indisponíveis.';
  }
  const nomes = dias.map((d) => DIAS_SEMANA_PLURAL[d]);
  if (nomes.length === 1) return `${nomes[0]} sempre indisponíveis.`;
  return `${nomes.slice(0, -1).join(', ')} e ${nomes[nomes.length - 1]} sempre indisponíveis.`;
}

/**
 * Indica se o período [inicio, fim] (datas "AAAA-MM-DD") contém alguma data
 * indisponível pontual, algum dia da semana bloqueado de forma recorrente,
 * ou um intervalo inválido/invertido.
 */
export function rangeContemIndisponivel(
  datasIndisponiveis: string[],
  inicio: string,
  fim: string
): boolean {
  if (!inicio || !fim) return false;
  if (!ehDataISOValida(inicio) || !ehDataISOValida(fim) || fim < inicio) return true;

  const startMs = isoParaUtcMs(inicio);
  const endMs = isoParaUtcMs(fim);

  for (const ds of datasIndisponiveis) {
    if (ds.startsWith('REC:')) continue;
    if (!ehDataISOValida(ds)) continue;
    const ms = isoParaUtcMs(ds);
    if (ms >= startMs && ms <= endMs) return true;
  }

  const recorrentes = parseSentinels(datasIndisponiveis);
  if (recorrentes.length > 0) {
    for (let ms = startMs; ms <= endMs; ms += DIA_MS) {
      if (recorrentes.includes(new Date(ms).getUTCDay())) return true;
    }
  }
  return false;
}

/** Verifica se [inicio, fim] sobrepõe alguma reserva já ativa do item. */
export function periodoSobrepoeReservas(
  reservasAtivas: ReservaAtiva[],
  inicio: string,
  fim: string
): boolean {
  if (!ehDataISOValida(inicio) || !ehDataISOValida(fim)) return false;
  return reservasAtivas.some(
    (r) =>
      ehDataISOValida(r.data_inicio_prevista) &&
      ehDataISOValida(r.data_fim_prevista) &&
      inicio <= r.data_fim_prevista &&
      fim >= r.data_inicio_prevista
  );
}

/** Validação completa de período para impedir qualquer erro lógico de data antes do envio. */
export function validarPeriodoAluguel(params: {
  inicio: string;
  fim: string;
  datasIndisponiveis?: string[];
  reservasAtivas?: ReservaAtiva[];
  hoje?: string;
  maxDias?: number;
  maxAntecedenciaDias?: number;
  /** Último dia em que o anúncio vale (#198): a devolução não pode passar dele. */
  ultimoDia?: string | null;
}): { valido: true; dias: number } | { valido: false; erro: string } {
  const {
    inicio,
    fim,
    datasIndisponiveis = [],
    reservasAtivas = [],
    hoje = formatarDataLocal(),
    maxDias = 365,
    maxAntecedenciaDias = 365,
    ultimoDia = null,
  } = params;

  if (!inicio || !fim) {
    return { valido: false, erro: 'Preencha as datas de início e devolução.' };
  }
  if (!ehDataISOValida(inicio) || !ehDataISOValida(fim)) {
    return { valido: false, erro: 'Data inválida. Verifique o calendário informado.' };
  }
  if (ehDataISOValida(hoje) && inicio < hoje) {
    return { valido: false, erro: 'A data de início não pode estar no passado.' };
  }
  const antecedencia = ehDataISOValida(hoje) ? diferencaDiasISO(hoje, inicio) : 0;
  if (antecedencia !== null && antecedencia > maxAntecedenciaDias) {
    return {
      valido: false,
      erro: `A data de início pode ter no máximo ${maxAntecedenciaDias} dias de antecedência.`,
    };
  }
  const dias = diferencaDiasISO(inicio, fim);
  if (dias === null || dias <= 0) {
    return { valido: false, erro: 'Data de devolução deve ser após a data de início.' };
  }
  if (dias > maxDias) {
    return { valido: false, erro: `O período máximo por solicitação é de ${maxDias} dias.` };
  }
  if (ultimoDia && ehDataISOValida(ultimoDia) && fim > ultimoDia) {
    const [a, m, d] = ultimoDia.split('-');
    return { valido: false, erro: `O anúncio vale até ${d}/${m}/${a}: escolha uma devolução até essa data.` };
  }
  if (rangeContemIndisponivel(datasIndisponiveis, inicio, fim)) {
    return { valido: false, erro: 'O período selecionado contém datas indisponíveis.' };
  }
  if (periodoSobrepoeReservas(reservasAtivas, inicio, fim)) {
    return { valido: false, erro: 'O período selecionado conflita com uma reserva ativa deste item.' };
  }

  return { valido: true, dias };
}

/** Calcula quantidade de diárias e valor base previsto. Retorna null se o período for inválido. */
export function calcularTotal(
  inicio: string,
  fim: string,
  valorDiario: number
): { dias: number; total: number } | null {
  if (!inicio || !fim) return null;
  const dias = diferencaDiasISO(inicio, fim);
  if (dias === null || dias <= 0) return null;
  const diarioCentavos = Math.round(Number(valorDiario) * 100);
  if (!Number.isFinite(diarioCentavos) || diarioCentavos < 0) return null;
  return { dias, total: (dias * diarioCentavos) / 100 };
}

/**
 * Calcula o valor total considerando blocos mensais (30d) e semanais (7d) com desconto,
 * operando sempre em centavos inteiros para evitar imprecisões de ponto flutuante.
 */
export function calcularTotalComDesconto(
  inicio: string,
  fim: string,
  valorDiario: number,
  valorSemanal?: number | null,
  valorMensal?: number | null
): {
  dias: number;
  total: number;
  totalBase: number;
  economia: number;
  meses: number;
  semanas: number;
  diasAvulsos: number;
  resumo: string;
} | null {
  const base = calcularTotal(inicio, fim, valorDiario);
  if (!base) return null;

  const { dias } = base;
  const diarioCents = Math.round(Number(valorDiario) * 100);
  const totalBaseCents = dias * diarioCents;

  const semanalInformado = Number(valorSemanal);
  const mensalInformado = Number(valorMensal);

  const semanalCents =
    Number.isFinite(semanalInformado) && semanalInformado > 0
      ? Math.min(Math.round(semanalInformado * 100), diarioCents * 7)
      : diarioCents * 7;

  const mensalCents =
    Number.isFinite(mensalInformado) && mensalInformado > 0
      ? Math.min(Math.round(mensalInformado * 100), diarioCents * 30)
      : diarioCents * 30;

  const meses = Math.floor(dias / 30);
  const restoMes = dias % 30;
  const semanas = Math.floor(restoMes / 7);
  const diasAvulsos = restoMes % 7;

  const totalCents = meses * mensalCents + semanas * semanalCents + diasAvulsos * diarioCents;
  const economiaCents = Math.max(0, totalBaseCents - totalCents);

  const partes: string[] = [];
  if (meses > 0) partes.push(`${meses} ${meses === 1 ? 'mês' : 'meses'}`);
  if (semanas > 0) partes.push(`${semanas} ${semanas === 1 ? 'semana' : 'semanas'}`);
  if (diasAvulsos > 0) partes.push(`${diasAvulsos} ${diasAvulsos === 1 ? 'diária' : 'diárias'}`);

  return {
    dias,
    total: totalCents / 100,
    totalBase: totalBaseCents / 100,
    economia: economiaCents / 100,
    meses,
    semanas,
    diasAvulsos,
    resumo: partes.join(' + '),
  };
}

/**
 * Calcula os valores semanal (7 diárias) e mensal (30 diárias), base e com desconto percentual.
 * Descontos inválidos/vazios são tratados como 0%.
 */
export function calcularPrecosPeriodo(
  diario: number,
  descontoSemanalPct: string | number,
  descontoMensalPct: string | number
) {
  const semanalBase = diario > 0 ? +(diario * 7).toFixed(2) : 0;
  const mensalBase = diario > 0 ? +(diario * 30).toFixed(2) : 0;
  const semanalFinal =
    semanalBase > 0 ? +(semanalBase * (1 - (Number(descontoSemanalPct) || 0) / 100)).toFixed(2) : 0;
  const mensalFinal =
    mensalBase > 0 ? +(mensalBase * (1 - (Number(descontoMensalPct) || 0) / 100)).toFixed(2) : 0;
  return { semanalBase, mensalBase, semanalFinal, mensalFinal };
}
