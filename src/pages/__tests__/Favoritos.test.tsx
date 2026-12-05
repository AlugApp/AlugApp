import React from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const mockTabelas: Record<string, any> = {};
const mockInsert = jest.fn();
const mockDelete = jest.fn();

jest.mock('../../lib/supabaseClient', () => ({
  supabase: {
    from: (tabela: string) => {
      const consulta: any = {
        select: () => consulta,
        eq: () => consulta,
        order: () => consulta,
        in: () => consulta,
        insert: (linha: any) => {
          mockInsert(tabela, linha);
          return Promise.resolve({ error: null });
        },
        delete: () => {
          const apagar: any = {
            eq: () => apagar,
            then: (ok: any, erro: any) => {
              mockDelete(tabela);
              return Promise.resolve({ error: null }).then(ok, erro);
            },
          };
          return apagar;
        },
        then: (ok: any, erro: any) => Promise.resolve(mockTabelas[tabela] ?? { data: [], error: null }).then(ok, erro),
      };
      return consulta;
    },
    rpc: () => Promise.resolve({ data: 0, error: null }),
  },
}));

jest.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ profile: { id: 1 } }),
}));

import Favoritos from '../Favoritos';
import { FavoritosProvider } from '../../contexts/FavoritosContext';
import { NavegacaoProvider } from '../../contexts/NavegacaoContext';

const linha = (iditem: number, criado_em: string, antes: number | null, item: Record<string, any>) => ({
  iditem, criado_em, valor_diario_ao_favoritar: antes, item: { iditem, ...item },
});

function montarDados() {
  mockTabelas.favorito = {
    data: [
      linha(20, '2026-12-01T10:00:00Z', 30, {
        nome: 'Bicicleta', idcategoria: 2, valor_aluguel_diario: 30, disponivel: false, excluido_em: null,
        categoria: { nome_categoria: 'Esportes' },
      }),
      linha(10, '2026-11-20T10:00:00Z', 50, {
        nome: 'Furadeira', idcategoria: 1, valor_aluguel_diario: 40, disponivel: true, excluido_em: null,
        categoria: { nome_categoria: 'Ferramentas' },
      }),
      linha(30, '2026-11-10T10:00:00Z', 15, {
        nome: 'Serra elétrica', idcategoria: 1, valor_aluguel_diario: 15, disponivel: true, excluido_em: '2026-12-02T00:00:00Z',
        categoria: { nome_categoria: 'Ferramentas' },
      }),
    ],
    error: null,
  };
  mockTabelas.fotoitem = { data: [], error: null };
}

const props = () => ({ onGoBack: jest.fn(), onOpenItem: jest.fn(), onGoHome: jest.fn() });

function Tela(p: ReturnType<typeof props>) {
  return (
    <NavegacaoProvider value={{ irParaInicio: jest.fn() }}>
      <FavoritosProvider idusuario={1}>
        <Favoritos {...p} rotuloVoltar="Voltar ao perfil" />
      </FavoritosProvider>
    </NavegacaoProvider>
  );
}

const nomesNaTela = () => screen.queryAllByRole('heading', { level: 3 }).map((h) => h.textContent);

beforeEach(() => {
  sessionStorage.clear();
  mockInsert.mockClear();
  mockDelete.mockClear();
  montarDados();
});

// RF041 — Favoritos (issue #191)
describe('Tela Favoritos (#191)', () => {
  test('[AUT-100] lista os salvos com situação e preço menor; filtra por categoria mantendo o último salvo primeiro', async () => {
    render(<Tela {...props()} />);

    expect(await screen.findByText('Furadeira')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Favoritos' })).toBeInTheDocument();
    expect(screen.getByText('3 itens salvos')).toBeInTheDocument();
    expect(nomesNaTela()).toEqual(['Bicicleta', 'Furadeira', 'Serra elétrica']);
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(screen.getByText(/os que você salvou por último aparecem primeiro/)).toBeInTheDocument();

    expect(screen.getByText('Alugado no momento')).toBeInTheDocument();
    expect(screen.getByText('Anúncio removido')).toBeInTheDocument();
    expect(screen.getByText(/Baixou R\$ 10,00/)).toBeInTheDocument();
    expect(screen.getByText('1 item baixou de preço desde que você salvou.')).toBeInTheDocument();

    const chips = screen.getByRole('group', { name: 'Filtrar por categoria' });
    expect(within(chips).getByRole('button', { name: /^Todas/ })).toHaveTextContent('Todas (3)');
    await userEvent.click(within(chips).getByRole('button', { name: /^Ferramentas/ }));
    expect(nomesNaTela()).toEqual(['Furadeira', 'Serra elétrica']);
    expect(sessionStorage.getItem('fav_categoria')).toBe('1');

    await userEvent.click(screen.getByRole('checkbox', { name: /só os disponíveis/ }));
    expect(nomesNaTela()).toEqual(['Furadeira']);

    await userEvent.click(screen.getByRole('button', { name: 'Limpar filtros' }));
    expect(nomesNaTela()).toEqual(['Bicicleta', 'Furadeira', 'Serra elétrica']);
  });

  test('[AUT-101] abre o anúncio ao tocar no card; desfavoritar tira da lista na hora e "Desfazer" devolve', async () => {
    const p = props();
    render(<Tela {...p} />);

    const titulo = await screen.findByRole('heading', { name: 'Furadeira' });
    await userEvent.click(titulo.closest('button') as HTMLElement);
    expect(p.onOpenItem).toHaveBeenCalledWith(10);

    await userEvent.click(screen.getByRole('button', { name: 'Remover Furadeira dos favoritos' }));
    expect(screen.queryByRole('heading', { name: 'Furadeira' })).toBeNull();
    expect(screen.getByText('2 itens salvos')).toBeInTheDocument();
    expect(mockDelete).toHaveBeenCalledWith('favorito');

    await userEvent.click(await screen.findByRole('button', { name: 'Desfazer' }));
    expect(mockInsert).toHaveBeenCalledWith('favorito', expect.objectContaining({ iditem: 10, criado_em: '2026-11-20T10:00:00Z' }));
    expect(await screen.findByRole('heading', { name: 'Furadeira' })).toBeInTheDocument();
  });

  test('[AUT-102] sem favoritos, explica como salvar e leva ao Início', async () => {
    mockTabelas.favorito = { data: [], error: null };
    const p = props();
    render(<Tela {...p} />);

    expect(await screen.findByText('Você ainda não salvou nenhum item')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Explorar anúncios/ }));
    expect(p.onGoHome).toHaveBeenCalled();
  });
});
