-- =============================================================================
-- Anúncio protegido (RF048): valor de reposição, diária de atraso, vídeo
-- obrigatório e aviso de que o AlugApp não cobra caução
--
--   * item.valor_reposicao       quanto custa repor o item. Obrigatório em
--                                anúncio novo; anúncio antigo fica sem e não
--                                recebe pedidos até o locador completar.
--   * item.diaria_atraso         valor por dia de atraso na devolução. Se o
--                                app não mandar, vale a diária do anúncio.
--   * item.exige_video           entrega, recebimento e devolução com vídeo.
--                                Se o app não mandar, segue a categoria.
--   * item.aviso_sem_caucao_aceito_em
--                                quando o locador marcou a caixa "Entendo que
--                                o AlugApp não cobra caução nem garante o
--                                item...". A hora é sempre a do servidor.
--   * categoria.sugere_video     o Admin marca as categorias de itens que
--                                ligam, têm motor, bateria ou partes móveis.
--   * admin_definir_sugere_video(p_idcategoria, p_sugere): única forma de o
--     Admin mudar a marca da categoria, com registro na auditoria.
--
-- Valor de reposição de R$ 1,00 a R$ 1.000.000,00, inclusive
-- (VALOR_REPOSICAO_MINIMO/VALOR_REPOSICAO_MAXIMO em src/lib/limites.ts).
-- Diária de atraso de R$ 0,01 a R$ 999.999,99, o mesmo teto da diária
-- (VALOR_MAXIMO/VALOR_MAXIMO_TEXTO em src/lib/limites.ts).
--
-- exige_video é criada com "default false" (preenche os anúncios existentes)
-- e o default é retirado em seguida: só assim o gatilho distingue "o app não
-- mandou" (nulo) de "mandou false" e aplica a sugestão da categoria. O próprio
-- gatilho preenche o valor em qualquer INSERT, então a coluna nunca fica nula.
--
-- Nenhum dado existente é alterado além de exige_video = false nos anúncios
-- que já existem. Pode rodar mais de uma vez.
-- Desfazer: supabase/rollback/20261216_anuncio_protecao_rollback.sql
-- =============================================================================
begin;

alter table public.item
  add column if not exists valor_reposicao numeric(12,2),
  add column if not exists diaria_atraso numeric(12,2),
  add column if not exists exige_video boolean not null default false,
  add column if not exists aviso_sem_caucao_aceito_em timestamptz;

alter table public.item alter column exige_video drop default;

alter table public.categoria
  add column if not exists sugere_video boolean not null default false;

-- NOT VALID: os anúncios antigos (com nulo) passam; toda linha nova ou
-- alterada é conferida. A faixa do valor de reposição é recriada sempre,
-- para valer a de R$ 1,00 a R$ 1.000.000,00 mesmo se uma versão anterior
-- desta migration já tiver rodado.
alter table public.item drop constraint if exists chk_item_valor_reposicao;
alter table public.item
  add constraint chk_item_valor_reposicao
  check (valor_reposicao is null or (valor_reposicao >= 1 and valor_reposicao <= 1000000)) not valid;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'chk_item_diaria_atraso') then
    alter table public.item
      add constraint chk_item_diaria_atraso
      check (diaria_atraso is null or (diaria_atraso >= 0.01 and diaria_atraso <= 999999.99)) not valid;
  end if;
end $$;

comment on column public.item.valor_reposicao is
  'RF048: quanto custa repor o item. Obrigatório em anúncio novo; sem ele o anúncio não recebe pedidos.';
comment on column public.item.diaria_atraso is
  'RF048: valor por dia de atraso na devolução. Padrão: a diária do anúncio.';
comment on column public.item.exige_video is
  'RF048: entrega, recebimento e devolução com vídeo. Padrão: categoria.sugere_video.';
comment on column public.item.aviso_sem_caucao_aceito_em is
  'RF048: hora (do servidor) em que o locador aceitou o aviso de que não há caução nem garantia do item.';
