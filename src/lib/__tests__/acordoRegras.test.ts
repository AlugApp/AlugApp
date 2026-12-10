// Módulo puro das Edge Functions do acordo (sem imports do Deno): é a regra que move dinheiro.
import {
  classificarFalhaConta,
  decidirAcordoVencido,
  ehReferenciaIndenizacao,
  erroEstornoEhTecnico,
  estornoConfirmadoNoMp,
  estornoEmProcessamentoNoMp,
  estornoHttpIndefinido,
  idReclamacaoDaReferencia,
  resultadoEstornoCriado,
} from '../../../supabase/functions/_shared/acordo_regras';

describe('Regras do dinheiro do acordo nas Edge Functions', () => {
  test('[AUT-209] reconhece referência de indenização', () => {
    expect(ehReferenciaIndenizacao('ind-42')).toBe(true);
    expect(idReclamacaoDaReferencia('ind-42')).toBe(42);

    for (const ref of ['ind-', 'IND-4', '3f2b1c4e-8d7a-4b6e-9f10-2a3b4c5d6e7f', '', 'ind-4a', ' ind-4', 'xind-4']) {
      expect(ehReferenciaIndenizacao(ref)).toBe(false);
      expect(idReclamacaoDaReferencia(ref)).toBeNull();
    }
    // Referência de aluguel (codigo_referencia é um UUID) nunca vai para a indenização.
    expect(ehReferenciaIndenizacao('2a3b4c5d-0000-4000-8000-000000000001')).toBe(false);
    // Id que não é inteiro positivo seguro não vira número de reclamação.
    expect(idReclamacaoDaReferencia('ind-0')).toBeNull();
    expect(idReclamacaoDaReferencia('ind-99999999999999999999')).toBeNull();
  });

  test('[AUT-210] erro técnico de estorno e confirmação no MP', () => {
    expect(erroEstornoEhTecnico(401, '')).toBe(true);
    expect(erroEstornoEhTecnico(403, 'forbidden')).toBe(true);
    expect(erroEstornoEhTecnico(400, 'Refund period expired')).toBe(true);
    expect(erroEstornoEhTecnico(400, 'REFUND DEADLINE exceeded')).toBe(true);
    expect(erroEstornoEhTecnico(400, 'refund not allowed for this payment')).toBe(true);
    expect(erroEstornoEhTecnico(400, 'insufficient_amount')).toBe(false);
    expect(erroEstornoEhTecnico(400, 'expired')).toBe(false);
    expect(erroEstornoEhTecnico(500, 'internal_error')).toBe(false);

    expect(estornoConfirmadoNoMp(5000, 1000, 4000)).toBe(true);
    expect(estornoConfirmadoNoMp(4999, 1000, 4000)).toBe(false);
    expect(estornoConfirmadoNoMp(4000, 0, 4000)).toBe(true);
    // Valor inválido nunca confirma estorno.
    expect(estornoConfirmadoNoMp(5000, 1000, 0)).toBe(false);
    expect(estornoConfirmadoNoMp(Number.NaN, 0, 4000)).toBe(false);

    // Resposta que não diz se o estorno saiu: não é recusa (nada é registrado como falha).
    for (const s of [0, 408, 409, 429, 500, 502, 503]) {
      expect(estornoHttpIndefinido(s)).toBe(true);
    }
    for (const s of [400, 401, 403, 404, 422]) {
      expect(estornoHttpIndefinido(s)).toBe(false);
    }
    expect(estornoHttpIndefinido(Number.NaN)).toBe(true);
  });

  test('[AUT-211] acordo vencido só é descumprido sem pagamento no MP', () => {
    expect(decidirAcordoVencido({ pagamentoAprovadoEncontrado: true, pagamentoPendenteEncontrado: false })).toBe(
      'cumprido'
    );
    expect(decidirAcordoVencido({ pagamentoAprovadoEncontrado: true, pagamentoPendenteEncontrado: true })).toBe(
      'cumprido'
    );
    expect(decidirAcordoVencido({ pagamentoAprovadoEncontrado: false, pagamentoPendenteEncontrado: true })).toBe(
      'aguardar'
    );
    expect(decidirAcordoVencido({ pagamentoAprovadoEncontrado: false, pagamentoPendenteEncontrado: false })).toBe(
      'descumprido'
    );

    // Erro ao ler a conta do locador no banco não é "locador sem conta": não libera o por fora.
    expect(classificarFalhaConta('erro_leitura')).toBe('indefinido');
    for (const m of ['locador_sem_mp', 'token_revogado', 'token_expirado']) {
      expect(classificarFalhaConta(m)).toBe('sem_conta');
    }
    expect(classificarFalhaConta('falha_refresh_oauth')).toBe('tentativa');
    expect(classificarFalhaConta(undefined)).toBe('tentativa');
  });

  // RF051 — estorno ainda em processamento no MP não gera outro pedido de estorno.
  test('[AUT-257] estorno em processamento no MP e status do estorno criado', () => {
    expect(estornoEmProcessamentoNoMp({ refunds: [] })).toBe(false);
    expect(estornoEmProcessamentoNoMp({ refunds: [{ status: 'approved' }, { status: 'rejected' }] })).toBe(false);
    expect(estornoEmProcessamentoNoMp({ refunds: [{ status: 'approved' }, { status: 'in_process' }] })).toBe(true);
    expect(estornoEmProcessamentoNoMp({ refunds: [{ status: 'PENDING' }] })).toBe(true);
    expect(estornoEmProcessamentoNoMp({ refunds: [{ id: 1 }] })).toBe(true);
    // Sem a lista: nenhum sinal de estorno em andamento (formato diferente não para tudo).
    expect(estornoEmProcessamentoNoMp({ id: 9 })).toBe(false);
    expect(estornoEmProcessamentoNoMp(null)).toBe(true);

    expect(resultadoEstornoCriado({ status: 'approved' })).toBe('ok');
    expect(resultadoEstornoCriado({ status: 'rejected' })).toBe('recusado');
    expect(resultadoEstornoCriado({ status: 'cancelled' })).toBe('recusado');
    expect(resultadoEstornoCriado({ status: 'in_process' })).toBe('indefinido');
    expect(resultadoEstornoCriado({})).toBe('indefinido');
    expect(resultadoEstornoCriado(null)).toBe('indefinido');
  });
});
