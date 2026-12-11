import {
  empilharTela, iniciarVoltar, lerPilha, registrarVoltar, sincronizarHistorico, TelaPilha, tratarVoltar, voltarParaTela,
  voltarPilha,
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

    // "Voltar" da própria tela (ex.: "Voltar ao perfil"): corta até a tela, se
    // ela está na pilha; senão, toma o lugar da atual, sem empilhar.
    const pagamentos = abrir(inicio, 'chat');
    expect(modos(voltarParaTela(pagamentos, 'perfil', OPCOES))).toEqual(['home', 'perfil']);
    expect(modos(voltarParaTela(p, 'perfil', OPCOES))).toEqual(['home', 'perfil']);
    expect(modos(voltarParaTela(p, 'home', OPCOES))).toEqual(['home']);
    expect(voltarParaTela(inicio, 'home', OPCOES)).toBe(inicio);
    expect(modos(voltarParaTela(inicio, 'perfil', OPCOES))).toEqual(['home', 'perfil']);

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
    const anotar = (nome: string) => () => {
      chamadas.push(nome);
    };
    const tela = registrarVoltar(anotar('conversa'), 'tela');
    const janelaDeBaixo = registrarVoltar(anotar('janela de baixo'), 'janela');
    const dialogo = registrarVoltar(anotar('confirmação'), 'dialogo');
    const janelaDeCima = registrarVoltar(anotar('janela de cima'), 'janela');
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
  const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));
  /** O jsdom anda no histórico numa tarefa à parte: espera a condição (até 1 s). */
  const esperarAte = async (condicao: () => boolean) => {
    for (let i = 0; i < 100 && !condicao(); i++) await esperar(10);
  };
  /** O voltar (ou o avançar) do navegador, e o que o site faz em seguida. */
  const andar = async (passos: number, esperado: () => boolean) => {
    const chegou = new Promise((r) => window.addEventListener('popstate', r, { once: true }));
    window.history.go(passos);
    await chegou;
    await esperarAte(esperado);
    await esperar(20);
  };

  test('[AUT-317] cada janela e tela ganha uma entrada; o voltar fecha a de cima, segura a travada (a entrada volta), anda pelas telas e no Início sai do site', async () => {
    // Página aberta agora (o teste anterior deixou entradas suas no histórico).
    window.history.replaceState(null, '');
    const criadas = jest.spyOn(window.history, 'pushState');
    // A saída do site de verdade (o jsdom não sai): só anota.
    const sair = jest.spyOn(window.history, 'back').mockImplementation(() => undefined);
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
    expect(criadas).toHaveBeenCalledTimes(2);
    const tamanho = window.history.length;

    // Janela travada: o voltar não faz nada, e a entrada volta (o site avança
    // para ela de novo, sem criar outra).
    travada = true;
    await andar(-1, () => posicao() === 2);
    expect(fecharJanela).not.toHaveBeenCalled();
    expect(posicao()).toBe(2);
    expect(window.history.length).toBe(tamanho);
    expect(criadas).toHaveBeenCalledTimes(2);

    // Destravada: o voltar fecha a janela, sem criar entrada nova.
    travada = false;
    await andar(-1, () => fecharJanela.mock.calls.length > 0);
    expect(fecharJanela).toHaveBeenCalledTimes(1);
    expect(posicao()).toBe(1);
    expect(window.history.length).toBe(tamanho);

    // Avançar não é voltar.
    await andar(1, () => posicao() === 2);
    expect(telas).toEqual([]);
    expect(fecharJanela).toHaveBeenCalledTimes(1);

    // Próximo voltar: a tela anterior (o Início).
    await andar(-1, () => telas.length > 0);
    expect(telas).toEqual(['tela anterior']);
    expect(sair).not.toHaveBeenCalled();

    // No Início, sem nada aberto: vai até a primeira entrada do site e, de lá, sai dele.
    await andar(1, () => posicao() === 2);
    await andar(-1, () => sair.mock.calls.length > 0);
    expect(posicao()).toBe(0);
    expect(sair).toHaveBeenCalledTimes(1);
    expect(telas).toHaveLength(1);
    expect(criadas).toHaveBeenCalledTimes(2);

    parar();
    criadas.mockRestore();
    sair.mockRestore();
  });

  // Revisão do lote 3: o Chrome pula, no voltar, a entrada criada sem um toque
  test('[AUT-329] a pergunta aberta pelo próprio voltar e a cancelada pelo voltar reaproveitam as entradas; sem a entrada à frente, ela é criada', async () => {
    window.history.replaceState(null, '');
    const criadas = jest.spyOn(window.history, 'pushState');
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
    // Formulário que pergunta antes de sair, com a pergunta do DialogoHost.
    let responder: (sair: boolean) => void = () => undefined;
    let pararPergunta: () => void = () => undefined;
    const perguntas: string[] = [];
    const pararFormulario = registrarVoltar((continuar) => new Promise<boolean>((resolver) => {
      perguntas.push('Sair sem publicar?');
      responder = (sair) => {
        pararPergunta();
        resolver(sair);
      };
      pararPergunta = registrarVoltar(() => responder(false), 'dialogo');
    }).then((sair) => {
      if (sair) continuar();
    }), 'tela');
    expect(posicao()).toBe(2);
    expect(criadas).toHaveBeenCalledTimes(2);
    const tamanho = window.history.length;

    // O voltar abre a pergunta: ela usa a entrada que o voltar consumiu.
    await andar(-1, () => perguntas.length === 1 && posicao() === 2);
    expect(perguntas).toHaveLength(1);
    expect(posicao()).toBe(2);
    expect(criadas).toHaveBeenCalledTimes(2);
    expect(window.history.length).toBe(tamanho);

    // O voltar com a pergunta aberta a cancela: a entrada do formulário volta, sem criar outra.
    await andar(-1, () => posicao() === 2);
    expect(perguntas).toHaveLength(1);
    expect(telas).toEqual([]);
    expect(posicao()).toBe(2);
    expect(criadas).toHaveBeenCalledTimes(2);

    // Pergunta de novo; "Sair sem publicar" (um toque) vai para a tela anterior.
    await andar(-1, () => perguntas.length === 2 && posicao() === 2);
    responder(true);
    await esperarAte(() => telas.length === 1);
    expect(telas).toEqual(['tela anterior']);
    pararFormulario();
    expect(criadas).toHaveBeenCalledTimes(2);
    expect(window.history.length).toBe(tamanho);

    // Entrada à frente que não existe mais (o avanço não chega): depois da
    // espera, a entrada é criada.
    profundidade = 1;
    await andar(-1, () => telas.length === 2);
    expect(posicao()).toBe(1);
    const avancar = jest.spyOn(window.history, 'go').mockImplementation(() => undefined);
    profundidade = 1;
    const pararJanela = registrarVoltar(() => undefined);
    expect(avancar).toHaveBeenCalledWith(1);
    expect(criadas).toHaveBeenCalledTimes(2);
    await esperar(1100);
    expect(criadas).toHaveBeenCalledTimes(3);
    expect(posicao()).toBe(2);
    avancar.mockRestore();
    pararJanela();

    parar();
    criadas.mockRestore();
  });
});

describe('Pilha guardada na aba', () => {
  test('[AUT-330] o anúncio guardado só vale como número inteiro positivo; detalhe e edição sem anúncio válido saem da pilha', () => {
    const opcoes = { ...OPCOES, comItem: ['details', 'edit-item'] as Modo[] };
    expect(modos(lerPilha([
      { modo: 'perfil' },
      { modo: 'details', item: 0 },
      { modo: 'details', item: -3 },
      { modo: 'details', item: 2.5 },
      { modo: 'details', item: '8' },
      { modo: 'details' },
      { modo: 'my-announcements' },
      { modo: 'edit-item', item: null },
    ], VALIDOS, opcoes))).toEqual(['home', 'perfil', 'my-announcements']);
    expect(modos(lerPilha([
      { modo: 'my-announcements' }, { modo: 'edit-item', item: 4 }, { modo: 'details', item: 9 },
    ], VALIDOS, opcoes))).toEqual(['home', 'my-announcements', 'edit-item:4', 'details:9']);
  });
});
