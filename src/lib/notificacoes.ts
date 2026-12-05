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
};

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
