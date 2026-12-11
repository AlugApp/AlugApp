import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

// Conta aberta ou não (o teste sai da conta no meio).
let mockComSessao = true;

jest.mock('./lib/supabaseClient', () => {
  const noop = () => undefined;
  return {
    supabase: {
      auth: {
        onAuthStateChange: () => ({ data: { subscription: { unsubscribe: noop } } }),
        mfa: {
          getAuthenticatorAssuranceLevel: () => Promise.resolve({ data: { currentLevel: 'aal1', nextLevel: 'aal1' } }),
        },
      },
      channel: () => {
        const canal: any = { on: () => canal, subscribe: () => canal };
        return canal;
      },
      removeChannel: noop,
      from: () => {
        const c: any = {};
        ['select', 'eq', 'neq', 'is', 'in', 'order', 'limit', 'maybeSingle', 'single'].forEach((m) => { c[m] = () => c; });
        c.then = (ok: any, ko: any) => Promise.resolve({ data: [], error: null }).then(ok, ko);
        return c;
      },
    },
  };
});
jest.mock('./contexts/AuthContext', () => ({
  AuthProvider: ({ children }: any) => children,
  useAuth: () => (mockComSessao
    ? {
      session: { user: { id: 'uuid-ana' } },
      loading: false,
      signOut: () => Promise.resolve(),
      profile: { id: 7, fullName: 'Ana Souza', cpf: '00000000000', aceite_termos_versao: '2026-12-v4' },
      isAdmin: false,
    }
    : { session: null, loading: false, signOut: () => Promise.resolve(), profile: null, isAdmin: false }),
}));
// Telas simples: só o que o teste usa para andar entre elas.
jest.mock('./pages/Home', () => (p: any) => (
  <div>
    <p>Tela Início</p>
    <button onClick={p.onGoToPerfil}>Abrir perfil</button>
    <button onClick={() => p.onOpenItem(5)}>Abrir anúncio 5</button>
    <button onClick={p.onGoToPagamentos}>Pagamentos</button>
  </div>
));
jest.mock('./pages/Perfil', () => (p: any) => (
  <div>
    <p>Tela Perfil</p>
    <button onClick={p.onGoToHistorico}>Histórico</button>
  </div>
));
jest.mock('./pages/Historico', () => (p: any) => (
  <div>
    <p>Tela Histórico</p>
    <button onClick={() => p.onOpenItem(8)}>Abrir anúncio 8</button>
    <button onClick={p.onGoBack}>Voltar ao perfil</button>
  </div>
));
jest.mock('./pages/HistoricoPagamentos', () => (p: any) => (
  <div>
    <p>Tela Pagamentos</p>
    <button onClick={p.onGoBack}>Voltar ao perfil</button>
  </div>
));
jest.mock('./pages/DetalhesItem', () => (p: any) => (
  <div>
    <p>Anúncio {p.id}</p>
    <button onClick={p.onGoBack}>Voltar do anúncio</button>
  </div>
));
jest.mock('./pages/Login', () => (p: any) => (
  <div>
    <p>Tela Login</p>
    <button onClick={p.onGoToRegister}>Criar conta</button>
  </div>
));
jest.mock('./pages/Cadastro', () => () => <p>Tela Cadastro</p>);
jest.mock('./components/BottomNav', () => () => null);

import App from './App';
import { tratarVoltar } from './lib/voltar';

/**
 * O voltar do navegador: o jsdom anda no histórico e dispara o popstate depois,
 * numa tarefa à parte. Quem chama espera a tela que deve aparecer. Antes, o
 * site termina de ajustar o histórico depois do último toque (a pessoa não
 * volta no mesmo instante; o jsdom calcula o destino antes de o avanço pendente chegar).
 */
const assentarHistorico = () => new Promise((r) => setTimeout(r, 30));
const voltarNoNavegador = () => act(async () => {
  await assentarHistorico();
  window.history.back();
});
const voltarPelaPosicao = () => act(async () => {
  await assentarHistorico();
  window.history.go(-1);
});

