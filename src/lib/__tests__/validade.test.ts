import { supabase } from '../supabaseClient';
import {
  anuncioExpirado, diasParaExpirar, ehErroColunaAusente, limitesFiltroDataAnuncio, podeRenovar, renovarAnuncio,
  ultimoDiaAnuncio, validarFiltroDataAnuncio,
} from '../anuncios';
import { validarPeriodoAluguel } from '../aluguel';
import { situacaoFavorito } from '../favoritos';

jest.mock('../supabaseClient', () => ({
  supabase: { from: jest.fn() },
}));

const montarConsulta = (resultado: any) => {
  const consulta: any = {};
  ['select', 'update', 'eq'].forEach((m) => {
    consulta[m] = jest.fn(() => consulta);
  });
  consulta.then = (ok: any, erro: any) => Promise.resolve(resultado).then(ok, erro);
  return consulta;
};

const agora = new Date(2026, 11, 5, 10, 0); // 05/12/2026 10:00 no fuso do aparelho
const daqui = (dias: number) => new Date(agora.getTime() + dias * 86_400_000).toISOString();

// RF043 — Anúncio vale por 1 ano, com renovação (issue #198)
describe('Validade do anúncio (#198)', () => {
  beforeEach(() => jest.clearAllMocks());

  test('[AUT-113] expirado, último dia, dias que faltam e quando oferecer a renovação', () => {
    expect(anuncioExpirado(daqui(-1), agora)).toBe(true);
    expect(anuncioExpirado(daqui(0), agora)).toBe(true);
    expect(anuncioExpirado(daqui(200), agora)).toBe(false);
    expect(anuncioExpirado(null, agora)).toBe(false);

    expect(ultimoDiaAnuncio(new Date(2027, 11, 5, 9, 0).toISOString())).toBe('2027-12-05');
    expect(ultimoDiaAnuncio(undefined)).toBeNull();

    expect(diasParaExpirar(daqui(10), agora)).toBe(10);
    expect(diasParaExpirar(daqui(-3), agora)).toBe(0);
    expect(podeRenovar(daqui(31), agora)).toBe(false);
    expect(podeRenovar(daqui(30), agora)).toBe(true);
    expect(podeRenovar(daqui(-5), agora)).toBe(true);
    expect(podeRenovar(null, agora)).toBe(false);
  });

  test('[AUT-114] filtro "Data do anúncio": de 1 ano atrás até hoje, e a inicial até a final', () => {
    expect(limitesFiltroDataAnuncio(agora)).toEqual({ min: '2025-12-05', max: '2026-12-05' });
    expect(validarFiltroDataAnuncio('', '', agora)).toBeNull();
    expect(validarFiltroDataAnuncio('2025-12-05', '2026-12-05', agora)).toBeNull();
    expect(validarFiltroDataAnuncio('2025-12-04', '', agora)).toBe('Os anúncios valem 1 ano: escolha datas a partir de 05/12/2025.');
    expect(validarFiltroDataAnuncio('', '2026-12-06', agora)).toBe('A data do anúncio não pode ser depois de hoje.');
    expect(validarFiltroDataAnuncio('2026-11-10', '2026-11-01', agora)).toBe('A data inicial deve ser igual ou anterior à final.');
  });

  test('[AUT-115] renovar pede a nova data só para o anúncio do próprio locador', async () => {
    const novaData = '2027-12-05T13:00:00.000Z';
    const consulta = montarConsulta({ data: [{ iditem: 7, expira_em: novaData }], error: null });
    (supabase.from as jest.Mock).mockReturnValue(consulta);

    await expect(renovarAnuncio(7, 'uuid-locador')).resolves.toEqual({ ok: true, expiraEm: novaData });
    expect(supabase.from).toHaveBeenCalledWith('item');
    expect(consulta.update).toHaveBeenCalledWith({ expira_em: expect.any(String) });
    expect(consulta.eq).toHaveBeenCalledWith('iditem', 7);
    expect(consulta.eq).toHaveBeenCalledWith('idlocador', 'uuid-locador');

    // RLS: anúncio de outra pessoa não muda nenhuma linha.
    (supabase.from as jest.Mock).mockReturnValue(montarConsulta({ data: [], error: null }));
    await expect(renovarAnuncio(9, 'uuid-locador')).resolves.toEqual({
      ok: false,
      mensagem: 'Você não tem permissão para renovar este anúncio.',
    });

    expect(ehErroColunaAusente({ code: '42703', message: 'column item.expira_em does not exist' })).toBe(true);
    expect(ehErroColunaAusente({ code: '42501', message: 'permission denied' })).toBe(false);
  });

  test('[AUT-116] a devolução não passa do último dia do anúncio', () => {
    const base = { inicio: '2027-11-28', hoje: '2026-12-05' };
    expect(validarPeriodoAluguel({ ...base, fim: '2027-12-05', ultimoDia: '2027-12-05' })).toEqual({ valido: true, dias: 7 });
    expect(validarPeriodoAluguel({ ...base, fim: '2027-12-06', ultimoDia: '2027-12-05' })).toEqual({
      valido: false,
      erro: 'O anúncio vale até 05/12/2027: escolha uma devolução até essa data.',
    });
    expect(validarPeriodoAluguel({ ...base, fim: '2027-12-06' }).valido).toBe(true);
  });

  test('[AUT-117] favorito de anúncio expirado aparece como "Anúncio expirado"', () => {
    const item = { disponivel: true, excluido_em: null, expira_em: daqui(-1) };
    expect(situacaoFavorito(item, agora)).toBe('expirado');
    expect(situacaoFavorito({ ...item, expira_em: daqui(100) }, agora)).toBe('disponivel');
    expect(situacaoFavorito({ ...item, excluido_em: daqui(-2) }, agora)).toBe('removido');
  });
});
