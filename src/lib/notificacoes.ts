export interface NotificacaoApp {
  id: number;
  idusuario: number;
  idsolicitacao: number | null;
  tipo: string;
  titulo: string;
  mensagem: string;
  mp_payment_id: string | null;
  valor_centavos: number | null;
  lida: boolean;
  criado_em: string;
}

export interface NotificacaoVisualConfig {
  badgeBg: string;
  badgeText: string;
  dotColor: string;
  label: string;
  toastType: 'success' | 'info' | 'warning';
}

// As classes ficam escritas por inteiro: o Tailwind só gera as que encontra no código.
const CORES = {
  orange: { badgeBg: 'bg-orange-100', badgeText: 'text-orange-700', dotColor: 'bg-orange-500' },
  teal: { badgeBg: 'bg-teal-100', badgeText: 'text-teal-700', dotColor: 'bg-teal-500' },
  slate: { badgeBg: 'bg-slate-100', badgeText: 'text-slate-700', dotColor: 'bg-slate-400' },
  purple: { badgeBg: 'bg-purple-100', badgeText: 'text-purple-700', dotColor: 'bg-purple-500' },
  red: { badgeBg: 'bg-red-100', badgeText: 'text-red-700', dotColor: 'bg-red-500' },
  indigo: { badgeBg: 'bg-indigo-100', badgeText: 'text-indigo-700', dotColor: 'bg-indigo-500' },
  green: { badgeBg: 'bg-green-100', badgeText: 'text-green-700', dotColor: 'bg-green-500' },
  amber: { badgeBg: 'bg-amber-100', badgeText: 'text-amber-700', dotColor: 'bg-amber-500' },
} as const;

function visual(
  cor: keyof typeof CORES,
  label: string,
  toastType: NotificacaoVisualConfig['toastType'],
): NotificacaoVisualConfig {
  return { ...CORES[cor], label, toastType };
}

export const NOTIFICACAO_VISUAL_CONFIG: Record<string, NotificacaoVisualConfig> = {
  pagamento_aprovado: {
    badgeBg: 'bg-green-100',
    badgeText: 'text-green-700',
    dotColor: 'bg-green-500',
    label: 'Pagamento',
    toastType: 'success',
  },
  estorno_confirmado: {
    badgeBg: 'bg-emerald-100',
    badgeText: 'text-emerald-700',
    dotColor: 'bg-emerald-500',
    label: 'Estorno',
    toastType: 'success',
  },
  estorno_parcial: {
    badgeBg: 'bg-amber-100',
    badgeText: 'text-amber-700',
    dotColor: 'bg-amber-500',
    label: 'Estorno Parcial',
    toastType: 'warning',
  },
  pagamento_em_disputa: {
    badgeBg: 'bg-red-100',
    badgeText: 'text-red-700',
    dotColor: 'bg-red-500',
    label: 'Disputa',
    toastType: 'warning',
  },
  pagamento_expirado: {
    badgeBg: 'bg-amber-100',
    badgeText: 'text-amber-700',
    dotColor: 'bg-amber-500',
    label: 'Expirado',
    toastType: 'warning',
  },
  solicitacao_nova: {
    badgeBg: 'bg-blue-100',
    badgeText: 'text-blue-700',
    dotColor: 'bg-blue-500',
    label: 'Nova Solicitação',
    toastType: 'info',
  },
  // Primeira mensagem de um interessado na conversa antes do aluguel (#184)
  conversa_nova: {
    badgeBg: 'bg-sky-100',
    badgeText: 'text-sky-700',
    dotColor: 'bg-sky-500',
    label: 'Pergunta',
    toastType: 'info',
  },
  // Favoritos (#191): a diária de um item favoritado baixou.
  favorito_preco: {
    badgeBg: 'bg-rose-100',
    badgeText: 'text-rose-700',
    dotColor: 'bg-rose-500',
    label: 'Favorito',
    toastType: 'success',
  },
  solicitacao_aceita: {
    badgeBg: 'bg-blue-100',
    badgeText: 'text-blue-700',
    dotColor: 'bg-blue-500',
    label: 'Aceito',
    toastType: 'success',
  },
  solicitacao_recusada: {
    badgeBg: 'bg-red-100',
    badgeText: 'text-red-700',
    dotColor: 'bg-red-500',
    label: 'Recusado',
    toastType: 'info',
  },
  entrega_pronta: {
    badgeBg: 'bg-indigo-100',
    badgeText: 'text-indigo-700',
    dotColor: 'bg-indigo-500',
    label: 'Entrega',
    toastType: 'success',
  },
  entrega_confirmada: {
    badgeBg: 'bg-indigo-100',
    badgeText: 'text-indigo-700',
    dotColor: 'bg-indigo-500',
    label: 'Em Andamento',
    toastType: 'success',
  },
  devolucao_informada: {
    badgeBg: 'bg-amber-100',
    badgeText: 'text-amber-700',
    dotColor: 'bg-amber-500',
    label: 'Devolução',
    toastType: 'info',
  },
  aluguel_concluido: {
    badgeBg: 'bg-green-100',
    badgeText: 'text-green-700',
    dotColor: 'bg-green-500',
    label: 'Concluído',
    toastType: 'success',
  },
  aluguel_cancelado: {
    badgeBg: 'bg-gray-100',
    badgeText: 'text-gray-700',
    dotColor: 'bg-gray-400',
    label: 'Cancelado',
    toastType: 'info',
  },
  // ── Reclamação (Entrega 3): rito ──
  reclamacao_aberta: visual('orange', 'Reclamação', 'warning'),
  reclamacao_proposta: visual('orange', 'Proposta', 'info'),
  reclamacao_acordo: visual('teal', 'Acordo', 'success'),
  reclamacao_sem_acordo: visual('slate', 'Sem acordo', 'info'),
  reclamacao_devolucao_registrada: visual('purple', 'Devolução', 'info'),
  reclamacao_devolucao_contestada: visual('orange', 'Contestação', 'warning'),
  reclamacao_pausada: visual('red', 'Pausada', 'warning'),
  reclamacao_retomada: visual('orange', 'Retomada', 'info'),
  reclamacao_resolvida_mp: visual('slate', 'Encerrada', 'info'),
  recebimento_confirmado_automatico: visual('indigo', 'Recebimento', 'info'),
  aluguel_concluido_automatico: visual('green', 'Concluído', 'success'),
  // ── Reclamação (Entrega 3): dinheiro e restrição ──
  acordo_pagamento_pendente: visual('amber', 'Pagar acordo', 'warning'),
  acordo_cumprido: visual('green', 'Acordo cumprido', 'success'),
  acordo_descumprido: visual('red', 'Acordo descumprido', 'warning'),
  por_fora_oferecido: visual('amber', 'Pagamento por fora', 'warning'),
  por_fora_negado: visual('red', 'Por fora negado', 'warning'),
  // Indenização paga pelo app com um pagamento por fora informado e sem resposta.
  acordo_possivel_pagamento_em_dobro: visual('amber', 'Pago em dobro?', 'warning'),
  estorno_automatico_falhou: visual('red', 'Estorno falhou', 'warning'),
  restricao_aplicada: visual('red', 'Conta restrita', 'warning'),
  restricao_removida: visual('green', 'Restrição removida', 'success'),
  pedido_locador_indisponivel: visual('amber', 'Pedido parado', 'warning'),
  // ── Avisos de prazo (sem categoria: sempre aparecem) ──
  prazo_reclamacao_24h: visual('amber', 'Prazo', 'warning'),
  prazo_reclamacao_vencido: visual('red', 'Prazo vencido', 'warning'),
  confirmacao_automatica_24h: visual('amber', 'Prazo', 'info'),
  provas_serao_apagadas: visual('amber', 'Provas', 'warning'),
};

