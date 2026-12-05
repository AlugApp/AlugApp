-- =============================================================================
-- Issue #197 — Limites e validações nos campos do anúncio e do perfil
-- =============================================================================
-- O app já limita os campos na tela (src/lib/limites.ts). Aqui o banco confere
-- as mesmas faixas, para que um pedido feito por fora do app não grave valores
-- absurdos:
--
--   item                 título até 60 caracteres; descrição até 600 (500 do
--                        texto + "[categoria] " de "Outros"); diária maior que
--                        0 e menor que 1 milhão; semanal e mensal sem
--                        negativos e até 7 e 30 diárias; desconto promocional
--                        de 0 a 99; não bloqueia os 7 dias da semana.
--   avaliacao            comentário até 300 caracteres.
--   solicitacao_aluguel  observações até 500 caracteres.
--   users                nome até 80 e bio até 300 caracteres (só quando a
--                        própria pessoa grava, para não travar o cadastro).
--
-- Gatilhos e não CHECK: um CHECK, mesmo NOT VALID, é conferido em qualquer
-- UPDATE da linha. Um anúncio antigo com título longo deixaria de aceitar até a
-- exclusão lógica. Os gatilhos só conferem o campo que mudou (ou a linha nova).
-- Todos são SECURITY INVOKER (DOCUMENTACAO 3.4).
--
-- Pode rodar mais de uma vez. Desfazer: supabase/rollback/20261208_limites_campos_rollback.sql
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- 1. Anúncio
-- -----------------------------------------------------------------------------
create or replace function public.fn_item_limites()
returns trigger
language plpgsql security invoker
set search_path = public
as $$
declare
  v_novo boolean := tg_op = 'INSERT';
  v_old public.item%rowtype;
  v_dias_semana integer;
begin
  if not v_novo then
    v_old := old;
  end if;

  if v_novo or new.nome is distinct from v_old.nome then
    if char_length(coalesce(new.nome, '')) > 60 then
      raise exception 'O título pode ter no máximo 60 caracteres.' using errcode = '22001';
    end if;
  end if;

  if v_novo or new.descricao is distinct from v_old.descricao then
    if char_length(coalesce(new.descricao, '')) > 600 then
      raise exception 'A descrição pode ter no máximo 500 caracteres.' using errcode = '22001';
    end if;
  end if;

  if v_novo or new.valor_aluguel_diario is distinct from v_old.valor_aluguel_diario then
    if new.valor_aluguel_diario is null or new.valor_aluguel_diario <= 0 or new.valor_aluguel_diario >= 1000000 then
      raise exception 'O valor por diária deve ser maior que R$ 0,00 e no máximo R$ 999.999,99.' using errcode = '22023';
    end if;
  end if;

  if v_novo or new.valor_aluguel_semana is distinct from v_old.valor_aluguel_semana then
    if coalesce(new.valor_aluguel_semana, 0) < 0 or coalesce(new.valor_aluguel_semana, 0) >= 7000000 then
      raise exception 'O valor semanal deve ficar entre R$ 0,00 e R$ 6.999.999,99.' using errcode = '22023';
    end if;
  end if;

  if v_novo or new.valor_aluguel_mensal is distinct from v_old.valor_aluguel_mensal then
    if coalesce(new.valor_aluguel_mensal, 0) < 0 or coalesce(new.valor_aluguel_mensal, 0) >= 30000000 then
      raise exception 'O valor mensal deve ficar entre R$ 0,00 e R$ 29.999.999,99.' using errcode = '22023';
    end if;
  end if;

  if v_novo or new.desconto_percentual is distinct from v_old.desconto_percentual then
    if new.desconto_percentual is not null and (new.desconto_percentual < 0 or new.desconto_percentual > 99) then
      raise exception 'O desconto deve ficar entre 0%% e 99%%.' using errcode = '22023';
    end if;
  end if;

  -- datas_indisponiveis guarda "REC:0".."REC:6" para os dias da semana
  -- bloqueados toda semana. to_jsonb aceita tanto text[] quanto jsonb.
  if (v_novo or new.datas_indisponiveis is distinct from v_old.datas_indisponiveis)
     and new.datas_indisponiveis is not null then
    select count(distinct d) into v_dias_semana
    from jsonb_array_elements_text(to_jsonb(new.datas_indisponiveis)) as d
    where d ~ '^REC:[0-6]$';
    if v_dias_semana >= 7 then
      raise exception 'Não dá para bloquear todos os dias da semana: o anúncio ficaria sem nenhum dia para alugar.'
        using errcode = '22023';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_item_limites on public.item;
