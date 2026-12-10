import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import ModalAbrirReclamacao from '../reclamacao/ModalAbrirReclamacao';
import { abrirReclamacao, buscarProvasSemReclamacao } from '../../lib/reclamacoes';
import type { DadosJanela } from '../../lib/reclamacaoRegras';

jest.mock('../../lib/reclamacoes', () => ({
  abrirReclamacao: jest.fn(),
  buscarProvasSemReclamacao: jest.fn(),
}));
// A câmera é da Entrega 2: aqui basta saber com que momento ela abre e que avisa ao concluir.
jest.mock('../RegistroProvas', () => (props: any) => (
  <div>
    <p>{`Câmera: ${props.momento}${props.exigeVideo ? ' com vídeo' : ''}`}</p>
    <button type="button" onClick={props.onConcluido}>
      Provas registradas
    </button>
  </div>
));

const mockAbrir = abrirReclamacao as jest.Mock;
const mockProvas = buscarProvasSemReclamacao as jest.Mock;

const VALORES = { valorAluguel: 10000, valorReposicao: 60000, diariaAtraso: 2000, exigeVideo: false };

const janelaLocatario = (agora: string): DadosJanela => ({
  status: 'aguardando_entrega',
  papel: 'locatario',
  agora: new Date(agora),
  dataInicio: '2027-01-10',
  dataFim: '2027-01-15',
  entregaRegistradaEm: '2027-01-08T15:00:00-03:00',
  devolucaoInformadaEm: null,
});

const janelaLocador = (agora: string): DadosJanela => ({
  status: 'aguardando_devolucao',
  papel: 'locador',
  agora: new Date(agora),
  dataInicio: '2027-01-05',
  dataFim: '2027-01-10',
  entregaRegistradaEm: '2027-01-04T15:00:00-03:00',
  devolucaoInformadaEm: '2027-01-12T10:00:00-03:00',
});

function abrirModal(janela: DadosJanela, extras: Partial<React.ComponentProps<typeof ModalAbrirReclamacao>> = {}) {
  const onAberta = jest.fn();
  render(
    <ModalAbrirReclamacao
      idsolicitacao={30}
      autor={2}
      janela={janela}
      valores={VALORES}
      onAberta={onAberta}
      onFechar={jest.fn()}
      {...extras}
    />
  );
  return { onAberta };
}

