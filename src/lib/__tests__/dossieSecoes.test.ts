// Módulo puro da Edge Function dossie-gerar (sem imports do Deno): o conteúdo
// do PDF do dossiê da reclamação.
import {
  DadosDossie,
  formatarCentavos,
  formatarDataHoraBrasilia,
  montarSecoesDossie,
  paraTextoPdf,
  quebrarEmLinhas,
  TEXTO_O_QUE_AS_PROVAS_PROVAM,
} from '../../../supabase/functions/_shared/dossie_secoes';

const HASH_CONTRATO = 'c'.repeat(64);
const SHA_FOTO = '0123456789abcdef'.repeat(4);
const SHA_VIDEO = 'fedcba9876543210'.repeat(4);
const GERADO_EM = '2027-01-20T15:30:00Z';

function dados(extra: Partial<DadosDossie> = {}): DadosDossie {
  return {
    idreclamacao: 5,
    idsolicitacao: 123,
    item: 'Furadeira',
    gerado_para: { papel: 'locatario', id: 7 },
    partes: {
      anexo_identificacao:
        `Anexo de identificação do contrato ${HASH_CONTRATO}\n\n` +
        'LOCADOR: Ana Teste, id AlugApp 12, CPF ***.456.789-**\n' +
        'LOCATÁRIO: Bruno Teste, id AlugApp 7, CPF ***.111.222-**\n\n' +
        'Gerado pelo AlugApp depois da confirmação do pagamento.',
      anexo_hash_sha256: 'a'.repeat(64),
      anexo_gerado_em: '2027-01-02T13:00:00Z',
    },
    contrato: {
      texto: 'CONTRATO DE LOCAÇÃO DE BEM MÓVEL\n\n1. Partes',
      hash: HASH_CONTRATO,
      versao: 'v3',
      versao_numero: 3,
      aceites: {
        locatario_em: '2027-01-01T12:00:00Z',
        locatario_ip_registrado: true,
        locador_em: '2027-01-01T18:00:00Z',
        locador_ip_registrado: false,
      },
    },
    linha_do_tempo: [
      { quando: '2027-01-12T13:00:00Z', evento: 'reclamacao_aberta', papel: 'locatario', idreclamacao: 5 },
      { quando: '2027-01-01T12:00:00Z', evento: 'pedido', papel: 'locatario' },
      { quando: '2027-01-15T13:00:00Z', evento: 'reclamacao_encerrada', papel: null, idreclamacao: 5 },
    ],
    provas: [
      {
        momento: 'entrega',
        tipo: 'foto',
        autor: 'locador',
        autor_id: 12,
        sha256: SHA_FOTO,
        desafio_emitido_em: '2027-01-10T13:00:00Z',
        registrado_em: '2027-01-10T13:01:00Z',
        tsa_em: '2027-01-10T13:01:05Z',
        arquivo_apagado_em: null,
      },
      {
        momento: 'reclamacao',
        tipo: 'video',
        autor: 'locatario',
        autor_id: 7,
        sha256: SHA_VIDEO,
        desafio_emitido_em: '2027-01-12T12:50:00Z',
        registrado_em: '2027-01-12T12:52:00Z',
        tsa_em: null,
        arquivo_apagado_em: '2028-01-16T06:00:00Z',
        idreclamacao: 5,
      },
    ],
    mensagens: [{ quando: '2027-01-12T14:00:00Z', autor: 'locador', autor_id: 12, texto: 'Entreguei sim 👍🏽' }],
    mensagens_ate: '2027-01-15T13:00:00Z',
    propostas: [
      {
        idreclamacao: 5,
        rodada: 1,
        autor: 'locatario',
        valor_centavos: 150000,
        mensagem: 'Quero o valor de volta',
        criada_em: '2027-01-12T13:00:00Z',
        prazo_em: '2027-01-15T13:00:00Z',
        resposta: 'recusada',
        respondida_em: '2027-01-15T13:00:00Z',
      },
    ],
    reclamacoes: [
      {
        idreclamacao: 5,
        aberta_por: 'locatario',
        motivos: ['nao_entregue'],
        descricao: 'O item não chegou.',
        teto_centavos: 150000,
        status: 'sem_acordo',
        valor_acordado_centavos: null,
        aberta_em: '2027-01-12T13:00:00Z',
        encerrada_em: '2027-01-15T13:00:00Z',
      },
    ],
    ...extra,
  };
}