create trigger trg_item_limites
  before insert or update on public.item
  for each row execute function public.fn_item_limites();

-- -----------------------------------------------------------------------------
-- 2. Comentário da avaliação
-- -----------------------------------------------------------------------------
create or replace function public.fn_avaliacao_limites()
returns trigger
language plpgsql security invoker
set search_path = public
as $$
declare
  v_old public.avaliacao%rowtype;
begin
  if tg_op = 'UPDATE' then
    v_old := old;
  end if;
  if (tg_op = 'INSERT' or new.comentario is distinct from v_old.comentario)
     and char_length(coalesce(new.comentario, '')) > 300 then
    raise exception 'O comentário pode ter no máximo 300 caracteres.' using errcode = '22001';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_avaliacao_limites on public.avaliacao;
create trigger trg_avaliacao_limites
  before insert or update on public.avaliacao
  for each row execute function public.fn_avaliacao_limites();

-- -----------------------------------------------------------------------------
-- 3. Observações do pedido
-- -----------------------------------------------------------------------------
create or replace function public.fn_solicitacao_limites()
returns trigger
language plpgsql security invoker
set search_path = public
as $$
declare
  v_old public.solicitacao_aluguel%rowtype;
begin
  if tg_op = 'UPDATE' then
    v_old := old;
  end if;
  if (tg_op = 'INSERT' or new.observacoes is distinct from v_old.observacoes)
     and char_length(coalesce(new.observacoes, '')) > 500 then
    raise exception 'As observações podem ter no máximo 500 caracteres.' using errcode = '22001';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_solicitacao_limites on public.solicitacao_aluguel;
create trigger trg_solicitacao_limites
  before insert or update on public.solicitacao_aluguel
  for each row execute function public.fn_solicitacao_limites();

-- -----------------------------------------------------------------------------
-- 4. Perfil (nome e bio)
-- -----------------------------------------------------------------------------
-- Só confere quando a própria pessoa grava (anon/authenticated). O cadastro
-- feito pelo gatilho do Supabase Auth e as funções do sistema passam direto.
-- A coluna bio pode não existir em bases antigas: o gatilho lê a linha como
-- jsonb para não depender dela.
create or replace function public.fn_users_limites()
returns trigger
language plpgsql security invoker
set search_path = public
as $$
declare
  v_novo jsonb := to_jsonb(new);
  v_velho jsonb := '{}'::jsonb;
begin
  if tg_op = 'UPDATE' then
    v_velho := to_jsonb(old);
  end if;

  if current_user not in ('anon', 'authenticated') then
    return new;
  end if;

  if (v_novo ->> 'fullName') is distinct from (v_velho ->> 'fullName')
     and char_length(coalesce(v_novo ->> 'fullName', '')) > 80 then
    raise exception 'O nome pode ter no máximo 80 caracteres.' using errcode = '22001';
  end if;

  if (v_novo ->> 'bio') is distinct from (v_velho ->> 'bio')
     and char_length(coalesce(v_novo ->> 'bio', '')) > 300 then
    raise exception 'A bio pode ter no máximo 300 caracteres.' using errcode = '22001';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_users_limites on public.users;
create trigger trg_users_limites
  before insert or update on public.users
  for each row execute function public.fn_users_limites();

commit;

-- -----------------------------------------------------------------------------
-- Conferência (rode depois; não grava nada, só conta):
--   select tgname, p.prosecdef as definer
--   from pg_trigger t join pg_proc p on p.oid = t.tgfoid
--   where tgname in ('trg_item_limites','trg_avaliacao_limites','trg_solicitacao_limites','trg_users_limites');
--   -- esperado: 4 linhas, definer = false
-- -----------------------------------------------------------------------------
