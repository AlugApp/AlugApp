import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';

const mockAuth = {
  signInWithPassword: jest.fn(),
  updateUser: jest.fn(),
  listFactors: jest.fn(),
  enroll: jest.fn(),
  challenge: jest.fn(),
  verify: jest.fn(),
  unenroll: jest.fn(),
};

jest.mock('../../lib/supabaseClient', () => ({
  supabase: {
    from: () => {
      const c: any = {};
      ['select', 'eq', 'is', 'order', 'maybeSingle', 'single'].forEach((m) => { c[m] = () => c; });
      c.then = (ok: any, ko: any) => Promise.resolve({ data: [], count: 0, error: null }).then(ok, ko);
      return c;
    },
    rpc: () => Promise.resolve({ data: null, error: null }),
    auth: {
      signInWithPassword: (...a: any[]) => mockAuth.signInWithPassword(...a),
      updateUser: (...a: any[]) => mockAuth.updateUser(...a),
      mfa: {
        listFactors: (...a: any[]) => mockAuth.listFactors(...a),
        enroll: (...a: any[]) => mockAuth.enroll(...a),
        challenge: (...a: any[]) => mockAuth.challenge(...a),
        verify: (...a: any[]) => mockAuth.verify(...a),
        unenroll: (...a: any[]) => mockAuth.unenroll(...a),
      },
    },
  },
}));
jest.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({
    user: {
      id: 'uuid-ana', email: 'ana@exemplo.com', created_at: '2026-03-01T12:00:00Z',
      email_confirmed_at: '2026-03-01T12:00:00Z', app_metadata: { provider: 'email' },
    },
    profile: { id: 7, fullName: 'Ana Souza', email: 'ana@exemplo.com' },
    signOut: () => Promise.resolve(),
    isAdmin: false,
  }),
}));
jest.mock('../../components/Cabecalho', () => () => null);
jest.mock('../../components/AvaliacoesUsuario', () => () => null);
jest.mock('../../lib/deepLink', () => ({ isNativeApp: () => false }));

import Perfil from '../Perfil';

const noop = () => undefined;

const abrirSeguranca = async () => {
  render(
    <Perfil
      onGoBack={noop}
      onLogout={noop}
      onGoToEditar={noop}
      onGoToMyAnnouncements={noop}
      onGoToHistorico={noop}
      onGoToPagamentos={noop}
      onGoToFavoritos={noop}
    />,
  );
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Segurança' }));
  });
};

/** A janela segue o padrão JanelaSobreposta: acima da barra inferior e com altura limitada. */
const conferirPadrao = (janela: HTMLElement) => {
  expect(janela).toHaveAttribute('aria-modal', 'true');
  expect(janela.className).toContain('max-h-[88vh]');
  expect(janela.parentElement?.className).toContain('z-[90]');
  expect(janela.parentElement?.className).not.toContain('z-50');
};

beforeEach(() => {
  mockAuth.listFactors.mockResolvedValue({ data: { totp: [] }, error: null });
  mockAuth.unenroll.mockResolvedValue({ error: null });
  mockAuth.signInWithPassword.mockResolvedValue({ error: null });
  mockAuth.updateUser.mockResolvedValue({ error: null });
  mockAuth.enroll.mockResolvedValue({
    data: { id: 'fator-novo', totp: { qr_code: 'data:image/svg+xml;utf8,<svg></svg>', secret: 'SEGREDO123' } },
    error: null,
  });
  mockAuth.challenge.mockResolvedValue({ data: { id: 'desafio-1' }, error: null });
  mockAuth.verify.mockResolvedValue({ data: {}, error: null });
});

// Varredura do front-end, lote 2 (A12): as janelas do Perfil ficavam por baixo
// da barra inferior e sem altura máxima (a de duas etapas tem ~600 px).
describe('Janelas do Perfil (A12)', () => {
  test('[AUT-291] "Alterar Senha" e "Deletar Conta" abrem acima da barra inferior, com altura limitada, e fecham com Esc', async () => {
    await abrirSeguranca();

    fireEvent.click(screen.getByRole('button', { name: 'Alterar Senha' }));
    conferirPadrao(screen.getByRole('dialog', { name: 'Alterar Senha' }));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Alterar Senha' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Deletar Conta' }));
    conferirPadrao(screen.getByRole('dialog', { name: 'Deletar Conta' }));
    expect(screen.getByLabelText('Senha')).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Deletar Conta' })).not.toBeInTheDocument();
  });

  test('[AUT-291] o "Salvar" do rodapé envia o formulário e a mensagem de sucesso aparece na janela', async () => {
    await abrirSeguranca();
    fireEvent.click(screen.getByRole('button', { name: 'Alterar Senha' }));
    const janela = screen.getByRole('dialog', { name: 'Alterar Senha' });

    fireEvent.change(screen.getByPlaceholderText('Senha atual'), { target: { value: 'Antiga123' } });
    fireEvent.change(screen.getByPlaceholderText('Nova senha'), { target: { value: 'Nova1234' } });
    fireEvent.change(screen.getByPlaceholderText('Confirmar nova senha'), { target: { value: 'Nova1234' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
    });

    expect(mockAuth.updateUser).toHaveBeenCalledWith({ password: 'Nova1234' });
    expect(janela).toHaveTextContent('Senha alterada com sucesso!');
  });

  test('[AUT-291] "Ativar Duas Etapas" abre com o QR em janela que rola; depois de ativar, Esc não desfaz a ativação', async () => {
    await abrirSeguranca();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Verificação em Duas Etapas/ }));
    });
    const janela = screen.getByRole('dialog', { name: 'Ativar Duas Etapas' });
    conferirPadrao(janela);
    expect(screen.getByAltText('QR Code para MFA')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Ativar' })).toHaveAttribute('form', 'form-ativar-duas-etapas');

    fireEvent.change(screen.getByLabelText('Código de 6 dígitos'), { target: { value: '123456' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Ativar' }));
    });
    expect(janela).toHaveTextContent('Verificação em duas etapas ativada!');

    // Fechar enquanto a mensagem de sucesso aparece não apaga o fator recém-ativado.
    await act(async () => {
      fireEvent.keyDown(document, { key: 'Escape' });
    });
    expect(screen.queryByRole('dialog', { name: 'Ativar Duas Etapas' })).not.toBeInTheDocument();
    expect(mockAuth.unenroll).not.toHaveBeenCalledWith({ factorId: 'fator-novo' });
  });

  test('[AUT-291] cancelar a ativação com Esc remove o fator ainda não confirmado', async () => {
    await abrirSeguranca();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Verificação em Duas Etapas/ }));
    });
    expect(screen.getByRole('dialog', { name: 'Ativar Duas Etapas' })).toBeInTheDocument();

    await act(async () => {
      fireEvent.keyDown(document, { key: 'Escape' });
    });
    expect(screen.queryByRole('dialog', { name: 'Ativar Duas Etapas' })).not.toBeInTheDocument();
    expect(mockAuth.unenroll).toHaveBeenCalledWith({ factorId: 'fator-novo' });
  });
});
