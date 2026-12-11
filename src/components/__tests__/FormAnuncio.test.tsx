import React, { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import {
  AVISO_SEM_CAUCAO, CaixaAvisoSemCaucao, CampoExigeVideo, CampoParcelamentoAnuncio, CampoValorDiaria, CampoValorReposicao,
  CartoesPreco, IndisponibilidadeAnuncio, useExigeVideo,
} from '../FormAnuncio';
import { lerValor } from '../../lib/limites';

function Precos() {
  const [semanal, setSemanal] = useState('10');
  const [mensal, setMensal] = useState('20');
  return <CartoesPreco diario={10} descontoSemanal={semanal} descontoMensal={mensal} onSemanal={setSemanal} onMensal={setMensal} />;
}

function Calendario({ inicial, onChange }: { inicial: string[]; onChange: jest.Mock }) {
  const [datas, setDatas] = useState(inicial);
  return (
    <IndisponibilidadeAnuncio
      datas={datas}
      onChange={(d) => { onChange(d); setDatas(d); }}
      fim="2027-12-05"
      hoje={new Date(2026, 11, 5)}
    />
  );
}

// RF042 — Limites e validações dos campos (issue #197)
describe('Formulário do anúncio (#197)', () => {
  test('[AUT-111] desconto aceita só inteiro de 0 a 99 e mostra o preço final', () => {
    render(<Precos />);
    const semanal = screen.getByLabelText('Desconto', { selector: '#desconto-semanal' }) as HTMLInputElement;

    fireEvent.change(semanal, { target: { value: '-5' } });
    expect(semanal.value).toBe('5');
    fireEvent.change(semanal, { target: { value: '100' } });
    expect(semanal.value).toBe('10');
    fireEvent.change(semanal, { target: { value: '0' } });
    expect(semanal.value).toBe('0');
    expect(screen.getByText('R$ 70,00')).toBeInTheDocument();

    fireEvent.change(semanal, { target: { value: '' } });
    fireEvent.blur(semanal);
    expect(semanal.value).toBe('0');
  });

  test('[AUT-112] calendário recusa bloquear a semana inteira ou um mês inteiro', () => {
    const onChange = jest.fn();
    render(<Calendario inicial={['REC:0', 'REC:1', 'REC:2', 'REC:3', 'REC:4', 'REC:5']} onChange={onChange} />);

    fireEvent.click(screen.getByRole('button', { name: 'Sábado' }));
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('todos os dias da semana');

    // Sobram os sábados 5, 12, 19 e 26 de dezembro: o último não pode ser bloqueado.
    for (const dia of ['5', '12', '19']) fireEvent.click(screen.getByRole('button', { name: `${dia} de Dezembro` }));
    expect(onChange).toHaveBeenCalledTimes(3);
    fireEvent.click(screen.getByRole('button', { name: '26 de Dezembro' }));
    expect(onChange).toHaveBeenCalledTimes(3);
    expect(screen.getByRole('alert')).toHaveTextContent('dezembro de 2026');

    // Liberar um dia sempre pode.
    fireEvent.click(screen.getByRole('button', { name: '19 de Dezembro, indisponível' }));
    expect(onChange).toHaveBeenCalledTimes(4);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  test('CampoParcelamentoAnuncio alterna entre 1x e parcelado com aviso de juros', () => {
    function Wrapper() {
      const [permite, setPermite] = useState(false);
      const [maxP, setMaxP] = useState(1);
      return (
        <CampoParcelamentoAnuncio
          permiteParcelamento={permite}
          maxParcelas={maxP}
          onChangePermite={setPermite}
          onChangeMaxParcelas={setMaxP}
        />
      );
    }
    render(<Wrapper />);
    expect(screen.queryByLabelText(/Máximo de parcelas/i)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Sim — permitir parcelamento/i }));
    const select = screen.getByLabelText(/Máximo de parcelas/i) as HTMLSelectElement;
    expect(select.value).toBe('6');
    expect(screen.getByText(/parcelamento sem juros/i)).toBeInTheDocument();
  });
});

// Segue a sugestão da categoria até o locador mexer na caixa (o mesmo hook de Criar e Editar Anúncio).
function Video({ sugestao }: { sugestao: boolean }) {
  const video = useExigeVideo(sugestao);
  return <CampoExigeVideo marcado={video.marcado} onChange={video.marcar} sugestao={sugestao} nomeCategoria="Ferramentas" />;
}

// RF048 — Anúncio protegido: vídeo e aviso sem caução
describe('Proteção no formulário do anúncio (RF048)', () => {
  test('[AUT-154] caixa de vídeo segue a sugestão da categoria até o locador mexer', () => {
    const { rerender } = render(<Video sugestao />);
    const caixa = screen.getByRole('checkbox') as HTMLInputElement;
    expect(caixa.checked).toBe(true);
    expect(screen.getByText(/Entrega, recebimento e devolução terão vídeo obrigatório/)).toBeInTheDocument();
    expect(screen.getByText(/sugerido pela categoria Ferramentas/)).toBeInTheDocument();

    fireEvent.click(caixa);
    expect(caixa.checked).toBe(false);
    expect(screen.queryByText(/Entrega, recebimento e devolução terão vídeo obrigatório/)).toBeNull();

    rerender(<Video sugestao={false} />);
    rerender(<Video sugestao />);
    expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(false);
  });

  test('[AUT-155] aviso sem caução exige a caixa marcada', () => {
    expect(AVISO_SEM_CAUCAO).toBe('Entendo que o AlugApp não cobra caução nem garante o item. A proteção vem do contrato e das provas.');
    const onChange = jest.fn();
    render(<CaixaAvisoSemCaucao marcado={false} onChange={onChange} />);
    expect(screen.getByText(AVISO_SEM_CAUCAO)).toBeInTheDocument();
    const caixa = screen.getByRole('checkbox', { name: AVISO_SEM_CAUCAO }) as HTMLInputElement;
    expect(caixa.checked).toBe(false);
    expect(caixa.required).toBe(true);
    fireEvent.click(caixa);
    expect(onChange).toHaveBeenCalledWith(true);
  });
});

function Valor({ taxa }: { taxa?: { bps: number; variaPorMeio: boolean } }) {
  const [valor, setValor] = useState('');
  return <CampoValorDiaria valor={valor} onChange={setValor} numero={Number(valor.replace(',', '.'))} taxaAlugapp={taxa} />;
}

// Taxa do AlugApp paga pelo locador: o formulário do anúncio deixa a regra explícita.
describe('Formulário do anúncio: taxa do AlugApp', () => {
  test('[AUT-173] mostra a taxa de 10% descontada do locador, com o valor que ele recebe calculado do preço digitado', () => {
    render(<Valor />);
    expect(screen.getByLabelText(/Valor da diária/)).toBeInTheDocument();
    expect(screen.queryByText(/Valor que você vai receber/)).toBeNull();
    expect(screen.getByText('Taxa do AlugApp: 10% de cada aluguel, descontada do valor que você recebe. Num aluguel de R$ 10,00 você recebe R$ 9,00.')).toBeInTheDocument();
    expect(screen.getByText(/Quem aluga paga este valor mais a tarifa do Pix ou do cartão/)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Valor da diária/), { target: { value: '25,00' } });
    expect(screen.getByText('Taxa do AlugApp: 10% de cada aluguel, descontada do valor que você recebe. Numa diária de R$ 25,00 você recebe R$ 22,50.')).toBeInTheDocument();
    expect(screen.queryByText(/valor integral|valor líquido|somadas para o locatário/)).toBeNull();
  });

  test('[AUT-181] usa a taxa lida das tarifas: se muda por meio de pagamento, mostra a maior e o mínimo que o locador recebe', () => {
    render(<Valor taxa={{ bps: 1200, variaPorMeio: true }} />);
    fireEvent.change(screen.getByLabelText(/Valor da diária/), { target: { value: '25,00' } });
    expect(screen.getByText('Taxa do AlugApp: até 12% de cada aluguel, conforme o meio de pagamento, descontada do valor que você recebe. Numa diária de R$ 25,00 você recebe pelo menos R$ 22,00.')).toBeInTheDocument();

    render(<CartoesPreco diario={10} descontoSemanal="0" descontoMensal="0" onSemanal={jest.fn()} onMensal={jest.fn()} taxaAlugapp={{ bps: 800, variaPorMeio: false }} />);
    expect(screen.getByText('Você recebe R$ 9,20')).toBeInTheDocument();
  });

  test('[AUT-174] o cartão da diária mostra quanto o locador recebe depois da taxa', () => {
    render(<Precos />);
    expect(screen.getByText('Você recebe R$ 9,00')).toBeInTheDocument();
  });
});

