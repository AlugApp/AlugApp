import { PDFDocument, type PDFFont, type PDFPage, rgb, StandardFonts } from "https://esm.sh/pdf-lib@1.17.1";
import { corsHeaders, createServiceClient, jsonResponse } from "../_shared/mp.ts";
import { usuarioDaRequisicao } from "../_shared/auth.ts";
import {
  type DadosDossie,
  formatarDataHoraBrasilia,
  montarSecoesDossie,
  paraTextoPdf,
  quebrarEmLinhas,
  type SecaoDossie,
} from "../_shared/dossie_secoes.ts";

// Dossiê em PDF de uma reclamação sem acordo ou com acordo não cumprido (RF053).
// Body: { idreclamacao } com Authorization: Bearer <jwt> de uma das partes.
// O banco (dados_dossie_server) confere a parte e a situação da reclamação e
// devolve os dados; aqui sai o PDF, o SHA-256 dele fica registrado em
// dossie_gerado (registrar_dossie_server) e só então o PDF é entregue:
// 200 application/pdf, attachment "dossie-reclamacao-<id>.pdf".
// Recusas do banco: 403 (não é parte), 404 (reclamação não existe),
// 409 (reclamação ainda não terminou sem acordo), 429 (dossiês demais na hora).

const A4: [number, number] = [595.28, 841.89];
const MARGEM_X = 50;
const MARGEM_TOPO = 56;
const MARGEM_BASE = 56;
const RODAPE_Y = 28;
const CORPO = 9.5;
const ENTRELINHA = 12.5;
const TITULO_SECAO = 12;
const CINZA = rgb(0.35, 0.35, 0.35);
const PRETO = rgb(0, 0, 0);

function respostaDoErroDoBanco(error: { code?: string; message?: string }, etapa: string): Response {
  const codigo = error.code ?? "";
  const mensagem = error.message ?? "Não foi possível gerar o dossiê.";
  if (codigo === "42501") return jsonResponse({ error: mensagem }, 403);
  if (codigo === "P0002") return jsonResponse({ error: mensagem }, 404);
  if (codigo === "54000") return jsonResponse({ error: mensagem }, 429);
  if (/^(P0|22|23)[0-9A-Z]{3}$/.test(codigo) || codigo === "55000") {
    return jsonResponse({ error: mensagem }, 409);
  }
  console.error(`dossie-gerar: ${etapa} falhou`, codigo);
  return jsonResponse({ error: "Erro interno ao gerar o dossiê" }, 500);
}

