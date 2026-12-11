// App Android: o Capacitor diz que é nativo e entrega o botão voltar ao ouvinte.
// Funções simples (não jest.fn): o CRA usa resetMocks=true.
// O Capacitor entrega ao ouvinte do voltar se o WebView tem página anterior.
const mockOuvintes: Record<string, (dados: { canGoBack: boolean }) => void> = {};
const mockChamadasApp: string[] = [];
jest.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => true } }));
jest.mock('@capacitor/app', () => ({
  App: {
    addListener: (evento: string, ouvinte: (dados: { canGoBack: boolean }) => void) => {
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
  mockOuvintes.backButton({ canGoBack: false });
  expect(fechar).toHaveBeenCalledTimes(1);
  expect(telas).toEqual([]);
  pararJanela();

  mockOuvintes.backButton({ canGoBack: false });
  expect(telas).toEqual(['tela anterior']);
  await esperar();
  expect(mockChamadasApp).toEqual([]);

  // Início, nada aberto: segundo plano (como o Android faz), não encerra o app.
  mockOuvintes.backButton({ canGoBack: false });
  await esperar();
  expect(mockChamadasApp).toEqual(['minimizeApp']);
  // No app, o histórico do WebView não ganha entradas.
  expect(pushState).not.toHaveBeenCalled();

  parar();
  await esperar();
  expect(mockChamadasApp).toContain('remove:backButton');
  pushState.mockRestore();
});

// Revisão do lote 3: Login e Cadastro abertos pela landing page (outra página no WebView)
test('[AUT-327] no app, fora da conta, o voltar sem nada a desfazer leva à página anterior do WebView (a landing page); na conta, nunca', async () => {
  mockChamadasApp.length = 0;
  const paginaAnterior = jest.spyOn(window.history, 'back').mockImplementation(() => undefined);
  let semSessao = true;
  const parar = iniciarVoltar({
    voltarTela: () => false,
    profundidade: () => 0,
    podeVoltarPagina: () => semSessao,
  });

  // Login aberto pela landing page: volta para ela, e o app não vai para segundo plano.
  mockOuvintes.backButton({ canGoBack: true });
  await esperar();
  expect(paginaAnterior).toHaveBeenCalledTimes(1);
  expect(mockChamadasApp).toEqual([]);

  // Sem página anterior: segundo plano, como antes.
  mockOuvintes.backButton({ canGoBack: false });
  await esperar();
  expect(paginaAnterior).toHaveBeenCalledTimes(1);
  expect(mockChamadasApp).toEqual(['minimizeApp']);

  // Janela aberta fora da conta: o voltar só a fecha.
  const fechar = jest.fn();
  const pararJanela = registrarVoltar(fechar);
  mockOuvintes.backButton({ canGoBack: true });
  expect(fechar).toHaveBeenCalledTimes(1);
  expect(paginaAnterior).toHaveBeenCalledTimes(1);
  pararJanela();

  // Na conta, no Início, mesmo com página anterior (a landing de antes de entrar):
  // segundo plano, sem sair da página do app.
  semSessao = false;
  mockOuvintes.backButton({ canGoBack: true });
  await esperar();
  expect(paginaAnterior).toHaveBeenCalledTimes(1);
  expect(mockChamadasApp).toEqual(['minimizeApp', 'minimizeApp']);

  parar();
  await esperar();
  paginaAnterior.mockRestore();
});
