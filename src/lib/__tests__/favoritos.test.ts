import {
  ItemFavorito, contarPorCategoria, ehErroTabelaAusente, filtrarFavoritos, ordenarFavoritos, quedaDePreco,
  situacaoFavorito,
} from '../favoritos';

jest.mock('../supabaseClient', () => ({ supabase: {} }));

const fav = (iditem: number, extra: Partial<ItemFavorito>): ItemFavorito => ({
  iditem,
  favoritado_em: '2026-12-01T10:00:00Z',
  valor_ao_favoritar: null,
  nome: `Item ${iditem}`,
  idcategoria: 1,
  nome_categoria: 'Ferramentas',
  valor_diario: 10,
  foto_url: null,
  disponivel: true,
  excluido_em: null,
  ...extra,
});

const lista = [
  fav(1, { nome: 'Furadeira', favoritado_em: '2026-11-20T10:00:00Z', valor_diario: 40, valor_ao_favoritar: 50 }),
  fav(2, { nome: 'Bicicleta', idcategoria: 2, nome_categoria: 'Esportes', favoritado_em: '2026-12-01T10:00:00Z', valor_diario: 30, disponivel: false }),
  fav(3, { nome: 'Serra elétrica', favoritado_em: '2026-11-10T10:00:00Z', valor_diario: 15, excluido_em: '2026-12-02T00:00:00Z' }),
];

// RF041 — Favoritos (issue #191)
describe('Favoritos: regras (#191)', () => {
  test('[AUT-094] situação do anúncio salvo e quanto a diária baixou', () => {
    expect(situacaoFavorito(lista[0])).toBe('disponivel');
    expect(situacaoFavorito(lista[1])).toBe('alugado');
    expect(situacaoFavorito(lista[2])).toBe('removido');

    expect(quedaDePreco(lista[0])).toBe(10);
    expect(quedaDePreco({ valor_ao_favoritar: 30, valor_diario: 35 })).toBe(0);
    expect(quedaDePreco({ valor_ao_favoritar: null, valor_diario: 5 })).toBe(0);
    expect(quedaDePreco({ valor_ao_favoritar: 10.1, valor_diario: 9.9 })).toBe(0.2);
  });

  test('[AUT-095] filtra por categoria, busca sem acento e só disponíveis; conta por categoria', () => {
    const base = { categoria: 'todas' as const, busca: '', soDisponiveis: false };
    expect(filtrarFavoritos(lista, { ...base, categoria: 1 }).map((i) => i.iditem)).toEqual([1, 3]);
    expect(filtrarFavoritos(lista, { ...base, busca: 'ELETRICA' }).map((i) => i.iditem)).toEqual([3]);
    expect(filtrarFavoritos(lista, { ...base, busca: 'esport' }).map((i) => i.iditem)).toEqual([2]);
    expect(filtrarFavoritos(lista, { ...base, soDisponiveis: true }).map((i) => i.iditem)).toEqual([1]);

    expect(contarPorCategoria(lista)).toEqual([
      { idcategoria: 2, nome: 'Esportes', total: 1 },
      { idcategoria: 1, nome: 'Ferramentas', total: 2 },
    ]);
  });

  test('[AUT-096] ordena sempre do último favoritado para o primeiro, com ou sem filtro', () => {
    const ids = (l: ItemFavorito[]) => ordenarFavoritos(l).map((i) => i.iditem);
    expect(ids(lista)).toEqual([2, 1, 3]);
    expect(ids(filtrarFavoritos(lista, { categoria: 1, busca: '', soDisponiveis: false }))).toEqual([1, 3]);
    // Salvos no mesmo instante: o de número maior (mais novo) primeiro.
    expect(ids([{ ...lista[0], iditem: 7 }, { ...lista[0], iditem: 9 }])).toEqual([9, 7]);
    expect(lista.map((i) => i.iditem)).toEqual([1, 2, 3]);
  });

  test('[AUT-097] reconhece quando a tabela de favoritos ainda não existe no banco', () => {
    expect(ehErroTabelaAusente({ code: '42P01', message: 'relation "public.favorito" does not exist' })).toBe(true);
    expect(ehErroTabelaAusente({ code: 'PGRST205', message: "Could not find the table 'public.favorito' in the schema cache" })).toBe(true);
    expect(ehErroTabelaAusente({ code: '42501', message: 'permission denied' })).toBe(false);
    expect(ehErroTabelaAusente(null)).toBe(false);
  });
});
