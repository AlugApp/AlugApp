import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

// Cada consulta ao banco vira uma "chamada" (tabela, operação, valores, filtros);
// mockResponder decide a resposta. Os uploads do Storage ficam em mockUploads.
const mockChamadas: any[] = [];
const mockUploads: string[] = [];
let mockUpload: (nome: string) => any = () => ({ error: null });
// Posição do GPS; um teste a segura para ver a tela no meio da publicação.
const posicaoNaHora = () => Promise.resolve({ latitude: -15.8, longitude: -47.9 });
let mockPosicao: () => Promise<any> = posicaoNaHora;

jest.mock('../../lib/supabaseClient', () => ({
  supabase: {
    from: (tabela: string) => {
      const chamada: any = { tabela, op: 'select', filtros: [] };
      const c: any = {};
      c.select = () => c;
      c.insert = (v: any) => { chamada.op = 'insert'; chamada.valores = v; return c; };
      c.eq = (coluna: string, valor: any) => { chamada.filtros.push([coluna, valor]); return c; };
      ['order', 'is', 'in', 'limit', 'single', 'maybeSingle'].forEach((m) => { c[m] = () => c; });
      c.then = (ok: any, ko: any) => {
        mockChamadas.push(chamada);
        let resposta: any = { data: null, error: null };
        if (tabela === 'categoria') resposta = { data: [{ idcategoria: 1, nome_categoria: 'Ferramentas' }], error: null };
        if (tabela === 'item' && chamada.op === 'insert') resposta = { data: { iditem: 50 }, error: null };
        if (tabela === 'fotoitem' && chamada.op === 'insert') resposta = { data: { idfoto: 100 + mockChamadas.length }, error: null };
        return Promise.resolve(resposta).then(ok, ko);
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
    getPosition: () => mockPosicao(),
  }),
}));
jest.mock('../../hooks/useTaxaAlugapp', () => ({ useTaxaAlugapp: () => ({ bps: 1000, variaPorMeio: false }) }));
jest.mock('../../components/Cabecalho', () => () => null);

import CadastrarItem from '../CadastrarItem';
import DialogoHost from '../../components/DialogoHost';
import { registrarVoltar, tratarVoltar } from '../../lib/voltar';
import { AVISO_SEM_CAUCAO } from '../../components/FormAnuncio';

const chamadas = (tabela: string, op: string) => mockChamadas.filter((c) => c.tabela === tabela && c.op === op);
const foto = (nome: string) => new File(['x'], nome, { type: 'image/jpeg' });

/** Preenche tudo o que o formulário pede, menos as fotos. */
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

const adicionarFotos = (container: HTMLElement, ...arquivos: File[]) =>
  fireEvent.change(container.querySelector('input[type="file"]') as HTMLInputElement, { target: { files: arquivos } });

const scrollIntoView = jest.fn();

beforeAll(() => {
  (global.URL as any).createObjectURL = jest.fn(() => 'blob:foto');
  (Element.prototype as any).scrollIntoView = scrollIntoView;
});

beforeEach(() => {
  mockChamadas.length = 0;
  mockUploads.length = 0;
  mockUpload = () => ({ error: null });
  mockPosicao = posicaoNaHora;
  scrollIntoView.mockClear();
});

// Varredura do front-end, lote 2 (A6, M1, M2): publicar anúncio com rede ruim
describe('Fotos e envio no Criar Anúncio (A6, M1, M2)', () => {
  test('[AUT-282] foto que não sobe é avisada pelo número; "Tentar de novo" reenvia só ela, sem criar outro anúncio, e o botão fica travado depois do sucesso', async () => {
    let tentativasFoto2 = 0;
    mockUpload = (nome) => (nome.endsWith('-2') && tentativasFoto2++ === 0 ? { error: { message: 'Failed to fetch' } } : { error: null });
    const { container } = render(<CadastrarItem onGoBack={jest.fn()} />);
    await preencher(container);
    adicionarFotos(container, foto('a.jpg'), foto('b.jpg'));

    fireEvent.click(screen.getByRole('button', { name: 'Publicar Anúncio' }));

    const aviso = await screen.findByRole('alert');
    expect(aviso).toHaveTextContent('O anúncio foi publicado, mas a foto 2 não subiu. Verifique a conexão e toque em "Tentar de novo".');
    expect(screen.queryByText(/publicado com sucesso/)).toBeNull();
    expect(screen.getByText('Não enviada')).toBeInTheDocument();
    // A reposição "2.000" foi gravada como dois mil (A7).
    expect(chamadas('item', 'insert')).toHaveLength(1);
    expect(chamadas('item', 'insert')[0].valores[0]).toEqual(expect.objectContaining({ valor_reposicao: 2000, valor_aluguel_diario: 25 }));
    // O botão de baixo também reenvia (não cria outro anúncio).
    expect(screen.getByRole('button', { name: 'Tentar enviar as fotos de novo' })).toBeEnabled();

    fireEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }));

    expect(await screen.findByText('Anúncio publicado com sucesso!')).toBeInTheDocument();
    expect(chamadas('item', 'insert')).toHaveLength(1);
    expect(mockUploads.map((n) => n.replace(/-\d+-/, '-T-'))).toEqual(['50-T-1', '50-T-2', '50-T-2']);
    expect(chamadas('fotoitem', 'insert').map((c) => c.valores[0].ordem_exibicao)).toEqual([1, 2]);

    // M1: depois do sucesso, mais um toque não publica de novo.
    const botao = screen.getByRole('button', { name: 'Anúncio publicado' });
    expect(botao).toBeDisabled();
    fireEvent.click(botao);
    await waitFor(() => expect(chamadas('item', 'insert')).toHaveLength(1));
  });

  test('[AUT-283] erro do formulário rola até a mensagem; sem nenhuma foto no ar, não diz "publicado com sucesso"', async () => {
    mockUpload = () => ({ error: { message: 'Failed to fetch' } });
    const { container } = render(<CadastrarItem onGoBack={jest.fn()} />);
    await preencher(container);

    // M2: a mensagem fica no topo; a tela rola até ela.
    fireEvent.click(screen.getByRole('button', { name: 'Publicar Anúncio' }));
    expect(await screen.findByText('Adicione pelo menos uma foto do item.')).toBeInTheDocument();
    expect(scrollIntoView).toHaveBeenCalled();
    expect(chamadas('item', 'insert')).toHaveLength(0);

    adicionarFotos(container, foto('a.jpg'));
    scrollIntoView.mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'Publicar Anúncio' }));

    expect(await screen.findByText(/O anúncio foi criado, mas nenhuma foto subiu/)).toBeInTheDocument();
    expect(screen.queryByText(/publicado com sucesso/)).toBeNull();
    expect(scrollIntoView).toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Sair e enviar depois' })).toBeInTheDocument();

    // Tentar de novo pelo botão de baixo: mesma foto, mesmo anúncio.
    fireEvent.click(screen.getByRole('button', { name: 'Tentar enviar as fotos de novo' }));
    await waitFor(() => expect(mockUploads).toHaveLength(2));
    expect(chamadas('item', 'insert')).toHaveLength(1);
    expect(await screen.findByText(/nenhuma foto subiu/)).toBeInTheDocument();
  });
});

