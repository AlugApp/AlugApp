import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import ListaProvas from '../ListaProvas';
import { listarProvas, TEXTO_O_QUE_AS_PROVAS_PROVAM, urlProva } from '../../lib/evidencias';

// O Jest eleva o jest.mock para antes dos imports.
jest.mock('../../lib/evidencias', () => ({
  ...jest.requireActual('../../lib/evidencias'),
  listarProvas: jest.fn(),
  urlProva: jest.fn(),
}));

const listar = listarProvas as jest.Mock;
const url = urlProva as jest.Mock;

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
    const abrirJanela = jest.spyOn(window, 'open').mockImplementation(() => null);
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

    // Só a prova com arquivo tem "Abrir"; abre a URL assinada do servidor.
    const abrir = screen.getAllByRole('button', { name: /^Abrir/ });
    expect(abrir).toHaveLength(1);
    fireEvent.click(abrir[0]);
    await waitFor(() =>
      expect(abrirJanela).toHaveBeenCalledWith('https://exemplo.invalid/assinada', '_blank', 'noopener,noreferrer')
    );
    expect(url).toHaveBeenCalledWith('p1');

    // Acessível como o contrato: foco no fechar e Esc fecha.
    expect(screen.getByRole('button', { name: 'Fechar provas' })).toHaveFocus();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onFechar).toHaveBeenCalledTimes(1);
    abrirJanela.mockRestore();
  });
});
