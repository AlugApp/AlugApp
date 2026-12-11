import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import ListaProvas, { LINK_ARQUIVO_VALE_MS } from '../ListaProvas';
import { listarProvas, TEXTO_O_QUE_AS_PROVAS_PROVAM, urlProva } from '../../lib/evidencias';

// O Jest eleva o jest.mock para antes dos imports.
jest.mock('../../lib/evidencias', () => ({
  ...jest.requireActual('../../lib/evidencias'),
  listarProvas: jest.fn(),
  urlProva: jest.fn(),
}));

const listar = listarProvas as jest.Mock;
const url = urlProva as jest.Mock;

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

const VIDEO_ENTREGA = {
  id: 'p1',
  momento: 'entrega',
  tipo: 'video',
  autor: 2,
  sha256: '0123456789ab' + 'f'.repeat(52),
  desafio_emitido_em: '2026-12-08T13:00:10Z',
  registrado_em: '2026-12-08T13:01:02Z',
  tsa_em: '2026-12-08T13:01:05Z',
  arquivo_apagado_em: null,
};
const FOTO_DEVOLUCAO = {
  id: 'p2',
  momento: 'devolucao',
  tipo: 'foto',
  autor: 5,
  sha256: 'fedcba987654' + '0'.repeat(52),
  registrado_em: '2026-12-10T09:00:00Z',
  tsa_em: null,
  arquivo_apagado_em: '2027-03-10T03:00:00Z',
};

