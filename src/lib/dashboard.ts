// ─── Dashboard: períodos, filtros e indicadores ───────────────────────────────
// Regras puras usadas pela tela Dashboard. A data de referência de um aluguel é
// o início previsto (data_inicio_prevista), como no restante dos relatórios.
// Receita e aluguéis confirmados contam só o que teve pagamento aprovado no
// Mercado Pago: a situação do pedido sozinha não basta (#195).

import { diferencaDiasISO, STATUS_DASHBOARD_ATIVOS } from './aluguel';

export type PapelDashboard = 'locador' | 'locatario';
export type MetricaSerie = 'valor' | 'quantidade';
export type FiltroSituacao = 'todas' | 'confirmados' | 'em_curso' | 'concluidos' | 'pendentes' | 'encerrados' | 'sem_pagamento';

export type Periodo =
  | { tipo: 'mes'; ano: number; mes: number } // mes: 0–11
  | { tipo: 'ano'; ano: number }
  | { tipo: 'intervalo'; de: string; ate: string } // 'AAAA-MM'
  | { tipo: 'tudo' };

export interface AluguelDashboard {
  idsolicitacao: number;
  iditem: number | null;
  idlocador: number;
  idlocatario: number;
  data_inicio_prevista: string;
  data_fim_prevista: string;
  valor_total_previsto: number | string;
  /** Valor líquido do locador em reais (split V1); fallback para valor_total_previsto no legado. */
  valor_locador?: number | string | null;
  /** Valor total pago pelo locatário em reais (com taxas); fallback para valor_total_previsto no legado. */
  valor_pago_locatario?: number | string | null;
  status: string;
  item_nome: string;
  categoria: string;
  /** Pagamento aprovado no Mercado Pago (transacao_aluguel em STATUS_PAGAMENTO_CONFIRMADO). */
  pago: boolean;
  /** Estornado ao locatário (parcial ou pelo acordo da reclamação), em centavos. */
  reembolsadoCentavos?: number;
  /** Indenização do acordo da reclamação paga pelo app (valor acordado), em centavos. */
  indenizacaoCentavos?: number;
}

export interface FiltrosDashboard {
  periodo: Periodo;
  categoria: string | null;
  iditem: number | null;
  situacao: FiltroSituacao;
}

export const MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
export const MESES_ABREV = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

const CONFIRMADOS = new Set<string>(STATUS_DASHBOARD_ATIVOS);

/** Mesma regra do banco para pagamento aprovado (gatilho do fluxo de aluguel). */
export const STATUS_PAGAMENTO_CONFIRMADO: ReadonlySet<string> = new Set(['pago', 'reembolsado_parcial']);

/** Situações que só valem com pagamento aprovado: sem ele, o aluguel não entra nelas. */
const EXIGE_PAGAMENTO = new Set<FiltroSituacao>(['confirmados', 'em_curso', 'concluidos']);
export const STATUS_POR_SITUACAO: Record<Exclude<FiltroSituacao, 'todas' | 'sem_pagamento'>, ReadonlySet<string>> = {
  confirmados: CONFIRMADOS,
  em_curso: new Set(['aprovado', 'aguardando_entrega', 'em_andamento', 'aguardando_devolucao', 'em_reclamacao']),
  concluidos: new Set(['concluido']),
  pendentes: new Set(['pendente', 'aguardando_pagamento']),
  encerrados: new Set(['cancelado', 'rejeitado']),
};

export const ROTULOS_SITUACAO: Record<FiltroSituacao, string> = {
  todas: 'Todas as situações',
  confirmados: 'Confirmados (pagos)',
  em_curso: 'Em curso',
  concluidos: 'Concluídos',
  pendentes: 'Aguardando aceite ou pagamento',
  encerrados: 'Cancelados e recusados',
  sem_pagamento: 'Sem pagamento confirmado',
};

// ── Datas ─────────────────────────────────────────────────────────────────────

const pad = (n: number) => String(n).padStart(2, '0');
export const chaveMes = (ano: number, mes: number) => `${ano}-${pad(mes + 1)}`;
const ultimoDia = (ano: number, mes: number) => new Date(Date.UTC(ano, mes + 1, 0)).getUTCDate();

