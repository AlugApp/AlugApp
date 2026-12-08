import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';

(Element.prototype as any).scrollIntoView = () => undefined;

// Ana (id 2) é locadora da Furadeira (pedido de Bruno) e locatária da Barraca (de Carla).
const mockTabelas: Record<string, any[]> = {
  solicitacao_aluguel: [
    {
      idsolicitacao: 41, iditem: 9, idlocador: 2, idlocatario: 5, status: 'pendente',
      data_inicio_prevista: '2026-12-10', data_fim_prevista: '2026-12-10', valor_total_previsto: 10, eh_moderacao: false,
    },
    {
      idsolicitacao: 42, iditem: 11, idlocador: 7, idlocatario: 2, status: 'aguardando_pagamento',
      data_inicio_prevista: '2026-12-11', data_fim_prevista: '2026-12-11', valor_total_previsto: 10, eh_moderacao: false,
    },
  ],
  conversa_item: [],
  item: [{ iditem: 9, nome: 'Furadeira' }, { iditem: 11, nome: 'Barraca' }],
  perfil_publico: [
    { id: 5, fullName: 'Bruno Lima', avatar_url: null },
    { id: 7, fullName: 'Carla Dias', avatar_url: null },
  ],
  fotoitem: [],
  avaliacao: [],
  mensagem: [],
  mensagem_conversa: [],
  mensagem_moderacao: [],
  conversa_preferencia: [],
  config_tarifas_pagamento: [],
};

jest.mock('../../lib/supabaseClient', () => ({
  supabase: {
    from: (tabela: string) => {
      const c: any = {};
      let unico = false;
      ['select', 'or', 'order', 'in', 'eq', 'neq', 'is', 'gt', 'limit', 'single'].forEach((m) => { c[m] = () => c; });
      c.maybeSingle = () => { unico = true; return c; };
      c.then = (ok: any, ko: any) => {
        const linhas = mockTabelas[tabela] ?? [];
        return Promise.resolve({ data: unico ? linhas[0] ?? null : linhas, error: null }).then(ok, ko);
      };
      return c;
    },
    rpc: () => Promise.resolve({ data: null, error: null }),
    channel: () => { const ch: any = { on: () => ch, subscribe: () => ch }; return ch; },
    removeChannel: () => undefined,
  },
}));
jest.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ profile: { id: 2, fullName: 'Ana' }, isAdmin: false }),
}));
jest.mock('../../lib/dialogo', () => ({
  avisar: jest.fn(() => Promise.resolve()),
  confirmar: jest.fn(() => Promise.resolve(true)),
}));
jest.mock('../../components/Cabecalho', () => () => null);

import Chat from '../Chat';

const textoExato = (texto: string) => (_: string, el: Element | null) =>
  el?.tagName === 'P' && el.textContent === texto;

// Taxa do AlugApp paga pelo locador (aluguel de R$ 10,00).
describe('Chat: valores do pedido com a taxa do AlugApp descontada do locador', () => {
  test('[AUT-176] o locatário vê valor do aluguel + tarifa do Pix ou do cartão = total, sem linha de taxa do AlugApp', async () => {
    render(<Chat onGoBack={jest.fn()} onGoToPerfil={jest.fn()} onGoToMyAnnouncements={jest.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: /Minhas Requisições/ }));
    fireEvent.click(await screen.findByText('Carla Dias'));

    const pagar = await screen.findByRole('button', { name: 'Pagar R$ 10,10 (Pix)' });
    const card = pagar.closest('div.space-y-2\\.5') as HTMLElement;
    const resumo = within(card);
    expect(resumo.getByText('Valor do aluguel').nextSibling).toHaveTextContent('R$ 10,00');
    expect(resumo.getByText('Tarifa do Pix (0,99%)').nextSibling).toHaveTextContent('R$ 0,10');
    expect(resumo.getByText('Total').nextSibling).toHaveTextContent('R$ 10,10');
    expect(resumo.getByText('Tarifa do Pix: 0,99%')).toBeInTheDocument();
    expect(card).not.toHaveTextContent(/AlugApp/);

    fireEvent.click(resumo.getByRole('button', { name: /Cartão de Crédito/ }));
    expect(resumo.getByText('Tarifa do Cartão de Crédito (4,98%)').nextSibling).toHaveTextContent('R$ 0,53');
    expect(resumo.getByText('Total').nextSibling).toHaveTextContent('R$ 10,53');
    expect(resumo.getByRole('button', { name: 'Pagar R$ 10,53 (Cartão de Crédito)' })).toBeInTheDocument();
    expect(card).not.toHaveTextContent(/AlugApp/);
  });

  test('[AUT-177] o locador vê no cartão do pedido quanto vai receber depois da taxa de 10% do AlugApp', async () => {
    render(<Chat onGoBack={jest.fn()} onGoToPerfil={jest.fn()} onGoToMyAnnouncements={jest.fn()} />);
    fireEvent.click(await screen.findByText('Bruno Lima'));

    expect(await screen.findByText(textoExato('Você recebe R$ 9,00 (taxa do AlugApp de 10%: R$ 1,00)'))).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Aceitar' })).toBeInTheDocument();
    expect(screen.queryByText(/valor integral/)).toBeNull();
  });
});
