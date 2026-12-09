-- =============================================================================
-- Desfaz 20261227_restricao_conta.sql.
--   * remove os gatilhos trg_solicitacao_02_restricao,
--     trg_solicitacao_aceite_restricao e trg_item_00_restricao e as funções
--     deles: quem está restrito volta a pedir, aceitar e anunciar;
--   * remove anuncio_aceita_pedidos, minha_restricao, admin_remover_restricao
--     e privado.dividas_que_restringem;
--   * previa_contrato volta à versão de 20261217_contrato_aluguel.sql;
--   * privado.atualizar_restricao volta à versão de
--     20261225_reclamacao_dinheiro.sql (conta todas as dívidas descumpridas sem
--     quitação);
--   * privado.fn_users_restricao_protege volta à versão de
--     20261223_reclamacao_base.sql e a coluna users.restricao_removida_em sai.
--
-- Para com erro se o administrador já tirou a restrição de alguém que ainda
-- tem dívida descumprida de antes da remoção: sem a coluna, a próxima
-- atualização da restrição dessa pessoa a restringiria de novo. As contas
-- restritas agora continuam restritas. Pode rodar mais de uma vez.
-- Desligue antes o app que chama minha_restricao e anuncio_aceita_pedidos (ou
-- publique junto a versão sem elas): sem as funções, o app trata a conta como
-- livre e o anúncio como aberto a pedidos.
-- =============================================================================
begin;

do $$
declare
  v_total bigint;
begin
  -- Sem 20261225, esta migration já não tem o que desfazer (o rollback de
  -- 20261225 exige que este rode antes).
  if to_regprocedure('privado.atualizar_restricao(bigint)') is null then
    raise exception 'O rollback de 20261225_reclamacao_dinheiro já rodou: nada a desfazer aqui.';
  end if;

  if exists (select 1 from information_schema.columns
             where table_schema = 'public' and table_name = 'users'
               and column_name = 'restricao_removida_em') then
    execute $q$
      select count(*)
      from public.users u
      where u.restricao_removida_em is not null
        and (exists (select 1
                     from public.reclamacao r
                     join public.solicitacao_aluguel s on s.idsolicitacao = r.idsolicitacao
                     where r.status = 'acordo_descumprido'
                       and r.quitado_em is null
                       and r.encerrada_em <= u.restricao_removida_em
                       and u.id = case r.aberta_por when 'locador' then s.idlocatario else s.idlocador end)
             or exists (select 1
                        from public.estorno_automatico e
                        join public.solicitacao_aluguel s on s.idsolicitacao = e.idsolicitacao
                        where e.descumprido_em is not null
                          and e.quitado_em is null
                          and e.descumprido_em <= u.restricao_removida_em
                          and s.idlocador = u.id))
    $q$ into v_total;
    if v_total > 0 then
      raise exception 'Existem % contas cuja restrição o administrador tirou e que ainda têm dívida de antes da remoção. Guarde uma cópia de users (id, restricao_removida_em) antes de decidir.', v_total;
    end if;
  end if;
end $$;

drop trigger if exists trg_solicitacao_02_restricao on public.solicitacao_aluguel;
drop trigger if exists trg_solicitacao_aceite_restricao on public.solicitacao_aluguel;
drop trigger if exists trg_item_00_restricao on public.item;
drop function if exists privado.fn_solicitacao_restricao();
drop function if exists privado.fn_solicitacao_aceite_restricao();
drop function if exists privado.fn_item_restricao();

-- Prévia: versão de 20261217_contrato_aluguel.sql.
create or replace function public.previa_contrato(p_iditem integer, p_inicio date, p_fim date)
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_eu     bigint := public.meu_usuario_id();
  v_versao text;
  v_texto  text;
