import React, { useState } from 'react';
import { ChevronLeft, ChevronRight, CircleAlert } from 'lucide-react';
import { calcularPrecosPeriodo } from '../lib/aluguel';
import {
  DESCONTO_MAXIMO, VALOR_MAXIMO_TEXTO, VALOR_REPOSICAO_MAXIMO_TEXTO, VALOR_REPOSICAO_MINIMO_TEXTO, lerDesconto,
  sanitizarDesconto, sanitizarValor, validarDiariaAtraso, validarValorDiaria, validarValorReposicao,
  valorEntendido, verificarIndisponibilidade,
} from '../lib/limites';
import {
  calcularRecebimentoLocador, formatarCentavosBRL, TAXA_ALUGAPP_PADRAO, TaxaAlugappExibicao, textoTaxaAlugappLocador,
} from '../lib/pagamentos';

/**
 * Peças comuns de Criar e Editar Anúncio (#197): contador de caracteres,
 * valor por diária, cartões de preço com desconto e indisponibilidade; e a
 * proteção do anúncio (RF048): valor de reposição, diária de atraso, vídeo
 * obrigatório e aviso de que não há caução.
 */

export const classeCampo =
  'w-full border border-gray-200 rounded-xl px-4 py-3 text-sm text-gray-800 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-500 bg-gray-50';

export function ContadorCaracteres({ atual, limite, id }: { atual: number; limite: number; id?: string }) {
  const perto = atual >= limite * 0.9;
  return (
    <p id={id} className={`text-[11px] mt-1 text-right tabular-nums ${perto ? 'text-amber-600' : 'text-gray-400'}`} aria-live="polite">
      {atual}/{limite}
    </p>
  );
}

const fmt = (n: number) => n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Centavos de um valor digitado (número em reais); 0 se vazio ou inválido. */
function centavosDoValor(numero: number): number {
  return Number.isFinite(numero) && numero > 0 ? Math.round(numero * 100) : 0;
}

/**
 * O valor que o app entendeu do campo, logo abaixo dele: o ponto pode ser
 * milhar ou decimal (A7), então a pessoa confere antes de publicar.
 */
function LinhaValorEntendido({ id, valor }: { id: string; valor: string }) {
  const entendido = valorEntendido(valor);
  if (!entendido) return null;
  return (
    <p id={id} className="text-xs mt-1 font-semibold text-gray-700 tabular-nums">
      Valor entendido: {entendido}
    </p>
  );
}

export function CampoValorDiaria({
  valor, onChange, numero, taxaAlugapp = TAXA_ALUGAPP_PADRAO,
}: {
  valor: string;
  onChange: (v: string) => void;
  numero: number;
  /** Taxa do AlugApp lida das tarifas (useTaxaAlugapp); 10% se não vier. */
  taxaAlugapp?: TaxaAlugappExibicao;
}) {
  const erro = valor.trim() !== '' ? validarValorDiaria(numero) : null;
  const centavos = !erro ? centavosDoValor(numero) : 0;
  return (
    <div>
      <label htmlFor="valor-diaria" className="text-xs font-semibold text-gray-500 uppercase tracking-wider">
        Valor da diária (R$) <span className="text-red-500">*</span>
      </label>
      <div className="relative mt-1">
        <span className="absolute left-4 top-1/2 -translate-y-1/2 text-sm text-gray-400" aria-hidden="true">R$</span>
        <input
          id="valor-diaria"
          type="text"
          inputMode="decimal"
          autoComplete="off"
          name="valor_aluguel_diario"
          value={valor}
          onChange={(e) => onChange(sanitizarValor(e.target.value))}
          placeholder="0,00"
          aria-invalid={!!erro}
          aria-describedby="valor-diaria-entendido valor-diaria-ajuda valor-diaria-taxa"
          className={`${classeCampo} pl-11 ${erro ? 'border-red-300 focus:ring-red-400' : ''}`}
          required
        />
      </div>
      <LinhaValorEntendido id="valor-diaria-entendido" valor={valor} />
      <p id="valor-diaria-ajuda" className={`text-xs mt-1 ${erro ? 'text-red-500' : 'text-gray-400'}`}>
        {erro ?? `De R$ 0,01 a ${VALOR_MAXIMO_TEXTO}. Quem aluga paga este valor mais a tarifa do Pix ou do cartão.`}
      </p>
      <p id="valor-diaria-taxa" className="text-xs mt-1 text-gray-600" aria-live="polite">
        {centavos > 0
          ? textoTaxaAlugappLocador(centavos, taxaAlugapp, 'Numa diária de')
          : textoTaxaAlugappLocador(undefined, taxaAlugapp)}
      </p>
    </div>
  );
}

