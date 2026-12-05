-- =============================================================================
-- Rollback de 20261206_gatilhos_security_invoker.sql (issue #187)
-- =============================================================================
-- ATENÇÃO: volta a deixar as regras desligadas. Pela API, o participante passa
-- de novo a conseguir mudar status, valor e datas do próprio aluguel e a
-- gravar mensagens com horário falso. Use só se a correção quebrar algum fluxo.
-- Nenhum dado é alterado.
-- =============================================================================

begin;

drop trigger if exists trg_solicitacao_01_origem_app on public.solicitacao_aluguel;
drop function if exists public.fn_solicitacao_origem_app();

alter function public.fn_solicitacao_protege_colunas() security definer;
alter function public.fn_mensagem_blindagem_insert() security definer;

comment on function public.fn_solicitacao_protege_colunas() is null;
comment on function public.fn_mensagem_blindagem_insert() is null;
comment on function public.fn_solicitacao_validar_insert() is null;

do $$
begin
  if to_regprocedure('public.fn_mensagem_moderacao_blindagem_insert()') is not null then
    alter function public.fn_mensagem_moderacao_blindagem_insert() security definer;
    comment on function public.fn_mensagem_moderacao_blindagem_insert() is null;
  end if;
end $$;

commit;
