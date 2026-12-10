import {
  contarNaoLidas,
  ehNotificacaoFinanceira,
  formatarTempoRelativo,
  formatarValorCentavosBRL,
  NOTIFICACAO_VISUAL_CONFIG,
  obterVisualNotificacao,
} from '../notificacoes';

describe('Helpers de notificações da plataforma', () => {
  test('[AUT-056] formatarValorCentavosBRL formata centavos em Real brasileiro', () => {
    expect(formatarValorCentavosBRL(1500)).toBe('R$ 15,00');
    expect(formatarValorCentavosBRL(10000)).toBe('R$ 100,00');
    expect(formatarValorCentavosBRL(0)).toBe('R$ 0,00');
    expect(formatarValorCentavosBRL(null)).toBeNull();
  });

  test('[AUT-057] formatarTempoRelativo formata intervalos corretamente', () => {
    const base = new Date('2026-11-25T15:00:00-03:00');
    expect(formatarTempoRelativo('2026-11-25T14:59:40-03:00', base)).toBe('Agora');
    expect(formatarTempoRelativo('2026-11-25T14:48:00-03:00', base)).toBe('12 min');
    expect(formatarTempoRelativo('2026-11-25T12:00:00-03:00', base)).toBe('3 h');
    expect(formatarTempoRelativo('2026-11-24T12:00:00-03:00', base)).toBe('Ontem');
  });

  test('[AUT-058] contarNaoLidas e configuração visual cobrem pagamento e estorno', () => {
    expect(contarNaoLidas([{ lida: false }, { lida: true }, { lida: false }])).toBe(2);
    expect(NOTIFICACAO_VISUAL_CONFIG.estorno_confirmado.label).toBe('Estorno');
    expect(NOTIFICACAO_VISUAL_CONFIG.estorno_confirmado.toastType).toBe('success');
    expect(NOTIFICACAO_VISUAL_CONFIG.pagamento_aprovado.label).toBe('Pagamento');
    expect(obterVisualNotificacao('desconhecido').label).toBe('Atualização');
    expect(ehNotificacaoFinanceira('estorno_confirmado')).toBe(true);
    expect(ehNotificacaoFinanceira('solicitacao_nova')).toBe(false);
  });

  // RF051/RF052/RF053 — todos os tipos que as migrations 20261223 a 20261228 gravam em notificacoes_app.
  test('[AUT-229] todos os tipos novos da reclamação têm visual', () => {
    const tipos = [
      'reclamacao_aberta', 'reclamacao_proposta', 'reclamacao_acordo', 'reclamacao_sem_acordo',
      'reclamacao_devolucao_registrada', 'reclamacao_devolucao_contestada', 'reclamacao_pausada',
      'reclamacao_retomada', 'reclamacao_resolvida_mp', 'acordo_pagamento_pendente', 'acordo_cumprido',
      'acordo_descumprido', 'por_fora_oferecido', 'por_fora_negado', 'restricao_aplicada', 'restricao_removida',
      'pedido_locador_indisponivel', 'acordo_possivel_pagamento_em_dobro',
      'estorno_automatico_falhou', 'recebimento_confirmado_automatico', 'aluguel_concluido_automatico',
      'prazo_reclamacao_24h', 'prazo_reclamacao_vencido', 'confirmacao_automatica_24h', 'provas_serao_apagadas',
    ];
    tipos.forEach((tipo) => {
      const v = NOTIFICACAO_VISUAL_CONFIG[tipo];
      expect(v).toBeDefined();
      expect(v.label).not.toBe('');
      expect(v.badgeBg).toMatch(/^bg-/);
      expect(v.badgeText).toMatch(/^text-/);
      expect(v.dotColor).toMatch(/^bg-/);
    });
    expect(NOTIFICACAO_VISUAL_CONFIG.reclamacao_aberta.label).toBe('Reclamação');
    expect(NOTIFICACAO_VISUAL_CONFIG.acordo_descumprido.toastType).toBe('warning');
  });
});
