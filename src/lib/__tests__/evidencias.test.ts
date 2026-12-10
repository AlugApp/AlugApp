import { supabase } from '../supabaseClient';
import { enviarProva, iniciarProva, ProvaRegistrada, provasPendentes } from '../evidencias';

// O Jest eleva o jest.mock para antes dos imports.
jest.mock('../supabaseClient', () => ({
  supabase: {
    functions: { invoke: jest.fn() },
    storage: { from: jest.fn() },
  },
}));

const invoke = supabase.functions.invoke as jest.Mock;
const storageFrom = supabase.storage.from as jest.Mock;
const upload = jest.fn();

const SHA = 'ab'.repeat(32);
const REGISTRADO = { sha256: SHA, registrado_em: '2026-12-08T10:01:00Z', carimbo: true };

/** Resposta de erro de uma Edge Function como o supabase-js entrega (FunctionsHttpError). */
function erroDaFuncao(status: number, error: string) {
  return {
    data: null,
    error: { message: 'Edge Function returned a non-2xx status code', context: { status, json: async () => ({ error }) } },
  };
}

/** Responde evidencia-iniciar com o id e o caminho dados; evidencia-registrar com a resposta da fila. */
function mockFuncoes(id: string, caminho: string, registros: Array<{ data: any; error: any }>) {
  invoke.mockImplementation((nome: string) => {
    if (nome === 'evidencia-iniciar') {
      return Promise.resolve({ data: { id, codigo: '4729', path: caminho, token: `tk-${id}` }, error: null });
    }
    return Promise.resolve(registros.shift() ?? { data: REGISTRADO, error: null });
  });
}

function prova(p: Partial<ProvaRegistrada>): ProvaRegistrada {
  return {
    id: Math.random().toString(36).slice(2),
    momento: 'entrega',
    tipo: 'foto',
    autor: 2,
    sha256: SHA,
    registrado_em: '2026-12-08T10:01:00Z',
    tsa_em: null,
    arquivo_apagado_em: null,
    ...p,
  };
}