// RF051 — Reclamação dos dois lados
describe('Abrir reclamação (RF051)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockProvas.mockResolvedValue([]);
  });

  test('[AUT-216] só oferece os motivos da janela e mostra o teto', async () => {
    abrirModal(janelaLocador('2027-01-13T10:00:00-03:00'));
    await waitFor(() => expect(mockProvas).toHaveBeenCalledWith(30, 2, 'reclamacao'));

    expect(screen.getByRole('checkbox', { name: 'Voltou com dano' })).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Devolvido com atraso' })).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Não foi devolvido' })).toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: 'Chegou sem funcionar' })).toBeNull();
    expect(screen.queryByRole('checkbox', { name: 'Não foi entregue' })).toBeNull();

    // Devolução 2 dias depois do fim: atraso = 2 diárias; dano soma a reposição.
    fireEvent.click(screen.getByRole('checkbox', { name: 'Devolvido com atraso' }));
    expect(screen.getByText('Teto: R$ 40,00')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Voltou com dano' }));
    expect(screen.getByText('Teto: R$ 640,00')).toBeInTheDocument();
    // "Não foi devolvido" não combina com dano e atraso.
    fireEvent.click(screen.getByRole('checkbox', { name: 'Não foi devolvido' }));
    expect(screen.getByRole('checkbox', { name: 'Voltou com dano' })).not.toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Devolvido com atraso' })).not.toBeChecked();
    cleanup();

    // Locatário antes do início: só "Chegou sem funcionar"; o teto é o valor do aluguel.
    abrirModal(janelaLocatario('2027-01-09T12:00:00-03:00'), { motivoInicial: 'nao_funciona' });
    await waitFor(() => expect(mockProvas).toHaveBeenCalled());

    expect(screen.getByRole('checkbox', { name: 'Chegou sem funcionar' })).toBeChecked();
    expect(screen.queryByRole('checkbox', { name: 'Não foi entregue' })).toBeNull();
    expect(screen.getByText('Teto: R$ 100,00')).toBeInTheDocument();
  });

  test('[AUT-217] exige prova em dano/não funciona antes de habilitar "Abrir reclamação"', async () => {
    mockAbrir.mockResolvedValue({ ok: true, id: 77 });
    const { onAberta } = abrirModal(janelaLocatario('2027-01-10T12:00:00-03:00'), { motivoInicial: 'nao_funciona' });
    await waitFor(() => expect(mockProvas).toHaveBeenCalled());

    fireEvent.change(screen.getByLabelText('O que aconteceu'), { target: { value: 'Não liga.' } });
    fireEvent.change(screen.getByLabelText('Valor pedido (R$)'), { target: { value: '100,00' } });
    const abrir = screen.getByRole('button', { name: 'Abrir reclamação' });
    expect(abrir).toBeDisabled();
    expect(screen.getByText('Registre a foto do item para abrir a reclamação.')).toBeInTheDocument();

    // Registra a foto pela câmera do app (momento "reclamacao").
    mockProvas.mockResolvedValue([{ id: 'prova-1', tipo: 'foto' }]);
    fireEvent.click(screen.getByRole('button', { name: 'Registrar provas' }));
    expect(screen.getByText('Câmera: reclamacao')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Provas registradas' }));
    await waitFor(() => expect(abrir).toBeEnabled());

    fireEvent.click(abrir);
    await waitFor(() => expect(onAberta).toHaveBeenCalledWith(77));
    expect(mockAbrir).toHaveBeenCalledWith({
      idsolicitacao: 30,
      motivos: ['nao_funciona'],
      descricao: 'Não liga.',
      valorCentavos: 10000,
      mensagem: '',
      evidencias: ['prova-1'],
    });
    cleanup();

    // Com vídeo exigido, só a foto não basta; "não entregue" não exige prova.
    mockProvas.mockResolvedValue([{ id: 'prova-1', tipo: 'foto' }]);
    abrirModal(janelaLocatario('2027-01-10T12:00:00-03:00'), {
      motivoInicial: 'nao_funciona',
      valores: { ...VALORES, exigeVideo: true },
    });
    await waitFor(() => expect(screen.getByText('Foto registrada')).toBeInTheDocument());
    fireEvent.change(screen.getByLabelText('O que aconteceu'), { target: { value: 'Não liga.' } });
    fireEvent.change(screen.getByLabelText('Valor pedido (R$)'), { target: { value: '50' } });
    expect(screen.getByRole('button', { name: 'Abrir reclamação' })).toBeDisabled();
    expect(screen.getByText('Registre o vídeo do item para abrir a reclamação.')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('checkbox', { name: 'Não foi entregue' }));
    expect(screen.getByRole('checkbox', { name: 'Chegou sem funcionar' })).not.toBeChecked();
    expect(screen.getByRole('button', { name: 'Abrir reclamação' })).toBeEnabled();
  });

  test('[AUT-218] bloqueia valor acima do teto com a mensagem exata', async () => {
    abrirModal(janelaLocador('2027-01-13T10:00:00-03:00'), { valores: { ...VALORES, valorReposicao: 56000 } });
    await waitFor(() => expect(mockProvas).toHaveBeenCalled());

    fireEvent.click(screen.getByRole('checkbox', { name: 'Não foi devolvido' }));
    expect(screen.getByText('Teto: R$ 600,00')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('O que aconteceu'), { target: { value: 'Não voltou.' } });
    fireEvent.change(screen.getByLabelText('Valor pedido (R$)'), { target: { value: '600,01' } });

    expect(screen.getByText('Informe um valor entre R$ 0,01 e o teto de R$ 600,00.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Abrir reclamação' })).toBeDisabled();

    fireEvent.change(screen.getByLabelText('Valor pedido (R$)'), { target: { value: '0' } });
    expect(screen.getByText('Informe um valor entre R$ 0,01 e o teto de R$ 600,00.')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Valor pedido (R$)'), { target: { value: '10,555' } });
    expect(screen.getByText('Use um valor em centavos inteiros.')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Valor pedido (R$)'), { target: { value: '600,00' } });
    expect(screen.queryByRole('alert')).toBeNull();
    mockAbrir.mockResolvedValue({ ok: true, id: 78 });
    fireEvent.click(screen.getByRole('button', { name: 'Abrir reclamação' }));
    await waitFor(() => expect(mockAbrir).toHaveBeenCalledWith(expect.objectContaining({ motivos: ['nao_devolvido'], valorCentavos: 60000 })));
  });
});
