import React, { useCallback, useEffect, useState } from 'react';
import { MapPin } from 'lucide-react';
import { useGeolocation } from '../hooks/useGeolocation';
import {
  alterarLocal,
  buscarLocal,
  linksNavegacao,
  LocalDoAluguel,
  ROTULO_MODALIDADE,
  STATUS_COM_LOCAL,
} from '../lib/localAluguel';

const botao = 'py-2 text-xs font-semibold rounded-xl transition text-center disabled:opacity-50';

export default function LocalAluguel({ idSolicitacao, status }: { idSolicitacao: number; status: string }) {
  const visivel = STATUS_COM_LOCAL.includes(status);
  const [local, setLocal] = useState<LocalDoAluguel | null>(null);
  const [editando, setEditando] = useState(false);
  const [endereco, setEndereco] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const { getPosition, loading: buscandoGps, error: erroGps } = useGeolocation();

  const carregar = useCallback(async () => {
    setLocal(await buscarLocal(idSolicitacao));
  }, [idSolicitacao]);

  // A outra parte pode trocar o ponto com o chat aberto.
  useEffect(() => {
    if (!visivel) return;
    void carregar();
    const timer = window.setInterval(() => void carregar(), 20000);
    return () => window.clearInterval(timer);
  }, [visivel, status, carregar]);

  if (!visivel || !local) return null;

  const salvar = async (texto: string, coords: { latitude: number; longitude: number } | null) => {
    setSalvando(true);
    const falha = await alterarLocal(idSolicitacao, texto, coords);
    setErro(falha);
    if (!falha) {
      setEditando(false);
      setEndereco('');
      await carregar();
    }
    setSalvando(false);
  };

  const usarGps = async () => {
    const coords = await getPosition(true); // ponto de encontro precisa do GPS exato
    if (coords) await salvar('Localização compartilhada pelo GPS', coords);
  };

  const temDestino = Boolean(local.endereco);
  const links = linksNavegacao(local);

  return (
    <div className="mx-4 mb-3 p-3 bg-blue-50 rounded-xl border border-blue-100 space-y-2">
      <p className="text-xs font-bold text-blue-800 flex items-center gap-1.5">
        <MapPin className="w-3.5 h-3.5" /> {ROTULO_MODALIDADE[local.modalidade]}
      </p>
      <p className="text-sm text-gray-800 break-words">
        {local.endereco ?? 'Sem endereço cadastrado. Combinem o ponto pelo chat.'}
      </p>

      {temDestino && (
        <div className="grid grid-cols-3 gap-2">
          {([['Waze', links.waze], ['Google Maps', links.google], ['Apple Maps', links.apple]] as const).map(
            ([nome, href]) => (
              <a key={nome} href={href} target="_blank" rel="noopener noreferrer"
                className={`${botao} bg-white border border-blue-200 text-blue-700 hover:bg-blue-100`}>
                {nome}
              </a>
            )
          )}
        </div>
      )}

      {local.pode_alterar && !editando && (
        <button type="button" onClick={() => setEditando(true)}
          className="text-xs font-semibold text-blue-700 underline">
          Alterar local
        </button>
      )}

      {local.pode_alterar && editando && (
        <div className="space-y-2 pt-1">
          <button type="button" onClick={usarGps} disabled={salvando || buscandoGps}
            className={`${botao} w-full bg-blue-600 text-white hover:bg-blue-700`}>
            {buscandoGps ? 'Localizando...' : 'Usar minha localização atual'}
          </button>
          <input aria-label="Outro endereço" placeholder="Ou digite outro endereço" maxLength={300}
            value={endereco} onChange={(e) => setEndereco(e.target.value)}
            className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm bg-white" />
          <div className="grid grid-cols-2 gap-2">
            <button type="button" onClick={() => { setEditando(false); setErro(null); }}
              className={`${botao} bg-white border text-gray-700`}>
              Cancelar
            </button>
            <button type="button" onClick={() => salvar(endereco, null)} disabled={salvando || !endereco.trim()}
              className={`${botao} bg-blue-600 text-white`}>
              Salvar endereço
            </button>
          </div>
        </div>
      )}

      {(erro || (editando && erroGps)) && <p className="text-xs text-red-600">{erro ?? erroGps}</p>}
    </div>
  );
}
