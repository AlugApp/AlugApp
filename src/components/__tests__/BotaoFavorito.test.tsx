import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const mockTabelas: Record<string, any> = {};
const mockInsert = jest.fn();
const mockDelete = jest.fn();
let mockErroInsert: any = null;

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
          return Promise.resolve({ error: mockErroInsert });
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

import BotaoFavorito from '../BotaoFavorito';
import { FavoritosProvider, useFavoritos } from '../../contexts/FavoritosContext';
import { NavegacaoProvider } from '../../contexts/NavegacaoContext';

const mockIrParaFavoritos = jest.fn();

function Sonda() {
  const f = useFavoritos();
  return <span>{f?.carregado ? 'pronto' : 'carregando'}</span>;
}

function Montar({ ehMeu = false }: { ehMeu?: boolean }) {
  return (
    <NavegacaoProvider value={{ irParaInicio: jest.fn(), irParaFavoritos: mockIrParaFavoritos }}>
      <FavoritosProvider idusuario={1}>
        <Sonda />
        <div className="group">
          <BotaoFavorito iditem={10} nome="Furadeira" ehMeu={ehMeu} />
          <BotaoFavorito iditem={20} nome="Bicicleta" />
        </div>
      </FavoritosProvider>
    </NavegacaoProvider>
  );
}

beforeEach(() => {
  mockInsert.mockClear();
  mockDelete.mockClear();
  mockIrParaFavoritos.mockClear();
  mockErroInsert = null;
  mockTabelas.favorito = {
    data: [{ iditem: 20, criado_em: '2026-11-01T10:00:00Z', valor_diario_ao_favoritar: 30 }],
    error: null,
  };
});

// RF041 — Favoritos (issue #191)
describe('Coração de favoritar (#191)', () => {
  test('[AUT-098] favorita, avisa com "Ver lista", desfavorita e desfaz mantendo a data original', async () => {
    render(<Montar />);

    expect(await screen.findByRole('button', { name: 'Remover Bicicleta dos favoritos' })).toHaveAttribute('aria-pressed', 'true');
    const coracao = screen.getByRole('button', { name: 'Favoritar Furadeira' });
    expect(coracao).toHaveAttribute('aria-pressed', 'false');

    await userEvent.click(coracao);
    expect(mockInsert).toHaveBeenCalledWith('favorito', { idusuario: 1, iditem: 10 });
    expect(await screen.findByText('Salvo nos Favoritos')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Remover Furadeira dos favoritos' })).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(screen.getByRole('button', { name: 'Ver lista' }));
    expect(mockIrParaFavoritos).toHaveBeenCalled();

    await userEvent.click(screen.getByRole('button', { name: 'Remover Bicicleta dos favoritos' }));
    expect(mockDelete).toHaveBeenCalledWith('favorito');
    expect(await screen.findByText('Removido dos Favoritos')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Favoritar Bicicleta' })).toHaveAttribute('aria-pressed', 'false');

    await userEvent.click(screen.getByRole('button', { name: 'Desfazer' }));
    expect(mockInsert).toHaveBeenLastCalledWith('favorito', {
      idusuario: 1, iditem: 20, criado_em: '2026-11-01T10:00:00Z', valor_diario_ao_favoritar: 30,
    });
    expect(await screen.findByRole('button', { name: 'Remover Bicicleta dos favoritos' })).toBeInTheDocument();
  });

  test('[AUT-099] some no próprio anúncio e sem a tabela no banco; volta atrás se o banco recusar', async () => {
    const { unmount } = render(<Montar ehMeu />);
    expect(await screen.findByText('pronto')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Furadeira/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Remover Bicicleta dos favoritos' })).toBeInTheDocument();
    unmount();

    mockErroInsert = { code: 'P0001', message: 'Você não pode favoritar o seu próprio anúncio' };
    const segundo = render(<Montar />);
    await userEvent.click(await screen.findByRole('button', { name: 'Favoritar Furadeira' }));
    expect(await screen.findByText('Você não pode favoritar o seu próprio anúncio.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Favoritar Furadeira' })).toHaveAttribute('aria-pressed', 'false');
    segundo.unmount();

    mockTabelas.favorito = { data: null, error: { code: '42P01', message: 'relation "public.favorito" does not exist' } };
    render(<Montar />);
    expect(await screen.findByText('pronto')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /favoritos|Favoritar/ })).toBeNull();
  });
});
