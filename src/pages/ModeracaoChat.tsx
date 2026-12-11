import React, { useEffect, useRef, useState } from 'react';
import { supabase } from '../lib/supabaseClient';
import { useAuth } from '../contexts/AuthContext';
import { censurarTexto } from '../lib/censura';
import {
  agruparMensagensPorDia,
  formatarDataHoraCompleta,
  formatarDataHoraEnvio,
  ordenarMensagensCronologicamente,
} from '../lib/chatMensagens';
import { ArrowLeft, Send, ShieldCheck } from 'lucide-react';
import Cabecalho from '../components/Cabecalho';

/**
 * Canal Direto de Moderação (issue #96).
 * Conversa entre um usuário e a moderação do AlugApp, guardada em
 * `mensagem_moderacao` — separada das solicitações de aluguel.
 * - Usuário comum: vê e escreve só no próprio canal (`idusuario` = ele).
 * - Administrador: vê e escreve no canal de qualquer usuário.
 * As permissões são garantidas pela RLS no banco.
 */

export interface CanalModeracao {
  idusuario: number;        // dono do canal
  nome: string;             // nome exibido no cabeçalho
  avatar_url?: string | null;
}

interface MensagemModeracao {
  idmensagem: number;
  idusuario: number;
  idremetente: number;
  conteudo: string;
  criado_em: string;
}

interface ModeracaoChatProps {
  canal: CanalModeracao;
  onVoltar: () => void;
}

