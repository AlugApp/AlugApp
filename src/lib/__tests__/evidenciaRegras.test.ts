// Módulo puro das Edge Functions das provas (sem imports do Deno): as mesmas regras
// que o servidor aplica ao registrar foto e vídeo.
import {
  LIMITES_PROVA,
  MENSAGEM_PRAZO_VENCIDO,
  deHex,
  dentroDaJanela,
  ehErroDeRegra,
  ehIdProva,
  gerarCodigoDesafio,
  mimeBase,
  montarPedidoTsa,
  paraBase64,
  paraHex,
  prazoVencido,
  respostaTsaConcedida,
  validarArquivoProva,
} from '../../../supabase/functions/_shared/evidencia_regras';

const bytes = (...valores: number[]) => new Uint8Array(valores);

describe('Regras das provas (Edge Functions)', () => {
  test('[AUT-183] valida tipo e tamanho da prova', () => {
    expect(LIMITES_PROVA).toEqual({ videoMaxBytes: 10485760, fotoMaxBytes: 5242880, janelaMs: 900000 });

    expect(validarArquivoProva('video', 'video/webm', 10485760)).toBeNull();
    expect(validarArquivoProva('video', 'video/webm', 10485761)).toBe('O vídeo passou de 10 MB.');
    expect(validarArquivoProva('foto', 'image/png', 100)).toBe('Formato de foto não aceito.');
    expect(validarArquivoProva('video', 'video/quicktime', 100)).toBe('Formato de vídeo não aceito.');
    expect(validarArquivoProva('foto', 'image/jpeg', 5242881)).toBe('A foto passou de 5 MB.');
    expect(validarArquivoProva('foto', 'image/jpeg', 5242880)).toBeNull();
    expect(validarArquivoProva('video', 'video/mp4', 100)).toBeNull();

    // Tipo base: parâmetros como codecs não mudam o formato.
    expect(validarArquivoProva('video', 'video/webm;codecs=vp8', 100)).toBeNull();
    expect(validarArquivoProva('video', 'Video/WebM; codecs="vp8, opus"', 100)).toBeNull();
    expect(mimeBase('video/webm;codecs=vp8,opus')).toBe('video/webm');

    // Foto não vale como vídeo e vice-versa.
    expect(validarArquivoProva('foto', 'video/webm', 100)).toBe('Formato de foto não aceito.');
    expect(validarArquivoProva('video', 'image/jpeg', 100)).toBe('Formato de vídeo não aceito.');
    expect(validarArquivoProva('foto', '', 100)).toBe('Formato de foto não aceito.');

    // Arquivo vazio não é prova.
    expect(validarArquivoProva('foto', 'image/jpeg', 0)).toBe('O arquivo da prova está vazio.');
    expect(validarArquivoProva('video', 'video/webm', Number.NaN)).toBe('O arquivo da prova está vazio.');
  });

  test('[AUT-184] janela de 15 minutos', () => {
    const emitido = '2026-12-08T10:00:00Z';
    expect(dentroDaJanela(emitido, new Date('2026-12-08T10:00:00Z'))).toBe(true);
    expect(dentroDaJanela(emitido, new Date('2026-12-08T10:15:00Z'))).toBe(true);
    expect(dentroDaJanela(emitido, new Date('2026-12-08T10:15:01Z'))).toBe(false);
    expect(dentroDaJanela(emitido, new Date('2026-12-08T09:59:59Z'))).toBe(false);
    // Formato do Postgres (timestamptz com fuso e microssegundos).
    expect(dentroDaJanela('2026-12-08 10:00:00.123456+00', new Date('2026-12-08T10:14:59Z'))).toBe(true);
    expect(dentroDaJanela('não é data', new Date('2026-12-08T10:00:00Z'))).toBe(false);
    expect(MENSAGEM_PRAZO_VENCIDO).toBe('O tempo para enviar esta prova acabou. Grave de novo.');

    // Pré-conferência da Edge Function: só "vencido" depois da janela (+ folga do relógio).
    expect(prazoVencido(emitido, new Date('2026-12-08T10:15:00Z'))).toBe(false);
    expect(prazoVencido(emitido, new Date('2026-12-08T10:15:01Z'))).toBe(true);
    expect(prazoVencido(emitido, new Date('2026-12-08T10:15:04Z'), 5000)).toBe(false);
    expect(prazoVencido(emitido, new Date('2026-12-08T10:15:06Z'), 5000)).toBe(true);
    expect(prazoVencido(emitido, new Date('2026-12-08T09:59:00Z'))).toBe(false);
    expect(prazoVencido('2026-12-08T10:00:00.123456+00:00', new Date('2026-12-08T10:20:00Z'))).toBe(true);
    expect(prazoVencido('não é data', new Date('2027-01-01T00:00:00Z'))).toBe(false);
  });

  test('[AUT-185] pedido RFC 3161 em DER para SHA-256', () => {
    const hash = new Uint8Array(32).fill(0xab);
    const pedido = montarPedidoTsa(hash);
    expect(pedido).toHaveLength(59);
    expect(paraHex(pedido.slice(0, 24))).toBe('30390201013031300d060960864801650304020105000420');
    expect(Array.from(pedido.slice(24, 56))).toEqual(Array.from(hash));
    expect(paraHex(pedido.slice(56))).toBe('0101ff');
    expect(() => montarPedidoTsa(new Uint8Array(20))).toThrow();
  });

  test('[AUT-186] reconhece resposta concedida', () => {
    expect(respostaTsaConcedida(bytes(0x30, 0x82, 0x01, 0x00, 0x30, 0x03, 0x02, 0x01, 0x00))).toBe(true);
    expect(respostaTsaConcedida(bytes(0x30, 0x82, 0x01, 0x00, 0x30, 0x03, 0x02, 0x01, 0x01))).toBe(true);
    expect(respostaTsaConcedida(bytes(0x30, 0x82, 0x01, 0x00, 0x30, 0x03, 0x02, 0x01, 0x02))).toBe(false);
    expect(respostaTsaConcedida(new Uint8Array(0))).toBe(false);
    // Status com texto (statusString) também é concedido.
    expect(
      respostaTsaConcedida(bytes(0x30, 0x81, 0x90, 0x30, 0x08, 0x02, 0x01, 0x00, 0x30, 0x03, 0x0c, 0x01, 0x4f)),
    ).toBe(true);
    // Lixo e resposta cortada.
    expect(respostaTsaConcedida(bytes(0x3c, 0x68, 0x74, 0x6d, 0x6c, 0x3e))).toBe(false);
    expect(respostaTsaConcedida(bytes(0x30, 0x82, 0x01, 0x00, 0x30, 0x03, 0x02, 0x01))).toBe(false);

    // Com o hash esperado, o carimbo só vale se for daquele hash.
    const hash = new Uint8Array(32).fill(0xab);
    const outro = new Uint8Array(32).fill(0xcd);
    const resposta = new Uint8Array(9 + 10 + 32 + 5);
    resposta.set([0x30, 0x82, 0x01, 0x00, 0x30, 0x03, 0x02, 0x01, 0x00]);
    resposta.set(hash, 19);
    expect(respostaTsaConcedida(resposta, hash)).toBe(true);
    expect(respostaTsaConcedida(resposta, outro)).toBe(false);
  });

  test('[AUT-187] código de desafio tem 4 dígitos', () => {
    expect(gerarCodigoDesafio(() => 0)).toBe('0000');
    expect(gerarCodigoDesafio(() => 0.99999)).toBe('9999');
    expect(gerarCodigoDesafio(() => 0.0472)).toBe('0472');
    expect(gerarCodigoDesafio(() => 1)).toBe('9999');
  });

  test('ajudantes das Edge Functions: hex, base64, id da prova e erro de regra do banco', () => {
    expect(paraHex(bytes(0x00, 0x0f, 0xff))).toBe('000fff');
    expect(Array.from(deHex('000fFF') as Uint8Array)).toEqual([0x00, 0x0f, 0xff]);
    const hash = new Uint8Array(32).fill(0xab);
    expect(Array.from(deHex(paraHex(hash)) as Uint8Array)).toEqual(Array.from(hash));
    expect(deHex('abc')).toBeNull();
    expect(deHex('zz')).toBeNull();

    const amostras = [bytes(), bytes(0x4d), bytes(0x4d, 0x61), bytes(0x4d, 0x61, 0x6e), bytes(0, 255, 128, 7, 9)];
    for (const amostra of amostras) {
      expect(paraBase64(amostra)).toBe(Buffer.from(amostra).toString('base64'));
    }
    const grande = new Uint8Array(70000);
    for (let i = 0; i < grande.length; i++) grande[i] = (i * 31) % 256;
    expect(paraBase64(grande)).toBe(Buffer.from(grande).toString('base64'));

    expect(ehIdProva('3f1c2a9e-8b7d-4c6e-9f00-1a2b3c4d5e6f')).toBe(true);
    expect(ehIdProva('3F1C2A9E-8B7D-4C6E-9F00-1A2B3C4D5E6F')).toBe(true);
    expect(ehIdProva('3f1c2a9e8b7d4c6e9f001a2b3c4d5e6f')).toBe(false);
    expect(ehIdProva("x' or 1=1")).toBe(false);
    expect(ehIdProva(42)).toBe(false);

    // Mensagens das regras (raise exception) chegam à pessoa; falhas do banco, não.
    for (const codigo of ['P0001', 'P0002', '22023', '22001', '23505', '23514', '42501', '55000']) {
      expect(ehErroDeRegra(codigo)).toBe(true);
    }
    for (const codigo of ['PGRST202', '42883', '08006', '57014', '40001', 'XX000', '', undefined, null]) {
      expect(ehErroDeRegra(codigo)).toBe(false);
    }
  });
});
