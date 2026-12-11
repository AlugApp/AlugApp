import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';

const mockNotificacoes = Array.from({ length: 12 }, (_, i) => ({
  id: i + 1,
  idusuario: 7,
  idsolicitacao: 100 + i,
  tipo: 'solicitacao_aceita',
  titulo: `Pedido ${i + 1} aceito`,
  mensagem: 'Pague pelo Chat.',
  mp_payment_id: null,
  valor_centavos: null,
  lida: false,
  criado_em: '2026-12-10T12:00:00Z',
}));

jest.mock('../../lib/supabaseClient', () => ({
  supabase: {
    from: () => {
      const c: any = {};
      ['select', 'eq', 'order', 'limit', 'update'].forEach((m) => { c[m] = () => c; });
      c.then = (ok: any, ko: any) => Promise.resolve({ data: mockNotificacoes, error: null }).then(ok, ko);
      return c;
    },
    channel: () => {
      const canal: any = { on: () => canal, subscribe: () => canal };
      return canal;
    },
    removeChannel: () => undefined,
  },
}));
jest.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ profile: { id: 7 } }),
}));

import NotificacoesBell from '../NotificacoesBell';

// Varredura do front-end, lote 2 (A12): no celular, o menu do sino ficava atrás
// da barra inferior e crescia além da tela.
test('[AUT-292] o menu do sino fica acima da barra inferior, cabe na tela visível e só a lista rola', async () => {
  render(<NotificacoesBell onGoToChat={() => undefined} onGoToPerfil={() => undefined} />);
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Notificações' }));
  });

  const abrirChat = await screen.findByRole('button', { name: 'Abrir Chat →' });
  const menu = abrirChat.parentElement as HTMLElement;
  // Acima da barra inferior (z-50, que vem depois no DOM).
  expect(menu.className).toContain('z-[90]');
  expect(menu.className).not.toMatch(/(^|\s)z-50(\s|$)/);
  // Altura limitada à tela visível, terminando acima da barra inferior.
  expect(menu.className).toContain('max-h-[calc(100vh-9rem)]');
  expect(menu.className).toContain('supports-[height:100dvh]:max-h-[calc(100dvh-9rem)]');
  expect(menu.className).toContain('flex-col');

  // A lista rola; o topo e o "Abrir Chat" ficam fixos.
  const lista = screen.getByText('Pedido 1 aceito').closest('ul') as HTMLElement;
  expect(lista.className).toContain('overflow-y-auto');
  expect(lista.className).toContain('min-h-0');
  expect(abrirChat.className).toContain('flex-shrink-0');
  expect(screen.getAllByRole('listitem')).toHaveLength(12);
});
