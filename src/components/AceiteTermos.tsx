import React, { useState } from 'react';
import { Loader2, LogOut } from 'lucide-react';
import { aceitarTermos, URL_TERMOS, VERSAO_TERMOS } from '../lib/termos';

interface Props {
  /** Chamado depois que o banco registrou o aceite (recarrega o perfil). */
  onAceito: () => Promise<void>;
  /** Quem não quiser aceitar pode sair da conta. */
  onSair?: () => void;
}

/** Tela cheia que pede o aceite da versão vigente dos Termos de Uso (RF047). */
export default function AceiteTermos({ onAceito, onSair }: Props) {
  const [marcado, setMarcado] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');

  const continuar = async () => {
    setSalvando(true);
    setErro('');
    try {
      const resultado = await aceitarTermos();
      if (!resultado.ok) {
        setErro(resultado.erro);
        return;
      }
      await onAceito();
    } catch {
      setErro('Não foi possível registrar o aceite. Tente novamente.');
    } finally {
      setSalvando(false);
    }
  };

  return (
    <div className="min-h-screen bg-white md:flex md:items-center md:justify-center md:bg-gray-100 md:p-4">
      <div className="md:flex w-full md:max-w-5xl md:bg-white md:rounded-3xl md:shadow-xl md:overflow-hidden">

        {/* TOPO MOBILE / PAINEL ESQUERDO DESKTOP */}
        <div className="bg-blue-700 px-6 py-5 flex items-center gap-3 md:w-64 md:flex-shrink-0 md:flex-col md:items-stretch md:p-8">
          <img src="/AlugApp-Branco.png" alt="AlugApp" className="w-10 h-10 md:w-20 md:h-20 md:self-start" />
          <div className="flex-1 md:flex md:flex-col md:justify-center">
            <p className="text-white font-extrabold text-lg md:text-2xl leading-tight">Antes de continuar</p>
            <p className="hidden md:block text-blue-200 text-sm leading-relaxed mt-3">
              Leia e aceite os Termos de Uso para seguir usando o AlugApp.
            </p>
          </div>
          {onSair && (
            <button
              type="button"
              onClick={onSair}
              className="flex items-center gap-1.5 text-blue-200 hover:text-white text-xs transition flex-shrink-0 md:self-start"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Sair</span>
            </button>
          )}
        </div>

        {/* CONTEÚDO */}
        <div className="flex-1 px-6 py-6 md:p-8 md:overflow-y-auto">
          <h2 className="text-2xl md:text-3xl font-bold text-gray-900 text-center mb-1">Termos de Uso do AlugApp</h2>
          <p className="text-xs text-gray-400 text-center mb-5">Versão {VERSAO_TERMOS}</p>

          <ul className="space-y-3 text-sm text-gray-700 mb-5 list-disc pl-5">
            <li>O AlugApp só aproxima as partes: ele não é dono dos itens nem parte do aluguel.</li>
            <li>O AlugApp não cobra caução nem garante os itens anunciados.</li>
            <li>O contrato de cada aluguel é entre o locador e o locatário.</li>
          </ul>

          <p className="text-sm text-gray-700 mb-5">
            Leia o texto completo dos{' '}
            <a
              href={URL_TERMOS}
              target="_blank"
              rel="noopener noreferrer"
              className="text-blue-700 font-semibold underline"
            >
              Termos de Uso
            </a>
            .
          </p>

          {erro && (
            <div role="alert" className="mb-4 p-3 rounded-xl bg-red-50 text-red-600 text-sm font-medium text-center">{erro}</div>
          )}

          <label className="flex items-start gap-2 text-sm text-gray-700 cursor-pointer mb-4">
            <input
              type="checkbox"
              checked={marcado}
              onChange={(e) => setMarcado(e.target.checked)}
              disabled={salvando}
              className="mt-0.5 w-4 h-4 accent-blue-700 shrink-0"
            />
            <span>Li e aceito os Termos de Uso</span>
          </label>

          <button
            type="button"
            onClick={continuar}
            disabled={!marcado || salvando}
            className="w-full py-3 rounded-full bg-blue-700 text-white font-bold text-base tracking-widest hover:bg-blue-800 transition disabled:opacity-60 flex items-center justify-center gap-2"
          >
            {salvando && <Loader2 className="w-5 h-5 animate-spin" />}
            Continuar
          </button>
        </div>

      </div>
    </div>
  );
}