// ── Proteção do anúncio (RF048) ───────────────────────────────────────────────

/** Texto da caixa obrigatória ao publicar ou editar; a mesma frase entra no contrato. */
export const AVISO_SEM_CAUCAO = 'Entendo que o AlugApp não cobra caução nem garante o item. A proteção vem do contrato e das provas.';

function CampoValorReais({
  id, name, rotulo, ajuda, valor, onChange, erro, digitosInteiros,
}: {
  id: string;
  name: string;
  rotulo: string;
  ajuda: string;
  valor: string;
  onChange: (v: string) => void;
  erro: string | null;
  /** Dígitos antes da vírgula (padrão 6, até R$ 999.999,99). */
  digitosInteiros?: number;
}) {
  return (
    <div>
      <label htmlFor={id} className="text-xs font-semibold text-gray-500 uppercase tracking-wider">
        {rotulo} <span className="text-red-500">*</span>
      </label>
      <div className="relative mt-1">
        <span className="absolute left-4 top-1/2 -translate-y-1/2 text-sm text-gray-400" aria-hidden="true">R$</span>
        <input
          id={id}
          type="text"
          inputMode="decimal"
          autoComplete="off"
          name={name}
          value={valor}
          onChange={(e) => onChange(sanitizarValor(e.target.value, digitosInteiros))}
          placeholder="0,00"
          aria-invalid={!!erro}
          aria-describedby={`${id}-entendido ${id}-ajuda`}
          className={`${classeCampo} pl-11 ${erro ? 'border-red-300 focus:ring-red-400' : ''}`}
          required
        />
      </div>
      <LinhaValorEntendido id={`${id}-entendido`} valor={valor} />
      <p id={`${id}-ajuda`} className={`text-xs mt-1 ${erro ? 'text-red-500' : 'text-gray-400'}`}>
        {erro ?? ajuda}
      </p>
    </div>
  );
}

export function CampoValorReposicao({ valor, onChange, numero }: { valor: string; onChange: (v: string) => void; numero: number }) {
  return (
    <CampoValorReais
      id="valor-reposicao"
      name="valor_reposicao"
      rotulo="Valor de reposição do item (R$)"
      ajuda={`Quanto custa comprar outro igual. Se o item se perder, não voltar ou quebrar sem conserto, o locatário paga este valor; se tiver conserto, paga o conserto até este valor. Entra no contrato do aluguel. De ${VALOR_REPOSICAO_MINIMO_TEXTO} a ${VALOR_REPOSICAO_MAXIMO_TEXTO}.`}
      valor={valor}
      onChange={onChange}
      erro={valor.trim() !== '' ? validarValorReposicao(numero) : null}
      digitosInteiros={7}
    />
  );
}

export function CampoDiariaAtraso({ valor, onChange, numero }: { valor: string; onChange: (v: string) => void; numero: number }) {
  return (
    <CampoValorReais
      id="diaria-atraso"
      name="diaria_atraso"
      rotulo="Diária de atraso (R$)"
      ajuda={`Valor por dia de atraso na devolução. Começa igual à diária; você pode mudar. De R$ 0,01 a ${VALOR_MAXIMO_TEXTO}.`}
      valor={valor}
      onChange={onChange}
      erro={valor.trim() !== '' ? validarDiariaAtraso(numero) : null}
    />
  );
}

/**
 * Caixa "exige vídeo": acompanha a sugestão da categoria escolhida até o
 * locador marcar ou desmarcar; depois disso a escolha dele fica.
 */
export function useExigeVideo(sugestao: boolean) {
  const [marcado, setMarcado] = useState(sugestao);
  const [tocado, setTocado] = useState(false);
  const [ultimaSugestao, setUltimaSugestao] = useState(sugestao);
  if (sugestao !== ultimaSugestao) {
    setUltimaSugestao(sugestao);
    if (!tocado) setMarcado(sugestao);
  }
  const marcar = (v: boolean) => {
    setTocado(true);
    setMarcado(v);
  };
  return { marcado, tocado, marcar };
}

