jest.mock('../supabaseClient', () => ({ supabase: {} }));

import {
  AluguelHistorico,
  PagamentoHistorico,
  contarPorFiltroAluguel,
  diasDoPeriodo,
  filtrarAlugueis,
  filtrarPagamentos,
  filtrarPorPapel,
  grupoStatusPagamento,
  ordenarAlugueis,
  ordenarPagamentos,
  resumirPagamentos,
  situacaoPagamentoAluguel,
  traduzirMotivoPagamento,
  STATUS_POR_FILTRO_ALUGUEL,
} from '../historico';
import { STATUS_ALUGUEL_ATIVOS_E_PENDENTES, STATUS_ALUGUEL_CONFIG } from '../aluguel';

const aluguel = (id: number, extra: Partial<AluguelHistorico> = {}): AluguelHistorico => ({
  idsolicitacao: id,
  iditem: id * 10,
  idlocador: 1,
  idlocatario: 2,
  data_solicitacao: `2026-11-${String(id).padStart(2, '0')}T10:00:00Z`,
  data_inicio_prevista: '2026-12-01',
  data_fim_prevista: '2026-12-03',
  valor_total_previsto: 100,
  status: 'concluido',
  item_nome: `Item ${id}`,
  outra_parte_nome: 'Pessoa',
  ...extra,
});

const pag = (status: string, valor: number, extra: Partial<PagamentoHistorico> = {}): PagamentoHistorico => ({
  idsolicitacao: 1,
  status_mp: status,
  valor_centavos: valor,
  ...extra,
});