// A11 da varredura do front-end (lote 3): voltar do navegador no App
test('[AUT-319] o voltar do navegador refaz o caminho das telas, no Início sai do site e, fora da conta, não leva de volta a uma tela logada', async () => {
  mockComSessao = true;
  sessionStorage.clear();
  const { rerender, unmount } = render(<App />);
  await screen.findByText('Tela Início');

  // Início → Perfil → Histórico → anúncio 8
  fireEvent.click(screen.getByRole('button', { name: 'Abrir perfil' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Histórico' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Abrir anúncio 8' }));
  expect(await screen.findByText('Anúncio 8')).toBeInTheDocument();
  expect(JSON.parse(sessionStorage.getItem('app_pilha')!)).toEqual([
    { modo: 'home' }, { modo: 'perfil' }, { modo: 'historico' }, { modo: 'details', item: 8 },
  ]);

  // O voltar refaz o caminho: anúncio → Histórico → Perfil → Início.
  await voltarNoNavegador();
  expect(await screen.findByText('Tela Histórico')).toBeInTheDocument();
  await voltarNoNavegador();
  expect(await screen.findByText('Tela Perfil')).toBeInTheDocument();
  await voltarNoNavegador();
  expect(await screen.findByText('Tela Início')).toBeInTheDocument();

  // O "Voltar" do próprio anúncio leva à tela de onde ele foi aberto.
  fireEvent.click(screen.getByRole('button', { name: 'Abrir anúncio 5' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Voltar do anúncio' }));
  expect(screen.getByText('Tela Início')).toBeInTheDocument();

  // No Início, sem nada aberto: o site deixa o navegador sair (volta de verdade).
  const sair = jest.spyOn(window.history, 'back').mockImplementation(() => undefined);
  await voltarPelaPosicao();
  await waitFor(() => expect(sair).toHaveBeenCalledTimes(1));
  expect(screen.getByText('Tela Início')).toBeInTheDocument();
  sair.mockRestore();

  // Saiu da conta duas telas adiante: a pilha volta ao Início, e o voltar no
  // Login sai do site de uma vez, sem passar pelas telas de quem saiu.
  fireEvent.click(screen.getByRole('button', { name: 'Abrir perfil' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Histórico' }));
  await screen.findByText('Tela Histórico');
  mockComSessao = false;
  rerender(<App />);
  expect(await screen.findByText('Tela Login')).toBeInTheDocument();
  expect(JSON.parse(sessionStorage.getItem('app_pilha')!)).toEqual([{ modo: 'home' }]);
  const sairDoLogin = jest.spyOn(window.history, 'back').mockImplementation(() => undefined);
  await voltarPelaPosicao();
  await waitFor(() => expect(sairDoLogin).toHaveBeenCalledTimes(1));
  expect(screen.getByText('Tela Login')).toBeInTheDocument();
  sairDoLogin.mockRestore();

  // Cadastro aberto pelo Login → voltar → Login, como o botão da própria tela.
  fireEvent.click(screen.getByRole('button', { name: 'Criar conta' }));
  expect(screen.getByText('Tela Cadastro')).toBeInTheDocument();
  await voltarNoNavegador();
  expect(await screen.findByText('Tela Login')).toBeInTheDocument();

  // Cadastro aberto direto pela landing page (/?cadastro): o app não segura o
  // voltar, e o navegador volta para a landing page.
  unmount();
  window.history.replaceState(null, '', '/?cadastro');
  render(<App />);
  expect(await screen.findByText('Tela Cadastro')).toBeInTheDocument();
  act(() => {
    expect(tratarVoltar()).toBe(false);
  });
  expect(screen.getByText('Tela Cadastro')).toBeInTheDocument();
  window.history.replaceState(null, '', '/');
});

// Revisão do lote 3: o "Voltar" da tela empilhava a tela de destino
test('[AUT-328] o "Voltar" da tela vai para onde diz sem empilhar: Pagamentos aberto pelo Início volta ao Perfil, e o voltar do sistema leva ao Início, não a Pagamentos', async () => {
  mockComSessao = true;
  sessionStorage.clear();
  const pilha = () => JSON.parse(sessionStorage.getItem('app_pilha')!);
  render(<App />);
  await screen.findByText('Tela Início');

  // Início → Pagamentos (como pelo sino) → "Voltar ao perfil": o Perfil toma o lugar de Pagamentos.
  fireEvent.click(screen.getByRole('button', { name: 'Pagamentos' }));
  expect(await screen.findByText('Tela Pagamentos')).toBeInTheDocument();
  expect(pilha()).toEqual([{ modo: 'home' }, { modo: 'pagamentos' }]);
  fireEvent.click(screen.getByRole('button', { name: 'Voltar ao perfil' }));
  expect(await screen.findByText('Tela Perfil')).toBeInTheDocument();
  expect(pilha()).toEqual([{ modo: 'home' }, { modo: 'perfil' }]);
  await voltarNoNavegador();
  expect(await screen.findByText('Tela Início')).toBeInTheDocument();
  expect(pilha()).toEqual([{ modo: 'home' }]);

  // Perfil → Histórico → "Voltar ao perfil": a pilha fica como antes do Histórico.
  fireEvent.click(screen.getByRole('button', { name: 'Abrir perfil' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Histórico' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Voltar ao perfil' }));
  expect(await screen.findByText('Tela Perfil')).toBeInTheDocument();
  expect(pilha()).toEqual([{ modo: 'home' }, { modo: 'perfil' }]);
});