// RF050 — Provas do aluguel (foto e vídeo com horário e integridade)
describe('Tela de verificação das provas (RF050)', () => {
  beforeEach(() => jest.clearAllMocks());

  test('[AUT-198] lista provas com momento, impressão digital curta, horário do servidor e carimbo', async () => {
    listar.mockResolvedValue([VIDEO_ENTREGA, FOTO_DEVOLUCAO]);
    url.mockResolvedValue('https://exemplo.invalid/assinada');
    const aba = abaFalsa();
    const abrirJanela = jest.spyOn(window, 'open').mockImplementation(() => aba);
    const onFechar = jest.fn();
    render(<ListaProvas idsolicitacao={9} autores={{ 2: 'Ana', 5: 'Bruno Lima' }} onFechar={onFechar} />);

    expect(await screen.findByText('Entrega · Vídeo')).toBeInTheDocument();
    expect(listar).toHaveBeenCalledWith(9);
    expect(screen.getByText('Devolução · Foto')).toBeInTheDocument();
    expect(screen.getByText('Impressão digital: 0123456789ab…')).toBeInTheDocument();
    expect(screen.getByText('Impressão digital: fedcba987654…')).toBeInTheDocument();
    expect(
      screen.getByText(`Registrada no servidor: ${new Date('2026-12-08T13:01:02Z').toLocaleString('pt-BR')}`)
    ).toBeInTheDocument();
    expect(screen.getByText('Enviada pela conta de Ana (id AlugApp 2)')).toBeInTheDocument();
    expect(screen.getByText('Carimbo de tempo: sim')).toBeInTheDocument();
    expect(screen.getByText('Carimbo de tempo: pendente')).toBeInTheDocument();
    expect(screen.getByText('Arquivo apagado (prazo de guarda)')).toBeInTheDocument();
    expect(screen.getByText(TEXTO_O_QUE_AS_PROVAS_PROVAM)).toBeInTheDocument();

    // Só a prova com arquivo tem "Abrir"; abre a URL assinada do servidor
    // (na aba aberta no toque: lib/janelaExterna).
    const abrir = screen.getAllByRole('button', { name: /^Abrir/ });
    expect(abrir).toHaveLength(1);
    fireEvent.click(abrir[0]);
    await waitFor(() => expect(aba.location.replace).toHaveBeenCalledWith('https://exemplo.invalid/assinada'));
    expect(abrirJanela).toHaveBeenCalledWith('', '_blank');
    expect(url).toHaveBeenCalledWith('p1');

    // Acessível como o contrato: foco no fechar e Esc fecha.
    expect(screen.getByRole('button', { name: 'Fechar provas' })).toHaveFocus();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onFechar).toHaveBeenCalledTimes(1);
    abrirJanela.mockRestore();
  });

  test('[AUT-266] "Abrir" abre a aba no próprio toque (iPhone); se a URL não vier, fecha a aba; se o navegador bloquear, mostra o link', async () => {
    listar.mockResolvedValue([VIDEO_ENTREGA]);
    let entregar: (u: string | null) => void = () => undefined;
    url.mockImplementation(() => new Promise((ok) => (entregar = ok)));
    const aba = abaFalsa();
    const abrirJanela = jest.spyOn(window, 'open').mockImplementation(() => aba);
    render(<ListaProvas idsolicitacao={9} onFechar={jest.fn()} />);

    // A aba abre no toque, antes da URL assinada chegar, e sem acesso ao AlugApp.
    fireEvent.click(await screen.findByRole('button', { name: 'Abrir Entrega · Vídeo' }));
    expect(abrirJanela).toHaveBeenCalledTimes(1);
    expect(abrirJanela).toHaveBeenCalledWith('', '_blank');
    expect(aba.opener).toBeNull();
    expect(aba.location.replace).not.toHaveBeenCalled();
    await act(async () => entregar('https://exemplo.invalid/assinada'));
    expect(aba.location.replace).toHaveBeenCalledWith('https://exemplo.invalid/assinada');
    expect(screen.queryByRole('link', { name: /toque para abrir/ })).toBeNull();

    // A URL não veio: a aba em branco fecha e o erro aparece.
    const abaVazia = abaFalsa();
    abrirJanela.mockImplementation(() => abaVazia);
    fireEvent.click(screen.getByRole('button', { name: 'Abrir Entrega · Vídeo' }));
    await act(async () => entregar(null));
    expect(abaVazia.close).toHaveBeenCalled();
    expect(screen.getByText('Não foi possível abrir o arquivo. Tente novamente.')).toBeInTheDocument();

    // O navegador bloqueou a aba (window.open devolve null): o link vira o botão.
    abrirJanela.mockImplementation(() => null);
    fireEvent.click(screen.getByRole('button', { name: 'Abrir Entrega · Vídeo' }));
    await act(async () => entregar('https://exemplo.invalid/outra'));
    const link = screen.getByRole('link', { name: 'O navegador não abriu sozinho: toque para abrir Entrega · Vídeo' });
    expect(link).toHaveAttribute('href', 'https://exemplo.invalid/outra');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    abrirJanela.mockRestore();
  });

  test('[AUT-312] o link do arquivo bloqueado sai da tela antes de a URL assinada vencer (5 min); "Abrir" pede uma URL nova', async () => {
    listar.mockResolvedValue([VIDEO_ENTREGA]);
    url.mockResolvedValueOnce('https://exemplo.invalid/assinada-1').mockResolvedValueOnce('https://exemplo.invalid/assinada-2');
    const abrirJanela = jest.spyOn(window, 'open').mockImplementation(() => null);
    render(<ListaProvas idsolicitacao={9} onFechar={jest.fn()} />);
    const botaoAbrir = await screen.findByRole('button', { name: 'Abrir Entrega · Vídeo' });
    const link = () => screen.queryByRole('link', { name: /toque para abrir Entrega · Vídeo/ });

    jest.useFakeTimers();
    try {
      fireEvent.click(botaoAbrir);
      await act(async () => undefined);
      expect(link()).toHaveAttribute('href', 'https://exemplo.invalid/assinada-1');
      // A URL assinada vale 5 min: o link sai antes disso.
      expect(LINK_ARQUIVO_VALE_MS).toBeLessThan(5 * 60 * 1000);
      await act(async () => {
        jest.advanceTimersByTime(LINK_ARQUIVO_VALE_MS - 1);
      });
      expect(link()).not.toBeNull();
      await act(async () => {
        jest.advanceTimersByTime(1);
      });
      expect(link()).toBeNull();
    } finally {
      jest.useRealTimers();
    }

    // "Abrir" continua na prova e pede outra URL ao servidor.
    fireEvent.click(screen.getByRole('button', { name: 'Abrir Entrega · Vídeo' }));
    await waitFor(() => expect(link()).toHaveAttribute('href', 'https://exemplo.invalid/assinada-2'));
    expect(url).toHaveBeenCalledTimes(2);
    abrirJanela.mockRestore();
  });
});
