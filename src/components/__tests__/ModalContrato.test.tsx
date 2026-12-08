import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import ModalContrato from '../ModalContrato';

const HASH = '0123456789abcdef'.repeat(4);
const TEXTO = 'CONTRATO DE ALUGUEL DE ITEM\n\n6. VALOR DE REPOSIÇÃO: ITEM PERDIDO OU QUEBRADO';

// RF049 — Contrato de aluguel aceito pelas duas partes
describe('Modal do contrato (RF049)', () => {
  test('[AUT-161] no modo aceitar, o botão só habilita depois de marcar "Li e aceito este contrato"', () => {
    const onAceitar = jest.fn();
    render(
      <ModalContrato
        texto={TEXTO}
        hash={HASH}
        modo="aceitar"
        rotuloAceite="Aceitar e pedir"
        onAceitar={onAceitar}
        onFechar={jest.fn()}
      />
    );

    expect(screen.getByText(/6\. VALOR DE REPOSIÇÃO/)).toBeInTheDocument();
    const botao = screen.getByRole('button', { name: 'Aceitar e pedir' });
    expect(botao).toBeDisabled();

    fireEvent.click(botao);
    expect(onAceitar).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('checkbox', { name: 'Li e aceito este contrato' }));
    expect(botao).toBeEnabled();

    fireEvent.click(botao);
    expect(onAceitar).toHaveBeenCalledTimes(1);
    expect(onAceitar).toHaveBeenCalledWith(HASH);
  });

  test('[AUT-162] no modo ver, mostra o hash (primeiros 12 caracteres), sem caixa de aceite, e mostra o anexo quando existe', () => {
    const onFechar = jest.fn();
    const { rerender } = render(
      <ModalContrato
        texto={TEXTO}
        hash={HASH}
        modo="ver"
        onFechar={onFechar}
        anexo={'Anexo de identificação do contrato\nLOCADOR: Ana, CPF ***.456.789-**'}
      />
    );

    expect(screen.getByText(/Código do contrato: 0123456789ab…/)).toBeInTheDocument();
    expect(screen.queryByText(new RegExp(HASH))).toBeNull();
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.getByRole('heading', { name: 'Anexo de identificação' })).toBeInTheDocument();
    expect(screen.getByText(/CPF \*\*\*\.456\.789-\*\*/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Fechar' }));
    expect(onFechar).toHaveBeenCalledTimes(1);

    rerender(<ModalContrato texto={TEXTO} hash={HASH} modo="ver" onFechar={onFechar} anexo={null} />);
    expect(screen.queryByRole('heading', { name: 'Anexo de identificação' })).toBeNull();
  });

  test('[AUT-169] modal do contrato acessível: foco dentro, Esc fecha fora do envio, Tab não sai e o foco volta a quem abriu', () => {
    const onFechar = jest.fn();
    function Tela({ aberto, enviando }: { aberto: boolean; enviando: boolean }) {
      return (
        <>
          <button type="button">Abrir contrato</button>
          {aberto && (
            <ModalContrato
              texto={TEXTO}
              hash={HASH}
              modo="aceitar"
              rotuloAceite="Aceitar e pedir"
              onAceitar={jest.fn()}
              onFechar={onFechar}
              enviando={enviando}
            />
          )}
        </>
      );
    }
    const { rerender } = render(<Tela aberto={false} enviando={false} />);
    const origem = screen.getByRole('button', { name: 'Abrir contrato' });
    origem.focus();

    rerender(<Tela aberto enviando={false} />);
    const fechar = screen.getByRole('button', { name: 'Fechar contrato' });
    expect(fechar).toHaveFocus();
    // Área de toque de 44 px no botão de fechar.
    expect(fechar).toHaveClass('w-11', 'h-11');

    // Tab no último controle volta ao primeiro; Shift+Tab no primeiro vai ao último.
    const cancelar = screen.getByRole('button', { name: 'Cancelar' });
    cancelar.focus();
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(fechar).toHaveFocus();
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
    expect(cancelar).toHaveFocus();

    // Durante o envio, Esc não fecha.
    rerender(<Tela aberto enviando />);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onFechar).not.toHaveBeenCalled();

    rerender(<Tela aberto enviando={false} />);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onFechar).toHaveBeenCalledTimes(1);

    rerender(<Tela aberto={false} enviando={false} />);
    expect(origem).toHaveFocus();
  });
});
