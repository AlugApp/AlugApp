// App Android: o Capacitor diz que é nativo e entrega o botão voltar ao ouvinte.
// Funções simples (não jest.fn): o CRA usa resetMocks=true.
const mockOuvintes: Record<string, () => void> = {};
const mockChamadasApp: string[] = [];
jest.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => true } }));
jest.mock('@capacitor/app', () => ({
  App: {
    addListener: (evento: string, ouvinte: () => void) => {
      mockOuvintes[evento] = ouvinte;
      return Promise.resolve({
        remove: () => {
          mockChamadasApp.push(`remove:${evento}`);
          delete mockOuvintes[evento];
          return Promise.resolve();
        },
      });
    },
    minimizeApp: () => {
      mockChamadasApp.push('minimizeApp');
      return Promise.resolve();
    },
    exitApp: () => {
      mockChamadasApp.push('exitApp');
      return Promise.resolve();
    },
  },
}));

import { iniciarVoltar, registrarVoltar } from '../voltar';

const esperar = () => new Promise((r) => setTimeout(r, 0));

// A11 da varredura do front-end (lote 3): voltar do Android
test('[AUT-318] no app, o voltar do Android fecha a janela, volta a tela e, no Início, manda o app para segundo plano sem mexer no histórico', async () => {
  const pushState = jest.spyOn(window.history, 'pushState');
  let profundidade = 1;
  const telas: string[] = [];
  const parar = iniciarVoltar({
    voltarTela: () => {
      if (profundidade === 0) return false;
      profundidade -= 1;
      telas.push('tela anterior');
      return true;
    },
    profundidade: () => profundidade,
  });
  expect(mockOuvintes.backButton).toBeDefined();

  const fechar = jest.fn();
  const pararJanela = registrarVoltar(fechar);
  mockOuvintes.backButton();
  expect(fechar).toHaveBeenCalledTimes(1);
  expect(telas).toEqual([]);
  pararJanela();

  mockOuvintes.backButton();
  expect(telas).toEqual(['tela anterior']);
  await esperar();
  expect(mockChamadasApp).toEqual([]);

  // Início, nada aberto: segundo plano (como o Android faz), não encerra o app.
  mockOuvintes.backButton();
  await esperar();
  expect(mockChamadasApp).toEqual(['minimizeApp']);
  // No app, o histórico do WebView não ganha entradas.
  expect(pushState).not.toHaveBeenCalled();

  parar();
  await esperar();
  expect(mockChamadasApp).toContain('remove:backButton');
  pushState.mockRestore();
});
