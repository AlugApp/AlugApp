import { supabase } from '../supabaseClient';
import {
  MSG_ESTORNO_CONSULTA_INDISPONIVEL,
  MSG_ESTORNO_JA_REGISTRADO,
  MSG_ESTORNO_NAO_PEDIDO,
  solicitarEstornoMercadoPago,
} from '../pagamentos';

// O Jest eleva o jest.mock para antes dos imports.
jest.mock('../supabaseClient', () => ({
  supabase: {
    auth: { getSession: jest.fn() },
    functions: { invoke: jest.fn() },
  },
}));

const getSession = supabase.auth.getSession as jest.Mock;
const invoke = supabase.functions.invoke as jest.Mock;

const GENERICA = 'Edge Function returned a non-2xx status code';

/** Erro de Edge Function como o supabase-js entrega (resposta não-2xx em error.context). */
const erroDaFuncao = (status: number, corpo: unknown) => ({
  message: GENERICA,
  context: { status, json: async () => corpo },
});

/** Resposta não-2xx com corpo vazio ou que não é JSON. */
const erroSemCorpo = (status: number) => ({
  message: GENERICA,
  context: {
    status,
    json: async () => {
      throw new SyntaxError('Unexpected end of JSON input');
    },
  },
});

// RF039 — Estorno pelo Mercado Pago (mp-estornar-pagamento)
describe('Mensagens de erro do estorno (RF039)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    getSession.mockResolvedValue({ data: { session: { access_token: 'token' } } });
  });

  test('[AUT-247] estorno já registrado: mostra o texto do servidor e, sem ele, "O estorno deste pagamento já está registrado"', async () => {
    const doServidor = 'O estorno deste pagamento já falhou na conta do locador. No Chat, o locador pode usar "Tentar de novo" ou pagar por fora.';
    invoke.mockResolvedValueOnce({
      data: null,
      error: erroDaFuncao(409, { error: doServidor, codigo: 'estorno_ja_registrado' }),
    });
    expect(await solicitarEstornoMercadoPago(30)).toEqual({
      data: null,
      error: doServidor,
      codigo: 'estorno_ja_registrado',
    });

    invoke.mockResolvedValueOnce({ data: null, error: erroDaFuncao(409, { codigo: 'estorno_ja_registrado' }) });
    const semTexto = await solicitarEstornoMercadoPago(30);
    expect(semTexto.error).toBe(MSG_ESTORNO_JA_REGISTRADO);
    expect(semTexto.error).toBe('O estorno deste pagamento já está registrado. Acompanhe pelo Chat.');
    expect(semTexto.codigo).toBe('estorno_ja_registrado');
  });

  test('[AUT-248] 503 sem texto do servidor mostra "Não foi possível consultar agora"; nenhum erro sai com a mensagem genérica em inglês', async () => {
    invoke.mockResolvedValueOnce({ data: null, error: erroSemCorpo(503) });
    const consulta = await solicitarEstornoMercadoPago(30);
    expect(consulta.error).toBe(MSG_ESTORNO_CONSULTA_INDISPONIVEL);
    expect(consulta.error).toBe('Não foi possível consultar agora. Tente de novo em alguns minutos.');

    const doServidor = 'Não foi possível conferir a conta do locador agora. Tente de novo em alguns minutos.';
    invoke.mockResolvedValueOnce({ data: null, error: erroDaFuncao(503, { error: doServidor }) });
    expect((await solicitarEstornoMercadoPago(30)).error).toBe(doServidor);

    invoke.mockResolvedValueOnce({ data: null, error: erroSemCorpo(502) });
    const outro = await solicitarEstornoMercadoPago(30);
    expect(outro.error).toBe(MSG_ESTORNO_NAO_PEDIDO);
    expect(outro.error).not.toContain('Edge Function');
  });
});