function ehDadosDossie(v: unknown): v is DadosDossie {
  if (!v || typeof v !== "object") return false;
  const d = v as Record<string, unknown>;
  return typeof d.idreclamacao === "number" &&
    typeof d.idsolicitacao === "number" &&
    Array.isArray(d.linha_do_tempo) &&
    Array.isArray(d.provas) &&
    Array.isArray(d.mensagens) &&
    Array.isArray(d.propostas) &&
    Array.isArray(d.reclamacoes);
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Escreve o PDF: cabeçalho, as seções na ordem e o rodapé com a numeração das páginas. */
async function montarPdf(dados: DadosDossie, secoes: SecaoDossie[], geradoEm: string): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const fonte = await pdf.embedFont(StandardFonts.Helvetica);
  const negrito = await pdf.embedFont(StandardFonts.HelveticaBold);
  const largura = A4[0] - 2 * MARGEM_X;

  const titulo = paraTextoPdf(`Dossiê da reclamação nº ${dados.idreclamacao}`);
  pdf.setTitle(titulo);
  pdf.setAuthor("AlugApp");
  pdf.setSubject(paraTextoPdf(`Aluguel nº ${dados.idsolicitacao} no AlugApp`));
  pdf.setCreator("AlugApp");
  pdf.setProducer("AlugApp");
  pdf.setLanguage("pt-BR");
  pdf.setCreationDate(new Date(geradoEm));
  pdf.setModificationDate(new Date(geradoEm));

  let pagina: PDFPage = pdf.addPage(A4);
  let y = A4[1] - MARGEM_TOPO;

  const garantirEspaco = (altura: number) => {
    if (y - altura < MARGEM_BASE) {
      pagina = pdf.addPage(A4);
      y = A4[1] - MARGEM_TOPO;
    }
  };

  // Um parágrafo: quebra pela largura e desenha as linhas que cabem na página
  // num drawText só (multilinha); o resto continua na página seguinte.
  const escrever = (texto: string, f: PDFFont, tamanho: number, entrelinha: number, cor = PRETO) => {
    const linhas = quebrarEmLinhas(paraTextoPdf(texto), largura, (s) => f.widthOfTextAtSize(s, tamanho));
    let bloco: string[] = [];
    let yBloco = 0;
    const desenharBloco = () => {
      if (bloco.some((l) => l.length > 0)) {
        pagina.drawText(bloco.join("\n"), {
          x: MARGEM_X,
          y: yBloco,
          size: tamanho,
          font: f,
          color: cor,
          lineHeight: entrelinha,
        });
      }
      bloco = [];
    };
    for (const linha of linhas) {
      // Linha vazia no alto de uma página nova não ocupa espaço.
      if (!linha && y === A4[1] - MARGEM_TOPO) continue;
      if (y - entrelinha < MARGEM_BASE) {
        desenharBloco();
        garantirEspaco(entrelinha);
        if (!linha) continue;
      }
      y -= entrelinha;
      if (!bloco.length) yBloco = y;
      bloco.push(linha);
    }
    desenharBloco();
  };

  // Cabeçalho
  escrever(titulo, negrito, 16, 20);
  escrever(
    `Aluguel nº ${dados.idsolicitacao}${dados.item ? ` · ${dados.item}` : ""} · AlugApp`,
    fonte,
    10,
    14,
    CINZA,
  );
  escrever(`Gerado em ${formatarDataHoraBrasilia(geradoEm)} (horário de Brasília)`, fonte, 9, 12, CINZA);
  y -= 8;
  pagina.drawLine({
    start: { x: MARGEM_X, y },
    end: { x: A4[0] - MARGEM_X, y },
    thickness: 0.5,
    color: CINZA,
  });
  y -= 4;

  secoes.forEach((secao, i) => {
    // Título da seção nunca fica sozinho no pé da página.
    garantirEspaco(14 + 16 + 3 * ENTRELINHA);
    y -= 14;
    escrever(`${i + 1}. ${secao.titulo}`, negrito, TITULO_SECAO, 16);
    y -= 2;
    for (const linha of secao.linhas) {
      escrever(linha, fonte, CORPO, ENTRELINHA);
    }
  });

  const paginas = pdf.getPages();
  paginas.forEach((p, i) => {
    const rodape = paraTextoPdf(
      `Dossiê da reclamação nº ${dados.idreclamacao} · AlugApp · página ${i + 1} de ${paginas.length}`,
    );
    p.drawText(rodape, { x: MARGEM_X, y: RODAPE_Y, size: 8, font: fonte, color: CINZA });
  });

  return new Uint8Array(await pdf.save());
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (req.method !== "POST") {
    return jsonResponse({ error: "Método não permitido" }, 405);
  }

  try {
    const service = createServiceClient();
    const usuario = await usuarioDaRequisicao(req, service);
    if (!usuario.ok) return usuario.resposta;

    const body = await req.json().catch(() => null);
    const idreclamacao = Number(body?.idreclamacao);
    if (!Number.isSafeInteger(idreclamacao) || idreclamacao <= 0) {
      return jsonResponse({ error: "idreclamacao inválido" }, 400);
    }

    const { data, error } = await service.rpc("dados_dossie_server", {
      p_idreclamacao: idreclamacao,
      p_idusuario: usuario.id,
    });
    if (error) return respostaDoErroDoBanco(error, "dados_dossie_server");
    if (!ehDadosDossie(data)) {
      console.error("dossie-gerar: resposta inesperada de dados_dossie_server");
      return jsonResponse({ error: "Erro interno ao gerar o dossiê" }, 500);
    }

    const geradoEm = new Date().toISOString();
    const secoes = montarSecoesDossie(data, geradoEm);
    const pdf = await montarPdf(data, secoes, geradoEm);
    const hash = await sha256Hex(pdf);

    // Sem o registro do hash o PDF não sai: é o registro que permite conferir o arquivo depois.
    const { error: regErr } = await service.rpc("registrar_dossie_server", {
      p_idreclamacao: idreclamacao,
      p_idusuario: usuario.id,
      p_hash: hash,
    });
    if (regErr) return respostaDoErroDoBanco(regErr, "registrar_dossie_server");

    return new Response(pdf, {
      status: 200,
      headers: {
        ...corsHeaders,
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="dossie-reclamacao-${idreclamacao}.pdf"`,
        "Cache-Control": "no-store",
        "X-Dossie-Sha256": hash,
        "Access-Control-Expose-Headers": "Content-Disposition, X-Dossie-Sha256",
      },
    });
  } catch (err) {
    console.error("dossie-gerar: erro interno", err instanceof Error ? err.name : "");
    return jsonResponse({ error: "Erro interno ao gerar o dossiê" }, 500);
  }
});