function parseChaveMes(chave: string): { ano: number; mes: number } | null {
  const m = /^(\d{4})-(\d{2})$/.exec(chave);
  if (!m) return null;
  const mes = Number(m[2]) - 1;
  return mes >= 0 && mes <= 11 ? { ano: Number(m[1]), mes } : null;
}

function somarMeses(ano: number, mes: number, delta: number): { ano: number; mes: number } {
  const total = ano * 12 + mes + delta;
  return { ano: Math.floor(total / 12), mes: ((total % 12) + 12) % 12 };
}

function mesesEntre(de: { ano: number; mes: number }, ate: { ano: number; mes: number }): number {
  return (ate.ano - de.ano) * 12 + (ate.mes - de.mes);
}

/** Intervalo fechado [inicio, fim] em 'AAAA-MM-DD'; null para "todo o período". */
export function intervaloDoPeriodo(p: Periodo): { inicio: string; fim: string } | null {
  if (p.tipo === 'tudo') return null;
  if (p.tipo === 'mes') {
    return { inicio: `${chaveMes(p.ano, p.mes)}-01`, fim: `${chaveMes(p.ano, p.mes)}-${pad(ultimoDia(p.ano, p.mes))}` };
  }
  if (p.tipo === 'ano') return { inicio: `${p.ano}-01-01`, fim: `${p.ano}-12-31` };
  let de = parseChaveMes(p.de);
  let ate = parseChaveMes(p.ate);
  if (!de || !ate) return null;
  if (mesesEntre(de, ate) < 0) [de, ate] = [ate, de];
  return { inicio: `${chaveMes(de.ano, de.mes)}-01`, fim: `${chaveMes(ate.ano, ate.mes)}-${pad(ultimoDia(ate.ano, ate.mes))}` };
}

/** Período imediatamente anterior, com a mesma duração (para a comparação dos indicadores). */
export function periodoAnterior(p: Periodo): Periodo | null {
  if (p.tipo === 'tudo') return null;
  if (p.tipo === 'mes') {
    const a = somarMeses(p.ano, p.mes, -1);
    return { tipo: 'mes', ano: a.ano, mes: a.mes };
  }
  if (p.tipo === 'ano') return { tipo: 'ano', ano: p.ano - 1 };
  const de = parseChaveMes(p.de);
  const ate = parseChaveMes(p.ate);
  if (!de || !ate) return null;
  const [ini, fim] = mesesEntre(de, ate) >= 0 ? [de, ate] : [ate, de];
  const n = mesesEntre(ini, fim) + 1;
  const novoDe = somarMeses(ini.ano, ini.mes, -n);
  const novoAte = somarMeses(ini.ano, ini.mes, -1);
  return { tipo: 'intervalo', de: chaveMes(novoDe.ano, novoDe.mes), ate: chaveMes(novoAte.ano, novoAte.mes) };
}

/** Avança ou volta o período (setas do seletor). */
export function deslocarPeriodo(p: Periodo, delta: number): Periodo {
  if (p.tipo === 'mes') {
    const a = somarMeses(p.ano, p.mes, delta);
    return { tipo: 'mes', ano: a.ano, mes: a.mes };
  }
  if (p.tipo === 'ano') return { tipo: 'ano', ano: p.ano + delta };
  if (p.tipo === 'intervalo') {
    const de = parseChaveMes(p.de);
    const ate = parseChaveMes(p.ate);
    if (!de || !ate) return p;
    const n = (Math.abs(mesesEntre(de, ate)) + 1) * delta;
    const a = somarMeses(de.ano, de.mes, n);
    const b = somarMeses(ate.ano, ate.mes, n);
    return { tipo: 'intervalo', de: chaveMes(a.ano, a.mes), ate: chaveMes(b.ano, b.mes) };
  }
  return p;
}

export function rotuloPeriodo(p: Periodo, curto = false): string {
  if (p.tipo === 'tudo') return 'Todo o período';
  if (p.tipo === 'ano') return String(p.ano);
  if (p.tipo === 'mes') return curto ? `${MESES_ABREV[p.mes]}/${p.ano}` : `${MESES[p.mes]} de ${p.ano}`;
  const de = parseChaveMes(p.de);
  const ate = parseChaveMes(p.ate);
  if (!de || !ate) return 'Intervalo';
  const [a, b] = mesesEntre(de, ate) >= 0 ? [de, ate] : [ate, de];
  return `${MESES_ABREV[a.mes]}/${a.ano} a ${MESES_ABREV[b.mes]}/${b.ano}`;
}

