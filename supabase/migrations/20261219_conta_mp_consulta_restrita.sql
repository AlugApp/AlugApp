-- Consulta "o locador tem conta Mercado Pago ativa?" só para quem pode saber.
--
-- As duas funções são security definer. Lá dentro current_user é sempre o dono
-- da função, então o teste `current_user not in ('anon','authenticated')` era
-- sempre verdadeiro e liberava a resposta para qualquer usuário logado: dava
-- para descobrir se qualquer pessoa (ou o locador de qualquer pedido) tinha
-- conta de recebimento conectada.
--
-- Agora a chamada só conta como "do servidor" quando não há JWT (SQL Editor,
-- pg_cron) ou quando o papel do JWT é service_role (Edge Functions). O app
-- (anon/authenticated) continua precisando ser o próprio locador, admin ou
-- participante do pedido, como já era a intenção.
--
-- Não muda assinatura, retorno nem permissões. O gatilho que exige conta
-- Mercado Pago antes de aceitar o pedido continua funcionando: ele chama a
-- função como o próprio locador.
--
-- Desfazer: supabase/rollback/20261219_conta_mp_consulta_restrita_rollback.sql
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
      -- Servidor: sem JWT (SQL Editor, pg_cron) ou JWT de service_role.
      case
        when nullif(current_setting('request.jwt.claims', true), '') is null then true
        else coalesce(current_setting('request.jwt.claims', true)::jsonb ->> 'role' = 'service_role', false)
      end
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
        -- Servidor: sem JWT (SQL Editor, pg_cron) ou JWT de service_role.
        case
          when nullif(current_setting('request.jwt.claims', true), '') is null then true
          else coalesce(current_setting('request.jwt.claims', true)::jsonb ->> 'role' = 'service_role', false)
        end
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

revoke all on function public.locador_tem_conta_recebedor_ativa(bigint, text) from public, anon;
grant execute on function public.locador_tem_conta_recebedor_ativa(bigint, text) to authenticated, service_role;
revoke all on function public.locador_solicitacao_tem_conta_mp(integer) from public, anon;
grant execute on function public.locador_solicitacao_tem_conta_mp(integer) to authenticated, service_role;

commit;