/** Campos de reposição e diária ligados como em Criar e Editar Anúncio (número lido com lerValor). */
function ValoresDoAnuncio() {
  const [reposicao, setReposicao] = useState('');
  const [diaria, setDiaria] = useState('');
  return (
    <>
      <CampoValorDiaria valor={diaria} onChange={setDiaria} numero={lerValor(diaria)} />
      <CampoValorReposicao valor={reposicao} onChange={setReposicao} numero={lerValor(reposicao)} />
    </>
  );
}

/** Digita tecla a tecla, como no celular: cada tecla é um onChange com o texto do campo mais a tecla. */
function digitarNoCampo(campo: HTMLInputElement, texto: string) {
  for (const tecla of texto) fireEvent.change(campo, { target: { value: campo.value + tecla } });
}

// Varredura do front-end, lote 2 (A7): "2.000" na reposição ia para o contrato como R$ 2,00
describe('Valor entendido nos campos de valor (A7)', () => {
  test('[AUT-279] digitar "2.000" na reposição fica dois mil, com o valor entendido logo abaixo do campo', () => {
    render(<ValoresDoAnuncio />);
    const reposicao = screen.getByLabelText(/Valor de reposição do item/) as HTMLInputElement;
    expect(screen.queryByText(/^Valor entendido/)).toBeNull();

    digitarNoCampo(reposicao, '2.000');
    expect(reposicao.value).toBe('2.000');
    expect(screen.getByText('Valor entendido: R$ 2.000,00')).toBeInTheDocument();
    expect(reposicao).toHaveAccessibleDescription(/Valor entendido: R\$ 2\.000,00/);
    // R$ 2.000,00 está na faixa da reposição: sem erro.
    expect(reposicao).toHaveAttribute('aria-invalid', 'false');

    // Quem só tem ponto no teclado: "25.5" continua decimal.
    const diaria = screen.getByLabelText(/Valor da diária/) as HTMLInputElement;
    digitarNoCampo(diaria, '25.5');
    expect(diaria.value).toBe('25.5');
    expect(screen.getByText('Valor entendido: R$ 25,50')).toBeInTheDocument();

    // Colado com "R$ " e milhar.
    fireEvent.change(reposicao, { target: { value: 'R$ 1.234,56' } });
    expect(reposicao.value).toBe('1.234,56');
    expect(screen.getByText('Valor entendido: R$ 1.234,56')).toBeInTheDocument();

    // Apagado, a linha some.
    fireEvent.change(reposicao, { target: { value: '' } });
    expect(screen.queryByText(/Valor entendido: R\$ 1\.234/)).toBeNull();
  });
});