export function periodoPadrao(hoje: Date, tipo: Periodo['tipo']): Periodo {
  const ano = hoje.getFullYear();
  const mes = hoje.getMonth();
  if (tipo === 'mes') return { tipo: 'mes', ano, mes };
  if (tipo === 'ano') return { tipo: 'ano', ano };
  if (tipo === 'intervalo') {
    const ini = somarMeses(ano, mes, -11);
    return { tipo: 'intervalo', de: chaveMes(ini.ano, ini.mes), ate: chaveMes(ano, mes) };
  }
  return { tipo: 'tudo' };
}

export function noPeriodo(data: string, p: Periodo): boolean {
  const iv = intervaloDoPeriodo(p);
  if (!iv) return p.tipo === 'tudo';
  const d = data.slice(0, 10);
  return d >= iv.inicio && d <= iv.fim;
}

// ── Filtros ───────────────────────────────────────────────────────────────────

export function situacaoConfere(s: Pick<AluguelDashboard, 'status' | 'pago'>, situacao: FiltroSituacao): boolean {
  if (situacao === 'todas') return true;
  if (situacao === 'sem_pagamento') return semPagamento(s);
  if (!STATUS_POR_SITUACAO[situacao].has(s.status)) return false;
  return !EXIGE_PAGAMENTO.has(situacao) || s.pago;
}

/**
 * Indenização de acordo recebida pelo locador (RF051), em centavos: o valor
 * pago menos a tarifa real do Mercado Pago, quando o webhook a gravou (pago
 * com o saldo da conta, a tarifa pode ser maior que a cobrada); sem a tarifa,
 * o valor acordado. Mesma regra de insights.v_receita_aluguel (20261229).
 */
export function indenizacaoRecebidaCentavos(
  acordadoCentavos: number,
  pagamento: { valor_centavos?: number | null; taxa_gateway_real_centavos?: number | null },
): number {
  const valor = Number(pagamento.valor_centavos);
  const taxa = pagamento.taxa_gateway_real_centavos;
  if (taxa !== null && taxa !== undefined && Number.isFinite(Number(taxa)) && Number.isFinite(valor)) {
    return valor - Number(taxa);
  }
  return acordadoCentavos;
}

/**
 * Pedido que avançou para aprovado, entrega ou concluído sem pagamento aprovado
 * no Mercado Pago (teste ou mudança feita fora do app). Não conta como receita.
 */
export function semPagamento(s: Pick<AluguelDashboard, 'status' | 'pago'>): boolean {
  return CONFIRMADOS.has(s.status) && !s.pago;
}

/** Aplica os filtros; `ignorar` permite calcular as opções de um filtro sem ele mesmo. */
export function filtrarAlugueis(
  lista: AluguelDashboard[],
  f: FiltrosDashboard,
  ignorar: Array<keyof FiltrosDashboard> = []
): AluguelDashboard[] {
  return lista.filter((s) => {
    if (!ignorar.includes('periodo') && !noPeriodo(s.data_inicio_prevista, f.periodo)) return false;
    if (!ignorar.includes('categoria') && f.categoria !== null && s.categoria !== f.categoria) return false;
    if (!ignorar.includes('iditem') && f.iditem !== null && s.iditem !== f.iditem) return false;
    if (!ignorar.includes('situacao') && !situacaoConfere(s, f.situacao)) return false;
    return true;
  });
}

export interface Opcao<T> { valor: T; rotulo: string; quantidade: number }