begin
  if v_eu is null then
    raise exception 'Entre na sua conta para ver o contrato.' using errcode = '42501';
  end if;

  if not exists (select 1 from public.item i where i.iditem = p_iditem) then
    raise exception 'Item não encontrado' using errcode = '22023';
  end if;
  if exists (select 1 from public.item i where i.iditem = p_iditem and i.excluido_em is not null) then
    raise exception 'Este anúncio foi removido pelo anunciante' using errcode = '22023';
  end if;
  if public.dono_do_item(p_iditem) = v_eu then
    raise exception 'Você não pode alugar o próprio anúncio.' using errcode = '22023';
  end if;

  select m.versao into v_versao from public.modelo_contrato m where m.vigente;
  if v_versao is null then
    raise exception 'O contrato está indisponível no momento. Tente de novo mais tarde.' using errcode = '55000';
  end if;

  -- Recusa anúncio sem valor de reposição, com valor fora da faixa ou sem o
  -- aviso sem caução (mensagens em montar_texto_contrato).
  v_texto := privado.montar_texto_contrato(v_versao, p_iditem, p_inicio, p_fim, v_eu);

  return jsonb_build_object('texto', v_texto, 'hash', privado.hash_texto(v_texto), 'versao', v_versao);
end;
$$;

revoke all on function public.previa_contrato(integer, date, date) from public, anon;
grant execute on function public.previa_contrato(integer, date, date) to authenticated, service_role;

-- Restrição automática: versão de 20261225_reclamacao_dinheiro.sql.
create or replace function privado.atualizar_restricao(p_idusuario bigint)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_desde timestamptz;
  v_deve  boolean;
begin
  if p_idusuario is null then
    return;
  end if;

  select u.restrito_por_acordo_desde into v_desde
  from public.users u
  where u.id = p_idusuario
  for update;
  if not found then
    return;
  end if;

  v_deve := exists (
              select 1
              from public.reclamacao r
              join public.solicitacao_aluguel s on s.idsolicitacao = r.idsolicitacao
              where r.status = 'acordo_descumprido'
                and r.quitado_em is null
                and p_idusuario = case r.aberta_por when 'locador' then s.idlocatario else s.idlocador end
            )
            or exists (
              select 1
              from public.estorno_automatico e
              join public.solicitacao_aluguel s on s.idsolicitacao = e.idsolicitacao
              where e.descumprido_em is not null
                and e.quitado_em is null
                and s.idlocador = p_idusuario
            );

  if v_deve and v_desde is null then
    update public.users set restrito_por_acordo_desde = now() where id = p_idusuario;
    perform privado.notificar(p_idusuario, null, 'restricao_aplicada',
      'Conta restrita',
      'Sua conta está restrita até você quitar um acordo. Enquanto isso, você não pode pedir, aceitar pedidos nem anunciar. Veja no Chat como quitar.');
  elsif not v_deve and v_desde is not null then
    update public.users set restrito_por_acordo_desde = null where id = p_idusuario;
    perform privado.notificar(p_idusuario, null, 'restricao_removida',
      'Restrição removida',
      'O acordo foi quitado e sua conta voltou a funcionar normalmente.');
  end if;
end;
$$;
revoke all on function privado.atualizar_restricao(bigint) from public, anon, authenticated, service_role;

drop function if exists public.admin_remover_restricao(bigint, text);
drop function if exists public.minha_restricao();
drop function if exists public.anuncio_aceita_pedidos(integer);
drop function if exists privado.dividas_que_restringem(bigint);

-- Proteção da restrição: versão de 20261223_reclamacao_base.sql.
create or replace function privado.fn_users_restricao_protege()
returns trigger
language plpgsql security invoker
set search_path = ''
as $$
begin
  if current_user in ('anon', 'authenticated') then
    if tg_op = 'INSERT' then
      new.restrito_por_acordo_desde := null;
    elsif new.restrito_por_acordo_desde is distinct from old.restrito_por_acordo_desde then
      raise exception 'Não é permitido alterar a restrição da conta.' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function privado.fn_users_restricao_protege() from public, anon, authenticated;

alter table public.users drop column if exists restricao_removida_em;

notify pgrst, 'reload schema';

commit;
