import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';

// Tabelas cuja leitura falha como numa rede ruim; as outras respondem vazio
// (lista vazia, ou nenhum anúncio com esse id).
const mockFalhar = new Set<string>();

jest.mock('../../lib/supabaseClient', () => ({
  supabase: {
    from: (tabela: string) => {
      let unico = false;
      const c: any = {};
      ['select', 'eq', 'is', 'in', 'neq', 'gt', 'gte', 'lte', 'or', 'order', 'limit'].forEach((m) => { c[m] = () => c; });
      c.single = () => { unico = true; return c; };
      c.maybeSingle = () => { unico = true; return c; };
      c.then = (ok: any, ko: any) => {
        const resposta = mockFalhar.has(tabela)
          ? { data: null, error: { message: 'TypeError: Failed to fetch', code: '' } }
          : { data: unico ? null : [], error: null };
        return Promise.resolve(resposta).then(ok, ko);
      };
      return c;
    },
    rpc: () => Promise.resolve({ data: null, error: null }),
  },
}));
jest.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'uuid-eu' }, profile: { id: 2 } }),
}));
jest.mock('../../contexts/FavoritosContext', () => ({ useFavoritos: () => null }));
jest.mock('../../hooks/useTaxaAlugapp', () => ({ useTaxaAlugapp: () => ({ bps: 1000, variaPorMeio: false }) }));
jest.mock('../../components/Cabecalho', () => ({ children }: any) => <header>{children}</header>);
jest.mock('../../components/NotificacoesBell', () => () => null);
jest.mock('../../components/BotaoFavorito', () => () => null);
jest.mock('../../components/AvaliacoesUsuario', () => () => null);

import Home from '../Home';
import MeusAnuncios from '../MeusAnuncios';
import DetalhesItem from '../DetalhesItem';
import EditarItem from '../EditarItem';

const navegacaoHome = {
  onGoToAnnounce: jest.fn(), onGoToPerfil: jest.fn(), onGoToMyAnnouncements: jest.fn(), onOpenItem: jest.fn(),
  onGoToDashboard: jest.fn(), onGoToChat: jest.fn(),
};

beforeAll(() => {
  // O Início volta ao topo ao terminar de carregar; o jsdom não rola.
  window.scrollTo = jest.fn() as any;
});

beforeEach(() => {
  mockFalhar.clear();
  sessionStorage.clear();
});

// Varredura do front-end, lote 2 (A13): erro de rede aparecia como "vazio" ou "não encontrado"
describe('Erro de rede nas telas de anúncios (A13)', () => {
  test('[AUT-284] Início e Meus Anúncios: falha na leitura mostra o erro com "Tentar novamente", e "vazio" só quando a leitura deu certo', async () => {
    mockFalhar.add('item');
    const { unmount: sairDoInicio } = render(<Home {...navegacaoHome} />);
    expect(await screen.findByText('Não foi possível carregar os anúncios. Verifique a conexão e tente de novo.')).toBeInTheDocument();
    expect(screen.queryByText('Nenhum item encontrado')).toBeNull();

    mockFalhar.clear();
    fireEvent.click(screen.getByRole('button', { name: 'Tentar novamente' }));
    expect(await screen.findByText('Nenhum item encontrado')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
    sairDoInicio();

    mockFalhar.add('item');
    render(<MeusAnuncios onGoBack={jest.fn()} onGoToPerfil={jest.fn()} onGoToAnnounce={jest.fn()} onOpenItem={jest.fn()} onEditItem={jest.fn()} />);
    expect(await screen.findByText('Não foi possível carregar os seus anúncios. Verifique a conexão e tente de novo.')).toBeInTheDocument();
    expect(screen.queryByText('Você ainda não anunciou nada')).toBeNull();

    mockFalhar.clear();
    fireEvent.click(screen.getByRole('button', { name: 'Tentar novamente' }));
    expect(await screen.findByText('Você ainda não anunciou nada')).toBeInTheDocument();
  });

  test('[AUT-285] Detalhe e Editar: falha na leitura mostra o erro com "Tentar novamente"; "não encontrado" só quando o anúncio não existe, e o Editar não volta sozinho', async () => {
    mockFalhar.add('item');
    const { unmount: sairDoDetalhe } = render(<DetalhesItem id={9} onGoBack={jest.fn()} />);
    expect(await screen.findByText('Não foi possível carregar o anúncio. Verifique a conexão e tente de novo.')).toBeInTheDocument();
    expect(screen.queryByText('Item não encontrado')).toBeNull();

    mockFalhar.clear();
    fireEvent.click(screen.getByRole('button', { name: 'Tentar novamente' }));
    expect(await screen.findByText('Item não encontrado')).toBeInTheDocument();
    sairDoDetalhe();

    // As fotos também contam: sem elas, salvar poderia deixar o anúncio sem foto.
    mockFalhar.add('fotoitem');
    mockFalhar.add('categoria');
    const onGoBack = jest.fn();
    render(<EditarItem id={9} onGoBack={onGoBack} />);
    expect(await screen.findByText('Não foi possível carregar o anúncio. Verifique a conexão e tente de novo.')).toBeInTheDocument();
    expect(onGoBack).not.toHaveBeenCalled();

    mockFalhar.clear();
    fireEvent.click(screen.getByRole('button', { name: 'Tentar novamente' }));
    expect(await screen.findByText('Este anúncio não foi encontrado. Ele pode ter sido excluído.')).toBeInTheDocument();
    expect(onGoBack).not.toHaveBeenCalled();
  });
});
