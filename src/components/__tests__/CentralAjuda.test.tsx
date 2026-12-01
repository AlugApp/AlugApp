import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import CentralAjuda from '../CentralAjuda';

describe('Central de Ajuda', () => {
  test('[AUT-063] reúne perguntas sobre o aluguel, regras de uso e contato', () => {
    render(<CentralAjuda onClose={jest.fn()} />);
    const dialogo = screen.getByRole('dialog', { name: 'Central de Ajuda' });
    expect(dialogo).toHaveTextContent('Quais são as etapas de um aluguel?');
    expect(dialogo).toHaveTextContent('Quando preciso enviar fotos?');
    expect(dialogo).toHaveTextContent('Como funciona a devolução?');
    expect(dialogo).toHaveTextContent('Regras de uso');
    expect(screen.getByRole('link', { name: 'AlugApp.mail@gmail.com' })).toHaveAttribute('href', 'mailto:AlugApp.mail@gmail.com');
    expect(screen.getByRole('link', { name: 'Instagram @alugapp.rent' })).toHaveAttribute('href', 'https://www.instagram.com/alugapp.rent/');
  });

  test('[AUT-064] fecha pelo botão e pela tecla Esc', () => {
    const onClose = jest.fn();
    render(<CentralAjuda onClose={onClose} />);
    fireEvent.click(screen.getByRole('button', { name: 'Fechar' }));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});
