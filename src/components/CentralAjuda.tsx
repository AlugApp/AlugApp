import { useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import { useTratarVoltar } from '../hooks/useTratarVoltar';

const PERGUNTAS: { pergunta: string; resposta: string }[] = [
  {
    pergunta: 'Quais são as etapas de um aluguel?',
    resposta:
      'Pendente: o pedido aguarda a resposta de quem anunciou. Ag. Pagamento: o pedido foi aceito e aguarda o pagamento, indicado no chat. Aprovado: falta registrar o estado do item antes da entrega. Ag. Entrega: quem alugou confirma o recebimento registrando o estado do item. Em Andamento: o item está em uso. Ag. Devolução: a devolução foi informada e aguarda conferência. Concluído: o aluguel terminou. Um pedido também pode aparecer como Rejeitado ou Cancelado.',
  },
  {
    pergunta: 'Quando preciso enviar fotos?',
    resposta:
      'Quem anunciou registra o estado do item antes de entregar; quem alugou registra ao receber e ao devolver. O registro é feito na hora, pela câmera do app: uma foto e, se o anúncio diz que o item liga, tem motor, bateria ou partes móveis, também um vídeo de até 60 segundos, dizendo em voz alta o código que aparece na tela. No chat, "Ver provas" mostra a hora do registro e a impressão digital de cada arquivo. Nos aluguéis antigos, feitos antes desta regra, basta uma foto, e a da devolução é opcional.',
  },
  {
    pergunta: 'Como funciona a devolução?',
    resposta:
      'Quem alugou informa a devolução pelo chat. Quem anunciou confere o item e confirma. Depois disso o aluguel fica concluído e os dois podem se avaliar.',
  },
  {
    pergunta: 'Como combino a retirada?',
    resposta: 'Pelo chat da solicitação. O histórico fica registrado no app.',
  },
  {
    pergunta: 'Posso indicar dias em que o item não está disponível?',
    resposta: 'Sim. No anúncio é possível marcar datas e dias da semana em que o item não pode ser alugado.',
  },
];

const REGRAS = [
  'Anuncie apenas itens que são seus, com fotos e descrição fiéis ao estado atual.',
  'Registre as fotos nas etapas indicadas.',
  'Converse com respeito. Palavras ofensivas são ocultadas no chat.',
  'A moderação pode remover anúncios e suspender contas.',
];

/** Janela com perguntas sobre o aluguel, regras de uso e contato da equipe (issue #34). */
export default function CentralAjuda({ onClose }: { onClose: () => void }) {
  const fechar = useRef<HTMLButtonElement>(null);
  // Botão voltar (Android e navegador) fecha, como o Esc.
  useTratarVoltar(() => onClose());

  useEffect(() => {
    fechar.current?.focus();
    const aoTeclar = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', aoTeclar);
    return () => document.removeEventListener('keydown', aoTeclar);
  }, [onClose]);

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-[150]">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="titulo-ajuda"
        className="bg-white rounded-2xl w-full max-w-lg max-h-[85vh] flex flex-col shadow-xl overflow-hidden"
      >
        <div className="flex items-center justify-between px-6 py-4 border-b">
          <h2 id="titulo-ajuda" className="text-lg font-bold text-gray-900">Central de Ajuda</h2>
          <button ref={fechar} onClick={onClose} aria-label="Fechar" className="text-gray-400 hover:text-gray-600 p-1">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="overflow-y-auto px-6 py-4 text-sm text-gray-600 space-y-5">
          <section>
            <h3 className="font-bold text-gray-900 mb-1">Perguntas sobre o aluguel</h3>
            <div className="divide-y divide-gray-100">
              {PERGUNTAS.map((p) => (
                <details key={p.pergunta} className="py-2">
                  <summary className="cursor-pointer font-semibold text-gray-800">{p.pergunta}</summary>
                  <p className="mt-2 leading-relaxed">{p.resposta}</p>
                </details>
              ))}
            </div>
          </section>

          <section>
            <h3 className="font-bold text-gray-900 mb-1">Regras de uso</h3>
            <ul className="list-disc pl-5 space-y-1">
              {REGRAS.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
          </section>

          <section>
            <h3 className="font-bold text-gray-900 mb-1">Contato da equipe</h3>
            <p>
              E-mail:{' '}
              <a className="text-blue-700 font-semibold hover:underline" href="mailto:AlugApp.mail@gmail.com">
                AlugApp.mail@gmail.com
              </a>
            </p>
            <p>
              <a className="text-blue-700 font-semibold hover:underline" href="https://www.instagram.com/alugapp.rent/" target="_blank" rel="noopener noreferrer">
                Instagram @alugapp.rent
              </a>
            </p>
            <p className="mt-2">
              <a className="text-blue-700 hover:underline" href="https://alugapp.vercel.app/termos-de-uso.html" target="_blank" rel="noopener noreferrer">
                Termos de Uso
              </a>
              {' · '}
              <a className="text-blue-700 hover:underline" href="https://alugapp.vercel.app/politica-privacidade.html" target="_blank" rel="noopener noreferrer">
                Política de Privacidade
              </a>
            </p>
          </section>
        </div>
      </div>
    </div>
  );
}
