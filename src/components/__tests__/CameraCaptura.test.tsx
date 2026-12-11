import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import CameraCaptura from '../CameraCaptura';

// No site por padrão; o teste do app liga mockNativo.app.
const mockNativo = { app: false };
jest.mock('../../lib/deepLink', () => ({ isNativeApp: () => mockNativo.app }));

/** Foto com a permissão negada no site: só a câmera (a foto não pede o microfone). */
const PERMISSAO = /^Permita o acesso à câmera para continuar\./;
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
  mockNativo.app = false;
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
    expect(screen.queryByText(/microfone/)).toBeNull();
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

  test('[AUT-272] cada falha da câmera tem o seu texto: sem câmera, câmera ocupada, permissão negada no site e no app, outros', async () => {
    /** Texto do aviso quando o getUserMedia falha com esse erro (o Voltar continua lá). */
    const falha = async (nome: string, tipo: 'foto' | 'video') => {
      getUserMedia.mockRejectedValue(new DOMException('falhou', nome));
      const { unmount } = render(<CameraCaptura tipo={tipo} codigo="4729" onCapturado={jest.fn()} onCancelar={jest.fn()} />);
      const texto = (await screen.findByRole('alert')).textContent ?? '';
      expect(screen.getByRole('button', { name: 'Voltar' })).toBeInTheDocument();
      unmount();
      return texto;
    };

    const fotoSemCamera = await falha('NotFoundError', 'foto');
    const fotoOcupada = await falha('NotReadableError', 'foto');
    const fotoOutroErro = await falha('OverconstrainedError', 'foto');
    expect(fotoSemCamera).toBe('Não encontramos uma câmera neste aparelho.');
    expect(fotoOcupada).toMatch(/^A câmera está em uso por outro app ou não respondeu\./);
    expect(fotoOutroErro).toBe('Não foi possível abrir a câmera. Volte e tente de novo.');
    expect(await falha('NotFoundError', 'video')).toBe('Não encontramos câmera ou microfone neste aparelho.');
    expect(await falha('NotReadableError', 'video')).toMatch(/^A câmera ou o microfone está em uso por outro app/);
    expect(await falha('NotAllowedError', 'video')).toMatch(/^Permita o acesso à câmera e ao microfone para continuar\./);

    // No app Android, a permissão negada de vez só volta pelas Configurações.
    mockNativo.app = true;
    const fotoNoApp = await falha('NotAllowedError', 'foto');
    expect(fotoNoApp).toBe(
      'O AlugApp não tem permissão para usar a câmera. Libere em Configurações > Apps > AlugApp > Permissões e tente de novo.'
    );
    expect(await falha('NotAllowedError', 'video')).toMatch(
      /usar a câmera e o microfone\. Libere em Configurações > Apps > AlugApp > Permissões/
    );

    // A foto não pede o microfone: nenhum texto da foto fala dele.
    for (const texto of [fotoSemCamera, fotoOcupada, fotoOutroErro, fotoNoApp]) expect(texto).not.toMatch(/microfone/);
  });
});