comment on column public.categoria.sugere_video is
  'RF048: anúncio novo da categoria já vem com exige_video marcado. Editável pelo Admin.';

-- -----------------------------------------------------------------------------
-- Regras do anúncio gravado pelo app
-- -----------------------------------------------------------------------------
-- security invoker: current_user é o papel de quem gravou. RPCs security
-- definer, o painel e as Edge Functions só recebem o preenchimento de
-- exige_video (como trg_item_validade faz com expira_em).
create or replace function privado.fn_item_protecao()
returns trigger
language plpgsql security invoker
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' and new.exige_video is null then
    select c.sugere_video into new.exige_video
    from public.categoria c
    where c.idcategoria = new.idcategoria;
    new.exige_video := coalesce(new.exige_video, false);
  end if;

  if current_user not in ('anon', 'authenticated') then
    return new;
  end if;

  if tg_op = 'INSERT' then
    if new.valor_reposicao is null then
      raise exception 'Informe o valor de reposição do item.' using errcode = '22023';
    end if;
    if new.aviso_sem_caucao_aceito_em is null then
      raise exception 'Confirme que entendeu que o AlugApp não cobra caução nem garante o item.'
        using errcode = '22023';
    end if;
    new.aviso_sem_caucao_aceito_em := now();
    if new.diaria_atraso is null then
      new.diaria_atraso := new.valor_aluguel_diario;
    end if;
  else
    if new.valor_reposicao is null and old.valor_reposicao is not null then
      raise exception 'Informe o valor de reposição do item.' using errcode = '22023';
    end if;
    if new.aviso_sem_caucao_aceito_em is null and old.aviso_sem_caucao_aceito_em is not null then
      raise exception 'Confirme que entendeu que o AlugApp não cobra caução nem garante o item.'
        using errcode = '22023';
    end if;
    if new.aviso_sem_caucao_aceito_em is distinct from old.aviso_sem_caucao_aceito_em then
      new.aviso_sem_caucao_aceito_em := now();
    end if;
  end if;

  if new.valor_reposicao is not null
     and (new.valor_reposicao < 1 or new.valor_reposicao > 1000000) then
    raise exception 'O valor de reposição deve ser de R$ 1,00 a R$ 1.000.000,00.' using errcode = '22023';
  end if;
  if new.diaria_atraso is not null
     and (new.diaria_atraso < 0.01 or new.diaria_atraso > 999999.99) then
    raise exception 'A diária de atraso deve ser de R$ 0,01 a R$ 999.999,99.' using errcode = '22023';
  end if;

  return new;
end;
$$;
revoke all on function privado.fn_item_protecao() from public, anon, authenticated;

drop trigger if exists trg_item_protecao on public.item;
create trigger trg_item_protecao
  before insert or update on public.item
  for each row execute function privado.fn_item_protecao();

-- -----------------------------------------------------------------------------
-- Admin: categoria sugere vídeo
-- -----------------------------------------------------------------------------
create or replace function public.admin_definir_sugere_video(p_idcategoria integer, p_sugere boolean)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  v_nome text;
begin
  if not public.is_admin() then
    raise exception 'Acesso restrito a administradores' using errcode = '42501';
  end if;

  if p_idcategoria is null or p_sugere is null then
    raise exception 'Categoria e opção são obrigatórias.' using errcode = '22023';
  end if;

  update public.categoria
     set sugere_video = p_sugere
   where idcategoria = p_idcategoria
  returning nome_categoria into v_nome;

  if not found then
    raise exception 'Categoria #% não encontrada', p_idcategoria using errcode = 'P0002';
  end if;

  if to_regprocedure('public.registrar_audit_log_admin(text, text, text, text)') is not null then
    perform public.registrar_audit_log_admin(
      'update_categoria_video',
      v_nome,
      'sugere_video=' || p_sugere::text,
      null
    );
  end if;
end;
$$;
revoke all on function public.admin_definir_sugere_video(integer, boolean) from public, anon;
grant execute on function public.admin_definir_sugere_video(integer, boolean) to authenticated, service_role;

notify pgrst, 'reload schema';

commit;