describe('Dossiê da reclamação (Edge Function dossie-gerar)', () => {
  test('[AUT-225] dossiê tem as 8 seções na ordem e repete o texto do que as provas provam', () => {
    const secoes = montarSecoesDossie(dados(), GERADO_EM);

    expect(secoes.map((s) => s.titulo)).toEqual([
      'Identificação das partes',
      'Contrato',
      'Linha do tempo',
      'Provas registradas',
      'O que as provas provam',
      'Propostas e respostas',
      'Mensagens do Chat',
      'Sobre este documento',
    ]);
    expect(secoes[4].linhas.join('\n')).toContain(TEXTO_O_QUE_AS_PROVAS_PROVAM);

    // Partes: anexo mascarado, como gravado no contrato.
    expect(secoes[0].linhas).toContain('LOCATÁRIO: Bruno Teste, id AlugApp 7, CPF ***.111.222-**');
    expect(secoes[0].linhas).toContain(`Impressão digital do anexo (SHA-256): ${'a'.repeat(64)}`);

    // Contrato: hash, aceites (sem IP) e o texto inteiro.
    expect(secoes[1].linhas).toEqual(
      expect.arrayContaining([
        `Impressão digital do texto (SHA-256): ${HASH_CONTRATO}`,
        'Aceite do locatário: 01/01/2027 09:00:00, com o endereço IP registrado pelo AlugApp.',
        'Aceite do locador: 01/01/2027 15:00:00.',
        'CONTRATO DE LOCAÇÃO DE BEM MÓVEL',
        '1. Partes',
      ]),
    );

    // Linha do tempo em ordem, no horário de Brasília.
    expect(secoes[2].linhas).toEqual([
      '01/01/2027 09:00:00 — Locatário pediu o aluguel e aceitou o contrato.',
      '12/01/2027 10:00:00 — Locatário abriu a reclamação nº 5 (Não foi entregue).',
      '15/01/2027 10:00:00 — A reclamação nº 5 foi encerrada: Sem acordo.',
    ]);

    // Propostas e respostas da reclamação.
    expect(secoes[5].linhas).toEqual(
      expect.arrayContaining([
        'Reclamação nº 5, aberta pelo locatário em 12/01/2027 10:00:00.',
        'Motivos: Não foi entregue.',
        'Teto do valor pelo contrato: R$ 1.500,00.',
        'Situação: Sem acordo (encerrada em 15/01/2027 10:00:00).',
        'Rodada 1 — proposta do locatário em 12/01/2027 10:00:00: R$ 1.500,00.',
        'Mensagem: "Quero o valor de volta"',
        'Resposta: recusada em 15/01/2027 10:00:00.',
      ]),
    );

    // Sobre: quem pediu, quando, e que o AlugApp não decide a disputa.
    const sobre = secoes[7].linhas.join('\n');
    expect(sobre).toContain('Gerado em 20/01/2027 12:30:00 (horário de Brasília), a pedido da conta do locatário (id AlugApp 7).');
    expect(sobre).toContain('O AlugApp não é parte do contrato de aluguel e não decide a disputa entre as partes.');
    expect(sobre).toContain('Os arquivos de foto e vídeo não fazem parte deste documento.');
  });

  test('[AUT-226] provas aparecem com momento, impressão digital completa, horário do servidor e carimbo', () => {
    const provas = montarSecoesDossie(dados(), GERADO_EM)[3].linhas;

    expect(provas).toEqual(
      expect.arrayContaining([
        'Entrega · Foto',
        'Enviada pela conta do locador (id AlugApp 12).',
        `Impressão digital (SHA-256): ${SHA_FOTO}`,
        'Envio iniciado em 10/01/2027 10:00:00; registro no servidor em 10/01/2027 10:01:00.',
        'Carimbo de tempo: recebido em 10/01/2027 10:01:05.',
        'Arquivo guardado: baixe pelo app, em Provas do aluguel.',
        'Reclamação nº 5 · Vídeo',
        'Enviada pela conta do locatário (id AlugApp 7).',
        `Impressão digital (SHA-256): ${SHA_VIDEO}`,
        'Código falado emitido em 12/01/2027 09:50:00; registro no servidor em 12/01/2027 09:52:00.',
        'Carimbo de tempo: pendente',
        'Arquivo apagado em 16/01/2028 (prazo de guarda).',
      ]),
    );

    const semProvas = montarSecoesDossie(dados({ provas: [] }), GERADO_EM)[3].linhas;
    expect(semProvas).toEqual(['Nenhuma prova registrada neste aluguel.']);
  });

  test('[AUT-227] texto passa por normalização para a fonte do PDF', () => {
    // Acentos do português ficam; emoji e outros alfabetos viram '?', um por caractere.
    expect(paraTextoPdf('Olá, ação, não, você, é, à, ç, ü, Á, Ê, Õ, nº, ª')).toBe(
      'Olá, ação, não, você, é, à, ç, ü, Á, Ê, Õ, nº, ª',
    );
    expect(paraTextoPdf('Entreguei 👍🏽 ❤️ 中')).toBe('Entreguei ? ? ?');
    expect(paraTextoPdf('ão')).toBe('ão');
    expect(paraTextoPdf('linha 1\r\nlinha 2\tfim\u0007')).toBe('linha 1\nlinha 2 fim');
    expect(paraTextoPdf('“aspas” — travessão… R$ 10 €')).toBe('“aspas” — travessão… R$ 10 €');
    expect(paraTextoPdf(null)).toBe('');

    // Tudo o que vai para o PDF já sai normalizado.
    const mensagens = montarSecoesDossie(dados(), GERADO_EM)[6].linhas;
    expect(mensagens).toContain('12/01/2027 11:00:00 — Locador (id AlugApp 12): Entreguei sim ?');
    const winAnsi = /^[\x20-\x7e\xa0-\xff€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ\n]*$/;
    for (const secao of montarSecoesDossie(dados(), GERADO_EM)) {
      expect(secao.titulo).toMatch(winAnsi);
      for (const linha of secao.linhas) expect(linha).toMatch(winAnsi);
    }

    // Quebra de linha pela largura medida; palavra maior que a largura é cortada.
    const medir = (s: string) => s.length;
    expect(quebrarEmLinhas('um dois três', 7, medir)).toEqual(['um dois', 'três']);
    expect(quebrarEmLinhas('abcdefghij', 4, medir)).toEqual(['abcd', 'efgh', 'ij']);
    expect(quebrarEmLinhas('ok abcdefghij fim', 4, medir)).toEqual(['ok', 'abcd', 'efgh', 'ij', 'fim']);
    expect(quebrarEmLinhas('a\n\nb   c', 10, medir)).toEqual(['a', '', 'b c']);

    expect(formatarCentavos(150000)).toBe('R$ 1.500,00');
    expect(formatarCentavos(5)).toBe('R$ 0,05');
    expect(formatarDataHoraBrasilia('2027-01-01T03:00:00Z')).toBe('01/01/2027 00:00:00');
  });
});
