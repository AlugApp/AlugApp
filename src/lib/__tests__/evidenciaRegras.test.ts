// Módulo puro das Edge Functions das provas (sem imports do Deno): as mesmas regras
// que o servidor aplica ao registrar foto e vídeo.
import {
  LIMITES_PROVA,
  MENSAGEM_FORMATO_ARQUIVO,
  MENSAGEM_PRAZO_VENCIDO,
  assinaturaConfere,
  deHex,
  dentroDaJanela,
  ehErroDeRegra,
  ehIdProva,
  ehObjetoNaoEncontrado,
  ehRecusaDoRegistro,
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
    for (const codigo of ['P0001', 'P0002', '22023', '42501']) {
      expect(ehErroDeRegra(codigo)).toBe(true);
    }
    for (const codigo of ['22001', '22P02', '23505', '55000', 'PGRST202', '42883', '08006', '57014', '40001', 'XX000', '', undefined, null]) {
      expect(ehErroDeRegra(codigo)).toBe(false);
    }

    // Só a recusa do próprio registro (22023/P0002) apaga o arquivo enviado.
    expect(ehRecusaDoRegistro('22023')).toBe(true);
    expect(ehRecusaDoRegistro('P0002')).toBe(true);
    for (const codigo of ['42501', '23505', 'P0001', 'PGRST202', '08006', '', undefined, null]) {
      expect(ehRecusaDoRegistro(codigo)).toBe(false);
    }

    // Storage: 404 só para objeto não encontrado; o resto é falha interna.
    expect(ehObjetoNaoEncontrado({ status: 400, statusCode: '404', message: 'Object not found' })).toBe(true);
    expect(ehObjetoNaoEncontrado({ status: 404, statusCode: 'NoSuchKey', message: 'Object not found' })).toBe(true);
    expect(ehObjetoNaoEncontrado({ status: 400, statusCode: '400', error: 'not_found', message: 'x' })).toBe(true);
    expect(ehObjetoNaoEncontrado({ status: 404, statusCode: '404', message: 'HTTP 404 error' })).toBe(true);
    expect(ehObjetoNaoEncontrado({ status: 400, statusCode: '403', message: 'invalid signature' })).toBe(false);
    expect(ehObjetoNaoEncontrado({ status: 500, statusCode: '500', message: 'Object not found' })).toBe(false);
    expect(ehObjetoNaoEncontrado({ name: 'StorageUnknownError', message: 'fetch failed' })).toBe(false);
    expect(ehObjetoNaoEncontrado(null)).toBe(false);
  });

  test('confere a assinatura dos bytes com o formato declarado', () => {
    const jpeg = bytes(0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10);
    const webm = bytes(0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42);
    const mp4 = bytes(0x00, 0x00, 0x00, 0x20, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d);
    const png = bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);

    expect(assinaturaConfere('image/jpeg', jpeg)).toBe(true);
    expect(assinaturaConfere('video/webm', webm)).toBe(true);
    expect(assinaturaConfere('video/webm;codecs=vp8,opus', webm)).toBe(true);
    expect(assinaturaConfere('video/mp4', mp4)).toBe(true);

    // Content-Type declarado não basta: os bytes precisam ser do formato.
    expect(assinaturaConfere('image/jpeg', png)).toBe(false);
    expect(assinaturaConfere('image/jpeg', webm)).toBe(false);
    expect(assinaturaConfere('video/webm', mp4)).toBe(false);
    expect(assinaturaConfere('video/mp4', webm)).toBe(false);
    expect(assinaturaConfere('image/png', png)).toBe(false);
    expect(assinaturaConfere('image/jpeg', bytes(0xff, 0xd8))).toBe(false);
    expect(assinaturaConfere('video/mp4', bytes(0, 0, 0, 0x20, 0x66, 0x74, 0x79))).toBe(false);
    expect(assinaturaConfere('video/webm', new Uint8Array(0))).toBe(false);
    expect(MENSAGEM_FORMATO_ARQUIVO).toBe('Formato de arquivo não aceito.');
  });
});
