import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

// Linha da conta no banco e o que foi gravado por último (upsert).
let mockLinha: any = null;
let mockGravado: any = null;
let mockNativo = false;

jest.mock('../../lib/supabaseClient', () => ({
  supabase: {
    from: () => {
      const c: any = {};
      let dados: any = null;
      ['select', 'eq', 'maybeSingle', 'single'].forEach((m) => { c[m] = () => c; });
      c.upsert = (linha: any) => {
        mockGravado = linha;
        dados = linha;
        return c;
      };
      c.then = (ok: any, ko: any) =>
        Promise.resolve({ data: dados ?? mockLinha, error: null }).then(ok, ko);
      return c;
    },
  },
}));
jest.mock('../../lib/deepLink', () => ({ isNativeApp: () => mockNativo }));
jest.mock('../Cabecalho', () => () => null);

import ConfigNotificacoes from '../ConfigNotificacoes';
import {
  PreferenciasNotificacaoContext, usePreferenciasNotificacaoEstado,
} from '../../contexts/PreferenciasNotificacaoContext';

function ComPreferencias({ children }: { children: React.ReactNode }) {
  const valor = usePreferenciasNotificacaoEstado(7);
  return <PreferenciasNotificacaoContext.Provider value={valor}>{children}</PreferenciasNotificacaoContext.Provider>;
}

const abrir = (onFechar = jest.fn()) => {
  render(
    <ComPreferencias>
      <ConfigNotificacoes onFechar={onFechar} />
    </ComPreferencias>
  );
  return onFechar;
};

const NotificationOriginal = (window as any).Notification;
const instalarNotification = (permissao: NotificationPermission, resposta: NotificationPermission = permissao) => {
  const Falso: any = function () { /* aviso */ };
  Falso.permission = permissao;
  Falso.requestPermission = async () => {
    Falso.permission = resposta;
    return resposta;
  };
  (window as any).Notification = Falso;
};

// Espera a escolha da conta chegar (Pagamentos vem desligado do banco).
const esperarCarregar = () =>
  waitFor(() => expect(screen.getByRole('switch', { name: 'Pagamentos' })).toHaveAttribute('aria-checked', 'false'));

// RF046 — Configurar as notificações no Perfil (issue #202)
describe('Tela Notificações (#202)', () => {
  beforeEach(() => {
    mockLinha = { pedidos: true, pagamentos: false, mensagens: true, favoritos: true };
    mockGravado = null;
    mockNativo = false;
    window.localStorage.clear();
  });

  afterEach(() => {
    if (NotificationOriginal === undefined) delete (window as any).Notification;
    else (window as any).Notification = NotificationOriginal;
  });

  test('[AUT-133] mostra a escolha da conta, salva ao tocar e fecha pelo Voltar ou Esc', async () => {
    const onFechar = abrir();

    expect(screen.getByRole('dialog', { name: 'Notificações' })).toBeInTheDocument();
    await esperarCarregar();
    expect(screen.getByRole('switch', { name: 'Pedidos e aluguéis' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('switch', { name: 'Mensagens' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('switch', { name: 'Favoritos' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByText(/O sino no topo da tela guarda todas as notificações/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('switch', { name: 'Mensagens' }));
    expect(await screen.findByText('Salvo na sua conta.')).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Mensagens' })).toHaveAttribute('aria-checked', 'false');
    expect(mockGravado).toEqual({ idusuario: 7, pedidos: true, pagamentos: false, mensagens: false, favoritos: true });

    fireEvent.keyDown(window, { key: 'Escape' });
    fireEvent.click(screen.getByRole('button', { name: 'Voltar' }));
    expect(onFechar).toHaveBeenCalledTimes(2);
  });

  test('[AUT-134] no site liga o aviso do navegador; no app e com o aviso bloqueado explica o que fazer', async () => {
    // Navegador que permite: liga e mostra "Testar aviso"
    instalarNotification('default', 'granted');
    const { unmount } = render(
      <ComPreferencias>
        <ConfigNotificacoes onFechar={jest.fn()} />
      </ComPreferencias>
    );
    await esperarCarregar();
    const chave = screen.getByRole('switch', { name: 'Avisos do navegador' });
    expect(chave).toHaveAttribute('aria-checked', 'false');
    fireEvent.click(chave);
    await waitFor(() => expect(chave).toHaveAttribute('aria-checked', 'true'));
    expect(screen.getByRole('button', { name: 'Testar aviso' })).toBeInTheDocument();
    expect(screen.getByText('Aviso do navegador ligado neste aparelho.')).toBeInTheDocument();
    unmount();

    // Navegador bloqueou: chave desligada e explicação de como liberar
    window.localStorage.clear();
    instalarNotification('denied');
    const segunda = render(
      <ComPreferencias>
        <ConfigNotificacoes onFechar={jest.fn()} />
      </ComPreferencias>
    );
    await esperarCarregar();
    expect(screen.getByRole('switch', { name: 'Avisos do navegador' })).toBeDisabled();
    expect(screen.getByText(/O navegador bloqueou os avisos do AlugApp/)).toBeInTheDocument();
    segunda.unmount();

    // Navegador sem suporte
    delete (window as any).Notification;
    const terceira = render(
      <ComPreferencias>
        <ConfigNotificacoes onFechar={jest.fn()} />
      </ComPreferencias>
    );
    await esperarCarregar();
    expect(screen.getByText(/Este navegador não mostra avisos do sistema/)).toBeInTheDocument();
    expect(screen.queryByRole('switch', { name: 'Avisos do navegador' })).not.toBeInTheDocument();
    terceira.unmount();

    // App Android: os avisos aparecem dentro do app
    mockNativo = true;
    abrir();
    await esperarCarregar();
    expect(screen.getByRole('heading', { name: 'No aplicativo' })).toBeInTheDocument();
    expect(screen.queryByText('Avisos do navegador')).not.toBeInTheDocument();
    // Os tipos continuam configuráveis no app
    expect(screen.getAllByRole('switch')).toHaveLength(4);
  });
});