// Revisão do lote 2: mudança feita durante ou depois da publicação era ignorada ou desfeita
describe('Criar Anúncio travado da publicação em diante', () => {
  test('[AUT-304] campos e fotos ficam travados durante a publicação e com o anúncio criado; o reenvio das fotos não passa pela validação dos campos', async () => {
    let liberarGps: (posicao: any) => void = () => {};
    mockPosicao = () => new Promise((resolver) => { liberarGps = resolver; });
    mockUpload = () => ({ error: { message: 'Failed to fetch' } });
    const { container } = render(<CadastrarItem onGoBack={jest.fn()} />);
    await preencher(container);
    adicionarFotos(container, foto('a.jpg'));
    fireEvent.click(screen.getByRole('button', { name: 'Publicar Anúncio' }));

    // Esperando o GPS: não dá para acrescentar, tirar ou trocar nada.
    expect(await screen.findByRole('button', { name: 'Publicando...' })).toBeDisabled();
    expect(screen.queryByText('Adicionar')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Remover foto 1' })).toBeNull();
    expect(screen.getByPlaceholderText('Ex: Furadeira elétrica 800W')).toBeDisabled();
    expect(screen.getByLabelText(/Valor da diária/)).toBeDisabled();
    expect(screen.getByRole('checkbox', { name: AVISO_SEM_CAUCAO })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Entrega incluída' })).toBeDisabled();

    await act(async () => { liberarGps({ latitude: -15.8, longitude: -47.9 }); });
    expect(await screen.findByText(/O anúncio foi criado, mas nenhuma foto subiu/)).toBeInTheDocument();

    // Anúncio criado com a foto pendente: tudo continua travado, e a tela diz onde mudar.
    expect(screen.getByText(/O anúncio já foi criado com as informações abaixo, que ficam travadas aqui\. Para mudar alguma delas, use Meus Anúncios > Editar\./)).toBeInTheDocument();
    expect(screen.getByPlaceholderText('Ex: Furadeira elétrica 800W')).toBeDisabled();
    expect(screen.getByPlaceholderText(/Descreva o item, estado de conservação/)).toBeDisabled();
    expect(screen.getByLabelText(/Valor de reposição do item/)).toBeDisabled();
    expect(screen.queryByText('Adicionar')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Remover foto 1' })).toBeNull();

    // O botão de baixo só reenvia as fotos: não é "submit", então a validação
    // do navegador sobre os campos não o barra.
    const reenviar = screen.getByRole('button', { name: 'Tentar enviar as fotos de novo' });
    expect(reenviar).toHaveAttribute('type', 'button');
    mockUpload = () => ({ error: null });
    fireEvent.click(reenviar);

    expect(await screen.findByText('Anúncio publicado com sucesso!')).toBeInTheDocument();
    expect(chamadas('item', 'insert')).toHaveLength(1);
    expect(chamadas('item', 'insert')[0].valores[0]).toEqual(expect.objectContaining({ nome: 'Furadeira 800W', valor_reposicao: 2000 }));
    expect(mockUploads).toHaveLength(2);
    expect(chamadas('fotoitem', 'insert')).toHaveLength(1);
  });
});

// A11 da varredura do front-end (lote 3): botão voltar do Android e do navegador
describe('Botão voltar no Criar Anúncio (A11)', () => {
  test('[AUT-322] com o formulário em branco o voltar sai direto; preenchido, pergunta, e "Continuar editando" (ou o voltar de novo) mantém o que foi digitado', async () => {
    // Faz o papel do App: a tela anterior.
    const saidas: string[] = [];
    const pararTelaAnterior = registrarVoltar(() => {
      saidas.push('tela anterior');
    }, 'tela');
    const { container } = render(
      <>
        <CadastrarItem onGoBack={jest.fn()} />
        <DialogoHost />
      </>,
    );
    await screen.findByRole('option', { name: 'Ferramentas' });

    act(() => { tratarVoltar(); });
    expect(saidas).toEqual(['tela anterior']);
    expect(screen.queryByRole('alertdialog')).toBeNull();

    const nome = container.querySelector('[name="nome"]') as HTMLInputElement;
    fireEvent.change(nome, { target: { name: 'nome', value: 'Furadeira 800W' } });
    act(() => { tratarVoltar(); });
    const pergunta = await screen.findByRole('alertdialog', { name: 'Sair sem publicar?' });
    expect(pergunta).toHaveTextContent('Se sair agora, o que você preencheu será perdido.');
    fireEvent.click(within(pergunta).getByRole('button', { name: 'Continuar editando' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(saidas).toHaveLength(1);
    expect(nome).toHaveValue('Furadeira 800W');

    // O voltar com a pergunta aberta é o "Continuar editando".
    act(() => { tratarVoltar(); });
    await screen.findByRole('alertdialog', { name: 'Sair sem publicar?' });
    act(() => { tratarVoltar(); });
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(saidas).toHaveLength(1);

    // "Sair sem publicar" segue para a tela anterior.
    act(() => { tratarVoltar(); });
    fireEvent.click(await screen.findByRole('button', { name: 'Sair sem publicar' }));
    await waitFor(() => expect(saidas).toEqual(['tela anterior', 'tela anterior']));
    pararTelaAnterior();
  });
});

/** Sair da página (fechar a aba, recarregar): true quando o site pede o aviso do navegador. */
const sairDaPagina = () => {
  const evento = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(evento);
  return evento.defaultPrevented;
};

// Revisão do lote 3: voltar durante a publicação e saída automática depois dela
describe('Voltar durante a publicação (A11)', () => {
  test('[AUT-325] publicando, o voltar fica segurado e sair da página pede o aviso do navegador; quem saiu antes da saída automática não é puxado de volta', async () => {
    let liberarGps: (posicao: any) => void = () => {};
    let liberarFoto: (resposta: any) => void = () => {};
    mockPosicao = () => new Promise((resolver) => { liberarGps = resolver; });
    mockUpload = () => new Promise((resolver) => { liberarFoto = resolver; });
    const saidas: string[] = [];
    const pararTelaAnterior = registrarVoltar(() => {
      saidas.push('tela anterior');
    }, 'tela');
    const onGoBack = jest.fn();
    const { container, unmount } = render(
      <>
        <CadastrarItem onGoBack={onGoBack} />
        <DialogoHost />
      </>,
    );
    await screen.findByRole('option', { name: 'Ferramentas' });
    expect(sairDaPagina()).toBe(false);
    await preencher(container);
    // Formulário preenchido e não publicado: o navegador avisa antes de sair da página.
    expect(sairDaPagina()).toBe(true);
    adicionarFotos(container, foto('a.jpg'));
    fireEvent.click(screen.getByRole('button', { name: 'Publicar Anúncio' }));

    // Esperando a localização: o voltar não pergunta nem sai.
    await screen.findByRole('button', { name: 'Publicando...' });
    act(() => { tratarVoltar(); });
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(saidas).toEqual([]);
    expect(sairDaPagina()).toBe(true);

    // Anúncio criado, foto subindo: continua segurado.
    await act(async () => { liberarGps({ latitude: -15.8, longitude: -47.9 }); });
    await waitFor(() => expect(mockUploads).toHaveLength(1));
    act(() => { tratarVoltar(); });
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(saidas).toEqual([]);
    expect(sairDaPagina()).toBe(true);

    await act(async () => { liberarFoto({ error: null }); });
    expect(await screen.findByText('Anúncio publicado com sucesso!')).toBeInTheDocument();
    expect(sairDaPagina()).toBe(false);
    // Publicado: o voltar sai direto, e a tela fecha antes da saída automática (1,5 s).
    act(() => { tratarVoltar(); });
    expect(saidas).toEqual(['tela anterior']);
    unmount();
    await act(async () => { await new Promise((r) => setTimeout(r, 1700)); });
    expect(onGoBack).not.toHaveBeenCalled();
    expect(chamadas('item', 'insert')).toHaveLength(1);
    pararTelaAnterior();
  });
});
