import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';

const mockTabelas: Record<string, any> = {
  perfil_publico: [
    { id: 5, auth_id: 'uuid-bruno', fullName: 'Bruno Lima', avatar_url: null, membro_desde: '2026-03-01' },
    { id: 2, fullName: 'Carla Dias' },
  ],
  item: [
    { iditem: 9, nome: 'Furadeira', valor_aluguel_diario: 25, disponivel: true, categoria: { nome_categoria: 'Ferramentas' } },
    { iditem: 10, nome: 'Bicicleta', valor_aluguel_diario: 40, disponivel: false, categoria: null },
  ],
  fotoitem: [],
  avaliacao: [
    { idavaliacao: 1, nota: 5, comentario: 'Tudo certo, recomendo.', idavaliador: 2, data_avaliacao: '2026-11-20' },
    { idavaliacao: 2, nota: 4, comentario: null, idavaliador: 3, data_avaliacao: '2026-11-10' },
  ],
};

jest.mock('../../lib/supabaseClient', () => ({
  supabase: {
    from: (tabela: string) => {
      const c: any = {};
      let unico = false;
      ['select', 'eq', 'is', 'gt', 'in', 'order'].forEach((m) => { c[m] = () => c; });
      c.maybeSingle = () => { unico = true; return c; };
      c.then = (ok: any, ko: any) => {
        const linhas = mockTabelas[tabela] ?? [];
        return Promise.resolve({ data: unico ? linhas[0] ?? null : linhas, error: null }).then(ok, ko);
      };
      return c;
    },
  },
}));
jest.mock('../Cabecalho', () => () => null);
const mockSelo = jest.fn();
jest.mock('../SeloReputacao', () => (props: { idUsuario: number }) => {
  mockSelo(props.idUsuario);
  return <p>Selo de reputação do usuário {props.idUsuario}</p>;
});

import PerfilPublico from '../PerfilPublico';

// RF045 — Perfil público pelo Chat (issue #200)
describe('Tela do perfil público (#200)', () => {
  test('[AUT-125] mostra foto, nome, tempo no AlugApp, nota média com o total de avaliações e anúncios ativos', async () => {
    const onFechar = jest.fn();
    const onOpenItem = jest.fn();
    render(<PerfilPublico idUsuario={5} onFechar={onFechar} onOpenItem={onOpenItem} />);

    expect(await screen.findByRole('heading', { name: 'Bruno Lima' })).toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Perfil de Bruno Lima' })).toBeInTheDocument();
    expect(screen.getByText(/No AlugApp desde março de 2026/)).toBeInTheDocument();
    expect(screen.getByText('4,5')).toBeInTheDocument();
    expect(screen.getByText(/de média · 2 avaliações/)).toBeInTheDocument();
    expect(screen.getByText('Anúncios ativos')).toBeInTheDocument();
    expect(screen.getByText('Alugado no momento')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Abrir Furadeira' }));
    expect(onOpenItem).toHaveBeenCalledWith(9);

    fireEvent.keyDown(window, { key: 'Escape' });
    fireEvent.click(screen.getByRole('button', { name: 'Voltar' }));
    expect(onFechar).toHaveBeenCalledTimes(2);
  });

  test('[AUT-146] das avaliações mostra só a média e o total, sem a lista de comentários (#210)', async () => {
    render(<PerfilPublico idUsuario={5} onFechar={jest.fn()} />);

    expect(await screen.findByRole('heading', { name: 'Bruno Lima' })).toBeInTheDocument();
    expect(screen.getByText(/de média · 2 avaliações/)).toBeInTheDocument();
    expect(await screen.findByText('Anúncios ativos')).toBeInTheDocument();
    expect(screen.queryByText('Tudo certo, recomendo.')).toBeNull();
    expect(screen.queryByRole('region', { name: 'Avaliações' })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Avaliações' })).toBeNull();
  });
});

// RF054 — Reputação factual
describe('Selo de reputação no perfil público (RF054)', () => {
  test('[AUT-236] perfil público mostra o selo de reputação do usuário', async () => {
    mockSelo.mockClear();
    render(<PerfilPublico idUsuario={5} onFechar={jest.fn()} />);

    expect(await screen.findByRole('heading', { name: 'Bruno Lima' })).toBeInTheDocument();
    expect(screen.getByText('Selo de reputação do usuário 5')).toBeInTheDocument();
    expect(mockSelo).toHaveBeenCalledWith(5);
  });
});
