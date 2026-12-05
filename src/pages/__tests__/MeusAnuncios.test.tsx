import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

const mockAtualizacoes: any[] = [];
const mockAgora = Date.now();
const mockItens = [
  { iditem: 1, nome: 'Furadeira', descricao: '', valor_aluguel_diario: 25, disponivel: true, expira_em: new Date(mockAgora - 2 * 86_400_000).toISOString(), categoria: { nome_categoria: 'Ferramentas' } },
  { iditem: 2, nome: 'Bicicleta', descricao: '', valor_aluguel_diario: 40, disponivel: true, expira_em: new Date(mockAgora + 200 * 86_400_000).toISOString(), categoria: { nome_categoria: 'Esportes' } },
];

jest.mock('../../lib/supabaseClient', () => ({
  supabase: {
    from: (tabela: string) => {
      const c: any = {};
      let atualizacao: any = null;
      ['select', 'eq', 'is', 'order', 'in', 'limit'].forEach((m) => { c[m] = () => c; });
      c.update = (valores: any) => { atualizacao = valores; mockAtualizacoes.push(valores); return c; };
      c.then = (ok: any, ko: any) => {
        const novo = new Date(mockAgora + 365 * 86_400_000).toISOString();
        const resultado = tabela === 'item'
          ? (atualizacao ? { data: [{ iditem: 1, expira_em: novo }], error: null } : { data: mockItens, error: null })
          : { data: [], error: null };
        return Promise.resolve(resultado).then(ok, ko);
      };
      return c;
    },
    rpc: () => Promise.resolve({ data: [], error: null }),
  },
}));
jest.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'uuid-eu' }, profile: { id: 2 } }),
}));
jest.mock('../../lib/dialogo', () => ({
  avisar: jest.fn(() => Promise.resolve()),
  confirmar: jest.fn(() => Promise.resolve(false)),
}));
jest.mock('../../components/Cabecalho', () => ({ children }: any) => <header>{children}</header>);

import MeusAnuncios from '../MeusAnuncios';
import { avisar } from '../../lib/dialogo';

// RF043 — Anúncio vale por 1 ano, com renovação (issue #198)
describe('Meus Anúncios com validade (#198)', () => {
  test('[AUT-118] anúncio expirado mostra "Expirado" e renova por mais 1 ano', async () => {
    render(<MeusAnuncios onGoBack={jest.fn()} onGoToPerfil={jest.fn()} onGoToAnnounce={jest.fn()} onOpenItem={jest.fn()} onEditItem={jest.fn()} />);

    expect(await screen.findByText('Expirado')).toBeInTheDocument();
    expect(screen.getByText(/^Expirou em/)).toBeInTheDocument();
    expect(screen.getByText(/^Vale até/)).toBeInTheDocument();
    // Só o expirado (ou perto de expirar) oferece a renovação.
    const renovar = screen.getAllByRole('button', { name: /Renovar por mais 1 ano/ });
    expect(renovar).toHaveLength(1);

    fireEvent.click(renovar[0]);
    await waitFor(() => expect(screen.queryByText('Expirado')).toBeNull());
    expect(mockAtualizacoes).toEqual([{ expira_em: expect.any(String) }]);
    expect(avisar).toHaveBeenCalledWith(expect.objectContaining({ titulo: 'Anúncio renovado', tom: 'sucesso' }));
    expect(screen.getAllByText(/^Vale até/)).toHaveLength(2);
  });
});
