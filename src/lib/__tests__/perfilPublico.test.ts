import { supabase } from '../supabaseClient';
import { carregarAnunciosAtivos, carregarPerfilPublico, membroDesdeTexto, tempoNoAlugApp } from '../perfilPublico';

jest.mock('../supabaseClient', () => ({
  supabase: { from: jest.fn() },
}));

const montarConsulta = (resultado: any) => {
  const consulta: any = {};
  ['select', 'eq', 'is', 'gt', 'in', 'order', 'maybeSingle'].forEach((m) => {
    consulta[m] = jest.fn(() => consulta);
  });
  consulta.then = (ok: any, erro: any) => Promise.resolve(resultado).then(ok, erro);
  return consulta;
};

// RF045 — Perfil público pelo Chat (issue #200)
describe('Perfil público (#200)', () => {
  beforeEach(() => jest.clearAllMocks());

  test('[AUT-123] há quanto tempo a pessoa está no AlugApp (só mês e ano)', () => {
    const hoje = new Date(2026, 11, 5);
    expect(membroDesdeTexto('2026-11-01')).toBe('No AlugApp desde novembro de 2026');
    expect(tempoNoAlugApp('2026-12-01', hoje)).toBe('chegou este mês');
    expect(tempoNoAlugApp('2026-11-01', hoje)).toBe('há 1 mês');
    expect(tempoNoAlugApp('2026-03-01', hoje)).toBe('há 9 meses');
    expect(tempoNoAlugApp('2025-12-01', hoje)).toBe('há 1 ano');
    expect(tempoNoAlugApp('2024-10-01', hoje)).toBe('há 2 anos e 2 meses');
    expect(tempoNoAlugApp(null, hoje)).toBeNull();
    expect(membroDesdeTexto(undefined)).toBeNull();
  });

  test('[AUT-124] lê só a view pública e lista os anúncios ativos (sem removidos nem expirados)', async () => {
    const perfil = montarConsulta({ data: { id: 5, auth_id: 'uuid-bruno', fullName: 'Bruno Lima', avatar_url: null, membro_desde: '2026-03-01' }, error: null });
    (supabase.from as jest.Mock).mockReturnValueOnce(perfil);
    await expect(carregarPerfilPublico(5)).resolves.toEqual({
      id: 5, auth_id: 'uuid-bruno', fullName: 'Bruno Lima', avatar_url: null, membro_desde: '2026-03-01',
    });
    expect(supabase.from).toHaveBeenCalledWith('perfil_publico');
    expect(perfil.eq).toHaveBeenCalledWith('id', 5);

    const itens = montarConsulta({
      data: [{ iditem: 9, nome: 'Furadeira', valor_aluguel_diario: '25', disponivel: false, categoria: { nome_categoria: 'Ferramentas' } }],
      error: null,
    });
    const fotos = montarConsulta({ data: [{ iditem: 9, url_foto: 'f1.jpg' }, { iditem: 9, url_foto: 'f2.jpg' }], error: null });
    (supabase.from as jest.Mock).mockReturnValueOnce(itens).mockReturnValueOnce(fotos);
    await expect(carregarAnunciosAtivos('uuid-bruno')).resolves.toEqual([
      { iditem: 9, nome: 'Furadeira', valor_aluguel_diario: 25, disponivel: false, nome_categoria: 'Ferramentas', foto_url: 'f1.jpg' },
    ]);
    expect(itens.eq).toHaveBeenCalledWith('idlocador', 'uuid-bruno');
    expect(itens.is).toHaveBeenCalledWith('excluido_em', null);
    expect(itens.gt).toHaveBeenCalledWith('expira_em', expect.any(String));

    // Sem a migration da validade (#198), lista sem esse filtro.
    const semColuna = montarConsulta({ data: null, error: { code: '42703', message: 'column item.expira_em does not exist' } });
    const semFiltro = montarConsulta({ data: [], error: null });
    (supabase.from as jest.Mock).mockReturnValueOnce(semColuna).mockReturnValueOnce(semFiltro);
    await expect(carregarAnunciosAtivos('uuid-bruno')).resolves.toEqual([]);
    expect(semFiltro.gt).not.toHaveBeenCalled();
  });
});
