import { escolherMimeVideo, extensaoDoMime, tipoBase } from '../gravacao';

// RF050 — Provas do aluguel (foto e vídeo com horário e integridade)
describe('Gravação das provas (RF050)', () => {
  test('[AUT-188] escolhe webm, depois mp4, senão nenhum', () => {
    expect(escolherMimeVideo(() => true)).toBe('video/webm;codecs=vp8,opus');
    expect(escolherMimeVideo((m) => m === 'video/webm')).toBe('video/webm');
    // Safari: só grava mp4.
    expect(escolherMimeVideo((m) => !m.startsWith('video/webm'))).toBe('video/mp4');
    expect(escolherMimeVideo(() => false)).toBeNull();
  });

  test('[AUT-189] tipo base e extensão', () => {
    expect(tipoBase('video/webm;codecs=vp8,opus')).toBe('video/webm');
    expect(tipoBase(' Video/MP4 ; codecs=avc1 ')).toBe('video/mp4');
    expect(extensaoDoMime('video/webm;codecs=vp8,opus')).toBe('webm');
    expect(extensaoDoMime('video/mp4')).toBe('mp4');
    expect(extensaoDoMime('image/jpeg')).toBe('jpg');
  });
});
