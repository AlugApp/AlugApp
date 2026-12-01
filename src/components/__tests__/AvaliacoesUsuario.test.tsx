import React from 'react';
import { render, screen } from '@testing-library/react';

const mockTabelas: Record<string, any> = {};
jest.mock('../../lib/supabaseClient', () => ({
  supabase: {
    from: (tabela: string) => {
      const consulta: any = {
        select: () => consulta,
        eq: () => consulta,
        in: () => consulta,
        order: () => consulta,
        then: (ok: any, erro: any) => Promise.resolve(mockTabelas[tabela]).then(ok, erro),
      };
      return consulta;
    },
  },
}));

import AvaliacoesUsuario from '../AvaliacoesUsuario';

const nota = (id: number, n: number, comentario: string | null) => ({
  idavaliacao: id, nota: n, comentario, idavaliador: 10, data_avaliacao: `2026-11-${10 + id}T12:00:00`,
});

describe('Avaliações de um usuário (RF023)', () => {
  test('[AUT-061] mostra média, quantidade, comentários e autor, limitando às 5 últimas', async () => {
    mockTabelas.avaliacao = {
      data: [nota(6, 5, 'Sexta'), nota(5, 4, 'Quinta'), nota(4, 5, null), nota(3, 4, 'Terceira'), nota(2, 5, 'Segunda'), nota(1, 4, 'Mais antiga')],
      error: null,
    };
    mockTabelas.perfil_publico = { data: [{ id: 10, fullName: 'Pessoa Exemplo' }], error: null };

    render(<AvaliacoesUsuario idUsuario={2} />);

    expect(await screen.findByText('Média 4,5 em 6 avaliações')).toBeInTheDocument();
    expect(screen.getByText('Sexta')).toBeInTheDocument();
    expect(screen.queryByText('Mais antiga')).toBeNull();
    expect(screen.getAllByRole('listitem')).toHaveLength(5);
    expect(screen.getAllByText('Pessoa Exemplo')).toHaveLength(5);
  });

  test('[AUT-062] sem avaliações, explica quando elas aparecem', async () => {
    mockTabelas.avaliacao = { data: [], error: null };
    render(<AvaliacoesUsuario idUsuario={2} />);
    expect(await screen.findByText(/Ainda não há avaliações/)).toBeInTheDocument();
  });
});
