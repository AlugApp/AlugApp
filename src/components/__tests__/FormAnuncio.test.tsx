import React, { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import {
  AVISO_SEM_CAUCAO, CaixaAvisoSemCaucao, CampoExigeVideo, CampoParcelamentoAnuncio, CartoesPreco, IndisponibilidadeAnuncio, useExigeVideo,
} from '../FormAnuncio';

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