export function CampoExigeVideo({
  marcado, onChange, sugestao, nomeCategoria,
}: {
  marcado: boolean;
  onChange: (v: boolean) => void;
  sugestao: boolean;
  nomeCategoria?: string;
}) {
  return (
    <div className="border border-gray-200 rounded-xl p-4 bg-gray-50">
      <label className="flex items-start gap-3 cursor-pointer">
        <input
          type="checkbox"
          checked={marcado}
          onChange={(e) => onChange(e.target.checked)}
          aria-describedby="exige-video-ajuda"
          className="mt-0.5 w-4 h-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
        />
        <span className="text-sm font-semibold text-gray-800">
          Este item liga, tem motor, bateria ou partes móveis
          {sugestao && nomeCategoria && (
            <span className="font-normal text-gray-500"> (sugerido pela categoria {nomeCategoria})</span>
          )}
        </span>
      </label>
      <p id="exige-video-ajuda" className="text-xs text-gray-500 mt-1.5 ml-7">
        {marcado
          ? 'Entrega, recebimento e devolução terão vídeo obrigatório, além das fotos.'
          : 'Entrega, recebimento e devolução terão fotos obrigatórias.'}
      </p>
    </div>
  );
}

export function CaixaAvisoSemCaucao({ marcado, onChange }: { marcado: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex items-start gap-3 border border-amber-200 bg-amber-50 rounded-xl p-4 cursor-pointer">
      <input
        type="checkbox"
        checked={marcado}
        onChange={(e) => onChange(e.target.checked)}
        required
        className="mt-0.5 w-4 h-4 rounded border-amber-300 text-blue-600 focus:ring-blue-500"
      />
      <span className="text-sm text-amber-900">{AVISO_SEM_CAUCAO}</span>
    </label>
  );
}

function CampoDesconto({ id, valor, onChange, cor }: { id: string; valor: string; onChange: (v: string) => void; cor: 'blue' | 'green' }) {
  const anel = cor === 'blue' ? 'focus:ring-blue-500 border-blue-200' : 'focus:ring-green-500 border-green-200';
  return (
    <div className="flex items-center justify-center gap-2">
      <label htmlFor={id} className="text-xs font-medium text-gray-600">Desconto</label>
      <div className="relative">
        <input
          id={id}
          type="text"
          inputMode="numeric"
          autoComplete="off"
          value={valor}
          onChange={(e) => onChange(sanitizarDesconto(e.target.value))}
          onBlur={() => { if (valor === '') onChange('0'); }}
          aria-describedby={`${id}-ajuda`}
          className={`w-16 h-9 rounded-lg border bg-white pl-2 pr-6 text-center text-sm font-semibold text-gray-800 focus:outline-none focus:ring-2 ${anel}`}
        />
        <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-xs text-gray-400" aria-hidden="true">%</span>
      </div>
      <span id={`${id}-ajuda`} className="sr-only">De 0 a {DESCONTO_MAXIMO} por cento</span>
    </div>
  );
}

export function CartoesPreco({
  diario, descontoSemanal, descontoMensal, onSemanal, onMensal, taxaAlugapp = TAXA_ALUGAPP_PADRAO,
}: {
  diario: number;
  descontoSemanal: string;
  descontoMensal: string;
  onSemanal: (v: string) => void;
  onMensal: (v: string) => void;
  taxaAlugapp?: TaxaAlugappExibicao;
}) {
  const { semanalBase, mensalBase, semanalFinal, mensalFinal } = calcularPrecosPeriodo(diario, lerDesconto(descontoSemanal), lerDesconto(descontoMensal));
  const cartoes = [
    { id: 'desconto-semanal', titulo: 'Semanal', dias: '7 diárias', base: semanalBase, final: semanalFinal, valor: descontoSemanal, onChange: onSemanal, cor: 'blue' as const },
    { id: 'desconto-mensal', titulo: 'Mensal', dias: '30 diárias', base: mensalBase, final: mensalFinal, valor: descontoMensal, onChange: onMensal, cor: 'green' as const },
  ];
  return (
    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
      <div className="border border-gray-200 rounded-xl p-3 text-center flex flex-col justify-center gap-1">
        <p className="text-xs text-gray-500 font-semibold">Diária</p>
        <p className="text-lg font-bold text-green-600">R$ {fmt(diario)}</p>
        <p className="text-[11px] text-gray-400">
          Você recebe {taxaAlugapp.variaPorMeio ? 'pelo menos ' : ''}
          {formatarCentavosBRL(calcularRecebimentoLocador(centavosDoValor(diario), taxaAlugapp.bps).valorLocadorCentavos)}
        </p>
      </div>
      {cartoes.map((c) => {
        const temDesconto = lerDesconto(c.valor) > 0;
        const fundo = c.cor === 'blue' ? 'bg-blue-50 border-blue-100' : 'bg-green-50 border-green-100';
        const texto = c.cor === 'blue' ? 'text-blue-700' : 'text-green-700';
        return (
          <div key={c.id} className={`${fundo} border rounded-xl p-3 flex flex-col items-center gap-1.5`}>
            <p className={`text-xs font-semibold ${texto}`}>{c.titulo} <span className="font-normal text-gray-400">· {c.dias}</span></p>
            <p className={`text-lg font-bold ${texto}`}>R$ {fmt(c.final)}</p>
            <p className="text-[11px] text-gray-400 h-4">
              {temDesconto ? <>sem desconto: <span className="line-through">R$ {fmt(c.base)}</span></> : 'sem desconto'}
            </p>
            <CampoDesconto id={c.id} valor={c.valor} onChange={c.onChange} cor={c.cor} />
          </div>
        );
      })}
    </div>
  );
}

