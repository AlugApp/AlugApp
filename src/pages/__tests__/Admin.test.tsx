import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';

// Leituras (tabelas e RPCs) que falham no teste atual.
const mockFalhas = new Set<string>();
// Resposta das RPCs de ação (preços, exclusão) no teste atual.
const mockRespostasRpc: Record<string, { data: any; error: any }> = {};

const mockDados: Record<string, any[]> = {
  users: [
    { id: 1, auth_id: 'a1', fullName: 'Ana Admin', email: 'ana@alugapp.com' },
    { id: 2, auth_id: 'a2', fullName: 'Bruno Comum', email: 'bruno@alugapp.com' },
  ],
  item: [
    {
      iditem: 10,
      nome: 'Furadeira',
      idlocador: 'a2',
      valor_aluguel_diario: 20,
      valor_aluguel_semana: 100,
      valor_aluguel_mensal: 300,
      disponivel: true,
      created_at: '2026-12-01T10:00:00Z',
    },
  ],
};

jest.mock('../../lib/supabaseClient', () => ({
  supabase: {
    from: (tabela: string) => {
      const resposta = () =>
        mockFalhas.has(tabela)
          ? { data: null, error: { message: 'Failed to fetch' } }
          : { data: mockDados[tabela] ?? [], error: null };
      const c: any = {};
      ['select', 'eq', 'is', 'order', 'in', 'update', 'single'].forEach((m) => {
        c[m] = () => c;
      });
      c.limit = () => Promise.resolve(resposta());
      c.then = (ok: any, ko: any) => Promise.resolve(resposta()).then(ok, ko);
      return c;
    },
    rpc: (nome: string) => {
      if (mockFalhas.has(nome)) return Promise.resolve({ data: null, error: { message: 'Failed to fetch' } });
      if (nome === 'admin_listar_admins') return Promise.resolve({ data: [{ email: 'ana@alugapp.com' }], error: null });
      return Promise.resolve(mockRespostasRpc[nome] ?? { data: null, error: null });
    },
    functions: { invoke: () => Promise.resolve({ data: null, error: null }) },
  },
}));
jest.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'uuid-eu', email: 'eu@alugapp.com' }, profile: { id: 99 } }),
}));
jest.mock('../../lib/dialogo', () => ({
  avisar: jest.fn(() => Promise.resolve()),
  confirmar: jest.fn(() => Promise.resolve(false)),
}));
jest.mock('../../components/Cabecalho', () => () => <header />);
jest.mock('../../components/AdminReclamacoes', () => () => <div />);

import Admin from '../Admin';
import { confirmar } from '../../lib/dialogo';

const renderizar = () => render(<Admin onGoBack={jest.fn()} onGoToPerfil={jest.fn()} />);

const abrirAba = async (rotulo: RegExp) => {
  fireEvent.click(await screen.findByRole('button', { name: rotulo }));
};

beforeEach(() => {
  mockFalhas.clear();
  Object.keys(mockRespostasRpc).forEach((k) => delete mockRespostasRpc[k]);
});