/** Opções dinâmicas: só aparecem categorias e itens com aluguéis nos demais filtros. */
export function opcoesDeFiltro(lista: AluguelDashboard[], f: FiltrosDashboard) {
  const porCategoria = new Map<string, number>();
  filtrarAlugueis(lista, f, ['categoria', 'iditem']).forEach((s) => porCategoria.set(s.categoria, (porCategoria.get(s.categoria) ?? 0) + 1));

  const porItem = new Map<number, { rotulo: string; quantidade: number }>();
  filtrarAlugueis(lista, f, ['iditem']).forEach((s) => {
    if (s.iditem === null) return;
    const atual = porItem.get(s.iditem);
    porItem.set(s.iditem, { rotulo: s.item_nome, quantidade: (atual?.quantidade ?? 0) + 1 });
  });

  const base = filtrarAlugueis(lista, f, ['situacao']);
  const situacoes = (Object.keys(ROTULOS_SITUACAO) as FiltroSituacao[])
    .map((sit) => ({
      valor: sit,
      rotulo: ROTULOS_SITUACAO[sit],
      quantidade: base.filter((s) => situacaoConfere(s, sit)).length,
    }))
    // "Sem pagamento confirmado" só aparece quando existe (ou está escolhido).
    .filter((o) => o.valor !== 'sem_pagamento' || o.quantidade > 0 || f.situacao === 'sem_pagamento');

  const ordenar = <T,>(a: Opcao<T>, b: Opcao<T>) => b.quantidade - a.quantidade || a.rotulo.localeCompare(b.rotulo, 'pt-BR');
  return {
    categorias: Array.from(porCategoria, ([valor, quantidade]) => ({ valor, rotulo: valor, quantidade })).sort(ordenar),
    itens: Array.from(porItem, ([valor, v]) => ({ valor, rotulo: v.rotulo, quantidade: v.quantidade })).sort(ordenar),
    situacoes,
  };
}

// ── Indicadores ───────────────────────────────────────────────────────────────

export interface Indicadores {
  solicitacoes: number;
  confirmados: number;
  valorConfirmado: number;
  valorConcluido: number;
  valorEmCurso: number;
  ticketMedio: number;
  mediaDias: number;
  taxaConfirmacao: number | null; // % das solicitações já decididas
  pendentes: number;
  emCurso: number;
  concluidos: number;
  cancelados: number;
  rejeitados: number;
  /** Pedidos que avançaram sem pagamento aprovado: ficam fora da receita e da taxa. */
  semPagamento: number;
}

const valorBrutoDoPapel = (s: AluguelDashboard, papel: PapelDashboard): number => {
  if (papel === 'locatario' && s.valor_pago_locatario !== null && s.valor_pago_locatario !== undefined) {
    const v = Number(s.valor_pago_locatario);
    if (Number.isFinite(v) && v > 0) return v;
  }
  if (papel === 'locador' && s.valor_locador !== null && s.valor_locador !== undefined) {
    const v = Number(s.valor_locador);
    if (Number.isFinite(v) && v > 0) return v;
  }
  return Number(s.valor_total_previsto) || 0;
};

const centavosOuZero = (v: number | null | undefined) => (Number.isFinite(Number(v)) ? Math.round(Number(v)) : 0);

/**
 * Valor líquido do aluguel para o papel, em reais: o que o locador recebeu (já
 * sem a taxa do AlugApp) ou o que o locatário pagou, menos o que foi estornado
 * ao locatário, mais a indenização do acordo paga pelo app (RF051).
 */
export const valorDoPapel = (s: AluguelDashboard, papel: PapelDashboard = 'locador'): number => {
  const bruto = Math.round(valorBrutoDoPapel(s, papel) * 100);
  return (bruto - centavosOuZero(s.reembolsadoCentavos) + centavosOuZero(s.indenizacaoCentavos)) / 100;
};

export function calcularIndicadores(
  lista: AluguelDashboard[],
  papel: PapelDashboard = 'locador'
): Indicadores {
  const conta = (sit: Exclude<FiltroSituacao, 'todas'>) => lista.filter((s) => situacaoConfere(s, sit));
  const confirmados = conta('confirmados');
  const valorConfirmado = confirmados.reduce((acc, s) => acc + valorDoPapel(s, papel), 0);
  const dias = confirmados.reduce((acc, s) => acc + Math.max(0, diferencaDiasISO(s.data_inicio_prevista, s.data_fim_prevista) ?? 0), 0);
  const pendentes = conta('pendentes').length;
  const qtdSemPagamento = lista.filter(semPagamento).length;
  const decididas = lista.length - pendentes - qtdSemPagamento;
  return {
    solicitacoes: lista.length,
    confirmados: confirmados.length,
    valorConfirmado,
    valorConcluido: conta('concluidos').reduce((acc, s) => acc + valorDoPapel(s, papel), 0),
    valorEmCurso: conta('em_curso').reduce((acc, s) => acc + valorDoPapel(s, papel), 0),
    ticketMedio: confirmados.length ? valorConfirmado / confirmados.length : 0,
    mediaDias: confirmados.length ? dias / confirmados.length : 0,
    taxaConfirmacao: decididas > 0 ? (confirmados.length / decididas) * 100 : null,
    pendentes,
    emCurso: conta('em_curso').length,
    concluidos: conta('concluidos').length,
    cancelados: lista.filter((s) => s.status === 'cancelado').length,
    rejeitados: lista.filter((s) => s.status === 'rejeitado').length,
    semPagamento: qtdSemPagamento,
  };
}

