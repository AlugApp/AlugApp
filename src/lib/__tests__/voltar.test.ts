import {
  empilharTela, iniciarVoltar, lerPilha, registrarVoltar, sincronizarHistorico, TelaPilha, tratarVoltar, voltarPilha,
} from '../voltar';

type Modo = 'home' | 'perfil' | 'historico' | 'chat' | 'details' | 'edit-item' | 'my-announcements';
const OPCOES = { raiz: 'home' as Modo, folhas: ['details'] as Modo[] };
const VALIDOS: Modo[] = ['home', 'perfil', 'historico', 'chat', 'details', 'edit-item', 'my-announcements'];
const abrir = (pilha: TelaPilha<Modo>[], modo: Modo, item?: number) =>
  empilharTela(pilha, item === undefined ? { modo } : { modo, item }, OPCOES);
const modos = (pilha: TelaPilha<Modo>[]) => pilha.map((t) => (t.item ? `${t.modo}:${t.item}` : t.modo));

// A11 da varredura do front-end (lote 3): botão voltar do Android e do navegador
describe('Pilha de telas do voltar', () => {
  test('[AUT-315] a pilha anda como o voltar espera: Início zera, tela repetida corta, o detalhe volta à origem e a pilha guardada é conferida', () => {
    const inicio: TelaPilha<Modo>[] = [{ modo: 'home' }];
    let p = abrir(inicio, 'perfil');
    p = abrir(p, 'historico');
    expect(modos(p)).toEqual(['home', 'perfil', 'historico']);
    // O "Voltar ao perfil" do Histórico deixa a pilha como antes do Histórico.
    expect(modos(abrir(p, 'perfil'))).toEqual(['home', 'perfil']);
    // A mesma tela não entra de novo (mesmo objeto: nada muda na tela).
    expect(abrir(p, 'historico')).toBe(p);
    // O Início zera a pilha; já no Início, nada muda.
    expect(modos(abrir(p, 'home'))).toEqual(['home']);
    expect(abrir(inicio, 'home')).toBe(inicio);

    // Detalhe aberto do Chat depois de ter sido aberto do Início: vai para o topo,
    // e o voltar leva ao Chat (de onde foi aberto), não ao Início.
    let d = abrir(inicio, 'details', 5);
    d = abrir(d, 'chat');
    d = abrir(d, 'details', 8);
    expect(modos(d)).toEqual(['home', 'chat', 'details:8']);
    // Outro anúncio do mesmo anunciante: troca o anúncio, a origem fica.
    expect(modos(abrir(d, 'details', 9))).toEqual(['home', 'chat', 'details:9']);
    // Edição de outro anúncio troca o anúncio guardado na tela.
    const e = abrir(abrir(abrir(inicio, 'my-announcements'), 'edit-item', 3), 'my-announcements');
    expect(modos(abrir(e, 'edit-item', 4))).toEqual(['home', 'my-announcements', 'edit-item:4']);

    expect(modos(voltarPilha(d))).toEqual(['home', 'chat']);
    expect(voltarPilha(inicio)).toBe(inicio);

    // Pilha guardada na aba: tela desconhecida e repetida saem, o Início fica embaixo.
    expect(modos(lerPilha([{ modo: 'perfil' }, { modo: 'xyz' }, { modo: 'historico' }, { modo: 'perfil' }, { modo: 'details', item: 4 }], VALIDOS, OPCOES)))
      .toEqual(['home', 'perfil', 'details:4']);
    expect(modos(lerPilha('lixo', VALIDOS, OPCOES))).toEqual(['home']);
    expect(modos(lerPilha([{ modo: 'home' }, null, { modo: 'chat', item: 'x' }], VALIDOS, OPCOES))).toEqual(['home', 'chat']);
  });
});

