import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

// Tarifas que o Admin configurou (config_tarifas_pagamento); vazio = leitura sem resultado.
let mockTarifas: any[] = [];

jest.mock('../../lib/supabaseClient', () => ({
  supabase: {
    from: (tabela: string) => {
      const c: any = {};
      ['select', 'eq', 'is', 'order', 'maybeSingle', 'single'].forEach((m) => { c[m] = () => c; });
      const data = tabela === 'config_tarifas_pagamento' ? mockTarifas : [];
      c.then = (ok: any, ko: any) => Promise.resolve({ data, count: 0, error: null }).then(ok, ko);
      return c;
    },
    rpc: () => Promise.resolve({ data: null, error: null }),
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

const noop = () => undefined;

const abrirPerfil = () =>
  render(
    <Perfil
      onGoBack={noop}
      onLogout={noop}
      onGoToEditar={noop}
      onGoToMyAnnouncements={noop}
      onGoToHistorico={noop}
      onGoToPagamentos={noop}
      onGoToFavoritos={noop}
    />
  );

beforeEach(() => {
  mockTarifas = [];
});

// Taxa do AlugApp paga pelo locador: o texto de conectar o Mercado Pago explica a regra.
test('[AUT-175] a aba Pagamentos do Perfil diz que a taxa de 10% do AlugApp sai do valor do locador', async () => {
  abrirPerfil();

  fireEvent.click(screen.getByRole('button', { name: 'Pagamentos' }));
  const texto = await screen.findByText(/Conta de Recebimento/);
  const ajuda = texto.parentElement as HTMLElement;
  expect(ajuda).toHaveTextContent(
    'Taxa do AlugApp: 10% de cada aluguel, descontada do valor que você recebe. Num aluguel de R$ 10,00 você recebe R$ 9,00.'
  );
  expect(ajuda).toHaveTextContent('Quem aluga paga o valor do anúncio mais a tarifa do Pix ou do cartão.');
  expect(screen.queryByText(/valor integral/)).toBeNull();
  expect(screen.queryByText(/taxa do AlugApp é paga por quem aluga/)).toBeNull();
});

test('[AUT-182] o Perfil usa a taxa do AlugApp configurada nas tarifas, e não um 10% fixo', async () => {
  mockTarifas = [
    { id: 1, gateway: 'mercadopago', metodo: 'pix', rotulo: 'Pix', aliquota_plataforma_bps: 1200, aliquota_gateway_bps: 99, tarifa_fixa_centavos: 0, ativo: true, ordem: 1 },
    { id: 2, gateway: 'mercadopago', metodo: 'cartao_credito', rotulo: 'Cartão de Crédito', aliquota_plataforma_bps: 1200, aliquota_gateway_bps: 498, tarifa_fixa_centavos: 0, ativo: true, ordem: 2 },
  ];
  abrirPerfil();

  fireEvent.click(screen.getByRole('button', { name: 'Pagamentos' }));
  const ajuda = (await screen.findByText(/Conta de Recebimento/)).parentElement as HTMLElement;
  await waitFor(() =>
    expect(ajuda).toHaveTextContent(
      'Taxa do AlugApp: 12% de cada aluguel, descontada do valor que você recebe. Num aluguel de R$ 10,00 você recebe R$ 8,80.'
    )
  );
});