/** Variação percentual; null quando não há base de comparação. */
export function variacao(atual: number, anterior: number): number | null {
  if (!anterior) return null;
  return ((atual - anterior) / Math.abs(anterior)) * 100;
}

// ── Série temporal ────────────────────────────────────────────────────────────

export interface PontoSerie {
  chave: string;
  rotulo: string;
  rotuloLongo: string;
  valor: number;
  quantidade: number;
  /** Período para o qual o ponto "aprofunda" ao ser clicado (mês ou ano). */
  periodo: Periodo | null;
}

/**
 * Agrupa os aluguéis confirmados: por dia num mês, por mês num ano ou intervalo
 * de até 36 meses, e por ano em intervalos maiores ou em "todo o período".
 */
export function serieTemporal(
  lista: AluguelDashboard[],
  p: Periodo,
  hoje: Date = new Date(),
  papel: PapelDashboard = 'locador'
): PontoSerie[] {
  const confirmados = lista.filter((s) => situacaoConfere(s, 'confirmados'));
  const somar = (pontos: PontoSerie[], chaveDe: (d: string) => string) => {
    const idx = new Map(pontos.map((pt, i) => [pt.chave, i]));
    confirmados.forEach((s) => {
      const i = idx.get(chaveDe(s.data_inicio_prevista));
      if (i === undefined) return;
      pontos[i].valor += valorDoPapel(s, papel);
      pontos[i].quantidade += 1;
    });
    return pontos;
  };

  if (p.tipo === 'mes') {
    const n = ultimoDia(p.ano, p.mes);
    const pontos = Array.from({ length: n }, (_, i) => ({
      chave: `${chaveMes(p.ano, p.mes)}-${pad(i + 1)}`,
      rotulo: String(i + 1),
      rotuloLongo: `${pad(i + 1)}/${pad(p.mes + 1)}/${p.ano}`,
      valor: 0, quantidade: 0, periodo: null,
    }));
    return somar(pontos, (d) => d.slice(0, 10));
  }

  let ini: { ano: number; mes: number };
  let fim: { ano: number; mes: number };
  if (p.tipo === 'ano') {
    ini = { ano: p.ano, mes: 0 };
    fim = { ano: p.ano, mes: 11 };
  } else if (p.tipo === 'intervalo') {
    const iv = intervaloDoPeriodo(p);
    if (!iv) return [];
    ini = parseChaveMes(iv.inicio.slice(0, 7))!;
    fim = parseChaveMes(iv.fim.slice(0, 7))!;
  } else {
    const anos = confirmados.map((s) => Number(s.data_inicio_prevista.slice(0, 4))).filter((a) => a > 0);
    const a0 = anos.length ? Math.min(...anos) : hoje.getFullYear();
    const a1 = anos.length ? Math.max(...anos) : hoje.getFullYear();
    ini = { ano: a0, mes: 0 };
    fim = { ano: a1, mes: 11 };
  }

  const totalMeses = mesesEntre(ini, fim) + 1;
  if (p.tipo === 'tudo' || totalMeses > 36) {
    const pontos: PontoSerie[] = [];
    for (let a = ini.ano; a <= fim.ano; a++) {
      pontos.push({ chave: String(a), rotulo: String(a), rotuloLongo: String(a), valor: 0, quantidade: 0, periodo: { tipo: 'ano', ano: a } });
    }
    return somar(pontos, (d) => d.slice(0, 4));
  }

  const pontos: PontoSerie[] = Array.from({ length: totalMeses }, (_, i) => {
    const m = somarMeses(ini.ano, ini.mes, i);
    const varios = ini.ano !== fim.ano;
    return {
      chave: chaveMes(m.ano, m.mes),
      rotulo: varios ? `${MESES_ABREV[m.mes]}/${String(m.ano).slice(2)}` : MESES_ABREV[m.mes],
      rotuloLongo: `${MESES[m.mes]} de ${m.ano}`,
      valor: 0, quantidade: 0, periodo: { tipo: 'mes', ano: m.ano, mes: m.mes },
    };
  });
  return somar(pontos, (d) => d.slice(0, 7));
}