/**
 * Avisos do servidor que acompanham a volta do aluguel a 'concluido' (fim da
 * reclamação ou conclusão automática). Com eles, o aviso genérico "Aluguel
 * concluído" da mudança de status não aparece de novo.
 */
export const TIPOS_QUE_CONCLUEM: ReadonlySet<string> = new Set([
  'aluguel_concluido_automatico', 'reclamacao_sem_acordo', 'acordo_cumprido', 'acordo_descumprido', 'reclamacao_resolvida_mp',
]);

const VISUAL_PADRAO: NotificacaoVisualConfig = {
  badgeBg: 'bg-blue-100',
  badgeText: 'text-blue-700',
  dotColor: 'bg-blue-500',
  label: 'Atualização',
  toastType: 'info',
};

export function obterVisualNotificacao(tipo: string): NotificacaoVisualConfig {
  return NOTIFICACAO_VISUAL_CONFIG[tipo] ?? VISUAL_PADRAO;
}

export function ehNotificacaoFinanceira(tipo: string): boolean {
  return (
    tipo === 'pagamento_aprovado' ||
    tipo === 'estorno_confirmado' ||
    tipo === 'estorno_parcial' ||
    tipo === 'pagamento_em_disputa'
  );
}

export function formatarValorCentavosBRL(centavos: number | null | undefined): string | null {
  if (centavos === null || centavos === undefined || !Number.isFinite(centavos)) return null;
  return `R$ ${(centavos / 100).toFixed(2).replace('.', ',')}`;
}

export function formatarTempoRelativo(iso: string, now: Date = new Date()): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const diffMin = Math.floor((now.getTime() - date.getTime()) / 60000);
  if (diffMin < 1) return 'Agora';
  if (diffMin < 60) return `${diffMin} min`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours} h`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays === 1) return 'Ontem';
  return `${String(date.getDate()).padStart(2, '0')}/${String(date.getMonth() + 1).padStart(2, '0')}`;
}

export function contarNaoLidas(lista: Pick<NotificacaoApp, 'lida'>[]): number {
  return lista.filter((n) => !n.lida).length;
}
