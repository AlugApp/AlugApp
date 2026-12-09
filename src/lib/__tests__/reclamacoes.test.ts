import { supabase } from '../supabaseClient';
import { abrirReclamacao, pagarIndenizacao, responderProposta } from '../reclamacoes';

// O Jest eleva o jest.mock para antes dos imports.
jest.mock('../supabaseClient', () => ({
  supabase: { rpc: jest.fn(), functions: { invoke: jest.fn() } },
}));
jest.mock('../deepLink', () => ({ isNativeApp: () => false }));

const rpc = supabase.rpc as jest.Mock;
const invoke = supabase.functions.invoke as jest.Mock;

/** Erro de Edge Function como o supabase-js entrega (resposta não-2xx em error.context). */
const erroDaFuncao = (status: number, corpo: unknown) => ({
  message: 'Edge Function returned a non-2xx status code',
  context: { status, json: async () => corpo },
});

// RF051 — Reclamação dos dois lados
describe('Reclamação no app (RF051)', () => {
  beforeEach(() => jest.clearAllMocks());

  test('[AUT-214] abrirReclamacao envia motivos, valor em centavos e provas para abrir_reclamacao', async () => {
    rpc.mockResolvedValueOnce({ data: 42, error: null });

    await expect(
      abrirReclamacao({
        idsolicitacao: 7,
        motivos: ['dano', 'atraso'],
        descricao: 'A tela voltou trincada.',
        valorCentavos: 66000,
        mensagem: 'Proponho o valor do conserto.',
        evidencias: ['uuid-foto', 'uuid-video'],
      })
    ).resolves.toEqual({ ok: true, id: 42 });
    expect(rpc).toHaveBeenCalledWith('abrir_reclamacao', {
      p_idsolicitacao: 7,
      p_motivos: ['dano', 'atraso'],
      p_descricao: 'A tela voltou trincada.',
      p_valor_centavos: 66000,
      p_mensagem: 'Proponho o valor do conserto.',
      p_evidencias: ['uuid-foto', 'uuid-video'],
    });

    // A recusa do banco chega como veio.
    rpc.mockResolvedValueOnce({ data: null, error: { message: 'O prazo para abrir esta reclamação acabou.' } });
    await expect(
      abrirReclamacao({ idsolicitacao: 7, motivos: ['atraso'], descricao: 'x', valorCentavos: 100, mensagem: '', evidencias: [] })
    ).resolves.toEqual({ ok: false, erro: 'O prazo para abrir esta reclamação acabou.' });

    // Contraproposta: só id, resposta, valor e mensagem (nada de estorno sai do app).
    rpc.mockResolvedValueOnce({ data: null, error: null });
    await expect(responderProposta(9, 'contraproposta', 30000, 'Meio a meio')).resolves.toEqual({ ok: true });
    expect(rpc).toHaveBeenLastCalledWith('responder_proposta', {
      p_idproposta: 9,
      p_resposta: 'contraproposta',
      p_valor_centavos: 30000,
      p_mensagem: 'Meio a meio',
    });
  });

  test('[AUT-215] pagarIndenizacao devolve o link do checkout ou indica pagamento por fora', async () => {
    invoke.mockResolvedValueOnce({ data: { checkout_url: 'https://mp.example/checkout/1' }, error: null });
    await expect(pagarIndenizacao(12)).resolves.toEqual({ ok: true, checkoutUrl: 'https://mp.example/checkout/1' });
    expect(invoke).toHaveBeenCalledWith('mp-criar-pagamento-indenizacao', {
      body: { idreclamacao: 12, origem: 'web', metodo_escolhido: 'pix' },
    });

    // O valor final soma a tarifa do meio escolhido, calculada no servidor.
    invoke.mockResolvedValueOnce({ data: { checkout_url: 'https://mp.example/checkout/2' }, error: null });
    await pagarIndenizacao(12, 'cartao_credito');
    expect(invoke).toHaveBeenLastCalledWith('mp-criar-pagamento-indenizacao', {
      body: { idreclamacao: 12, origem: 'web', metodo_escolhido: 'cartao_credito' },
    });

    invoke.mockResolvedValueOnce({
      data: null,
      error: erroDaFuncao(409, { codigo: 'por_fora', error: 'Não foi possível pagar pelo app. Combine o pagamento por fora.' }),
    });
    await expect(pagarIndenizacao(12)).resolves.toEqual({
      ok: false,
      porFora: true,
      erro: 'Não foi possível pagar pelo app. Combine o pagamento por fora.',
      codigo: 'por_fora',
    });

    // Pagamento por fora já informado: não paga de novo, espera quem recebe.
    invoke.mockResolvedValueOnce({
      data: null,
      error: erroDaFuncao(409, {
        codigo: 'por_fora_aguardando',
        error: 'Você informou que pagou por fora. Aguarde o locador confirmar o recebimento.',
      }),
    });
    await expect(pagarIndenizacao(12)).resolves.toEqual({
      ok: false,
      porFora: false,
      erro: 'Você informou que pagou por fora. Aguarde o locador confirmar o recebimento.',
      codigo: 'por_fora_aguardando',
    });

    invoke.mockResolvedValueOnce({ data: null, error: erroDaFuncao(409, { error: 'Este acordo não está aguardando pagamento.' }) });
    await expect(pagarIndenizacao(12)).resolves.toEqual({
      ok: false,
      porFora: false,
      erro: 'Este acordo não está aguardando pagamento.',
    });
  });
});
