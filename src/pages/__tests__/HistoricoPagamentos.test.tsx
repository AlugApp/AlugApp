import React from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const mockTabelas: Record<string, any> = {};
const mockFiltrosIn: Record<string, any[]> = {};

jest.mock('../../lib/supabaseClient', () => ({
  supabase: {
    from: (tabela: string) => {
      const consulta: any = {
        select: () => consulta,
        or: () => consulta,
        eq: () => consulta,
        order: () => consulta,
        in: (coluna: string, valores: any[]) => {
          mockFiltrosIn[`${tabela}.${coluna}`] = valores;
          return consulta;
        },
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
  useAuth: () => ({ profile: { id: 1 } }),
}));

import HistoricoPagamentos from '../HistoricoPagamentos';

const sol = (id: number, extra: Record<string, any>) => ({
  idsolicitacao: id,
  iditem: id * 10,
  data_solicitacao: `2026-11-${10 + id}T12:00:00Z`,
  data_inicio_prevista: '2026-12-01',
  data_fim_prevista: '2026-12-02',
  valor_total_previsto: 80,
  eh_moderacao: false,
  ...extra,
});

function montarDados() {
  mockTabelas.solicitacao_aluguel = {
    data: [
      sol(1, { idlocador: 9, idlocatario: 1, status: 'aprovado' }),
      sol(2, { idlocador: 1, idlocatario: 7, status: 'concluido' }),
      sol(3, { idlocador: 1, idlocatario: 0, status: 'moderacao', eh_moderacao: true }),
    ],
    error: null,
  };
  mockTabelas.item = { data: [{ iditem: 10, nome: 'Furadeira' }, { iditem: 20, nome: 'Bicicleta' }], error: null };
  mockTabelas.fotoitem = { data: [], error: null };
  mockTabelas.perfil_publico = { data: [{ id: 9, fullName: 'Ana Locadora' }, { id: 7, fullName: 'Bruno Locatário' }], error: null };
  mockTabelas.pagamento = {
    data: [
      { idsolicitacao: 1, mp_payment_id: '111', status_mp: 'rejected', status_detail: 'cc_rejected_insufficient_amount', valor_centavos: 8000, metodo_pagamento: 'visa', tipo_pagamento: 'credit_card', cartao_ultimos4: '4242', atualizado_em: '2026-11-20T10:00:00Z' },
      { idsolicitacao: 1, mp_payment_id: '112', status_mp: 'approved', status_detail: 'accredited', valor_centavos: 8000, metodo_pagamento: 'pix', tipo_pagamento: 'bank_transfer', pago_em: '2026-11-20T10:05:00Z' },
      { idsolicitacao: 2, mp_payment_id: '221', status_mp: 'approved', valor_centavos: 8000, metodo_pagamento: 'pix', tipo_pagamento: 'bank_transfer', pago_em: '2026-11-19T09:00:00Z' },
    ],
    error: null,
  };
}

const props = () => ({
  onGoBack: jest.fn(),
  onAbrirConversa: jest.fn(),
  onVerAluguel: jest.fn(),
  onVerAlugueis: jest.fn(),
});

beforeEach(() => {
  sessionStorage.clear();
  Object.keys(mockFiltrosIn).forEach((k) => delete mockFiltrosIn[k]);
  montarDados();
});

describe('Tela Histórico de pagamentos (RF039, #190)', () => {
  test('[AUT-072] lista pagamentos recusados e aprovados só dos aluguéis do próprio usuário', async () => {
    render(<HistoricoPagamentos {...props()} />);

    expect(await screen.findByText(/Saldo ou limite insuficiente/)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Histórico de pagamentos' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Pagamentos que fiz/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText(/Mercado Pago nº 111/)).toBeInTheDocument();
    expect(screen.getByText(/Mercado Pago nº 112/)).toBeInTheDocument();
    expect(screen.queryByText(/Mercado Pago nº 221/)).toBeNull();
    expect(mockFiltrosIn['pagamento.idsolicitacao']).toEqual([1, 2]);

    await userEvent.click(screen.getByRole('button', { name: /^Recusados ou cancelados/ }));
    expect(screen.queryByText(/Mercado Pago nº 112/)).toBeNull();
    expect(screen.getByText(/Mercado Pago nº 111/)).toBeInTheDocument();
    expect(sessionStorage.getItem('pag_filtro')).toBe('recusados');

    await userEvent.click(screen.getByRole('button', { name: /Pagamentos recebidos/ }));
    await userEvent.click(screen.getByRole('button', { name: /^Todos/ }));
    expect(await screen.findByText(/Mercado Pago nº 221/)).toBeInTheDocument();
    expect(screen.getByText('De: Bruno Locatário')).toBeInTheDocument();
  });

  test('[AUT-091] cada pagamento leva ao aluguel e à conversa', async () => {
    const p = props();
    render(<HistoricoPagamentos {...p} />);

    const linha = (await screen.findByText(/Mercado Pago nº 111/)).closest('li') as HTMLElement;
    expect(within(linha).getByText('Para: Ana Locadora')).toBeInTheDocument();
    await userEvent.click(within(linha).getByRole('button', { name: 'Ver aluguel' }));
    expect(p.onVerAluguel).toHaveBeenCalledWith(1);
    await userEvent.click(within(linha).getByRole('button', { name: 'Abrir conversa' }));
    expect(p.onAbrirConversa).toHaveBeenCalledWith(1);

    await userEvent.click(screen.getByRole('button', { name: /Procurando um aluguel/ }));
    expect(p.onVerAlugueis).toHaveBeenCalled();
  });

  test('[AUT-093] quem só recebeu pagamentos abre direto em "Pagamentos recebidos"', async () => {
    mockTabelas.pagamento = {
      data: mockTabelas.pagamento.data.filter((x: any) => x.idsolicitacao === 2),
      error: null,
    };
    render(<HistoricoPagamentos {...props()} />);

    expect(await screen.findByText(/Mercado Pago nº 221/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Pagamentos recebidos/ })).toHaveAttribute('aria-pressed', 'true');
  });
});
