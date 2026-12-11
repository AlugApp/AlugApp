import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import CartaoReclamacao from '../reclamacao/CartaoReclamacao';
import CartaoEstornoAutomatico from '../reclamacao/CartaoEstornoAutomatico';
import { LINK_RESERVA_VALE_MS } from '../../lib/janelaExterna';
import {
  AVISO_NAO_RECEBI_ACORDO,
  AVISO_NAO_RECEBI_DESCUMPRIDO,
  AVISO_NAO_RECEBI_ESTORNO,
} from '../reclamacao/AcoesDinheiro';
import { baixarDossie } from '../../lib/dossie';
import {
  acrescentarDano,
  buscarProvasSemReclamacao,
  confirmarRecebimentoPorFora,
  EstornoAutomatico,
  negarRecebimentoPorFora,
  oferecerPorFora,
  pagarIndenizacao,
  PropostaReclamacao,
  Reclamacao,
  responderProposta,
  tentarEstornoDeNovo,
} from '../../lib/reclamacoes';
import type { Papel } from '../../lib/reclamacaoRegras';

jest.mock('../../lib/reclamacoes', () => ({
  responderProposta: jest.fn(),
  pagarIndenizacao: jest.fn(),
  tentarEstornoDeNovo: jest.fn(),
  oferecerPorFora: jest.fn(),
  confirmarRecebimentoPorFora: jest.fn(),
  negarRecebimentoPorFora: jest.fn(),
  acrescentarDano: jest.fn(),
  registrarDevolucaoReclamacao: jest.fn(),
  contestarDevolucao: jest.fn(),
  buscarProvasSemReclamacao: jest.fn(),
}));
jest.mock('../../lib/dossie', () => ({ baixarDossie: jest.fn() }));
// Guarda o texto de cada confirmação e aviso (o resetMocks do CRA apaga jest.fn entre os testes).
const mockDialogos: string[] = [];
const mockAvisos: { titulo?: string; mensagem: string }[] = [];
jest.mock('../../lib/dialogo', () => ({
  confirmar: (o: { mensagem: string }) => {
    mockDialogos.push(o.mensagem);
    return Promise.resolve(true);
  },
  avisar: (o: any) => {
    mockAvisos.push(typeof o === 'string' ? { mensagem: o } : o);
    return Promise.resolve();
  },
}));
// No app Android (A15) ou no navegador (o padrão dos testes).
let mockNoApp = false;
jest.mock('../../lib/deepLink', () => ({
  ...jest.requireActual('../../lib/deepLink'),
  isNativeApp: () => mockNoApp,
}));
jest.mock('../RegistroProvas', () => () => null);
jest.mock('../../lib/supabaseClient', () => ({ supabase: {} }));
// Tarifas do Mercado Pago: as de reserva do app (Pix 0,99%, cartão 4,98%).
jest.mock('../../lib/pagamentos', () => {
  const real = jest.requireActual('../../lib/pagamentos');
  return { ...real, buscarTarifasPagamento: () => Promise.resolve([...real.TARIFAS_FALLBACK_PADRAO]) };
});

const AGORA = new Date('2027-01-14T10:00:00-03:00');
const PRAZO = '2027-01-17T13:00:00Z'; // 17/01/2027 às 10:00 em Brasília

const reclamacao = (r: Partial<Reclamacao> = {}): Reclamacao => ({
  idreclamacao: 11,
  idsolicitacao: 30,
  aberta_por: 'locador',
  motivos: ['dano'],
  descricao: 'A tela voltou trincada.',
  teto_centavos: 60000,
  status: 'aberta',
  valor_acordado_centavos: null,
  item_devolvido_em: null,
  devolucao_contestada_em: null,
  pausada_em: null,
  status_antes_pausa: null,
  por_fora_disponivel: false,
  por_fora_oferecido_em: null,
  recebido_confirmado_em: null,
  recebimento_negado_em: null,
  prazo_pagamento_em: null,
  quitacao_pedida_em: null,
  quitado_em: null,
  aberta_em: '2027-01-13T10:00:00-03:00',
  encerrada_em: null,
  ...r,
});

const proposta = (p: Partial<PropostaReclamacao> = {}): PropostaReclamacao => ({
  id: 101,
  idreclamacao: 11,
  rodada: 1,
  autor: 'locador',
  valor_centavos: 60000,
  mensagem: 'Valor do conserto.',
  criada_em: '2027-01-13T10:00:00-03:00',
  prazo_em: '2027-01-16T10:00:00-03:00',
  resposta: null,
  respondida_em: null,
  ...p,
});

