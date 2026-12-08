import React from 'react';

interface Props {
  marcado: boolean;
  onChange: (marcado: boolean) => void;
  disabled?: boolean;
}

/** Aceite dos Termos de Uso (RF047) e consentimento exigido pela LGPD no cadastro (RNF006). */
export default function AceitePrivacidade({ marcado, onChange, disabled }: Props) {
  return (
    <label className="flex items-start gap-2 text-xs text-gray-600 cursor-pointer">
      <input
        type="checkbox"
        checked={marcado}
        onChange={(e) => onChange(e.target.checked)}
        disabled={disabled}
        className="mt-0.5 w-4 h-4 accent-blue-700 shrink-0"
      />
      <span>
        Li e aceito os{' '}
        <a
          href="https://alugapp.vercel.app/termos-de-uso.html"
          target="_blank"
          rel="noopener noreferrer"
          className="text-blue-700 font-semibold underline"
        >
          Termos de Uso
        </a>{' '}
        e a{' '}
        <a
          href="https://alugapp.vercel.app/politica-privacidade.html"
          target="_blank"
          rel="noopener noreferrer"
          className="text-blue-700 font-semibold underline"
        >
          Política de Privacidade
        </a>{' '}
        e autorizo o tratamento dos meus dados pessoais.
      </span>
    </label>
  );
}
