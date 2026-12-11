import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

const mockUpsert = jest.fn();
jest.mock('../../lib/supabaseClient', () => ({
  supabase: {
    rpc: jest.fn(),
    from: jest.fn(),
    auth: { signOut: jest.fn() },
  },
}));

const mockRefreshProfile = jest.fn();
const mockUsuarioAna = { id: 'uuid-ana', email: 'ana@exemplo.com', user_metadata: { full_name: 'Ana Souza' } };
let mockUsuario: typeof mockUsuarioAna | null = mockUsuarioAna;
jest.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({
    user: mockUsuario,
    refreshProfile: mockRefreshProfile,
  }),
}));

import CompletarPerfil from '../CompletarPerfil';
import { supabase } from '../../lib/supabaseClient';

const preencher = (container: HTMLElement) => {
  const campo = (nome: string, valor: string) =>
    fireEvent.change(container.querySelector(`[name="${nome}"]`) as Element, { target: { name: nome, value: valor } });
  campo('cpf', '52998224725');
  campo('phone', '11987654321');
  campo('birthDate', '01011990');
  campo('gender', 'female');
  campo('rua', 'Rua A');
  campo('numero', '10');
  campo('bairro', 'Centro');
  campo('cidade', 'São Paulo');
  campo('estado', 'SP');
  campo('cep', '01001000');
  fireEvent.click(screen.getByRole('checkbox'));
};

beforeEach(() => {
  jest.clearAllMocks();
  mockUsuario = mockUsuarioAna;
  (supabase.rpc as jest.Mock).mockResolvedValue({ data: false, error: null });
  (supabase.from as jest.Mock).mockReturnValue({ upsert: mockUpsert });
  mockRefreshProfile.mockResolvedValue(undefined);
  global.fetch = jest.fn(() => Promise.resolve({ json: () => Promise.resolve({ erro: true }) })) as any;
});

// RF047 — Termos de Uso versionados com aceite obrigatório
describe('Completar perfil do login Google (RF047)', () => {
  test('[AUT-151] grava o aceite da versão vigente dos Termos e, sem a migração, repete sem ele', async () => {
    mockUpsert
      .mockResolvedValueOnce({ error: { code: 'PGRST204', message: 'coluna não existe' } })
      .mockResolvedValueOnce({ error: null });
    const { container } = render(<CompletarPerfil />);
    preencher(container);
    fireEvent.click(screen.getByRole('button', { name: 'CONCLUIR CADASTRO' }));

    await waitFor(() => expect(mockRefreshProfile).toHaveBeenCalled());
    const [[primeira], [segunda]] = mockUpsert.mock.calls.map(([linhas]) => linhas);
    expect(primeira).toEqual(expect.objectContaining({
      auth_id: 'uuid-ana',
      aceite_termos_versao: '2026-12-v4',
      aceite_termos_em: expect.any(String),
      aceite_privacidade_em: expect.any(String),
    }));
    expect(segunda).not.toHaveProperty('aceite_termos_versao');
    expect(segunda).toHaveProperty('aceite_privacidade_em');
  });
});

// RF049 — o anexo do contrato mostra o CPF mascarado; o app não pode perguntar
// ao banco se um CPF existe (seria um oráculo do CPF inteiro).
describe('Completar perfil: CPF repetido (RF049)', () => {
  test('[AUT-165] não consulta cadastro_existe pelo CPF e mostra "CPF já cadastrado" quando o índice users_cpf_hash_key recusa (23505)', async () => {
    mockUpsert.mockResolvedValueOnce({
      error: {
        code: '23505',
        message: 'duplicate key value violates unique constraint "users_cpf_hash_key"',
        details: 'Key (cpf_hash)=(abc) already exists.',
      },
    });
    const { container } = render(<CompletarPerfil />);
    preencher(container);
    fireEvent.click(screen.getByRole('button', { name: 'CONCLUIR CADASTRO' }));

    expect(await screen.findByText('CPF já cadastrado. Utilize outro CPF ou faça login.')).toBeInTheDocument();
    expect(mockUpsert).toHaveBeenCalledTimes(1);
    expect(supabase.rpc).not.toHaveBeenCalledWith('cadastro_existe', expect.objectContaining({ p_cpf: expect.anything() }));
    expect(mockRefreshProfile).not.toHaveBeenCalled();
  });
});

// Varredura do front-end, lote 2 (A10): com a sessão aberta e o usuário ainda
// não carregado, o envio travava em "SALVANDO...".
describe('Completar perfil sem o usuário carregado (A10)', () => {
  test('[AUT-293] avisa que a conta ainda está carregando, não grava e não trava em "SALVANDO..."', async () => {
    mockUsuario = null;
    const { container } = render(<CompletarPerfil />);
    preencher(container);
    fireEvent.click(screen.getByRole('button', { name: 'CONCLUIR CADASTRO' }));

    expect(await screen.findByText('Sua conta ainda está carregando. Aguarde um instante e tente de novo.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'CONCLUIR CADASTRO' })).toBeEnabled();
    expect(mockUpsert).not.toHaveBeenCalled();
    expect(supabase.rpc).not.toHaveBeenCalled();
  });
});