// RF050 — Provas do aluguel (foto e vídeo com horário e integridade)
describe('Envio das provas (RF050)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    storageFrom.mockReturnValue({ uploadToSignedUrl: upload });
    upload.mockResolvedValue({ data: { path: 'ok' }, error: null });
  });

  test('[AUT-190] enviarProva inicia, envia ao bucket evidencias com o tipo base e registra', async () => {
    mockFuncoes('e1', '9/e1.webm', []);
    const arquivo = new Blob(['video'], { type: 'video/webm;codecs=vp8,opus' });

    const r = await enviarProva({
      idsolicitacao: 9, momento: 'entrega', tipo: 'video', arquivo, mime: 'video/webm;codecs=vp8,opus',
    });

    expect(r).toEqual({ ok: true, prova: { id: 'e1', sha256: SHA, carimbo: true, registrado_em: '2026-12-08T10:01:00Z' } });
    expect(invoke).toHaveBeenNthCalledWith(1, 'evidencia-iniciar', {
      body: { idsolicitacao: 9, momento: 'entrega', tipo: 'video', extensao: 'webm' },
    });
    expect(storageFrom).toHaveBeenCalledWith('evidencias');
    // O upload usa o tipo base, sem ";codecs=": no Blob enviado (o storage-js usa o tipo do Blob) e no contentType.
    expect(upload).toHaveBeenCalledWith('9/e1.webm', 'tk-e1', expect.any(Blob), { contentType: 'video/webm' });
    const enviado: Blob = upload.mock.calls[0][2];
    expect(enviado.type).toBe('video/webm');
    expect(enviado.size).toBe(arquivo.size);
    expect(invoke).toHaveBeenNthCalledWith(2, 'evidencia-registrar', { body: { id: 'e1' } });
    // Ordem: iniciar, enviar o arquivo, registrar.
    expect(upload.mock.invocationCallOrder[0]).toBeGreaterThan(invoke.mock.invocationCallOrder[0]);
    expect(upload.mock.invocationCallOrder[0]).toBeLessThan(invoke.mock.invocationCallOrder[1]);
  });

  test('[AUT-191] envio que falhou pode ser repetido com o mesmo id', async () => {
    mockFuncoes('e2', '9/e2.jpg', []);
    const arquivo = new Blob(['foto'], { type: 'image/jpeg' });
    upload.mockResolvedValueOnce({ data: null, error: { message: 'Failed to fetch' } });

    const primeira = await enviarProva({ idsolicitacao: 9, momento: 'recebimento', tipo: 'foto', arquivo, mime: 'image/jpeg' });
    expect(primeira).toEqual(expect.objectContaining({ ok: false, podeRepetir: true, id: 'e2' }));
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenCalledWith('evidencia-iniciar', {
      body: { idsolicitacao: 9, momento: 'recebimento', tipo: 'foto', extensao: 'jpg' },
    });

    const segunda = await enviarProva({
      idsolicitacao: 9, momento: 'recebimento', tipo: 'foto', arquivo, mime: 'image/jpeg', idExistente: 'e2',
    });
    expect(segunda).toEqual(expect.objectContaining({ ok: true }));
    // Não inicia uma prova nova: o mesmo caminho e o mesmo token.
    expect(invoke.mock.calls.filter(([nome]) => nome === 'evidencia-iniciar')).toHaveLength(1);
    expect(upload).toHaveBeenLastCalledWith('9/e2.jpg', 'tk-e2', expect.any(Blob), { contentType: 'image/jpeg' });
    expect(invoke).toHaveBeenLastCalledWith('evidencia-registrar', { body: { id: 'e2' } });
  });

  test('[AUT-191] registro que caiu depois do envio: repetir só registra, sem enviar o arquivo de novo', async () => {
    mockFuncoes('e3', '9/e3.jpg', [{ data: null, error: { message: 'Failed to send a request to the Edge Function' } }]);
    const arquivo = new Blob(['foto'], { type: 'image/jpeg' });

    const primeira = await enviarProva({ idsolicitacao: 9, momento: 'devolucao', tipo: 'foto', arquivo, mime: 'image/jpeg' });
    expect(primeira).toEqual(expect.objectContaining({ ok: false, podeRepetir: true, id: 'e3' }));

    const segunda = await enviarProva({
      idsolicitacao: 9, momento: 'devolucao', tipo: 'foto', arquivo, mime: 'image/jpeg', idExistente: 'e3',
    });
    expect(segunda).toEqual(expect.objectContaining({ ok: true }));
    expect(upload).toHaveBeenCalledTimes(1);
    expect(invoke.mock.calls.filter(([nome]) => nome === 'evidencia-registrar')).toHaveLength(2);
  });

  test('[AUT-191] vídeo: o código vem antes da gravação e o envio usa a prova já iniciada', async () => {
    mockFuncoes('e4', '9/e4.mp4', []);

    const iniciada = await iniciarProva({ idsolicitacao: 9, momento: 'entrega', tipo: 'video', extensao: 'mp4' });
    expect(iniciada).toEqual({ ok: true, id: 'e4', codigo: '4729' });

    const arquivo = new Blob(['video'], { type: 'video/mp4' });
    const r = await enviarProva({
      idsolicitacao: 9, momento: 'entrega', tipo: 'video', arquivo, mime: 'video/mp4', idExistente: 'e4',
    });
    expect(r).toEqual(expect.objectContaining({ ok: true }));
    expect(invoke.mock.calls.filter(([nome]) => nome === 'evidencia-iniciar')).toHaveLength(1);
    expect(upload).toHaveBeenCalledWith('9/e4.mp4', 'tk-e4', expect.any(Blob), { contentType: 'video/mp4' });
  });

  test('[AUT-191] arquivo que já chegou ao bucket (resposta perdida): segue para o registro', async () => {
    mockFuncoes('e7', '9/e7.jpg', []);
    upload.mockResolvedValueOnce({ data: null, error: { message: 'The resource already exists', statusCode: '409' } });
    const arquivo = new Blob(['foto'], { type: 'image/jpeg' });

    const r = await enviarProva({ idsolicitacao: 9, momento: 'entrega', tipo: 'foto', arquivo, mime: 'image/jpeg' });
    expect(r).toEqual(expect.objectContaining({ ok: true }));
    expect(invoke).toHaveBeenLastCalledWith('evidencia-registrar', { body: { id: 'e7' } });
  });

  test('[AUT-192] prazo de 15 minutos vencido pede gravação nova', async () => {
    mockFuncoes('e5', '9/e5.webm', [erroDaFuncao(422, 'O tempo para enviar esta prova acabou. Grave de novo.')]);
    const arquivo = new Blob(['video'], { type: 'video/webm' });

    const r = await enviarProva({ idsolicitacao: 9, momento: 'entrega', tipo: 'video', arquivo, mime: 'video/webm' });
    expect(r).toEqual({
      ok: false,
      podeRepetir: false,
      erro: 'O tempo para enviar esta prova acabou. Grave de novo.',
    });

    // Arquivo recusado pelo servidor (tipo ou tamanho): também é preciso gravar de novo.
    mockFuncoes('e6', '9/e6.webm', [erroDaFuncao(422, 'O vídeo passou de 10 MB.')]);
    const grande = await enviarProva({ idsolicitacao: 9, momento: 'entrega', tipo: 'video', arquivo, mime: 'video/webm' });
    expect(grande).toEqual({ ok: false, podeRepetir: false, erro: 'O vídeo passou de 10 MB.' });
  });

  test('[AUT-193] provasPendentes', () => {
    const lista = [
      prova({ momento: 'entrega', tipo: 'foto', autor: 2 }),
      prova({ momento: 'entrega', tipo: 'video', autor: 5 }),
      prova({ momento: 'livre', tipo: 'video', autor: 2 }),
    ];
    expect(provasPendentes(lista, 'entrega', 2, true)).toEqual(['video']);
    expect(provasPendentes(lista, 'entrega', 2, false)).toEqual([]);
    expect(provasPendentes([], 'recebimento', 5, true)).toEqual(['foto', 'video']);
    // Foto de outro autor não conta.
    expect(provasPendentes([prova({ momento: 'entrega', tipo: 'foto', autor: 5 })], 'entrega', 2, false)).toEqual(['foto']);
    // Prova extra: nada é obrigatório.
    expect(provasPendentes([], 'livre', 2, true)).toEqual([]);
  });

  test('[AUT-245] provasPendentes na reclamação exige prova nova e ignora a já usada por outra reclamação', () => {
    expect(provasPendentes([], 'reclamacao', 2, true)).toEqual(['foto', 'video']);
    const usada = prova({ momento: 'reclamacao', tipo: 'foto', autor: 2, idreclamacao: 7 });
    expect(provasPendentes([usada], 'reclamacao', 2, false)).toEqual(['foto']);
    const livre = prova({ momento: 'reclamacao', tipo: 'foto', autor: 2, idreclamacao: null });
    expect(provasPendentes([usada, livre], 'reclamacao', 2, false)).toEqual([]);
    // Sem o campo (lista antiga) conta como livre.
    expect(provasPendentes([prova({ momento: 'devolucao_reclamacao', tipo: 'foto', autor: 2 })], 'devolucao_reclamacao', 2, false)).toEqual([]);
    expect(
      provasPendentes([prova({ momento: 'devolucao_reclamacao', tipo: 'foto', autor: 2, idreclamacao: 3 })], 'devolucao_reclamacao', 2, false),
    ).toEqual(['foto']);
    // Nos momentos do aluguel, a ligação com reclamação não muda nada.
    expect(provasPendentes([prova({ momento: 'entrega', tipo: 'foto', autor: 2, idreclamacao: 3 })], 'entrega', 2, false)).toEqual([]);
  });
});
