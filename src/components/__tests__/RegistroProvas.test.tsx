import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import RegistroProvas from '../RegistroProvas';
import { enviarProva, iniciarProva, listarProvas } from '../../lib/evidencias';

// O Jest eleva o jest.mock para antes dos imports.
jest.mock('../../lib/evidencias', () => ({
  ...jest.requireActual('../../lib/evidencias'),
  listarProvas: jest.fn(),
  enviarProva: jest.fn(),
  iniciarProva: jest.fn(),
}));

// A câmera de verdade tem o próprio teste: aqui ela só devolve um arquivo.
jest.mock('../CameraCaptura', () => ({
  __esModule: true,
  default: ({ tipo, codigo, onCapturado, onCancelar }: any) => (
    <div role="dialog" aria-label="Câmera">
      {codigo && <p>{`código ${codigo}`}</p>}
      <button
        type="button"
        onClick={() =>
          onCapturado(new Blob([tipo]), tipo === 'foto' ? 'image/jpeg' : 'video/webm;codecs=vp8,opus')
        }
      >
        {`Capturar ${tipo}`}
      </button>
      <button type="button" onClick={onCancelar}>Cancelar câmera</button>
    </div>
  ),
}));

const listar = listarProvas as jest.Mock;
const enviar = enviarProva as jest.Mock;
const iniciar = iniciarProva as jest.Mock;
const SHA = 'cd'.repeat(32);
const sucesso = (id: string) => ({ ok: true, prova: { id, sha256: SHA, carimbo: false, registrado_em: '2026-12-08T10:01:00Z' } });

beforeEach(() => {
  jest.clearAllMocks();
  (global as any).MediaRecorder = { isTypeSupported: () => true };
  listar.mockResolvedValue([]);
  iniciar.mockResolvedValue({ ok: true, id: 'v1', codigo: '4729' });
});

afterEach(() => {
  delete (global as any).MediaRecorder;
});

function abrir(onConcluido = jest.fn()) {
  render(
    <RegistroProvas
      idsolicitacao={9}
      momento="entrega"
      autor={2}
      exigeVideo
      onConcluido={onConcluido}
      onFechar={jest.fn()}
    />
  );
  return onConcluido;
}

// RF050 — Provas do aluguel (foto e vídeo com horário e integridade)
describe('Registro das provas de um momento do aluguel (RF050)', () => {
  test('[AUT-197] só chama onConcluido quando todas as provas do momento estão registradas', async () => {
    enviar.mockResolvedValueOnce(sucesso('f1')).mockResolvedValueOnce(sucesso('v1'));
    const onConcluido = abrir();

    expect(await screen.findByText('A hora e a impressão digital de cada arquivo ficam registradas no servidor.')).toBeInTheDocument();
    expect(listar).toHaveBeenCalledWith(9);

    // Foto primeiro: depois dela, ainda falta o vídeo.
    fireEvent.click(await screen.findByRole('button', { name: 'Tirar foto' }));
    fireEvent.click(screen.getByRole('button', { name: 'Capturar foto' }));
    await waitFor(() => expect(enviar).toHaveBeenCalledTimes(1));
    expect(enviar).toHaveBeenCalledWith(
      expect.objectContaining({ idsolicitacao: 9, momento: 'entrega', tipo: 'foto', mime: 'image/jpeg' })
    );
    expect(enviar.mock.calls[0][0].idExistente).toBeUndefined();
    expect(await screen.findByRole('button', { name: 'Gravar vídeo' })).toBeInTheDocument();
    expect(onConcluido).not.toHaveBeenCalled();

    // Vídeo: o código vem do servidor antes de a câmera abrir.
    fireEvent.click(screen.getByRole('button', { name: 'Gravar vídeo' }));
    expect(await screen.findByText('código 4729')).toBeInTheDocument();
    expect(iniciar).toHaveBeenCalledWith({ idsolicitacao: 9, momento: 'entrega', tipo: 'video', extensao: 'webm' });
    fireEvent.click(screen.getByRole('button', { name: 'Capturar video' }));

    await waitFor(() => expect(onConcluido).toHaveBeenCalledTimes(1));
    expect(enviar).toHaveBeenLastCalledWith(expect.objectContaining({ tipo: 'video', idExistente: 'v1' }));
  });

  test('[AUT-197] envio que caiu: "Tentar de novo" reenvia a mesma prova; prazo vencido pede outra gravação', async () => {
    enviar
      .mockResolvedValueOnce({ ok: false, podeRepetir: true, id: 'f9', erro: 'Não foi possível enviar o arquivo. Confira a internet e tente de novo.' })
      .mockResolvedValueOnce({ ok: false, podeRepetir: false, erro: 'O tempo para enviar esta prova acabou. Grave de novo.' });
    const onConcluido = abrir();

    fireEvent.click(await screen.findByRole('button', { name: 'Tirar foto' }));
    fireEvent.click(screen.getByRole('button', { name: 'Capturar foto' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Não foi possível enviar o arquivo.');

    fireEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }));
    await waitFor(() => expect(enviar).toHaveBeenCalledTimes(2));
    expect(enviar.mock.calls[1][0]).toEqual(expect.objectContaining({ tipo: 'foto', idExistente: 'f9' }));
    expect(enviar.mock.calls[1][0].arquivo).toBe(enviar.mock.calls[0][0].arquivo);

    expect(await screen.findByRole('alert')).toHaveTextContent('O tempo para enviar esta prova acabou. Grave de novo.');
    expect(screen.queryByRole('button', { name: 'Tentar de novo' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Tirar outra foto' }));
    expect(screen.getByRole('button', { name: 'Capturar foto' })).toBeInTheDocument();
    expect(onConcluido).not.toHaveBeenCalled();
  });
});
