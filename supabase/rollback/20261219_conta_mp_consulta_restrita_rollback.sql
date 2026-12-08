-- Desfaz 20261219_conta_mp_consulta_restrita.sql: volta as duas funções ao
-- texto de 20261206_split_pagamentos_mp_v1.sql (com a falha de antes).
begin;

create or replace function public.locador_tem_conta_recebedor_ativa(
  p_idusuario bigint,
  p_gateway   text default 'mercadopago'
)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select (
    (
      current_user not in ('anon', 'authenticated')
      or public.meu_usuario_id() = p_idusuario
      or public.is_admin()
      or exists (
        select 1 from public.solicitacao_aluguel s
        where s.idlocador = p_idusuario
          and s.idlocatario = public.meu_usuario_id()
          and s.eh_moderacao = false
      )
    )
    and exists (
      select 1 from privado.contas_recebedor c
      where c.idusuario = p_idusuario
        and c.gateway = lower(trim(coalesce(p_gateway, 'mercadopago')))
        and c.status = 'ativa'
    )
  );
$$;

revoke all on function public.locador_tem_conta_recebedor_ativa(bigint, text) from public, anon;
grant execute on function public.locador_tem_conta_recebedor_ativa(bigint, text) to authenticated, service_role;

create or replace function public.locador_solicitacao_tem_conta_mp(p_idsolicitacao integer)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.solicitacao_aluguel s
    where s.idsolicitacao = p_idsolicitacao
      and s.eh_moderacao = false
      and (
        current_user not in ('anon', 'authenticated')
        or public.is_admin()
        or s.idlocador = public.meu_usuario_id()
        or s.idlocatario = public.meu_usuario_id()
      )
      and exists (
        select 1 from privado.contas_recebedor c
        where c.idusuario = s.idlocador
          and c.gateway = 'mercadopago'
          and c.status = 'ativa'
      )
  );
$$;

revoke all on function public.locador_solicitacao_tem_conta_mp(integer) from public, anon;
grant execute on function public.locador_solicitacao_tem_conta_mp(integer) to authenticated, service_role;

commit;