// Varredura do front-end, lote 2: painel do Admin (A12, A13, M29, M37)
describe('Painel do Admin: leituras com erro e janelas', () => {
  test('[AUT-295] sem a lista de admins, avisa e não oferece Banir, lixeira nem Tornar Admin até a lista carregar', async () => {
    mockFalhas.add('admin_listar_admins');
    renderizar();
    await abrirAba(/Usuários \(2\)/);

    expect(await screen.findByText(/Não foi possível carregar a lista de administradores/)).toBeInTheDocument();
    expect(screen.getByText('Ana Admin')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Banir Usuário/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Tornar Admin/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Excluir a conta de/ })).toBeNull();
    // Conversar não depende de saber quem é admin.
    expect(screen.getAllByRole('button', { name: /Conversar/ })).toHaveLength(2);

    mockFalhas.clear();
    fireEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }));

    expect(await screen.findByText('Admin Protegido')).toBeInTheDocument();
    expect(screen.queryByText(/Não foi possível carregar a lista de administradores/)).toBeNull();
    // Só o usuário comum ganha Banir, lixeira e Tornar Admin; a admin fica protegida.
    expect(screen.getAllByRole('button', { name: /Banir Usuário/ })).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Excluir a conta de Bruno Comum' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Excluir a conta de Ana Admin' })).toBeNull();
    expect(screen.getAllByRole('button', { name: /Tornar Admin/ })).toHaveLength(1);
  });

  test('[AUT-307] sem a lista de admins, "Desbanir" continua disponível para quem está banido', async () => {
    mockDados.users.push({ id: 3, auth_id: 'a3', fullName: 'Carla Banida', email: 'carla@alugapp.com', is_banned: true });
    try {
      mockFalhas.add('admin_listar_admins');
      renderizar();
      await abrirAba(/Usuários \(3\)/);

      expect(await screen.findByText(/Não foi possível carregar a lista de administradores/)).toBeInTheDocument();
      expect(screen.getAllByRole('button', { name: /Desbanir/ })).toHaveLength(1);
      expect(screen.queryByRole('button', { name: /Banir Usuário/ })).toBeNull();
      expect(screen.queryByRole('button', { name: /Tornar Admin/ })).toBeNull();
      expect(screen.queryByRole('button', { name: /Excluir a conta de/ })).toBeNull();

      // O handler não recusa: segue para a confirmação de revogar o banimento.
      fireEvent.click(screen.getByRole('button', { name: /Desbanir/ }));
      await waitFor(() =>
        expect(confirmar).toHaveBeenCalledWith(expect.objectContaining({ titulo: 'Revogar banimento?' }))
      );
    } finally {
      mockDados.users.pop();
    }
  });

  test('[AUT-296] cada leitura que falha avisa na sua seção, sem esconder o resto do painel', async () => {
    ['categoria', 'fotoitem', 'config_tarifas_pagamento', 'transacao_aluguel', 'avaliacao', 'admin_audit_logs'].forEach((t) =>
      mockFalhas.add(t)
    );
    renderizar();

    // Anúncios: a lista aparece; categorias e fotos avisam.
    expect(await screen.findByText('Furadeira')).toBeInTheDocument();
    expect(screen.getByText('Não foi possível carregar as categorias.')).toBeInTheDocument();
    expect(screen.getByText('Não foi possível carregar as fotos dos anúncios.')).toBeInTheDocument();
    expect(screen.queryByText('Nenhuma categoria carregada.')).toBeNull();

    await abrirAba(/Aluguéis/);
    expect(screen.getByText('Não foi possível carregar as tarifas de pagamento.')).toBeInTheDocument();
    expect(screen.queryByText(/execute a migration V1/)).toBeNull();
    expect(screen.getByText(/Não foi possível carregar as transações/)).toBeInTheDocument();

    await abrirAba(/Avaliações/);
    expect(screen.getByText('Não foi possível carregar as avaliações.')).toBeInTheDocument();
    expect(screen.queryByText('Nenhuma avaliação encontrada.')).toBeNull();

    await abrirAba(/Logs/);
    expect(screen.getByText('Não foi possível carregar os logs de auditoria.')).toBeInTheDocument();
    expect(screen.queryByText('Nenhum log de auditoria registrado ainda.')).toBeNull();
  });

  test('[AUT-297] sem usuários ou anúncios, mostra o erro com "Tentar novamente" em vez de listas vazias', async () => {
    const erroConsole = jest.spyOn(console, 'error').mockImplementation(() => {});
    mockFalhas.add('users');
    renderizar();

    expect(await screen.findByText(/Não foi possível carregar os usuários e os anúncios/)).toBeInTheDocument();
    expect(screen.queryByText('Nenhum anúncio encontrado.')).toBeNull();

    mockFalhas.clear();
    fireEvent.click(screen.getByRole('button', { name: 'Tentar novamente' }));
    expect(await screen.findByText('Furadeira')).toBeInTheDocument();
    expect(screen.queryByText(/Não foi possível carregar os usuários e os anúncios/)).toBeNull();
    erroConsole.mockRestore();
  });

  test('[AUT-298] preços: o erro do servidor aparece na janela, que fica aberta com o valor digitado; Esc fecha', async () => {
    mockRespostasRpc.admin_atualizar_precos_item = { data: null, error: { message: 'permission denied' } };
    renderizar();
    fireEvent.click(await screen.findByRole('button', { name: /Preços & Desconto/ }));

    const janela = screen.getByRole('dialog', { name: 'Gestão Forçada de Preços' });
    fireEvent.change(within(janela).getByLabelText('Aluguel Diário (R$)'), { target: { value: '35' } });
    fireEvent.click(within(janela).getByRole('button', { name: 'Salvar Alterações' }));

    expect(await within(janela).findByRole('alert')).toHaveTextContent('Erro ao atualizar valores: permission denied');
    expect(screen.getByRole('dialog', { name: 'Gestão Forçada de Preços' })).toBeInTheDocument();
    expect(within(janela).getByLabelText('Aluguel Diário (R$)')).toHaveValue(35);

    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    // Deu certo: a janela fecha e o aviso de sucesso vai para o topo.
    mockRespostasRpc.admin_atualizar_precos_item = { data: null, error: null };
    fireEvent.click(screen.getByRole('button', { name: /Preços & Desconto/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Salvar Alterações' }));
    expect(await screen.findByText('Preços e desconto atualizados com sucesso.')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  test('[AUT-299] excluir anúncio: o erro aparece na janela, que só fecha no sucesso ou no Cancelar', async () => {
    mockRespostasRpc.admin_delete_item = { data: null, error: { message: 'Anúncio com aluguel em andamento.' } };
    renderizar();
    fireEvent.click(await screen.findByRole('button', { name: /Excluir Anúncio/ }));

    const janela = screen.getByRole('dialog', { name: 'Excluir Anúncio Permanentemente?' });
    fireEvent.click(within(janela).getByRole('button', { name: 'Excluir' }));

    expect(await within(janela).findByRole('alert')).toHaveTextContent('Anúncio com aluguel em andamento.');
    expect(screen.getByRole('dialog', { name: 'Excluir Anúncio Permanentemente?' })).toBeInTheDocument();
    // O erro não vai para a faixa do topo, fora da vista.
    expect(screen.getAllByText('Anúncio com aluguel em andamento.')).toHaveLength(1);

    fireEvent.click(within(janela).getByRole('button', { name: 'Cancelar' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
});
