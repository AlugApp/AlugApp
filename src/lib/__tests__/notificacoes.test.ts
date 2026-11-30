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
});
