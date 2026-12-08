import React, { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { CampoParcelamentoAnuncio, CampoValorDiaria, CartoesPreco, IndisponibilidadeAnuncio } from '../FormAnuncio';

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
