import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';

jest.mock('../../lib/supabaseClient', () => ({
  supabase: {
    from: () => {
      const c: any = {};
      ['select', 'eq', 'is', 'order', 'maybeSingle', 'single'].forEach((m) => { c[m] = () => c; });
      c.then = (ok: any, ko: any) => Promise.resolve({ data: [], count: 0, error: null }).then(ok, ko);
      return c;
    },
    auth: { mfa: { listFactors: () => Promise.resolve({ data: { totp: [] } }) } },
  },
}));
jest.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 'uuid-ana', email: 'ana@exemplo.com', created_at: '2026-03-01T12:00:00Z', email_confirmed_at: '2026-03-01T12:00:00Z' },
    profile: { id: 7, fullName: 'Ana Souza', email: 'ana@exemplo.com' },
    signOut: () => Promise.resolve(),
    isAdmin: false,
  }),
}));
jest.mock('../../components/Cabecalho', () => () => null);
jest.mock('../../components/AvaliacoesUsuario', () => () => null);
jest.mock('../../lib/deepLink', () => ({ isNativeApp: () => false }));

import Perfil from '../Perfil';
import { PreferenciasNotificacaoContext } from '../../contexts/PreferenciasNotificacaoContext';

const noop = () => undefined;

// RF046 — Configurar as notificações no Perfil (issue #202)
test('[AUT-135] o botão Notificações do Perfil mostra o resumo e abre a tela de configuração', async () => {
  const valor = {
    carregado: true,
    naConta: true,
    prefs: { pedidos: true, pagamentos: false, mensagens: true, favoritos: true },
    alterar: jest.fn(),
  };
  render(
    <PreferenciasNotificacaoContext.Provider value={valor}>
      <Perfil
        onGoBack={noop}
        onLogout={noop}
        onGoToEditar={noop}
        onGoToMyAnnouncements={noop}
        onGoToHistorico={noop}
        onGoToPagamentos={noop}
        onGoToFavoritos={noop}
      />
    </PreferenciasNotificacaoContext.Provider>
  );

  fireEvent.click(screen.getByRole('button', { name: 'Segurança' }));
  const botao = await screen.findByRole('button', { name: /Notificações/ });
  expect(botao).toHaveTextContent('1 desligada');

  fireEvent.click(botao);
  expect(screen.getByRole('dialog', { name: 'Notificações' })).toBeInTheDocument();
  expect(screen.getByRole('switch', { name: 'Pagamentos' })).toHaveAttribute('aria-checked', 'false');

  fireEvent.click(screen.getByRole('button', { name: 'Voltar' }));
  expect(screen.queryByRole('dialog', { name: 'Notificações' })).not.toBeInTheDocument();
});
