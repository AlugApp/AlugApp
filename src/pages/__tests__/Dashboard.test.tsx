import React from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const mockTabelas: Record<string, any> = {};

jest.mock('../../lib/supabaseClient', () => ({
  supabase: {
    from: (tabela: string) => {
      const consulta: any = {
        select: () => consulta,
        or: () => consulta,
        eq: () => consulta,
        is: () => consulta,
        in: () => consulta,
        order: () => consulta,
        then: (ok: any, erro: any) => Promise.resolve(mockTabelas[tabela] ?? { data: [], error: null }).then(ok, erro),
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
  useAuth: () => ({ user: { id: 'uuid-1' }, profile: { id: 1 } }),
}));

import Dashboard from '../Dashboard';

const ANO = new Date().getFullYear();
const sol = (id: number, mes: string, extra: Record<string, any>) => ({
  idsolicitacao: id,
  iditem: 10,
  idlocador: 1,
  idlocatario: 7,
  data_inicio_prevista: `${ANO}-${mes}-05`,
  data_fim_prevista: `${ANO}-${mes}-08`,
  valor_total_previsto: 100,
  status: 'concluido',
  eh_moderacao: false,
  item: { nome: 'Furadeira', categoria: { nome_categoria: 'Ferramentas' } },
  ...extra,
});

beforeEach(() => {
  sessionStorage.clear();
  mockTabelas.solicitacao_aluguel = {
    data: [
      sol(1, '03', {}),
      sol(2, '03', { iditem: 20, valor_total_previsto: 300, item: { nome: 'Barraca', categoria: { nome_categoria: 'Camping' } } }),
      sol(3, '05', { status: 'rejeitado' }),
      sol(4, '06', { idlocador: 9, idlocatario: 1, valor_total_previsto: 45, item: { nome: 'Projetor', categoria: { nome_categoria: 'Eletrônicos' } } }),
    ],
    error: null,
  };
  mockTabelas.transacao_aluguel = {
    data: [
      { idsolicitacao: 1, status_pagamento: 'pago' },
      { idsolicitacao: 2, status_pagamento: 'pago' },
      { idsolicitacao: 4, status_pagamento: 'reembolsado_parcial' },
    ],
    error: null,
  };
  mockTabelas.item = { count: 2, data: null, error: null };
  mockTabelas.avaliacao = { data: [{ nota: 5 }, { nota: 4 }], error: null };
  mockTabelas.perfil_publico = { data: [{ id: 7, fullName: 'Bruno Lima' }, { id: 9, fullName: 'Ana Souza' }], error: null };
});

const props = () => ({ onGoHome: jest.fn(), onGoToPerfil: jest.fn(), onGoToMyAnnouncements: jest.fn(), onGoToChat: jest.fn(), onAbrirConversa: jest.fn() });

describe('Tela Dashboard (RF031)', () => {
  test('[AUT-079] mostra os indicadores do ano como locador e troca para a visão de locatário', async () => {
    const p = props();
    render(<Dashboard {...p} />);

    const receita = (await screen.findByText('Receita confirmada')).parentElement as HTMLElement;
    expect(within(receita).getByText('R$ 400,00')).toBeInTheDocument();
    expect(screen.getByText('Taxa de confirmação').parentElement).toHaveTextContent('67%');
    expect(screen.getByText('Avaliação média').parentElement).toHaveTextContent('4,5 de 5');
    expect(document.body.textContent).not.toMatch(/[\u{1F300}-\u{1FAFF}]/u);

    await userEvent.click(screen.getByRole('button', { name: 'Locatário' }));
    const gasto = (await screen.findByText('Gasto confirmado')).parentElement as HTMLElement;
    expect(within(gasto).getByText('R$ 45,00')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /Projetor.*Abrir conversa/ }));
    expect(p.onAbrirConversa).toHaveBeenCalledWith(4);
  });

  test('[AUT-080] filtra por categoria pelo ranking, muda para mês e remove o filtro pela etiqueta', async () => {
    render(<Dashboard {...props()} />);
    await screen.findByText('Receita confirmada');

    const categorias = screen.getByRole('heading', { name: 'Por categoria' }).parentElement as HTMLElement;
    await userEvent.click(within(categorias).getByRole('button', { name: /Camping/ }));
    expect(within(screen.getByText('Receita confirmada').parentElement as HTMLElement).getByText('R$ 300,00')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Categoria: Camping/ })).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Mês' }));
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Mês' }), '2');
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Ano' }), String(ANO));
    expect(screen.getByText(new RegExp(`Março de ${ANO}`))).toBeInTheDocument();
    expect(screen.getByText('Aluguéis no período').parentElement).toHaveTextContent('1 registro');

    await userEvent.click(screen.getByRole('button', { name: /Categoria: Camping/ }));
    expect(screen.queryByRole('button', { name: /Categoria: Camping/ })).toBeNull();
    expect(within(screen.getByText('Receita confirmada').parentElement as HTMLElement).getByText('R$ 400,00')).toBeInTheDocument();
  });

  test('[AUT-105] pedido concluído sem pagamento aprovado aparece marcado e não entra na receita', async () => {
    mockTabelas.solicitacao_aluguel.data.push(
      sol(5, '04', { valor_total_previsto: 80, item: { nome: 'Caixa de som', categoria: { nome_categoria: 'Eletrônicos' } } })
    );
    render(<Dashboard {...props()} />);

    const receita = (await screen.findByText('Receita confirmada')).parentElement as HTMLElement;
    expect(within(receita).getByText('R$ 400,00')).toBeInTheDocument();
    expect(screen.getByText('Aluguéis confirmados').parentElement).toHaveTextContent('de 4 solicitações · 1 sem pagamento');
    expect(screen.getByText('Taxa de confirmação').parentElement).toHaveTextContent('67%');

    const linha = screen.getByRole('button', { name: /Caixa de som.*Abrir conversa/ });
    expect(within(linha).getAllByText('Sem pagamento').length).toBeGreaterThan(0);

    // A distribuição fecha 100%: 2 concluídos, 1 recusado e 1 sem pagamento.
    const situacoes = screen.getByRole('heading', { name: 'Situação das solicitações' }).parentElement as HTMLElement;
    await userEvent.click(within(situacoes).getByRole('button', { name: /Sem pagamento confirmado/ }));
    expect(screen.getByText('Aluguéis no período').parentElement).toHaveTextContent('1 registro');
    expect(screen.getByRole('button', { name: /Caixa de som.*Abrir conversa/ })).toBeInTheDocument();
  });
});
