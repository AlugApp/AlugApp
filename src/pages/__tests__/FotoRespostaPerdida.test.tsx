import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';

// fotoitem de mentira, com a posição única por anúncio do banco. Cada gravação
// em fotoitem tem um número (1, 2, ...): em mockPerder, a linha é gravada mas a
// resposta se perde no caminho; em mockNaoGravar, a gravação nem chega ao banco.
const mockLinhas: any[] = [];
const mockUploads: string[] = [];
const mockPerder = new Set<number>();
const mockNaoGravar = new Set<number>();
let mockGravacoes = 0;
let mockProximoId = 100;
let mockFalharBusca = false;

jest.mock('../../lib/supabaseClient', () => ({
  supabase: {
    from: (tabela: string) => {
      const consulta: any = { op: 'select', filtros: [], valores: null };
      const c: any = {};
      c.select = () => c;
      c.insert = (v: any) => { consulta.op = 'insert'; consulta.valores = v; return c; };
      c.update = (v: any) => { consulta.op = 'update'; consulta.valores = v; return c; };
      c.delete = () => { consulta.op = 'delete'; return c; };
      c.eq = (coluna: string, valor: any) => { consulta.filtros.push([coluna, valor]); return c; };
      ['order', 'is', 'in', 'neq', 'gt', 'gte', 'lte', 'or', 'limit', 'single', 'maybeSingle'].forEach((m) => { c[m] = () => c; });
      c.then = (ok: any, ko: any) => Promise.resolve(mockResponder(tabela, consulta)).then(ok, ko);
      return c;
    },
    storage: {
      from: () => ({
        upload: (nome: string) => { mockUploads.push(nome); return Promise.resolve({ error: null }); },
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

import CadastrarItem from '../CadastrarItem';
import EditarItem from '../EditarItem';
import { AVISO_SEM_CAUCAO } from '../../components/FormAnuncio';

const URL_FOTOS = 'https://ci-placeholder.supabase.co/storage/v1/object/public/items/';
const ITEM = {
  iditem: 7, nome: 'Furadeira', descricao: 'Furadeira 800W', idcategoria: 1, estado: 'Usado',
  valor_aluguel_diario: 25, valor_aluguel_semana: 157.5, valor_aluguel_mensal: 600,
  adicionais: [], datas_indisponiveis: [], permite_parcelamento: false, max_parcelas: 1,
  expira_em: new Date(Date.now() + 200 * 86_400_000).toISOString(),
  valor_reposicao: 1500, diaria_atraso: 25, aviso_sem_caucao_aceito_em: '2026-12-01T00:00:00Z', exige_video: false,
  idlocador: 'uuid-eu',
};
const FALHA_DE_REDE = { data: null, error: { message: 'TypeError: Failed to fetch' } };

function mockResponder(tabela: string, consulta: any) {
  const casa = (linha: any) => consulta.filtros.every(([coluna, valor]: [string, any]) => linha[coluna] === valor);
  const ocupada = (linha: any, ordem: number) =>
    mockLinhas.some((l) => l !== linha && l.iditem === linha.iditem && l.ordem_exibicao === ordem);
  if (tabela === 'categoria') return { data: [{ idcategoria: 1, nome_categoria: 'Ferramentas' }], error: null };
  if (tabela === 'item') {
    if (consulta.op === 'insert') return { data: { iditem: 50 }, error: null };
    if (consulta.op === 'update') return { data: [ITEM], error: null };
    return { data: ITEM, error: null };
  }
  if (tabela !== 'fotoitem') return { data: null, error: null };

  if (consulta.op === 'select') {
    if (mockFalharBusca && consulta.filtros.some(([coluna]: [string]) => coluna === 'url_foto')) return FALHA_DE_REDE;
    const linhas = mockLinhas.filter(casa).sort((a, b) => a.ordem_exibicao - b.ordem_exibicao);
    return { data: linhas.map((l) => ({ ...l })), error: null };
  }
  if (consulta.op === 'insert') {
    const numero = ++mockGravacoes;
    if (mockNaoGravar.has(numero)) return FALHA_DE_REDE;
    const linha = { idfoto: mockProximoId++, ...consulta.valores[0] };
    if (ocupada(linha, linha.ordem_exibicao)) return { data: null, error: { code: '23505', message: 'posição repetida' } };
    mockLinhas.push(linha);
    return mockPerder.has(numero) ? FALHA_DE_REDE : { data: { idfoto: linha.idfoto }, error: null };
  }
  if (consulta.op === 'update') {
    const alvos = mockLinhas.filter(casa);
    const ordem = consulta.valores.ordem_exibicao;
    if (alvos.some((a) => ocupada(a, ordem))) return { data: null, error: { code: '23505', message: 'posição repetida' } };
    alvos.forEach((a) => { a.ordem_exibicao = ordem; });
    return { data: null, error: null };
  }
  if (consulta.op === 'delete') {
    for (const linha of mockLinhas.filter(casa)) mockLinhas.splice(mockLinhas.indexOf(linha), 1);
    return { data: null, error: null };
  }
  return { data: null, error: null };
}

const foto = (nome: string) => new File(['x'], nome, { type: 'image/jpeg' });
const adicionarFotos = (container: HTMLElement, ...arquivos: File[]) =>
  fireEvent.change(container.querySelector('input[type="file"]') as HTMLInputElement, { target: { files: arquivos } });
const linhasDoAnuncio = (iditem: number) => mockLinhas.filter((l) => l.iditem === iditem);

/** Preenche tudo o que o Criar Anúncio pede, menos as fotos. */
async function preencher(container: HTMLElement) {
  await screen.findByRole('option', { name: 'Ferramentas' });
  const campo = (nome: string, valor: string) =>
    fireEvent.change(container.querySelector(`[name="${nome}"]`) as Element, { target: { name: nome, value: valor } });
  campo('nome', 'Furadeira 800W');
  campo('idcategoria', '1');
  campo('estado', 'Usado');
  campo('descricao', 'Furadeira com maleta');
  fireEvent.change(screen.getByLabelText(/Valor da diária/), { target: { value: '25' } });
  fireEvent.change(screen.getByLabelText(/Valor de reposição do item/), { target: { value: '2.000' } });
  fireEvent.click(screen.getByRole('checkbox', { name: AVISO_SEM_CAUCAO }));
}

beforeAll(() => {
  (global.URL as any).createObjectURL = jest.fn(() => 'blob:foto');
});

beforeEach(() => {
  mockLinhas.length = 0;
  mockUploads.length = 0;
  mockPerder.clear();
  mockNaoGravar.clear();
  mockGravacoes = 0;
  mockProximoId = 100;
  mockFalharBusca = false;
});

// Revisão do lote 2: a foto gravada com a resposta perdida subia de novo no "Tentar de novo"
describe('Foto gravada com a resposta perdida', () => {
  test('[AUT-305] "Tentar de novo" procura a foto já gravada antes de gravar de novo e reaproveita o arquivo já enviado, no Criar e no Editar', async () => {
    // Criar: a foto 2 foi gravada, mas a resposta não chegou; a 3 subiu ao Storage e a gravação não chegou ao banco.
    mockPerder.add(2);
    mockNaoGravar.add(3);
    const { container: telaCriar, unmount: sairDoCriar } = render(<CadastrarItem onGoBack={jest.fn()} />);
    await preencher(telaCriar);
    adicionarFotos(telaCriar, foto('a.jpg'), foto('b.jpg'), foto('c.jpg'));
    fireEvent.click(screen.getByRole('button', { name: 'Publicar Anúncio' }));
    expect(await screen.findByText(/O anúncio foi publicado, mas as fotos 2 e 3 não subiram/)).toBeInTheDocument();
    expect(linhasDoAnuncio(50)).toHaveLength(2);
    expect(mockUploads).toHaveLength(3);

    // A procura também falha: sem saber se a linha existe, não grava outra.
    mockFalharBusca = true;
    fireEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }));
    // O botão some durante o envio e volta no fim.
    expect(await screen.findByRole('button', { name: 'Tentar de novo' })).toBeInTheDocument();
    expect(screen.getByText(/O anúncio foi publicado, mas as fotos 2 e 3 não subiram/)).toBeInTheDocument();
    expect(mockGravacoes).toBe(3);
    expect(mockUploads).toHaveLength(3);

    // Rede de volta: a foto 2 é achada e conta como enviada; a 3 só grava a linha, com o mesmo arquivo.
    mockFalharBusca = false;
    fireEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }));
    expect(await screen.findByText('Anúncio publicado com sucesso!')).toBeInTheDocument();
    expect(mockUploads).toHaveLength(3);
    expect(mockGravacoes).toBe(4);
    const fotosCriadas = linhasDoAnuncio(50);
    expect(fotosCriadas.map((l) => l.ordem_exibicao).sort()).toEqual([1, 2, 3]);
    expect(new Set(fotosCriadas.map((l) => l.url_foto)).size).toBe(3);
    expect(fotosCriadas.map((l) => l.url_foto).sort()).toEqual(mockUploads.map((nome) => URL_FOTOS + nome).sort());
    sairDoCriar();

    // Editar: a foto nova é gravada na posição 3 com a resposta perdida, e a pessoa a arrasta para o começo.
    mockLinhas.length = 0;
    mockUploads.length = 0;
    mockGravacoes = 0;
    mockProximoId = 100;
    mockPerder.clear();
    mockNaoGravar.clear();
    mockLinhas.push(
      { idfoto: 11, iditem: 7, url_foto: `${URL_FOTOS}7-1-1`, ordem_exibicao: 1 },
      { idfoto: 12, iditem: 7, url_foto: `${URL_FOTOS}7-1-2`, ordem_exibicao: 2 },
    );
    mockPerder.add(1);
    const { container: telaEditar } = render(<EditarItem id={7} onGoBack={jest.fn()} />);
    await screen.findByRole('button', { name: 'Remover foto 2' });
    adicionarFotos(telaEditar, foto('nova.jpg'));
    fireEvent.click(screen.getByRole('button', { name: 'Salvar Alterações' }));
    expect(await screen.findByText(/As alterações do anúncio foram salvas, mas a foto 3 não subiu/)).toBeInTheDocument();
    expect(linhasDoAnuncio(7)).toHaveLength(3);

    fireEvent.dragStart(screen.getByAltText('foto 3').parentElement as HTMLElement);
    fireEvent.drop(screen.getByAltText('foto 1').parentElement as HTMLElement);
    fireEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }));

    // A linha achada entra na ordem como as outras: nada de foto repetida nem posição em conflito.
    expect(await screen.findByText('Anúncio atualizado com sucesso!')).toBeInTheDocument();
    expect(mockUploads).toHaveLength(1);
    expect(mockGravacoes).toBe(1);
    const ordemPorFoto = Object.fromEntries(linhasDoAnuncio(7).map((l) => [l.idfoto, l.ordem_exibicao]));
    expect(ordemPorFoto).toEqual({ 100: 1, 11: 2, 12: 3 });
  });
});