describe('Histórico de aluguéis e pagamentos (RF024, RF039)', () => {
  test('[AUT-067] separa os aluguéis por papel e filtra por situação e busca sem acento', () => {
    const lista = [
      aluguel(1, { status: 'em_andamento', item_nome: 'Furadeira Bosch' }),
      aluguel(2, { status: 'cancelado', item_nome: 'Barraca', outra_parte_nome: 'João Araújo' }),
      aluguel(3, { idlocador: 2, idlocatario: 1, status: 'aguardando_pagamento' }),
    ];

    expect(filtrarPorPapel(lista, 1, 'locador').map((s) => s.idsolicitacao)).toEqual([1, 2]);
    expect(filtrarPorPapel(lista, 1, 'locatario').map((s) => s.idsolicitacao)).toEqual([3]);

    expect(filtrarAlugueis(lista, 'andamento').map((s) => s.idsolicitacao)).toEqual([1]);
    expect(filtrarAlugueis(lista, 'encerrados').map((s) => s.idsolicitacao)).toEqual([2]);
    expect(filtrarAlugueis(lista, 'pendentes').map((s) => s.idsolicitacao)).toEqual([3]);
    expect(filtrarAlugueis(lista, 'todos', 'joao araujo').map((s) => s.idsolicitacao)).toEqual([2]);
    expect(filtrarAlugueis(lista, 'todos', 'FURADEIRA').map((s) => s.idsolicitacao)).toEqual([1]);
    expect(filtrarAlugueis(lista, 'todos', '#3').map((s) => s.idsolicitacao)).toEqual([3]);

    expect(contarPorFiltroAluguel(lista)).toEqual({ todos: 3, pendentes: 1, andamento: 1, concluidos: 0, encerrados: 1 });
  });

  test('[AUT-068] resumo soma só o que foi pago e desconta estornos totais e parciais', () => {
    const r = resumirPagamentos([
      pag('approved', 10000),
      pag('approved', 5000, { valor_reembolsado_centavos: 2000 }),
      pag('refunded', 3000),
      pag('rejected', 9900),
      pag('cancelled', 9900),
      pag('pending', 4000),
    ]);

    expect(r.tentativas).toBe(6);
    expect(r.aprovadas).toBe(2);
    expect(r.recusadas).toBe(2);
    expect(r.pendentes).toBe(1);
    expect(r.pagoCentavos).toBe(18000);
    expect(r.estornadoCentavos).toBe(5000);
    expect(r.liquidoCentavos).toBe(13000);
  });

  test('[AUT-069] traduz motivos de recusa do Mercado Pago e agrupa os status', () => {
    expect(traduzirMotivoPagamento('cc_rejected_insufficient_amount')).toBe('Saldo ou limite insuficiente');
    expect(traduzirMotivoPagamento('insufficient_amount')).toBe('Saldo ou limite insuficiente');
    expect(traduzirMotivoPagamento('cc_rejected_bad_filled_security_code')).toBe('Código de segurança inválido');
    expect(traduzirMotivoPagamento('expired')).toBe('Prazo de pagamento expirado');
    expect(traduzirMotivoPagamento('codigo_novo_desconhecido')).toBeNull();
    expect(traduzirMotivoPagamento(null)).toBeNull();

    expect(grupoStatusPagamento('approved')).toBe('aprovado');
    expect(grupoStatusPagamento('in_process')).toBe('pendente');
    expect(grupoStatusPagamento('cancelled')).toBe('recusado');
    expect(grupoStatusPagamento('charged_back')).toBe('estornado');
  });

  test('[AUT-070] ordena por data e valor e resume a situação do pagamento de cada aluguel', () => {
    const lista = [aluguel(1, { valor_total_previsto: 50 }), aluguel(3, { valor_total_previsto: 20 }), aluguel(2, { valor_total_previsto: 300 })];
    expect(ordenarAlugueis(lista, 'recentes').map((s) => s.idsolicitacao)).toEqual([3, 2, 1]);
    expect(ordenarAlugueis(lista, 'antigos').map((s) => s.idsolicitacao)).toEqual([1, 2, 3]);
    expect(ordenarAlugueis(lista, 'maior_valor').map((s) => s.idsolicitacao)).toEqual([2, 1, 3]);

    const tentativas = [
      pag('rejected', 100, { mp_payment_id: 'a', atualizado_em: '2026-12-01T10:00:00Z' }),
      pag('approved', 100, { mp_payment_id: 'b', pago_em: '2026-12-01T11:00:00Z' }),
    ];
    expect(ordenarPagamentos(tentativas, 'recentes').map((p) => p.mp_payment_id)).toEqual(['b', 'a']);
    expect(filtrarPagamentos(tentativas, 'recusados').map((p) => p.mp_payment_id)).toEqual(['a']);
    expect(filtrarPagamentos(tentativas, 'todos', 'furadeira', new Map([[1, 'Furadeira Bosch']]))).toHaveLength(2);

    expect(situacaoPagamentoAluguel(undefined)).toBeNull();
    expect(situacaoPagamentoAluguel([tentativas[0]])).toBe('recusado');
    expect(situacaoPagamentoAluguel(tentativas)).toBe('aprovado');
    expect(situacaoPagamentoAluguel([...tentativas, pag('refunded', 100)])).toBe('estornado');

    expect(diasDoPeriodo('2026-12-01', '2026-12-03')).toBe(2);
    expect(diasDoPeriodo('2026-12-01', '2026-12-01')).toBe(1);
  });

  // RF051 — reclamação: o aluguel continua em andamento enquanto ela não acaba.
  test('[AUT-231] histórico mostra "Em reclamação" entre os aluguéis em andamento', () => {
    const lista = [aluguel(1, { status: 'em_reclamacao' }), aluguel(2, { status: 'concluido' })];
    expect(STATUS_POR_FILTRO_ALUGUEL.andamento).toContain('em_reclamacao');
    expect(filtrarAlugueis(lista, 'andamento').map((s) => s.idsolicitacao)).toEqual([1]);
    expect(contarPorFiltroAluguel(lista)).toEqual({ todos: 2, pendentes: 0, andamento: 1, concluidos: 1, encerrados: 0 });
    expect(STATUS_ALUGUEL_CONFIG.em_reclamacao.label).toBe('Em reclamação');
    // Conta como aluguel em aberto: o anúncio e a conversa não podem ser apagados.
    expect(STATUS_ALUGUEL_ATIVOS_E_PENDENTES).toContain('em_reclamacao');
  });
});