export default function ModeracaoChat({ canal, onVoltar }: ModeracaoChatProps) {
  const { profile, isAdmin } = useAuth();
  const [mensagens, setMensagens] = useState<MensagemModeracao[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const [texto, setTexto] = useState('');
  const [enviando, setEnviando] = useState(false);
  const fimRef = useRef<HTMLDivElement>(null);
  const campoRef = useRef<HTMLInputElement>(null);
  const botaoEnviarRef = useRef<HTMLButtonElement>(null);

  // Quem está do "outro lado": para o admin é o usuário; para o usuário é a moderação.
  const souAdminNoCanalDeOutro = isAdmin && canal.idusuario !== profile?.id;
  const titulo = souAdminNoCanalDeOutro ? canal.nome : 'Moderação AlugApp';
  const subtitulo = souAdminNoCanalDeOutro
    ? 'Canal de moderação · você fala como administrador'
    : 'Mensagens da equipe de moderação';

  useEffect(() => {
    let ativo = true;
    setCarregando(true);
    setErro(null);
    supabase
      .from('mensagem_moderacao')
      .select('idmensagem, idusuario, idremetente, conteudo, criado_em')
      .eq('idusuario', canal.idusuario)
      .order('criado_em', { ascending: true })
      .order('idmensagem', { ascending: true })
      .then(({ data, error }) => {
        if (!ativo) return;
        if (error) setErro('Não foi possível carregar as mensagens.');
        setMensagens(ordenarMensagensCronologicamente((data as MensagemModeracao[]) || []));
        setCarregando(false);
      });

    const canalRealtime = supabase
      .channel(`moderacao-${canal.idusuario}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'mensagem_moderacao', filter: `idusuario=eq.${canal.idusuario}` },
        (payload) => {
          const nova = payload.new as MensagemModeracao;
          setMensagens((prev) => ordenarMensagensCronologicamente([...prev, nova]));
        }
      )
      .subscribe();

    return () => {
      ativo = false;
      supabase.removeChannel(canalRealtime);
    };
  }, [canal.idusuario]);

  useEffect(() => {
    fimRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [mensagens]);

  const enviar = async () => {
    const conteudo = texto.trim();
    if (!conteudo || !profile?.id || enviando) return;
    setEnviando(true);
    setErro(null);
    setTexto('');

    const { data, error } = await supabase
      .from('mensagem_moderacao')
      .insert({ idusuario: canal.idusuario, idremetente: profile.id, conteudo: censurarTexto(conteudo).slice(0, 2000) })
      .select('idmensagem, idusuario, idremetente, conteudo, criado_em')
      .single();

    if (error) {
      setErro('Não foi possível enviar a mensagem. Tente novamente.');
      // O texto volta, antes do que a pessoa já digitou durante o envio.
      setTexto((atual) => (atual.trim() ? `${conteudo} ${atual}` : conteudo));
    } else if (data) {
      const nova = data as MensagemModeracao;
      setMensagens((prev) => ordenarMensagensCronologicamente([...prev, nova]));
    }
    setEnviando(false);
    // O campo não fica desabilitado durante o envio (no celular o teclado
    // fecharia a cada mensagem); se o foco saiu dele por causa do envio, volta.
    const focado = document.activeElement;
    if (!focado || focado === document.body || focado === botaoEnviarRef.current) campoRef.current?.focus();
  };

  return (
    <div className="fixed top-0 left-0 right-0 bottom-16 bg-gray-50 flex flex-col">
      <Cabecalho />
      <header className="flex-shrink-0 bg-white border-b border-gray-200 px-4 py-3 flex items-center gap-3">
        <button onClick={onVoltar} className="p-2 hover:bg-gray-100 rounded-full" aria-label="Voltar">
          <ArrowLeft className="w-5 h-5 text-gray-700" />
        </button>
        <div className="w-10 h-10 rounded-full bg-amber-100 flex items-center justify-center overflow-hidden flex-shrink-0">
          {souAdminNoCanalDeOutro && canal.avatar_url
            ? <img src={canal.avatar_url} alt="Avatar" className="w-full h-full object-cover" />
            : <ShieldCheck className="w-5 h-5 text-amber-600" />}
        </div>
        <div className="flex-1 min-w-0">
          <h2 className="text-sm font-bold text-gray-900 truncate">{titulo}</h2>
          <p className="text-xs text-gray-500">{subtitulo}</p>
        </div>
      </header>

      <div className="flex-1 overflow-y-auto px-4 py-3 space-y-3">
        {carregando && <p className="text-center text-xs text-gray-400 py-4">Carregando...</p>}
        {!carregando && mensagens.length === 0 && (
          <p className="text-center text-xs text-gray-400 py-4">
            {souAdminNoCanalDeOutro
              ? 'Nenhuma mensagem ainda. Escreva para iniciar o contato com este usuário.'
              : 'Nenhuma mensagem da moderação. Se precisar de ajuda, escreva aqui.'}
          </p>
        )}
        {agruparMensagensPorDia(mensagens).map((grupo) => (
          <div key={grupo.diaKey} className="space-y-2">
            <div className="flex justify-center py-1">
              <span className="text-[11px] font-semibold text-gray-500 bg-gray-200/70 px-3 py-0.5 rounded-full">
                {grupo.diaLabel}
              </span>
            </div>
            {grupo.mensagens.map((msg) => {
              const minha = msg.idremetente === profile?.id;
              const daModeracao = msg.idremetente !== msg.idusuario;
              const enviadoLabel = formatarDataHoraEnvio(msg.criado_em);
              const enviadoTooltip = formatarDataHoraCompleta(msg.criado_em);
              return (
                <div key={msg.idmensagem} className={`flex flex-col ${minha ? 'items-end' : 'items-start'}`}>
                  <div
                    className={`max-w-[75%] px-3.5 py-2 rounded-2xl shadow-sm ${
                      minha
                        ? 'bg-blue-600 text-white rounded-br-sm'
                        : 'bg-white text-gray-800 border border-gray-200 rounded-bl-sm'
                    }`}
                  >
                    {!minha && daModeracao && (
                      <p className="text-[10px] font-semibold text-amber-600 mb-0.5">Moderação</p>
                    )}
                    <p className="text-sm leading-snug break-words">{msg.conteudo}</p>
                    <p
                      title={enviadoTooltip}
                      className={`text-[10px] mt-1 text-right ${minha ? 'text-blue-200' : 'text-gray-400'}`}
                    >
                      Enviada {enviadoLabel}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>
        ))}
        <div ref={fimRef} />
      </div>

      {erro && <p className="flex-shrink-0 text-xs text-red-600 text-center bg-red-50 py-1.5">{erro}</p>}

      <div className="flex-shrink-0 bg-white border-t border-gray-200 px-3 py-2.5 flex gap-2 items-center">
        {/* Durante o envio só o botão trava: o campo desabilitado perderia o foco e o teclado do celular fecharia. */}
        <input
          ref={campoRef}
          type="text"
          placeholder={souAdminNoCanalDeOutro ? 'Mensagem como administrador...' : 'Escreva para a moderação...'}
          maxLength={2000}
          value={texto}
          onChange={(e) => setTexto(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              enviar();
            }
          }}
          className="flex-1 bg-gray-100 rounded-full px-4 py-2 text-sm focus:outline-none disabled:opacity-40 focus:ring-2 focus:ring-blue-400"
        />
        <button
          ref={botaoEnviarRef}
          onClick={enviar}
          // Tocar no botão não tira o foco do campo (o teclado continua aberto).
          onMouseDown={(e) => e.preventDefault()}
          disabled={!texto.trim() || enviando}
          aria-label="Enviar"
          className="w-10 h-10 bg-blue-600 rounded-full flex items-center justify-center text-white disabled:opacity-40 transition hover:bg-blue-700 flex-shrink-0"
        >
          <Send className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}