// ── Agrupamentos ──────────────────────────────────────────────────────────────

export interface LinhaRanking { chave: string; rotulo: string; valor: number; quantidade: number; participacao: number }

/** Ranking de aluguéis confirmados por categoria ou por item, com participação no valor. */
export function ranking(
  lista: AluguelDashboard[],
  por: 'categoria' | 'item',
  limite = 5,
  papel: PapelDashboard = 'locador'
): LinhaRanking[] {
  const mapa = new Map<string, LinhaRanking>();
  let total = 0;
  lista.filter((s) => situacaoConfere(s, 'confirmados')).forEach((s) => {
    const chave = por === 'categoria' ? s.categoria : String(s.iditem ?? 'removido');
    const rotulo = por === 'categoria' ? s.categoria : s.item_nome;
    const linha = mapa.get(chave) ?? { chave, rotulo, valor: 0, quantidade: 0, participacao: 0 };
    const valor = valorDoPapel(s, papel);
    linha.valor += valor;
    linha.quantidade += 1;
    total += valor;
    mapa.set(chave, linha);
  });
  return Array.from(mapa.values())
    .map((l) => ({ ...l, participacao: total ? (l.valor / total) * 100 : 0 }))
    .sort((a, b) => b.valor - a.valor || b.quantidade - a.quantidade)
    .slice(0, limite);
}

export interface LinhaAno { ano: number; solicitacoes: number; confirmados: number; valor: number; ticket: number }

export function resumoPorAno(lista: AluguelDashboard[], papel: PapelDashboard = 'locador'): LinhaAno[] {
  const mapa = new Map<number, LinhaAno>();
  lista.forEach((s) => {
    const ano = Number(s.data_inicio_prevista.slice(0, 4));
    if (!ano) return;
    const l = mapa.get(ano) ?? { ano, solicitacoes: 0, confirmados: 0, valor: 0, ticket: 0 };
    l.solicitacoes += 1;
    if (situacaoConfere(s, 'confirmados')) {
      l.confirmados += 1;
      l.valor += valorDoPapel(s, papel);
    }
    mapa.set(ano, l);
  });
  return Array.from(mapa.values())
    .map((l) => ({ ...l, ticket: l.confirmados ? l.valor / l.confirmados : 0 }))
    .sort((a, b) => b.ano - a.ano);
}

export function anosDisponiveis(lista: AluguelDashboard[], hoje: Date = new Date()): number[] {
  const anos = new Set<number>([hoje.getFullYear()]);
  lista.forEach((s) => {
    const a = Number(s.data_inicio_prevista.slice(0, 4));
    if (a) anos.add(a);
  });
  return Array.from(anos).sort((a, b) => b - a);
}

// ── Formatação ────────────────────────────────────────────────────────────────

export const formatarMoeda = (v: number) =>
  new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(v || 0);

/** Moeda compacta para eixos: R$ 950, R$ 1,2 mil, R$ 3,4 mi. */
export function formatarMoedaCompacta(v: number): string {
  const abs = Math.abs(v);
  const fmt = (n: number) => n.toLocaleString('pt-BR', { maximumFractionDigits: 1 });
  if (abs >= 1e6) return `R$ ${fmt(v / 1e6)} mi`;
  if (abs >= 1e3) return `R$ ${fmt(v / 1e3)} mil`;
  return `R$ ${fmt(v)}`;
}

export function formatarPercentual(v: number | null, casas = 0): string {
  if (v === null || !Number.isFinite(v)) return '—';
  return `${v.toLocaleString('pt-BR', { maximumFractionDigits: casas, minimumFractionDigits: casas })}%`;
}
