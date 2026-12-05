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

import Historico from '../Historico';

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
  onOpenItem: jest.fn(),
  onGoHome: jest.fn(),
  onGoToAnnounce: jest.fn(),
});

beforeEach(() => {
  sessionStorage.clear();
  Object.keys(mockFiltrosIn).forEach((k) => delete mockFiltrosIn[k]);
  montarDados();
});

describe('Tela Histórico de aluguéis (RF024, #190)', () => {
  test('[AUT-071] mostra os itens que aluguei e os meus itens alugados, sem os canais de moderação', async () => {
    render(<Historico {...props()} />);

    expect(await screen.findByText('Furadeira')).toBeInTheDocument();
    expect(screen.getByText('Locador: Ana Locadora')).toBeInTheDocument();
    expect(screen.queryByText('Bicicleta')).toBeNull();

    expect(screen.getByRole('heading', { name: 'Histórico de aluguéis' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Meus itens alugados/ }));
    expect(await screen.findByText('Bicicleta')).toBeInTheDocument();
    expect(screen.getByText('Locatário: Bruno Locatário')).toBeInTheDocument();
    expect(screen.queryByText('Furadeira')).toBeNull();
    expect(sessionStorage.getItem('hist_papel')).toBe('locador');
  });

  test('[AUT-073] abre o detalhe do aluguel com os pagamentos e leva à conversa', async () => {
    const p = props();
    render(<Historico {...p} />);

    const card = await screen.findByRole('button', { name: /Furadeira/ });
    expect(card).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(card);
    expect(card).toHaveAttribute('aria-expanded', 'true');

    const detalhe = document.getElementById('hist-det-1') as HTMLElement;
    expect(within(detalhe).getByText('Pagamentos (2)')).toBeInTheDocument();
    expect(within(detalhe).getByText('Cartão de crédito Visa •••• 4242')).toBeInTheDocument();

    await userEvent.click(within(detalhe).getByRole('button', { name: /Abrir conversa/ }));
    expect(p.onAbrirConversa).toHaveBeenCalledWith(1);
    await userEvent.click(within(detalhe).getByRole('button', { name: /Ver anúncio/ }));
    expect(p.onOpenItem).toHaveBeenCalledWith(10);
  });

  test('[AUT-092] vindo do Histórico de pagamentos, abre o aluguel pedido no papel certo', async () => {
    sessionStorage.setItem('hist_abrir', '2');
    const p = { ...props(), onVerPagamentos: jest.fn() };
    render(<Historico {...p} />);

    const card = await screen.findByRole('button', { name: /Bicicleta/ });
    expect(card).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('button', { name: /Meus itens alugados/ })).toHaveAttribute('aria-pressed', 'true');
    expect(sessionStorage.getItem('hist_abrir')).toBeNull();

    await userEvent.click(screen.getByRole('button', { name: /Procurando um pagamento/ }));
    expect(p.onVerPagamentos).toHaveBeenCalled();
  });
});