describe('Quem trata o voltar', () => {
  test('[AUT-316] a confirmação vem antes da janela, a janela antes do estado da tela, o mais novo primeiro; "continuar" passa adiante', () => {
    const chamadas: string[] = [];
    let telaAnterior = true;
    const parar = iniciarVoltar({
      voltarTela: () => {
        chamadas.push('tela anterior');
        return telaAnterior;
      },
      profundidade: () => 0,
    });
    const tela = registrarVoltar(() => chamadas.push('conversa'), 'tela');
    const janelaDeBaixo = registrarVoltar(() => chamadas.push('janela de baixo'), 'janela');
    const dialogo = registrarVoltar(() => chamadas.push('confirmação'), 'dialogo');
    const janelaDeCima = registrarVoltar(() => chamadas.push('janela de cima'), 'janela');
    // Estado de tela fica abaixo das janelas, mesmo registrado depois delas
    // (os efeitos do React rodam do filho para o pai).
    const formulario = registrarVoltar((continuar) => {
      chamadas.push('formulário');
      continuar();
    }, 'tela');

    expect(tratarVoltar()).toBe(true);
    dialogo();
    expect(tratarVoltar()).toBe(true);
    janelaDeCima();
    expect(tratarVoltar()).toBe(true);
    janelaDeBaixo();
    // O formulário passa adiante: a conversa (registrada antes, embaixo) trata.
    expect(tratarVoltar()).toBe(true);
    formulario();
    tela();
    // Sem ninguém registrado: a tela anterior; no Início, false (quem chamou deixa sair).
    expect(tratarVoltar()).toBe(true);
    telaAnterior = false;
    expect(tratarVoltar()).toBe(false);
    expect(chamadas).toEqual([
      'confirmação', 'janela de cima', 'janela de baixo', 'formulário', 'conversa', 'tela anterior', 'tela anterior',
    ]);

    // Formulário sozinho: depois do "Sair", vai para a tela anterior.
    chamadas.length = 0;
    telaAnterior = true;
    const sozinho = registrarVoltar((continuar) => continuar(), 'tela');
    tratarVoltar();
    expect(chamadas).toEqual(['tela anterior']);
    sozinho();
    parar();
  });
});

describe('Voltar do navegador', () => {
  const posicao = () => (window.history.state as any)?.alugappVoltar;
  const voltar = (para: number) => window.dispatchEvent(new PopStateEvent('popstate', { state: { alugappVoltar: para } }));
  const esperarTarefas = () => new Promise((r) => setTimeout(r, 5));

  test('[AUT-317] cada janela e tela ganha uma entrada; o voltar fecha a de cima, segura a travada, anda pelas telas e no Início sai do site', async () => {
    // Página aberta agora (o teste anterior deixou entradas suas no histórico).
    window.history.replaceState(null, '');
    const go = jest.spyOn(window.history, 'go').mockImplementation(() => undefined);
    const back = jest.spyOn(window.history, 'back').mockImplementation(() => undefined);
    let profundidade = 0;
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
    // A entrada do carregamento vira a de baixo, sem sair do endereço.
    expect(posicao()).toBe(0);

    // Uma tela aberta e uma janela por cima: duas entradas.
    profundidade = 1;
    sincronizarHistorico();
    let fechar: () => void = () => undefined;
    let travada = false;
    const fecharJanela = jest.fn(() => fechar());
    fechar = registrarVoltar(() => {
      if (!travada) fecharJanela();
    });
    expect(posicao()).toBe(2);

    // Janela travada: o voltar não faz nada, e a entrada volta.
    travada = true;
    voltar(1);
    await esperarTarefas();
    expect(fecharJanela).not.toHaveBeenCalled();
    expect(posicao()).toBe(2);

    // Destravada: o voltar fecha a janela, sem criar entrada nova.
    travada = false;
    const antes = window.history.length;
    voltar(1);
    await esperarTarefas();
    expect(fecharJanela).toHaveBeenCalledTimes(1);
    expect(window.history.length).toBe(antes);

    // Próximo voltar: a tela anterior (o Início).
    voltar(0);
    await esperarTarefas();
    expect(telas).toEqual(['tela anterior']);
    expect(go).not.toHaveBeenCalled();
    expect(back).not.toHaveBeenCalled();

    // Avançar não é voltar.
    voltar(2);
    expect(telas).toHaveLength(1);

    // No Início, sem nada aberto: vai até a primeira entrada do site e, de lá, sai dele.
    voltar(1);
    expect(go).toHaveBeenCalledWith(-1);
    expect(back).not.toHaveBeenCalled();
    voltar(0);
    expect(back).toHaveBeenCalledTimes(1);
    expect(telas).toHaveLength(1);

    parar();
    go.mockRestore();
    back.mockRestore();
  });
});
