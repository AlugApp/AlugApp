import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import ReclamacoesDoAluguel, { AluguelDaReclamacao } from '../reclamacao/ReclamacoesDoAluguel';
import { buscarValoresContrato, listarReclamacoes, MENSAGEM_ERRO_CARREGAR } from '../../lib/reclamacoes';

jest.mock('../../lib/reclamacoes', () => ({
  ...jest.requireActual('../../lib/reclamacoes'),
  listarReclamacoes: jest.fn(),
  buscarValoresContrato: jest.fn(),
}));
jest.mock('../../lib/supabaseClient', () => ({ supabase: {} }));

const listar = listarReclamacoes as jest.Mock;
const valores = buscarValoresContrato as jest.Mock;

/** Aluguel 30 pago (aprovado): Ana (2) é a locadora e Bruno (5) quem alugou. */
const aluguel = (a: Partial<AluguelDaReclamacao> = {}): AluguelDaReclamacao => ({
  idsolicitacao: 30,
  status: 'aprovado',
  idlocador: 2,
  idlocatario: 5,
  data_inicio_prevista: '2027-01-10',
  data_fim_prevista: '2027-01-12',
  hash_contrato_visto: 'd'.repeat(64),
  ...a,
});

beforeEach(() => {
  listar.mockReset();
  valores.mockReset();
  listar.mockRejectedValue(new Error(MENSAGEM_ERRO_CARREGAR));
  valores.mockResolvedValue(null);
});

// RF051 e RF052 — O aviso de erro de leitura dos estornos não some no aluguel pago
describe('ReclamacoesDoAluguel: erro de leitura antes da entrega (RF051, RF052)', () => {
  test('[AUT-252] no status aprovado, o erro de leitura dos estornos aparece pela versão do contrato do aluguel, sem travar a tela', async () => {
    // Contrato v3 lido pelo Chat: os valores do contrato não são lidos aqui, e o aviso aparece.
    const v3 = render(
      <ReclamacoesDoAluguel aluguel={aluguel()} meuId={2} onAtualizarAluguel={jest.fn()} versaoContrato={3} />
    );
    expect(await screen.findByText(MENSAGEM_ERRO_CARREGAR)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Tentar de novo' })).toBeEnabled();
    expect(valores).not.toHaveBeenCalled();
    v3.unmount();

    // Contrato v2 (sem reclamação pelo app): nenhum aviso.
    const v2 = render(
      <ReclamacoesDoAluguel aluguel={aluguel()} meuId={2} onAtualizarAluguel={jest.fn()} versaoContrato={2} />
    );
    await waitFor(() => expect(listar).toHaveBeenCalledTimes(2));
    expect(screen.queryByText(MENSAGEM_ERRO_CARREGAR)).toBeNull();
    v2.unmount();

    // Sem a versão (o resumo do contrato não carregou): pedido com contrato avisa; sem contrato, não.
    const semVersao = render(<ReclamacoesDoAluguel aluguel={aluguel()} meuId={2} onAtualizarAluguel={jest.fn()} />);
    expect(await screen.findByText(MENSAGEM_ERRO_CARREGAR)).toBeInTheDocument();
    semVersao.unmount();

    const semContrato = render(
      <ReclamacoesDoAluguel aluguel={aluguel({ hash_contrato_visto: null })} meuId={2} onAtualizarAluguel={jest.fn()} />
    );
    await waitFor(() => expect(listar).toHaveBeenCalledTimes(4));
    expect(screen.queryByText(MENSAGEM_ERRO_CARREGAR)).toBeNull();
    semContrato.unmount();

    // O Chat pede outra leitura (refreshKey) e fica sabendo de cada leitura (onRecarregar).
    listar.mockResolvedValue({ reclamacoes: [], propostas: [], estornos: [] });
    const onRecarregar = jest.fn();
    const tela = render(
      <ReclamacoesDoAluguel
        aluguel={aluguel()}
        meuId={2}
        onAtualizarAluguel={jest.fn()}
        versaoContrato={3}
        refreshKey={0}
        onRecarregar={onRecarregar}
      />
    );
    await waitFor(() => expect(listar).toHaveBeenCalledTimes(5));
    tela.rerender(
      <ReclamacoesDoAluguel
        aluguel={aluguel()}
        meuId={2}
        onAtualizarAluguel={jest.fn()}
        versaoContrato={3}
        refreshKey={1}
        onRecarregar={onRecarregar}
      />
    );
    await waitFor(() => expect(listar).toHaveBeenCalledTimes(6));
    expect(onRecarregar).toHaveBeenCalledTimes(2);
    expect(screen.queryByText(MENSAGEM_ERRO_CARREGAR)).toBeNull();
  });

  test('[AUT-275] se só a leitura do contrato falha, os botões de reclamar não somem calados: aparece o erro com "Tentar de novo"', async () => {
    // Bruno (5) aguarda a entrega, antes do início: pode dizer "Recebi com problema".
    const esperando = aluguel({ status: 'aguardando_entrega', data_inicio_prevista: '2099-01-10', data_fim_prevista: '2099-01-12' });
    listar.mockResolvedValue({ reclamacoes: [], propostas: [], estornos: [] });
    valores.mockRejectedValueOnce(new Error(MENSAGEM_ERRO_CARREGAR));
    valores.mockResolvedValue({ versaoNumero: 3, valorAluguel: 10000, valorReposicao: 50000, diariaAtraso: 2000, exigeVideo: false });
    render(<ReclamacoesDoAluguel aluguel={esperando} meuId={5} onAtualizarAluguel={jest.fn()} />);

    expect(await screen.findByText(MENSAGEM_ERRO_CARREGAR)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Recebi com problema' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }));
    expect(await screen.findByRole('button', { name: 'Recebi com problema' })).toBeInTheDocument();
    expect(screen.queryByText(MENSAGEM_ERRO_CARREGAR)).toBeNull();
    expect(valores).toHaveBeenCalledTimes(2);
  });
});