function mostrar(papel: Papel | null, r: Reclamacao, propostas: PropostaReclamacao[] = []) {
  const onAtualizar = jest.fn();
  render(
    <CartaoReclamacao
      reclamacao={r}
      propostas={propostas}
      papel={papel}
      meuId={papel === 'locador' ? 2 : 5}
      tetoCentavos={60000}
      exigeVideo={false}
      agora={AGORA}
      onAtualizar={onAtualizar}
    />
  );
  return { onAtualizar };
}

const botao = (nome: string) => screen.queryByRole('button', { name: nome });
/** Espera a leitura das tarifas (assíncrona) de quem paga pelo app. */
const assentar = () => act(async () => undefined);

/** Aba aberta pelo window.open('', '_blank') no toque (lib/janelaExterna). */
function abaFalsa() {
  const aba: any = {
    opener: window,
    closed: false,
    document: { title: '', body: { textContent: '' } },
    location: { replace: jest.fn() },
    close: jest.fn(() => {
      aba.closed = true;
    }),
  };
  return aba;
}

// RF051 — Reclamação dos dois lados (acordo entre as partes)
describe('Cartão da reclamação no Chat (RF051)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockDialogos.length = 0;
    (responderProposta as jest.Mock).mockResolvedValue({ ok: true });
  });

  test('[AUT-219] quem recebe a proposta vê Aceitar, Contrapropor e Recusar; na 3ª rodada não vê Contrapropor', async () => {
    const r = reclamacao();
    mostrar('locatario', r, [proposta()]);
    expect(screen.getByText(/O AlugApp não decide quem tem razão\./)).toBeInTheDocument();
    expect(screen.getByText('Em negociação')).toBeInTheDocument();
    expect(botao('Aceitar')).toBeInTheDocument();
    expect(botao('Contrapropor')).toBeInTheDocument();
    expect(botao('Recusar')).toBeInTheDocument();

    // Contraproposta: valor em centavos inteiros, dentro do teto.
    fireEvent.click(botao('Contrapropor')!);
    fireEvent.change(screen.getByLabelText('Valor da contraproposta (R$)'), { target: { value: '300,00' } });
    fireEvent.change(screen.getByLabelText('Mensagem (opcional)'), { target: { value: 'Meio a meio.' } });
    fireEvent.click(botao('Enviar contraproposta')!);
    await waitFor(() => expect(responderProposta).toHaveBeenCalledWith(101, 'contraproposta', 30000, 'Meio a meio.'));
    cleanup();

    // Quem fez a proposta só espera.
    mostrar('locador', r, [proposta()]);
    expect(botao('Aceitar')).toBeNull();
    expect(botao('Contrapropor')).toBeNull();
    expect(botao('Recusar')).toBeNull();
    expect(screen.getByText(/Aguardando a resposta do locatário/)).toBeInTheDocument();
    cleanup();

    // 3ª rodada: só aceitar ou recusar.
    const rodadas = [
      proposta({ resposta: 'contraproposta' }),
      proposta({ id: 102, rodada: 2, autor: 'locatario', valor_centavos: 20000, resposta: 'contraproposta' }),
      proposta({ id: 103, rodada: 3, autor: 'locador', valor_centavos: 45000 }),
    ];
    mostrar('locatario', r, rodadas);
    expect(botao('Aceitar')).toBeInTheDocument();
    expect(botao('Recusar')).toBeInTheDocument();
    expect(botao('Contrapropor')).toBeNull();
    fireEvent.click(botao('Aceitar')!);
    await waitFor(() => expect(responderProposta).toHaveBeenCalledWith(103, 'aceita'));
    cleanup();

    // Quem não é parte não vê ações.
    mostrar(null, r, [proposta()]);
    expect(screen.queryAllByRole('button')).toHaveLength(0);
  });

  test('[AUT-220] acordo em que o locatário paga mostra "Pagar R$ X" só para o locatário, com o prazo', async () => {
    const aba = abaFalsa();
    const abrir = jest.spyOn(window, 'open').mockImplementation(() => aba);
    (pagarIndenizacao as jest.Mock).mockResolvedValue({ ok: true, checkoutUrl: 'https://mp.example/checkout/11' });
    const r = reclamacao({ status: 'aguardando_pagamento', valor_acordado_centavos: 60000, prazo_pagamento_em: PRAZO });

    mostrar('locatario', r, [proposta({ resposta: 'aceita' })]);
    await assentar();
    expect(screen.getByText('Acordo: aguardando pagamento')).toBeInTheDocument();
    expect(screen.getByText('Prazo: até 17/01/2027 às 10:00')).toBeInTheDocument();
    // Valor do acordo mais a tarifa do meio escolhido (sem taxa do AlugApp).
    expect(screen.getByText(/^Valor do acordo: R\$ 600,00\./)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('radio', { name: /Cartão de Crédito/ }));
    expect(botao('Pagar R$ 631,45 (Cartão de Crédito)')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('radio', { name: /Pix/ }));
    fireEvent.click(botao('Pagar R$ 606,00 (Pix)')!);
    await waitFor(() => expect(pagarIndenizacao).toHaveBeenCalledWith(11, 'pix'));
    // A aba abre no toque e vai para o checkout depois (lib/janelaExterna).
    expect(abrir).toHaveBeenCalledWith('', '_blank');
    await waitFor(() => expect(aba.location.replace).toHaveBeenCalledWith('https://mp.example/checkout/11'));
    expect(screen.getByRole('link', { name: 'Se o pagamento não abriu, toque aqui' })).toHaveAttribute(
      'href',
      'https://mp.example/checkout/11'
    );
    cleanup();

    mostrar('locador', r, [proposta({ resposta: 'aceita' })]);
    expect(screen.queryByRole('button', { name: /^Pagar/ })).toBeNull();
    expect(screen.queryByRole('radio')).toBeNull();
    expect(screen.getByText('Prazo: até 17/01/2027 às 10:00')).toBeInTheDocument();
    abrir.mockRestore();
  });

  test('[AUT-265] "Pagar" a indenização abre a aba no toque (iPhone), trava enquanto gera, chama o servidor a cada toque e mostra o link se o navegador bloquear', async () => {
    let entregar: (r: unknown) => void = () => undefined;
    (pagarIndenizacao as jest.Mock).mockImplementation(() => new Promise((ok) => (entregar = ok)));
    const aba = abaFalsa();
    const abrir = jest.spyOn(window, 'open').mockImplementation(() => aba);
    const r = reclamacao({ status: 'aguardando_pagamento', valor_acordado_centavos: 60000, prazo_pagamento_em: PRAZO });
    mostrar('locatario', r, [proposta({ resposta: 'aceita' })]);
    await assentar();

    // A aba abre no próprio toque, antes da resposta, sem acesso ao AlugApp.
    fireEvent.click(botao('Pagar R$ 606,00 (Pix)')!);
    expect(abrir).toHaveBeenCalledTimes(1);
    expect(abrir).toHaveBeenCalledWith('', '_blank');
    expect(aba.opener).toBeNull();
    // Enquanto gera, o botão trava: o segundo toque não cria outro pagamento.
    const gerando = botao('Gerando o pagamento...')!;
    expect(gerando).toBeDisabled();
    fireEvent.click(gerando);
    expect(pagarIndenizacao).toHaveBeenCalledTimes(1);
    await act(async () => entregar({ ok: true, checkoutUrl: 'https://mp.example/checkout/pix' }));
    expect(aba.location.replace).toHaveBeenCalledWith('https://mp.example/checkout/pix');

    // Outro toque, mesmo meio: o servidor é chamado de novo (ele confere prazo,
    // "por fora" informado e valor); nada de reabrir o link anterior.
    const aba2 = abaFalsa();
    abrir.mockImplementation(() => aba2);
    fireEvent.click(botao('Pagar R$ 606,00 (Pix)')!);
    expect(aba2.location.replace).not.toHaveBeenCalled();
    expect(pagarIndenizacao).toHaveBeenCalledTimes(2);
    expect(pagarIndenizacao).toHaveBeenLastCalledWith(11, 'pix');
    await act(async () => entregar({ ok: true, checkoutUrl: 'https://mp.example/checkout/pix-2' }));
    expect(aba2.location.replace).toHaveBeenCalledWith('https://mp.example/checkout/pix-2');
    expect(botao('Gerar outro link de pagamento')).toBeNull();

    // Se a geração falha, a aba em branco fecha.
    fireEvent.click(screen.getByRole('radio', { name: /Cartão de Crédito/ }));
    const aba3 = abaFalsa();
    abrir.mockImplementation(() => aba3);
    fireEvent.click(botao('Pagar R$ 631,45 (Cartão de Crédito)')!);
    expect(pagarIndenizacao).toHaveBeenLastCalledWith(11, 'cartao_credito');
    await act(async () => entregar({ ok: false, erro: 'Não foi possível gerar o pagamento.' }));
    expect(aba3.close).toHaveBeenCalled();
    expect(screen.getByText('Não foi possível gerar o pagamento.')).toBeInTheDocument();

    // O navegador bloqueou a aba: o link gerado vira o botão principal.
    abrir.mockImplementation(() => null);
    fireEvent.click(botao('Pagar R$ 631,45 (Cartão de Crédito)')!);
    await act(async () => entregar({ ok: true, checkoutUrl: 'https://mp.example/checkout/cartao-2' }));
    expect(screen.getByText('O navegador não abriu o pagamento sozinho. Toque no botão abaixo para abrir.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Abrir o pagamento' })).toHaveAttribute(
      'href',
      'https://mp.example/checkout/cartao-2'
    );
    expect(screen.queryByRole('button', { name: /^Pagar/ })).toBeNull();
    abrir.mockRestore();
  });

  test('[AUT-309] depois de gerar o pagamento da indenização, "Se o pagamento não abriu, toque aqui" mostra o link; ele sai em 5 minutos ou quando o acordo muda, e não volta', async () => {
    (pagarIndenizacao as jest.Mock).mockResolvedValue({ ok: true, checkoutUrl: 'https://mp.example/checkout/pix' });
    const abrir = jest.spyOn(window, 'open').mockImplementation(() => abaFalsa());
    const r = reclamacao({ status: 'aguardando_pagamento', valor_acordado_centavos: 60000, prazo_pagamento_em: PRAZO });
    const cartao = (rec: Reclamacao) => (
      <CartaoReclamacao
        reclamacao={rec}
        propostas={[proposta({ resposta: 'aceita' })]}
        papel="locatario"
        meuId={5}
        tetoCentavos={60000}
        exigeVideo={false}
        agora={AGORA}
        onAtualizar={jest.fn()}
      />
    );
    const { rerender } = render(cartao(r));
    await assentar();
    const reserva = () => screen.queryByRole('link', { name: 'Se o pagamento não abriu, toque aqui' });
    // Antes de pagar, nada de link.
    expect(reserva()).toBeNull();

    jest.useFakeTimers();
    try {
      fireEvent.click(botao('Pagar R$ 606,00 (Pix)')!);
      await act(async () => undefined);
      expect(reserva()).toHaveAttribute('href', 'https://mp.example/checkout/pix');
      expect(reserva()).toHaveAttribute('target', '_blank');
      // Só para o meio do link.
      fireEvent.click(screen.getByRole('radio', { name: /Cartão de Crédito/ }));
      expect(reserva()).toBeNull();
      fireEvent.click(screen.getByRole('radio', { name: /Pix/ }));
      expect(reserva()).not.toBeNull();
      await act(async () => {
        jest.advanceTimersByTime(LINK_RESERVA_VALE_MS);
      });
      expect(reserva()).toBeNull();
    } finally {
      jest.useRealTimers();
    }

    // O acordo mudou (outro prazo): o link sai e não volta com o prazo antigo.
    fireEvent.click(botao('Pagar R$ 606,00 (Pix)')!);
    await waitFor(() => expect(reserva()).not.toBeNull());
    rerender(cartao({ ...r, prazo_pagamento_em: '2027-01-20T13:00:00Z' }));
    expect(reserva()).toBeNull();
    rerender(cartao(r));
    expect(reserva()).toBeNull();
    expect(pagarIndenizacao).toHaveBeenCalledTimes(2);
    abrir.mockRestore();
  });

  test('[AUT-221] com por fora disponível, quem paga vê "Paguei por fora" e quem recebe vê "Recebi" e "Não recebi"', async () => {
    (oferecerPorFora as jest.Mock).mockResolvedValue({ ok: true });
    (confirmarRecebimentoPorFora as jest.Mock).mockResolvedValue({ ok: true });
    (negarRecebimentoPorFora as jest.Mock).mockResolvedValue({ ok: true });
    const r = reclamacao({
      status: 'aguardando_pagamento',
      valor_acordado_centavos: 60000,
      prazo_pagamento_em: PRAZO,
      por_fora_disponivel: true,
    });

    const { onAtualizar } = mostrar('locatario', r);
    await assentar();
    fireEvent.click(botao('Paguei por fora')!);
    await waitFor(() => expect(oferecerPorFora).toHaveBeenCalledWith('reclamacao', 11));
    expect(onAtualizar).toHaveBeenCalled();
    cleanup();

    // Antes de quem paga informar, quem recebe não tem o que confirmar.
    mostrar('locador', r);
    expect(botao('Recebi')).toBeNull();
    expect(botao('Paguei por fora')).toBeNull();
    cleanup();

    const informado = { ...r, por_fora_oferecido_em: '2027-01-14T09:00:00-03:00' };
    mostrar('locador', informado);
    fireEvent.click(botao('Recebi')!);
    await waitFor(() => expect(confirmarRecebimentoPorFora).toHaveBeenCalledWith('reclamacao', 11));
    fireEvent.click(botao('Não recebi')!);
    await waitFor(() => expect(negarRecebimentoPorFora).toHaveBeenCalledWith('reclamacao', 11));
    expect(mockDialogos[mockDialogos.length - 1]).toBe(AVISO_NAO_RECEBI_ACORDO);
    cleanup();

    // Quem já informou espera a resposta, sem pagar de novo.
    mostrar('locatario', informado);
    await assentar();
    expect(botao('Paguei por fora')).toBeNull();
    expect(screen.queryByRole('button', { name: /^Pagar/ })).toBeNull();
    expect(screen.getByText(/Você informou que pagou por fora/)).toBeInTheDocument();
  });

  test('[AUT-222] sem acordo mostra "Baixar dossiê" para as duas partes', async () => {
    const criarUrl = jest.fn(() => 'blob:dossie');
    const soltarUrl = jest.fn();
    Object.assign(URL, { createObjectURL: criarUrl, revokeObjectURL: soltarUrl });
    // O jsdom não baixa arquivos: guarda o nome que o link pediria.
    const baixados: string[] = [];
    const clicar = jest
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(function (this: HTMLAnchorElement) {
        baixados.push(this.download);
      });
    (baixarDossie as jest.Mock).mockResolvedValue(new Blob(['%PDF'], { type: 'application/pdf' }));
    const r = reclamacao({ status: 'sem_acordo', encerrada_em: '2027-01-16T10:00:00-03:00' });

    mostrar('locador', r, [proposta({ resposta: 'recusada' })]);
    expect(screen.getByText('Sem acordo')).toBeInTheDocument();
    fireEvent.click(botao('Baixar dossiê')!);
    await waitFor(() => expect(baixarDossie).toHaveBeenCalledWith(11));
    await waitFor(() => expect(baixados).toEqual(['dossie-reclamacao-11.pdf']));
    expect(criarUrl).toHaveBeenCalled();
    clicar.mockRestore();
    cleanup();

    (baixarDossie as jest.Mock).mockResolvedValue(null);
    mostrar('locatario', r, [proposta({ resposta: 'recusada' })]);
    fireEvent.click(botao('Baixar dossiê')!);
    expect(await screen.findByText('Não foi possível gerar o dossiê. Tente de novo.')).toBeInTheDocument();
    cleanup();

    mostrar(null, r);
    expect(botao('Baixar dossiê')).toBeNull();
  });

  // A15 da varredura do front-end (lote 3): o WebView do app não baixa o arquivo
  test('[AUT-324] no app, "Baixar dossiê" não tenta baixar: avisa que, por enquanto, o dossiê sai pelo site', async () => {
    mockNoApp = true;
    mockAvisos.length = 0;
    try {
      const r = reclamacao({ status: 'sem_acordo', encerrada_em: '2027-01-16T10:00:00-03:00' });
      mostrar('locatario', r, [proposta({ resposta: 'recusada' })]);
      fireEvent.click(botao('Baixar dossiê')!);
      await waitFor(() => expect(mockAvisos).toHaveLength(1));
      expect(mockAvisos[0].titulo).toBe('Baixe o dossiê pelo navegador');
      expect(mockAvisos[0].mensagem).toBe(
        'No app, o dossiê ainda não pode ser baixado. Abra o AlugApp no navegador (alugapp.vercel.app), '
        + 'entre na sua conta e baixe o dossiê por lá, no Chat, na conversa deste aluguel.'
      );
      expect(baixarDossie).not.toHaveBeenCalled();
      expect(botao('Baixar dossiê')).toBeEnabled();
    } finally {
      mockNoApp = false;
    }
  });

  test('[AUT-223] reclamação pausada mostra "Pausada: há uma disputa no Mercado Pago" e nenhuma ação', () => {
    const r = reclamacao({ status: 'pausada_mp', pausada_em: '2027-01-14T08:00:00-03:00', status_antes_pausa: 'aberta' });
    mostrar('locatario', r, [proposta()]);
    expect(screen.getByText('Pausada: há uma disputa no Mercado Pago')).toBeInTheDocument();
    expect(screen.queryAllByRole('button')).toHaveLength(0);
  });

  test('[AUT-224] acordo descumprido mostra "Quitar agora" a quem deve; estorno automático que falhou mostra "Tentar de novo" e "Paguei por fora" ao locador', async () => {
    (pagarIndenizacao as jest.Mock).mockResolvedValue({ ok: false, porFora: false, erro: 'Falhou.' });
    (tentarEstornoDeNovo as jest.Mock).mockResolvedValue({ ok: true });
    // O jsdom não abre abas: o window.open do toque devolve null (aba bloqueada).
    const abrir = jest.spyOn(window, 'open').mockImplementation(() => null);

    // Locador abriu: quem deve é o locatário (indenização pelo Mercado Pago).
    const doLocador = reclamacao({ status: 'acordo_descumprido', valor_acordado_centavos: 60000 });
    mostrar('locatario', doLocador);
    await assentar();
    expect(screen.getByText('Acordo não cumprido')).toBeInTheDocument();
    fireEvent.click(botao('Quitar agora')!);
    await waitFor(() => expect(pagarIndenizacao).toHaveBeenCalledWith(11, 'pix'));
    expect(await screen.findByText('Falhou.')).toBeInTheDocument();
    cleanup();
    mostrar('locador', doLocador);
    expect(botao('Quitar agora')).toBeNull();
    cleanup();

    // Locatário abriu: quem deve é o locador (estorno refeito pelo servidor).
    const doLocatario = reclamacao({ aberta_por: 'locatario', motivos: ['nao_funciona'], status: 'acordo_descumprido', valor_acordado_centavos: 8000 });
    mostrar('locador', doLocatario);
    fireEvent.click(botao('Quitar agora')!);
    await waitFor(() => expect(tentarEstornoDeNovo).toHaveBeenCalledWith('reclamacao', 11));
    cleanup();
    mostrar('locatario', doLocatario);
    expect(botao('Quitar agora')).toBeNull();
    cleanup();

    const estorno: EstornoAutomatico = {
      id: 7,
      idsolicitacao: 30,
      mp_payment_id: '123456789',
      origem: 'desistencia',
      status: 'falhou',
      tentativas: 3,
      prazo_em: PRAZO,
      por_fora_disponivel: true,
      por_fora_oferecido_em: null,
      recebido_confirmado_em: null,
      recebimento_negado_em: null,
      quitado_em: null,
      criado_em: '2027-01-14T08:00:00-03:00',
    };
    const onAtualizar = jest.fn();
    render(<CartaoEstornoAutomatico estorno={estorno} papel="locador" onAtualizar={onAtualizar} />);
    expect(screen.getByText('Prazo: até 17/01/2027 às 10:00')).toBeInTheDocument();
    expect(botao('Paguei por fora')).toBeInTheDocument();
    fireEvent.click(botao('Tentar de novo')!);
    await waitFor(() => expect(tentarEstornoDeNovo).toHaveBeenCalledWith('estorno_automatico', 7));
    cleanup();

    render(<CartaoEstornoAutomatico estorno={estorno} papel="locatario" onAtualizar={onAtualizar} />);
    expect(botao('Tentar de novo')).toBeNull();
    expect(botao('Paguei por fora')).toBeNull();
    abrir.mockRestore();
  });

  test('[AUT-246] desistência com o recebimento do por fora negado avisa que o aluguel não segue e o locador vê "Tentar de novo" e "Paguei por fora"; o locatário não vê ações', async () => {
    (tentarEstornoDeNovo as jest.Mock).mockResolvedValue({ ok: true });
    (oferecerPorFora as jest.Mock).mockResolvedValue({ ok: true });
    const negado: EstornoAutomatico = {
      id: 8,
      idsolicitacao: 30,
      mp_payment_id: '123456789',
      origem: 'desistencia',
      status: 'recebimento_negado',
      tentativas: 3,
      prazo_em: PRAZO,
      por_fora_disponivel: true,
      por_fora_oferecido_em: '2027-01-15T08:00:00-03:00',
      recebido_confirmado_em: null,
      recebimento_negado_em: '2027-01-15T09:00:00-03:00',
      quitado_em: null,
      criado_em: '2027-01-14T08:00:00-03:00',
    };
    render(<CartaoEstornoAutomatico estorno={negado} papel="locador" onAtualizar={jest.fn()} />);
    expect(screen.getByText('Recebimento negado')).toBeInTheDocument();
    expect(screen.getByText(/enquanto o valor não voltar, o aluguel não segue: só pode ser cancelado/)).toBeInTheDocument();
    expect(
      screen.getByText(/Você pode tentar o estorno de novo pelo Mercado Pago ou informar de novo um pagamento por fora\./),
    ).toBeInTheDocument();
    // Sem prazo e sem o aviso do por fora antigo (a negativa encerrou a espera).
    expect(screen.queryByText(/Prazo: até/)).toBeNull();
    expect(screen.queryByText(/Você informou que pagou por fora/)).toBeNull();
    fireEvent.click(botao('Tentar de novo')!);
    await waitFor(() => expect(tentarEstornoDeNovo).toHaveBeenCalledWith('estorno_automatico', 8));
    fireEvent.click(botao('Paguei por fora')!);
    await waitFor(() => expect(oferecerPorFora).toHaveBeenCalledWith('estorno_automatico', 8));
    cleanup();

    render(<CartaoEstornoAutomatico estorno={negado} papel="locatario" onAtualizar={jest.fn()} />);
    expect(botao('Tentar de novo')).toBeNull();
    expect(botao('Recebi')).toBeNull();
    expect(botao('Não recebi')).toBeNull();
    cleanup();

    render(
      <CartaoEstornoAutomatico
        estorno={{ ...negado, origem: 'pagamento_duplicado' }}
        papel="locatario"
        onAtualizar={jest.fn()}
      />,
    );
    expect(
      screen.getByText('O locatário informou que não recebeu o pagamento por fora. O fato fica registrado.'),
    ).toBeInTheDocument();
  });

  test('[AUT-256] por fora negado: no acordo ou estorno descumprido quem paga informa de novo; cada "Não recebi" diz o que acontece', async () => {
    (oferecerPorFora as jest.Mock).mockResolvedValue({ ok: true });
    (negarRecebimentoPorFora as jest.Mock).mockResolvedValue({ ok: true });
    const INFORMOU = '2027-01-14T08:00:00-03:00';
    const NEGOU = '2027-01-14T09:00:00-03:00';

    // Acordo descumprido (locatário paga) com o por fora negado: a negativa só fica registrada.
    const negado = reclamacao({
      status: 'acordo_descumprido',
      valor_acordado_centavos: 60000,
      por_fora_disponivel: true,
      por_fora_oferecido_em: INFORMOU,
      recebimento_negado_em: NEGOU,
    });
    mostrar('locatario', negado);
    await assentar();
    expect(screen.getByText(/quem recebe respondeu que não recebeu o pagamento por fora\. O fato fica registrado e o acordo continua descumprido\./)).toBeInTheDocument();
    expect(screen.getByText(/Sua conta fica restrita até você quitar\./)).toBeInTheDocument();
    expect(screen.queryByText(/Você informou que pagou por fora/)).toBeNull();
    expect(botao('Quitar agora')).toBeInTheDocument();
    fireEvent.click(botao('Paguei por fora')!);
    await waitFor(() => expect(oferecerPorFora).toHaveBeenCalledWith('reclamacao', 11));
    cleanup();

    // Quem recebe não tem o que responder até quem paga informar de novo.
    mostrar('locador', negado);
    expect(botao('Recebi')).toBeNull();
    expect(botao('Não recebi')).toBeNull();
    cleanup();

    // Informado de novo (o servidor limpa a negativa): a nova resposta avisa que a dívida continua.
    mostrar('locador', { ...negado, por_fora_oferecido_em: '2027-01-14T09:30:00-03:00', recebimento_negado_em: null });
    fireEvent.click(botao('Não recebi')!);
    await waitFor(() => expect(negarRecebimentoPorFora).toHaveBeenCalledWith('reclamacao', 11));
    expect(mockDialogos[mockDialogos.length - 1]).toBe(AVISO_NAO_RECEBI_DESCUMPRIDO);
    cleanup();

    // Estorno automático descumprido com o por fora negado: o locador informa de novo ou quita.
    const estorno: EstornoAutomatico = {
      id: 9,
      idsolicitacao: 30,
      mp_payment_id: '123456789',
      origem: 'pagamento_duplicado',
      status: 'descumprido',
      tentativas: 3,
      prazo_em: PRAZO,
      por_fora_disponivel: true,
      por_fora_oferecido_em: INFORMOU,
      recebido_confirmado_em: null,
      recebimento_negado_em: NEGOU,
      quitado_em: null,
      criado_em: '2027-01-13T08:00:00-03:00',
    };
    render(<CartaoEstornoAutomatico estorno={estorno} papel="locador" onAtualizar={jest.fn()} />);
    expect(screen.getByText(/Sua conta está restrita até quitar\. O locatário informou que não recebeu o pagamento por fora; o fato fica registrado\./)).toBeInTheDocument();
    expect(screen.queryByText(/Você informou que pagou por fora/)).toBeNull();
    expect(botao('Quitar agora')).toBeInTheDocument();
    fireEvent.click(botao('Paguei por fora')!);
    await waitFor(() => expect(oferecerPorFora).toHaveBeenCalledWith('estorno_automatico', 9));
    cleanup();
    render(<CartaoEstornoAutomatico estorno={estorno} papel="locatario" onAtualizar={jest.fn()} />);
    expect(botao('Não recebi')).toBeNull();
    cleanup();

    // Estorno da desistência no prazo: "Não recebi" não restringe e o aluguel continua parado.
    mockDialogos.length = 0;
    const desistencia: EstornoAutomatico = {
      ...estorno,
      origem: 'desistencia',
      status: 'falhou',
      recebimento_negado_em: null,
    };
    render(<CartaoEstornoAutomatico estorno={desistencia} papel="locatario" onAtualizar={jest.fn()} />);
    fireEvent.click(botao('Não recebi')!);
    await waitFor(() => expect(negarRecebimentoPorFora).toHaveBeenCalledWith('estorno_automatico', 9));
    expect(mockDialogos).toEqual([`${AVISO_NAO_RECEBI_ESTORNO} Enquanto o valor não voltar, o aluguel não segue.`]);
  });

  test('"Acrescentar dano" abre um formulário por vez e envia o dano com as provas registradas', async () => {
    (buscarProvasSemReclamacao as jest.Mock).mockResolvedValue([{ id: 'ev-1', tipo: 'foto' }]);
    (acrescentarDano as jest.Mock).mockResolvedValue({ ok: true });
    // Locador reclamou que o item não voltou; o locatário devolveu há 2 h e contrapropôs.
    const r = reclamacao({ motivos: ['nao_devolvido'], item_devolvido_em: '2027-01-14T08:00:00-03:00' });
    const propostas = [
      proposta({ resposta: 'contraproposta', respondida_em: '2027-01-14T08:30:00-03:00' }),
      proposta({ id: 102, rodada: 2, autor: 'locatario', valor_centavos: 20000, criada_em: '2027-01-14T08:30:00-03:00' }),
    ];
    const { onAtualizar } = mostrar('locador', r, propostas);
    expect(botao('Não recebi o item')).toBeInTheDocument();

    fireEvent.click(botao('Acrescentar dano')!);
    expect(await screen.findByText('Provas do dano registradas.')).toBeInTheDocument();
    expect(buscarProvasSemReclamacao).toHaveBeenCalledWith(30, 2, 'reclamacao');
    fireEvent.change(screen.getByLabelText('Valor pedido com o dano (R$)'), { target: { value: '500,00' } });

    // Contrapropor fecha o formulário do dano e começa vazio.
    fireEvent.click(botao('Contrapropor')!);
    expect(botao('Enviar com o dano')).toBeNull();
    expect(screen.getByLabelText('Valor da contraproposta (R$)')).toHaveValue('');

    fireEvent.click(botao('Acrescentar dano')!);
    expect(botao('Enviar contraproposta')).toBeNull();
    await screen.findByText('Provas do dano registradas.');
    fireEvent.change(screen.getByLabelText('Valor pedido com o dano (R$)'), { target: { value: '500,00' } });
    fireEvent.click(botao('Enviar com o dano')!);
    await waitFor(() => expect(acrescentarDano).toHaveBeenCalledWith(11, 50000, '', ['ev-1']));
    await waitFor(() => expect(onAtualizar).toHaveBeenCalled());
    expect(botao('Enviar com o dano')).toBeNull();
  });
});
