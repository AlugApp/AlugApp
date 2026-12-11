import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

// Cada consulta ao banco vira uma "chamada" (tabela, operação, valores, filtros);
// mockResponder decide a resposta. Os uploads do Storage ficam em mockUploads.
const mockChamadas: any[] = [];
const mockUploads: string[] = [];
let mockResponder: (c: any) => any = () => ({ data: null, error: null });
let mockUpload: (nome: string) => any = () => ({ error: null });

jest.mock('../../lib/supabaseClient', () => ({
  supabase: {
    from: (tabela: string) => {
      const chamada: any = { tabela, op: 'select', filtros: [] };
      const c: any = {};
      c.select = () => c;
      c.insert = (v: any) => { chamada.op = 'insert'; chamada.valores = v; return c; };
      c.update = (v: any) => { chamada.op = 'update'; chamada.valores = v; return c; };
      c.delete = () => { chamada.op = 'delete'; return c; };
      c.eq = (coluna: string, valor: any) => { chamada.filtros.push([coluna, valor]); return c; };
      ['order', 'is', 'in', 'neq', 'gt', 'gte', 'lte', 'or', 'limit', 'single', 'maybeSingle'].forEach((m) => { c[m] = () => c; });
      c.then = (ok: any, ko: any) => {
        mockChamadas.push(chamada);
        return Promise.resolve(mockResponder(chamada)).then(ok, ko);
      };
      return c;
    },
    storage: {
      from: () => ({
        upload: (nome: string) => { mockUploads.push(nome); return Promise.resolve(mockUpload(nome)); },
      }),
    },
    rpc: () => Promise.resolve({ data: null, error: null }),
  },
}));
jest.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'uuid-eu' }, profile: { id: 2 } }),
}));
jest.mock('../../hooks/useGeolocation', () => ({
  useGeolocation: () => ({
    latitude: null, loading: false, error: null, requestLocation: jest.fn(),
    getPosition: () => Promise.resolve({ latitude: -15.8, longitude: -47.9 }),
  }),
}));
jest.mock('../../hooks/useTaxaAlugapp', () => ({ useTaxaAlugapp: () => ({ bps: 1000, variaPorMeio: false }) }));
jest.mock('../../components/Cabecalho', () => () => null);

import EditarItem from '../EditarItem';
import DialogoHost from '../../components/DialogoHost';
import { registrarVoltar, tratarVoltar } from '../../lib/voltar';

const ITEM = {
  iditem: 7, nome: 'Furadeira', descricao: 'Furadeira 800W', idcategoria: 1, estado: 'Usado',
  valor_aluguel_diario: 25, valor_aluguel_semana: 157.5, valor_aluguel_mensal: 600,
  adicionais: [], datas_indisponiveis: [], permite_parcelamento: false, max_parcelas: 1,
  expira_em: new Date(Date.now() + 200 * 86_400_000).toISOString(),
  valor_reposicao: 1500, diaria_atraso: 25, aviso_sem_caucao_aceito_em: '2026-12-01T00:00:00Z', exige_video: false,
  idlocador: 'uuid-eu',
};
let mockFalhaDelete = false;

const respostaPadrao = (c: any) => {
  if (c.tabela === 'categoria') return { data: [{ idcategoria: 1, nome_categoria: 'Ferramentas' }], error: null };
  if (c.tabela === 'item' && c.op === 'select') return { data: ITEM, error: null };
  if (c.tabela === 'item' && c.op === 'update') return { data: [ITEM], error: null };
  if (c.tabela === 'fotoitem' && c.op === 'select') {
    return {
      data: [
        { idfoto: 11, iditem: 7, url_foto: 'https://ci-placeholder.supabase.co/storage/v1/object/public/items/7-1-1', ordem_exibicao: 1 },
        { idfoto: 12, iditem: 7, url_foto: 'https://ci-placeholder.supabase.co/storage/v1/object/public/items/7-1-2', ordem_exibicao: 2 },
      ],
      error: null,
    };
  }
  if (c.tabela === 'fotoitem' && c.op === 'delete') return { data: null, error: mockFalhaDelete ? { message: 'Failed to fetch' } : null };
  if (c.tabela === 'fotoitem' && c.op === 'insert') return { data: { idfoto: 99 }, error: null };
  return { data: null, error: null };
};

const chamadas = (tabela: string, op: string) => mockChamadas.filter((c) => c.tabela === tabela && c.op === op);

beforeAll(() => {
  (global.URL as any).createObjectURL = jest.fn(() => 'blob:foto');
});

beforeEach(() => {
  mockChamadas.length = 0;
  mockUploads.length = 0;
  mockFalhaDelete = false;
  mockResponder = respostaPadrao;
  mockUpload = () => ({ error: null });
});