export function CampoParcelamentoAnuncio({
  permiteParcelamento,
  maxParcelas,
  onChangePermite,
  onChangeMaxParcelas,
}: {
  permiteParcelamento: boolean;
  maxParcelas: number;
  onChangePermite: (v: boolean) => void;
  onChangeMaxParcelas: (n: number) => void;
}) {
  return (
    <div className="border border-gray-200 rounded-xl p-4 bg-gray-50 space-y-3">
      <div>
        <p className="text-xs font-semibold text-gray-700">
          Aceitar pagamento parcelado no cartão de crédito?
        </p>
        <p className="text-[11px] text-gray-500 mt-0.5">
          Você escolhe se o locatário poderá parcelar no cartão na hora de fechar o aluguel.
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <button
          type="button"
          onClick={() => {
            onChangePermite(false);
            onChangeMaxParcelas(1);
          }}
          className={`px-3 py-2.5 rounded-xl border text-xs font-semibold text-left transition ${
            !permiteParcelamento
              ? 'bg-blue-50 border-blue-500 text-blue-700'
              : 'bg-white border-gray-200 text-gray-600 hover:border-gray-300'
          }`}
        >
          Não — somente à vista (1x)
        </button>
        <button
          type="button"
          onClick={() => {
            onChangePermite(true);
            if (maxParcelas < 2) onChangeMaxParcelas(6);
          }}
          className={`px-3 py-2.5 rounded-xl border text-xs font-semibold text-left transition ${
            permiteParcelamento
              ? 'bg-blue-50 border-blue-500 text-blue-700'
              : 'bg-white border-gray-200 text-gray-600 hover:border-gray-300'
          }`}
        >
          Sim — permitir parcelamento
        </button>
      </div>

      {permiteParcelamento && (
        <div className="space-y-2 pt-1">
          <div className="flex items-center justify-between gap-3">
            <label htmlFor="max-parcelas-select" className="text-xs font-medium text-gray-700">
              Máximo de parcelas permitido
            </label>
            <select
              id="max-parcelas-select"
              value={maxParcelas >= 2 ? maxParcelas : 6}
              onChange={(e) => onChangeMaxParcelas(Number(e.target.value))}
              className="border border-gray-300 rounded-lg px-3 py-1.5 text-xs font-semibold text-gray-800 bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              {Array.from({ length: 11 }, (_, i) => i + 2).map((n) => (
                <option key={n} value={n}>
                  Até {n}x
                </option>
              ))}
            </select>
          </div>
          <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 flex items-start gap-1.5">
            <CircleAlert className="w-3.5 h-3.5 flex-shrink-0 mt-0.5 text-amber-600" />
            <span>
              Atenção: se a sua conta do Mercado Pago estiver configurada para oferecer &ldquo;parcelamento sem juros&rdquo;, o Mercado Pago pode descontar os juros de parcelamento do seu recebimento.
            </span>
          </p>
        </div>
      )}
    </div>
  );
}

// ── Indisponibilidade ─────────────────────────────────────────────────────────

const MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
const DIAS_SEMANA = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const DIAS_RECORRENTES = [
  { inicial: 'D', nome: 'Domingo' }, { inicial: 'S', nome: 'Segunda' }, { inicial: 'T', nome: 'Terça' },
  { inicial: 'Q', nome: 'Quarta' }, { inicial: 'Q', nome: 'Quinta' }, { inicial: 'S', nome: 'Sexta' },
  { inicial: 'S', nome: 'Sábado' },
];

const pad = (n: number) => String(n).padStart(2, '0');
export const dataLocalISO = (d: Date = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** Último dia em que o anúncio vale, ou um ano a partir de hoje para um anúncio novo. */
export function fimPadraoAnuncio(hoje: Date = new Date()): string {
  const d = new Date(hoje.getFullYear() + 1, hoje.getMonth(), hoje.getDate());
  return dataLocalISO(d);
}

/**
 * Calendário e dias da semana indisponíveis. Recusa a mudança que deixaria o
 * anúncio sem nenhum dia livre num mês até `fim`, e explica o motivo.
 */
export function IndisponibilidadeAnuncio({
  datas, onChange, fim, hoje = new Date(),
}: {
  datas: string[];
  onChange: (datas: string[]) => void;
  /** Último dia do anúncio ('AAAA-MM-DD'). */
  fim: string;
  hoje?: Date;
}) {
  const hojeStr = dataLocalISO(hoje);
  const [mes, setMes] = useState(hoje.getMonth());
  const [ano, setAno] = useState(hoje.getFullYear());
  const [aviso, setAviso] = useState<string | null>(null);

  const anoFim = Number(fim.slice(0, 4));
  const mesFim = Number(fim.slice(5, 7)) - 1;
  const podeVoltar = ano > hoje.getFullYear() || (ano === hoje.getFullYear() && mes > hoje.getMonth());
  const podeAvancar = ano < anoFim || (ano === anoFim && mes < mesFim);

  const recorrentes = new Set(datas.filter((d) => d.startsWith('REC:')).map((d) => Number(d.slice(4))));
  const situacaoAtual = verificarIndisponibilidade(datas, hojeStr, fim);

  const aplicar = (proximas: string[], liberando: boolean) => {
    if (!liberando) {
      const r = verificarIndisponibilidade(proximas, hojeStr, fim);
      if (!r.ok) { setAviso(r.mensagem); return; }
    }
    setAviso(null);
    onChange(proximas);
  };

  const alternarDia = (dia: number) => {
    const chave = `${ano}-${pad(mes + 1)}-${pad(dia)}`;
    if (chave < hojeStr || chave > fim) return;
    if (recorrentes.has(new Date(ano, mes, dia).getDay())) return;
    const marcado = datas.includes(chave);
    aplicar(marcado ? datas.filter((x) => x !== chave) : [...datas, chave], marcado);
  };

  const alternarRecorrente = (semana: number) => {
    const sentinela = `REC:${semana}`;
    if (datas.includes(sentinela)) {
      aplicar(datas.filter((d) => d !== sentinela), true);
      return;
    }
    // Ao bloquear o dia da semana, as datas avulsas do mesmo dia deixam de ser necessárias.
    const semAvulsas = datas.filter((d) => d.startsWith('REC:') || new Date(`${d}T12:00:00`).getDay() !== semana);
    aplicar([...semAvulsas, sentinela], false);
  };

  const mover = (delta: number) => {
    const total = ano * 12 + mes + delta;
    setAno(Math.floor(total / 12));
    setMes(((total % 12) + 12) % 12);
  };

  const primeiroDia = new Date(ano, mes, 1).getDay();
  const totalDias = new Date(ano, mes + 1, 0).getDate();
  const celulas: (number | null)[] = [...Array(primeiroDia).fill(null), ...Array.from({ length: totalDias }, (_, i) => i + 1)];
  const especificas = datas.filter((d) => !d.startsWith('REC:') && !recorrentes.has(new Date(`${d}T12:00:00`).getDay()));
  const mensagem = aviso ?? (situacaoAtual.ok ? null : situacaoAtual.mensagem);
  const [fa, fm, fd] = fim.split('-');

  return (
    <div>
      <p className="text-xs text-gray-400 mb-4">
        Toque nas datas para marcá-las como indisponíveis. O anúncio vale até {fd}/{fm}/{fa}; cada mês precisa de pelo menos um dia livre.
      </p>
      <div className="max-w-xs">
        <div className="flex items-center justify-between mb-2">
          <button type="button" onClick={() => mover(-1)} disabled={!podeVoltar} aria-label="Mês anterior"
            className="w-7 h-7 rounded-full hover:bg-gray-100 flex items-center justify-center disabled:opacity-30 disabled:hover:bg-transparent">
            <ChevronLeft className="w-3.5 h-3.5 text-gray-500" />
          </button>
          <span className="text-xs font-semibold text-gray-700" aria-live="polite">{MESES[mes]} {ano}</span>
          <button type="button" onClick={() => mover(1)} disabled={!podeAvancar} aria-label="Próximo mês"
            className="w-7 h-7 rounded-full hover:bg-gray-100 flex items-center justify-center disabled:opacity-30 disabled:hover:bg-transparent">
            <ChevronRight className="w-3.5 h-3.5 text-gray-500" />
          </button>
        </div>
        <div className="grid grid-cols-7 gap-0.5 mb-0.5">
          {DIAS_SEMANA.map((d) => <div key={d} className="text-center text-[9px] font-semibold text-gray-400">{d}</div>)}
        </div>
        <div className="grid grid-cols-7 gap-0.5">
          {celulas.map((dia, i) => {
            if (!dia) return <div key={i} />;
            const chave = `${ano}-${pad(mes + 1)}-${pad(dia)}`;
            const foraDoPeriodo = chave < hojeStr || chave > fim;
            const ehRecorrente = recorrentes.has(new Date(ano, mes, dia).getDay());
            const indisponivel = datas.includes(chave) || ehRecorrente;
            return (
              <button
                type="button"
                key={i}
                onClick={() => alternarDia(dia)}
                disabled={foraDoPeriodo || ehRecorrente}
                aria-pressed={indisponivel}
                aria-label={`${dia} de ${MESES[mes]}${indisponivel ? ', indisponível' : ''}`}
                title={ehRecorrente ? 'Indisponível pelo dia da semana' : foraDoPeriodo && chave > fim ? 'Depois do fim do anúncio' : undefined}
                className={`h-6 rounded text-[10px] font-medium transition ${
                  foraDoPeriodo ? 'text-gray-300 cursor-not-allowed'
                    : ehRecorrente ? 'bg-red-100 text-red-400 border border-red-200 cursor-not-allowed'
                    : indisponivel ? 'bg-red-100 text-red-600 border border-red-200'
                    : 'hover:bg-blue-50 text-gray-700 border border-transparent'}`}
              >
                {dia}
              </button>
            );
          })}
        </div>
        <div className="flex gap-4 mt-2 text-[10px] text-gray-400">
          <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded bg-red-100 border border-red-200 inline-block" /> Indisponível</span>
          <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded bg-white border border-gray-200 inline-block" /> Disponível</span>
        </div>
      </div>
      {especificas.length > 0 && (
        <p className="text-xs text-red-500 mt-3">
          {especificas.length === 1 ? '1 data específica marcada' : `${especificas.length} datas específicas marcadas`} como indisponível.
        </p>
      )}

      <div className="mt-5 border-t border-gray-100 pt-4">
        <p className="text-xs font-semibold text-gray-500 uppercase tracking-wider mb-3">Indisponibilidade recorrente</p>
        <div className="flex gap-1.5" role="group" aria-label="Dias da semana sempre indisponíveis">
          {DIAS_RECORRENTES.map(({ inicial, nome }, semana) => {
            const ativo = recorrentes.has(semana);
            return (
              <button
                key={nome}
                type="button"
                title={nome}
                aria-label={nome}
                aria-pressed={ativo}
                onClick={() => alternarRecorrente(semana)}
                className={`w-9 h-9 rounded-lg text-sm font-bold transition select-none ${
                  ativo ? 'bg-blue-600 text-white shadow-sm' : 'bg-gray-700 text-white hover:bg-gray-600'}`}
              >
                {inicial}
              </button>
            );
          })}
        </div>
        {recorrentes.size > 0 && (
          <p className="text-xs text-blue-600 mt-2">
            {DIAS_RECORRENTES.filter((_, i) => recorrentes.has(i)).map((d) => d.nome).join(', ')} bloqueado(s) toda semana.
          </p>
        )}
      </div>

      {mensagem && (
        <p role="alert" className="mt-3 flex items-start gap-1.5 text-xs font-medium text-red-600 bg-red-50 border border-red-100 rounded-lg px-3 py-2">
          <CircleAlert className="w-4 h-4 flex-shrink-0" aria-hidden="true" />
          {mensagem}
        </p>
      )}
    </div>
  );
}
