import React from 'react';
import { render, screen } from '@testing-library/react';

jest.mock('../../lib/supabaseClient', () => ({
  supabase: {
    from: () => {
      const consulta: any = {
        select: () => consulta,
        or: () => consulta,
        in: () => consulta,
        then: (ok: any, erro: any) => Promise.resolve({ data: [], error: null }).then(ok, erro),
      };
      return consulta;
    },
    channel: () => {
      const canal: any = { on: () => canal, subscribe: () => canal };
      return canal;
    },
    removeChannel: () => undefined,
  },
}));

jest.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ profile: { id: 1 } }),
}));

import BottomNav from '../BottomNav';

const destacado = () => screen.getAllByRole('button').filter((b) => b.getAttribute('aria-current') === 'page').map((b) => b.textContent);

// RF041 — Favoritos (issue #191): qual aba fica destacada na barra inferior.
describe('Barra inferior com os Favoritos', () => {
  test('[AUT-103] Favoritos aberto pelo Início destaca "Início"; aberto pelo Perfil, destaca "Perfil"', async () => {
    const { rerender } = render(<BottomNav mode="favoritos" navigate={jest.fn()} favoritosPeloInicio />);
    expect(destacado()).toEqual(['Início']);

    rerender(<BottomNav mode="favoritos" navigate={jest.fn()} favoritosPeloInicio={false} />);
    expect(destacado()).toEqual(['Perfil']);

    rerender(<BottomNav mode="pagamentos" navigate={jest.fn()} favoritosPeloInicio />);
    expect(destacado()).toEqual(['Perfil']);

    rerender(<BottomNav mode="home" navigate={jest.fn()} />);
    expect(destacado()).toEqual(['Início']);
    // Deixa a contagem de pendências do Chat (assíncrona) terminar dentro do teste.
    await screen.findByText('Início');
  });
});

// RNF002 — barra inferior no celular: ícones no mesmo lugar que no computador.
describe('Barra inferior no celular', () => {
  test('[AUT-145] cinco colunas iguais e nomes numa linha só, sem o nome mais comprido empurrar os vizinhos', async () => {
    render(<BottomNav mode="home" navigate={jest.fn()} />);
    const barra = screen.getByRole('navigation');
    expect(barra).toHaveClass('grid', 'grid-cols-5');
    expect(barra).not.toHaveClass('justify-around');
    const botoes = screen.getAllByRole('button');
    expect(botoes.map((b) => b.textContent)).toEqual(['Início', 'Meus Anúncios', 'Dashboard', 'Chat', 'Perfil']);
    botoes.forEach((b) => {
      expect(b).toHaveClass('min-w-0');
      expect(b.querySelector('span:last-child')).toHaveClass('whitespace-nowrap');
    });
    await screen.findByText('Início');
  });
});
