-- =============================================================================
-- Desfaz 20261217_contrato_aluguel.sql.
--   * remove os gatilhos trg_00_solicitacao_cria_contrato,
--     trg_solicitacao_regras_contrato e trg_solicitacao_contrato_anexo (em
--     solicitacao_aluguel), trg_contrato_aluguel_imutavel,
--     trg_contrato_aluguel_sem_apagar e trg_contrato_aluguel_sem_truncate (em
--     contrato_aluguel) e trg_modelo_contrato_imutavel (em modelo_contrato), e
--     as funções da migration (inclusive privado.gerar_anexos_pendentes,
--     privado.gerar_anexo_contrato e privado.status_pago);
--   * remove as tabelas contrato_aluguel e modelo_contrato e a coluna
--     solicitacao_aluguel.hash_contrato_visto.
--
-- Os contratos são registros legais dos aluguéis. Se já houver contrato
-- gravado, este rollback para com erro: guarde uma cópia da tabela
-- public.contrato_aluguel (com as colunas do anexo completo cifrado) e apague
-- as linhas à mão antes, no SQL Editor (só o postgres conectado direto, como
-- no SQL Editor, consegue apagar contrato), sabendo que elas se perdem.
-- O app novo manda hash_contrato_visto ao pedir aluguel: publicar a versão
-- anterior do app antes de rodar este rollback. Pode rodar mais de uma vez.
-- =============================================================================
begin;

do $$
declare
  v_total bigint;
begin
  if to_regclass('public.contrato_aluguel') is not null then
    execute 'select count(*) from public.contrato_aluguel' into v_total;
    if v_total > 0 then
      raise exception 'Existem % contratos gravados. Guarde uma cópia de public.contrato_aluguel e apague as linhas antes de rodar este rollback.', v_total;
    end if;
  end if;
end $$;

drop trigger if exists trg_solicitacao_contrato_anexo on public.solicitacao_aluguel;
drop trigger if exists trg_00_solicitacao_cria_contrato on public.solicitacao_aluguel;
drop trigger if exists trg_solicitacao_regras_contrato on public.solicitacao_aluguel;

drop function if exists privado.fn_contrato_gera_anexo();
drop function if exists privado.gerar_anexos_pendentes();
drop function if exists privado.gerar_anexo_contrato(integer);
drop function if exists privado.status_pago(text);
drop function if exists privado.fn_solicitacao_cria_contrato();
drop function if exists privado.fn_solicitacao_contrato_regras();
drop function if exists public.aceitar_contrato(integer, text);
drop function if exists public.previa_contrato(integer, date, date);
drop function if exists public.contrato_aceito_locador(integer);
drop function if exists public.versao_contrato_aluguel(integer);

-- drop table leva junto os gatilhos da própria tabela.
drop table if exists public.contrato_aluguel;
drop function if exists privado.fn_contrato_aluguel_imutavel();
drop function if exists privado.fn_contrato_aluguel_sem_apagar();
drop table if exists public.modelo_contrato;
drop function if exists privado.fn_modelo_contrato_imutavel();

drop function if exists privado.montar_texto_contrato(text, integer, date, date, bigint);
drop function if exists privado.chamada_do_servidor();
drop function if exists privado.ip_requisicao();
drop function if exists privado.cifrar_texto(text);
drop function if exists privado.mascarar_cpf(text);
drop function if exists privado.formatar_cpf(text);
drop function if exists privado.formatar_brl(numeric);
drop function if exists privado.hash_texto(text);

alter table public.solicitacao_aluguel
  drop column if exists hash_contrato_visto;

notify pgrst, 'reload schema';

commit;