// Varredura do front-end, lote 2 (A5, A6, M1): fotos do Editar Anúncio
describe('Fotos no Editar Anúncio (A5, A6)', () => {
  test('[AUT-280] o X só marca a foto "a remover": nada sai do banco, Cancelar não apaga, toque duplo não tira duas e o anúncio exige uma foto', async () => {
    const onGoBack = jest.fn();
    render(<EditarItem id={7} onGoBack={onGoBack} />);
    const x1 = await screen.findByRole('button', { name: 'Remover foto 1' });

    // Toque duplo no mesmo X: a primeira marca, a segunda não acha outro X no lugar.
    fireEvent.click(x1);
    fireEvent.click(x1);
    expect(screen.getByText('1 foto marcada para remover: ela sai do anúncio quando você salvar.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Remover foto 1' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Remover foto 2' })).toBeInTheDocument();
    expect(screen.getByText('Será removida')).toBeInTheDocument();
    expect(chamadas('fotoitem', 'delete')).toHaveLength(0);

    // Cancelar volta sem ter apagado nada.
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
    expect(onGoBack).toHaveBeenCalledTimes(1);
    expect(chamadas('fotoitem', 'delete')).toHaveLength(0);

    // Sem nenhuma foto que fica, não salva.
    fireEvent.click(screen.getByRole('button', { name: 'Remover foto 2' }));
    fireEvent.click(screen.getByRole('button', { name: 'Salvar Alterações' }));
    expect(await screen.findByText('O anúncio precisa de pelo menos uma foto.')).toBeInTheDocument();
    expect(chamadas('item', 'update')).toHaveLength(0);

    // "Desfazer" devolve a foto.
    fireEvent.click(screen.getByRole('button', { name: 'Desfazer a remoção da foto 1' }));
    expect(screen.getByRole('button', { name: 'Remover foto 1' })).toBeInTheDocument();
    expect(chamadas('fotoitem', 'delete')).toHaveLength(0);
  });

  test('[AUT-281] ao salvar, foto que não sobe ou não sai é avisada pelo número, "Tentar de novo" salva de novo sem repetir o que já foi e, no sucesso, o botão fica travado', async () => {
    const { container } = render(<EditarItem id={7} onGoBack={jest.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Remover foto 1' }));
    const arquivo = new File(['x'], 'nova.jpg', { type: 'image/jpeg' });
    fireEvent.change(container.querySelector('input[type="file"]') as HTMLInputElement, { target: { files: [arquivo] } });
    expect(screen.getByRole('button', { name: 'Remover foto 3' })).toBeInTheDocument();

    // Rede ruim: a foto nova não sobe e a removida não sai.
    mockUpload = () => ({ error: { message: 'Failed to fetch' } });
    mockFalhaDelete = true;
    fireEvent.click(screen.getByRole('button', { name: 'Salvar Alterações' }));

    const aviso = await screen.findByRole('alert');
    expect(aviso).toHaveTextContent(
      'As alterações do anúncio foram salvas, mas a foto 3 não subiu e a foto 1 não foi removida. Verifique a conexão e toque em "Tentar de novo".'
    );
    expect(screen.queryByText(/atualizado com sucesso/)).toBeNull();
    expect(screen.getByText('Não enviada')).toBeInTheDocument();
    expect(screen.getByText('Será removida')).toBeInTheDocument();
    // A foto que fica foi para a posição 1 antes de apagar a outra.
    expect(chamadas('fotoitem', 'update').map((c) => c.valores.ordem_exibicao)).toEqual([1011, 1012, 1]);
    expect(chamadas('fotoitem', 'delete')[0].filtros).toEqual([['idfoto', 11]]);

    // Conexão de volta: salva de novo (o anúncio e as fotos que faltaram).
    mockUpload = () => ({ error: null });
    mockFalhaDelete = false;
    fireEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }));

    expect(await screen.findByText('Anúncio atualizado com sucesso!')).toBeInTheDocument();
    expect(chamadas('item', 'update')).toHaveLength(2);
    expect(chamadas('fotoitem', 'insert')).toHaveLength(1);
    expect(chamadas('fotoitem', 'insert')[0].valores).toEqual([expect.objectContaining({ iditem: 7, ordem_exibicao: 2 })]);
    expect(chamadas('fotoitem', 'delete').map((c) => c.filtros)).toEqual([[['idfoto', 11]], [['idfoto', 11]]]);
    expect(screen.queryByText('Será removida')).toBeNull();

    // M1: depois do sucesso o botão não volta a ficar ativo.
    const botao = screen.getByRole('button', { name: 'Alterações salvas' });
    expect(botao).toBeDisabled();
    fireEvent.click(botao);
    await waitFor(() => expect(chamadas('item', 'update')).toHaveLength(2));
  });
});

// A11 da varredura do front-end (lote 3): botão voltar do Android e do navegador
describe('Botão voltar no Editar Anúncio (A11)', () => {
  test('[AUT-323] sem alteração o voltar sai direto; com alteração não salva (ou foto pendente depois de salvar), pergunta; salvo, sai direto', async () => {
    // Faz o papel do App: a tela anterior.
    const saidas: string[] = [];
    const pararTelaAnterior = registrarVoltar(() => {
      saidas.push('tela anterior');
    }, 'tela');
    render(
      <>
        <EditarItem id={7} onGoBack={jest.fn()} />
        <DialogoHost />
      </>,
    );
    await screen.findByRole('button', { name: 'Remover foto 1' });

    // Aberto e sem mudança: sai direto.
    act(() => { tratarVoltar(); });
    expect(saidas).toEqual(['tela anterior']);

    // Título mudado: pergunta; "Continuar editando" fica.
    fireEvent.change(screen.getByDisplayValue('Furadeira'), { target: { name: 'nome', value: 'Furadeira nova' } });
    act(() => { tratarVoltar(); });
    const pergunta = await screen.findByRole('alertdialog', { name: 'Sair sem salvar?' });
    fireEvent.click(within(pergunta).getByRole('button', { name: 'Continuar editando' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(saidas).toHaveLength(1);

    // Desfeita a mudança, sai direto de novo.
    fireEvent.change(screen.getByDisplayValue('Furadeira nova'), { target: { name: 'nome', value: 'Furadeira' } });
    act(() => { tratarVoltar(); });
    expect(saidas).toHaveLength(2);

    // Salvou os campos, mas a foto marcada não saiu: ainda há o que perder.
    fireEvent.click(screen.getByRole('button', { name: 'Remover foto 1' }));
    mockFalhaDelete = true;
    fireEvent.click(screen.getByRole('button', { name: 'Salvar Alterações' }));
    await screen.findByText(/As alterações do anúncio foram salvas, mas a foto 1 não foi removida/);
    act(() => { tratarVoltar(); });
    fireEvent.click(within(await screen.findByRole('alertdialog', { name: 'Sair sem salvar?' })).getByRole('button', { name: 'Continuar editando' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(saidas).toHaveLength(2);

    // Tudo salvo: o voltar sai direto.
    mockFalhaDelete = false;
    fireEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }));
    await screen.findByText('Anúncio atualizado com sucesso!');
    act(() => { tratarVoltar(); });
    expect(saidas).toHaveLength(3);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    pararTelaAnterior();
  });
});

// Revisão do lote 3: voltar durante o salvar e saída automática depois dele
describe('Voltar durante o salvar (A11)', () => {
  test('[AUT-326] salvando, o voltar fica segurado e sair da página pede o aviso do navegador; salvo, a saída automática acontece com a tela aberta', async () => {
    const sairDaPagina = () => {
      const evento = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(evento);
      return evento.defaultPrevented;
    };
    let liberarUpdate: () => void = () => {};
    mockResponder = (c) => (c.tabela === 'item' && c.op === 'update'
      ? new Promise((resolver) => { liberarUpdate = () => resolver(respostaPadrao(c)); })
      : respostaPadrao(c));
    const saidas: string[] = [];
    const pararTelaAnterior = registrarVoltar(() => {
      saidas.push('tela anterior');
    }, 'tela');
    const onGoBack = jest.fn();
    render(
      <>
        <EditarItem id={7} onGoBack={onGoBack} />
        <DialogoHost />
      </>,
    );
    await screen.findByRole('button', { name: 'Remover foto 1' });
    expect(sairDaPagina()).toBe(false);
    fireEvent.change(screen.getByDisplayValue('Furadeira'), { target: { name: 'nome', value: 'Furadeira nova' } });
    expect(sairDaPagina()).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Salvar Alterações' }));
    await screen.findByRole('button', { name: 'Salvando...' });
    await waitFor(() => expect(chamadas('item', 'update')).toHaveLength(1));
    act(() => { tratarVoltar(); });
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(saidas).toEqual([]);
    expect(sairDaPagina()).toBe(true);

    await act(async () => { liberarUpdate(); });
    expect(await screen.findByText('Anúncio atualizado com sucesso!')).toBeInTheDocument();
    expect(sairDaPagina()).toBe(false);
    // Com a tela ainda aberta, a saída automática acontece uma vez.
    await waitFor(() => expect(onGoBack).toHaveBeenCalledTimes(1), { timeout: 2500 });
    expect(saidas).toEqual([]);
    pararTelaAnterior();
  });
});
