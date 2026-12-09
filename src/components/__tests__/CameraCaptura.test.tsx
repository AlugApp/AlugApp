import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import CameraCaptura from '../CameraCaptura';

const PERMISSAO = 'Permita o acesso à câmera e ao microfone para continuar.';
const SEM_GRAVACAO = 'Este navegador não grava vídeo. Use o app AlugApp ou o Google Chrome.';

const pararFaixa = jest.fn();
const getUserMedia = jest.fn();

/** MediaRecorder de mentira: guarda o último criado e entrega um pedaço ao parar. */
class GravadorFalso {
  static isTypeSupported = jest.fn((_m: string) => true);
  static ultimo: GravadorFalso | null = null;
  state = 'inactive';
  mimeType: string;
  opcoes: any;
  ondataavailable: ((e: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  start = jest.fn(() => { this.state = 'recording'; });
  stop = jest.fn(() => {
    this.state = 'inactive';
    this.ondataavailable?.({ data: new Blob(['video'], { type: this.mimeType }) });
    this.onstop?.();
  });
  constructor(_stream: unknown, opcoes: any) {
    this.opcoes = opcoes;
    this.mimeType = opcoes?.mimeType ?? '';
    GravadorFalso.ultimo = this;
  }
}

/** Deixa as promessas pendentes (getUserMedia) terminarem dentro do act. */
const esperarCamera = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });

beforeAll(() => {
  Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia }, configurable: true });
  Object.defineProperty(HTMLMediaElement.prototype, 'play', { value: () => Promise.resolve(), configurable: true });
});

beforeEach(() => {
  jest.clearAllMocks();
  GravadorFalso.isTypeSupported.mockImplementation(() => true);
  GravadorFalso.ultimo = null;
  (global as any).MediaRecorder = GravadorFalso;
  getUserMedia.mockResolvedValue({ getTracks: () => [{ stop: pararFaixa }] });
});

afterEach(() => {
  jest.useRealTimers();
  delete (global as any).MediaRecorder;
});

// RF050 — Provas do aluguel (foto e vídeo com horário e integridade)
describe('Câmera das provas (RF050)', () => {
  test('[AUT-194] permissão negada mostra a mensagem e não captura', async () => {
    getUserMedia.mockRejectedValue(new DOMException('Permission denied', 'NotAllowedError'));
    const onCapturado = jest.fn();
    const { container } = render(<CameraCaptura tipo="foto" onCapturado={onCapturado} onCancelar={jest.fn()} />);

    expect(await screen.findByText(PERMISSAO)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Tirar foto' })).toBeNull();
    expect(onCapturado).not.toHaveBeenCalled();
    // Só câmera ao vivo: não existe seletor de arquivo nem galeria.
    expect(container.querySelector('input[type="file"]')).toBeNull();
    // A foto não pede o microfone; o vídeo pede.
    expect(getUserMedia).toHaveBeenCalledWith(expect.objectContaining({ audio: false }));
  });

  test('[AUT-195] vídeo mostra o código e para sozinho em 60 s', async () => {
    jest.useFakeTimers();
    const onCapturado = jest.fn();
    const { unmount } = render(
      <CameraCaptura tipo="video" codigo="4729" onCapturado={onCapturado} onCancelar={jest.fn()} />
    );
    await esperarCamera();

    expect(screen.getByText('Diga em voz alta: 4 7 2 9')).toBeInTheDocument();
    expect(getUserMedia).toHaveBeenCalledWith(expect.objectContaining({ audio: true }));

    fireEvent.click(screen.getByRole('button', { name: 'Gravar' }));
    const gravador = GravadorFalso.ultimo!;
    expect(gravador.opcoes).toEqual({ mimeType: 'video/webm;codecs=vp8,opus', videoBitsPerSecond: 1_000_000 });
    expect(gravador.start).toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Parar' })).toBeInTheDocument();

    act(() => { jest.advanceTimersByTime(59_000); });
    expect(gravador.stop).not.toHaveBeenCalled();
    act(() => { jest.advanceTimersByTime(1_000); });
    expect(gravador.stop).toHaveBeenCalledTimes(1);
    expect(onCapturado).toHaveBeenCalledWith(expect.any(Blob), 'video/webm;codecs=vp8,opus');

    // A câmera e o microfone são liberados.
    unmount();
    expect(pararFaixa).toHaveBeenCalled();
  });

  test('[AUT-196] navegador sem gravação de vídeo', async () => {
    GravadorFalso.isTypeSupported.mockImplementation(() => false);
    const { unmount } = render(<CameraCaptura tipo="video" codigo="4729" onCapturado={jest.fn()} onCancelar={jest.fn()} />);
    expect(await screen.findByText(SEM_GRAVACAO)).toBeInTheDocument();
    expect(getUserMedia).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Gravar' })).toBeNull();
    unmount();

    // Sem MediaRecorder nenhum (navegadores antigos).
    delete (global as any).MediaRecorder;
    render(<CameraCaptura tipo="video" codigo="4729" onCapturado={jest.fn()} onCancelar={jest.fn()} />);
    expect(await screen.findByText(SEM_GRAVACAO)).toBeInTheDocument();
    expect(getUserMedia).not.toHaveBeenCalled();
  });
});
