/**
 * Janelas de confirmação e aviso do próprio app, no lugar de window.confirm e
 * window.alert (que mostram "alugapp.vercel.app diz" com o visual do navegador).
 *
 * Funciona fora de componentes (contextos, callbacks de deep link): as funções
 * enfileiram o pedido e o <DialogoHost />, montado uma vez em index.tsx,
 * mostra um de cada vez.
 *
 *   if (!(await confirmar({ titulo: 'Excluir anúncio?', mensagem: '...', textoConfirmar: 'Excluir', tom: 'perigo' }))) return;
 *   await avisar({ titulo: 'Anúncio excluído', mensagem: '...', tom: 'sucesso' });
 */

export type TomDialogo = 'padrao' | 'perigo' | 'sucesso' | 'erro';

export interface OpcoesDialogo {
  titulo?: string;
  mensagem: string;
  tom?: TomDialogo;
  /** Texto do botão principal. Padrão: "Confirmar" (confirmar) ou "Entendi" (avisar). */
  textoConfirmar?: string;
  /** Texto do botão secundário de confirmar(). Padrão: "Cancelar". */
  textoCancelar?: string;
}

export interface PedidoDialogo extends OpcoesDialogo {
  id: number;
  tipo: 'confirmar' | 'avisar';
}

type Ouvinte = (fila: PedidoDialogo[]) => void;

let fila: PedidoDialogo[] = [];
let proximoId = 1;
const respostas = new Map<number, (ok: boolean) => void>();
const ouvintes = new Set<Ouvinte>();

const emitir = () => ouvintes.forEach((o) => o(fila));

function enfileirar(tipo: PedidoDialogo['tipo'], opcoes: OpcoesDialogo): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    const id = proximoId++;
    respostas.set(id, resolve);
    fila = [...fila, { ...opcoes, id, tipo }];
    emitir();
  });
}

/** Pergunta e espera a resposta: true no botão principal; false em Cancelar, Esc ou clique fora. */
export function confirmar(opcoes: OpcoesDialogo): Promise<boolean> {
  return enfileirar('confirmar', opcoes);
}

/** Mostra um aviso com um único botão e espera o usuário fechar. */
export async function avisar(opcoes: OpcoesDialogo | string): Promise<void> {
  await enfileirar('avisar', typeof opcoes === 'string' ? { mensagem: opcoes } : opcoes);
}

/** Usado pelo DialogoHost quando o usuário responde. */
export function responderDialogo(id: number, ok: boolean): void {
  const resolver = respostas.get(id);
  respostas.delete(id);
  fila = fila.filter((p) => p.id !== id);
  emitir();
  resolver?.(ok);
}

export function ouvirDialogos(ouvinte: Ouvinte): () => void {
  ouvintes.add(ouvinte);
  ouvinte(fila);
  return () => {
    ouvintes.delete(ouvinte);
  };
}
