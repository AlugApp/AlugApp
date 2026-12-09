-- =============================================================================
-- Denúncia de avaliação (Entrega 4, RF055)
--
--   * public.avaliacao_denuncia   uma linha por denúncia, com a cópia da
--       avaliação feita na hora (nota, comentário, autor e avaliado). A cópia
--       fica mesmo depois que a avaliação é apagada (idavaliacao vira nulo) ou
--       que a conta de quem denunciou é excluída (iddenunciante vira nulo).
--       RLS ligada: só administradores leem; o app não grava direto (só pelas
--       funções abaixo).
--   * denunciar_avaliacao(id, motivo, detalhe)  qualquer pessoa logada e não
--       bloqueada denuncia a avaliação de outra pessoa (quem recebeu a
--       avaliação também pode). Motivos: ofensiva, falsa, dados_pessoais e
--       outro (outro exige detalhe); detalhe até 500 caracteres; uma denúncia
--       por pessoa por avaliação; até 10 denúncias por pessoa em 24 horas.
--       Devolve o id da denúncia.
--   * admin_decidir_denuncia_avaliacao(id, decisao, motivo)  só o Admin, sempre
--       com motivo. 'remover': encerra como removida todas as denúncias abertas
--       da avaliação, apaga a avaliação e registra 'delete_review'. 'manter':
--       encerra como mantida e registra 'keep_review'. Denúncia já decidida é
--       recusada.
--   * trg_avaliacao_fecha_denuncias  (BEFORE DELETE em avaliacao) avaliação
--       apagada por outro caminho (exclusão de conta ou de anúncio pelo Admin,
--       exclusão da própria conta, "Remover" de avaliação sem denúncia no
--       painel) encerra como removida as denúncias abertas dela, para nenhuma
--       ficar aberta sem avaliação.
--
-- A exclusão de conta (admin_delete_user, delete_user_account) e a
-- anonimização (privado.anonimizar_usuario) de 20261218 não mudam: as chaves
-- de avaliacao_denuncia são "on delete set null".
--
-- Pendente: o job job_apagar_registros_vencidos() é criado pela Entrega 3, numa
-- migration que roda ANTES desta. A limpeza das denúncias decididas há mais de
-- 5 anos (as abertas ficam) entra numa migration POSTERIOR a esta, que redefine
-- o job (ver docs/superpowers/plans/PROGRESSO.md).
--
-- Pode rodar mais de uma vez.
-- Desfazer: supabase/rollback/20261231_denuncia_avaliacao_rollback.sql
-- Teste: supabase/testes/teste_reputacao.sql (seção 2)
-- =============================================================================
begin;

do $$
begin
  if to_regclass('public.avaliacao') is null
     or to_regclass('public.users') is null
     or to_regclass('public.admin_audit_logs') is null
     or to_regprocedure('public.registrar_audit_log_admin(text, text, text, text)') is null
     or to_regprocedure('public.is_admin()') is null
     or to_regprocedure('public.meu_usuario_id()') is null
     or to_regprocedure('public.usuario_ativo()') is null
     or to_regnamespace('privado') is null then
    raise exception 'Faltam objetos de migrations anteriores: avaliacao, users, admin_audit_logs, registrar_audit_log_admin, is_admin, meu_usuario_id, usuario_ativo ou o esquema privado.';
  end if;

  if (select count(*)
      from information_schema.columns c
      where c.table_schema = 'public'
        and c.table_name = 'avaliacao'
        and c.column_name in ('idavaliacao', 'nota', 'comentario', 'idavaliador', 'idavaliado')) <> 5 then
    raise exception 'public.avaliacao precisa das colunas idavaliacao, nota, comentario, idavaliador e idavaliado.';
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- 1. Tabela
-- -----------------------------------------------------------------------------
-- nota_copia é numeric como avaliacao.nota (smallint arredondaria a cópia).
create table if not exists public.avaliacao_denuncia (
  id               bigserial primary key,
  idavaliacao      integer references public.avaliacao(idavaliacao) on delete set null,
  iddenunciante    bigint references public.users(id) on delete set null,
  motivo           text not null
                   constraint avaliacao_denuncia_motivo_check
                   check (motivo in ('ofensiva', 'falsa', 'dados_pessoais', 'outro')),
  detalhe          text
                   constraint avaliacao_denuncia_detalhe_check
                   check (detalhe is null or char_length(detalhe) <= 500),
  nota_copia       numeric,
  comentario_copia text,
  idsolicitacao    integer,
  idavaliador      bigint,
  idavaliado       bigint,
  status           text not null default 'aberta'
                   constraint avaliacao_denuncia_status_check
                   check (status in ('aberta', 'removida', 'mantida')),
  decidida_em      timestamptz,
  decisao_motivo   text
                   constraint avaliacao_denuncia_decisao_motivo_check
                   check (decisao_motivo is null or char_length(decisao_motivo) <= 500),
  criada_em        timestamptz not null default now(),
  constraint avaliacao_denuncia_outro_com_detalhe
    check (motivo <> 'outro' or nullif(btrim(detalhe), '') is not null),
  constraint avaliacao_denuncia_decidida_com_data
    check ((status = 'aberta') = (decidida_em is null)),
  constraint avaliacao_denuncia_uma_por_pessoa
    unique (idavaliacao, iddenunciante)
);

-- Limite diário por pessoa (e a chave iddenunciante, na exclusão de conta).
create index if not exists idx_avaliacao_denuncia_denunciante
  on public.avaliacao_denuncia (iddenunciante, criada_em);

-- Fila do Admin.
create index if not exists idx_avaliacao_denuncia_abertas
  on public.avaliacao_denuncia (criada_em)
  where status = 'aberta';

comment on table public.avaliacao_denuncia is
  'Denúncias de avaliação (RF055), com a cópia da avaliação feita na hora. Só administradores leem; gravação só por denunciar_avaliacao e admin_decidir_denuncia_avaliacao.';
comment on column public.avaliacao_denuncia.idavaliacao is
  'Avaliação denunciada. Vira nulo quando a avaliação é apagada; a cópia fica.';
comment on column public.avaliacao_denuncia.iddenunciante is
  'Quem denunciou (visto só pelo Admin). Vira nulo quando a conta é excluída.';
comment on column public.avaliacao_denuncia.nota_copia is
  'Cópia de avaliacao.nota no momento da denúncia.';
comment on column public.avaliacao_denuncia.comentario_copia is
  'Cópia de avaliacao.comentario no momento da denúncia.';
comment on column public.avaliacao_denuncia.idsolicitacao is
  'Aluguel da avaliação denunciada (cópia): permite impedir uma nova avaliação do mesmo aluguel depois da remoção.';
comment on column public.avaliacao_denuncia.status is
  'aberta, removida (a avaliação foi apagada) ou mantida (o Admin decidiu manter).';

-- -----------------------------------------------------------------------------
-- 2. Permissões: só o Admin lê; ninguém grava direto
-- -----------------------------------------------------------------------------
alter table public.avaliacao_denuncia enable row level security;

revoke all on table public.avaliacao_denuncia from public, anon, authenticated, service_role;
grant select on table public.avaliacao_denuncia to authenticated, service_role;
revoke all on sequence public.avaliacao_denuncia_id_seq from public, anon, authenticated, service_role;

drop policy if exists avaliacao_denuncia_select_admin on public.avaliacao_denuncia;
create policy avaliacao_denuncia_select_admin on public.avaliacao_denuncia
  for select to authenticated
  using ((select public.is_admin()));

-- -----------------------------------------------------------------------------
-- 3. Avaliação apagada por outro caminho encerra as denúncias abertas dela
-- -----------------------------------------------------------------------------
-- security definer: quem apaga a avaliação pode ser o Admin direto pela API
-- (policy avaliacao_delete_admin), que não grava em avaliacao_denuncia.
-- A decisão "remover" encerra as denúncias antes de apagar; aqui sobra nada.
create or replace function privado.fn_avaliacao_fecha_denuncias()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  update public.avaliacao_denuncia d
     set status         = 'removida',
         decidida_em    = now(),
         decisao_motivo = 'Avaliação apagada fora da análise da denúncia (exclusão de conta ou de anúncio, ou remoção direta pelo Admin).'
   where d.idavaliacao = old.idavaliacao
     and d.status = 'aberta';
  return old;
end;
$$;
revoke all on function privado.fn_avaliacao_fecha_denuncias() from public, anon, authenticated;

drop trigger if exists trg_avaliacao_fecha_denuncias on public.avaliacao;
create trigger trg_avaliacao_fecha_denuncias
  before delete on public.avaliacao
  for each row execute function privado.fn_avaliacao_fecha_denuncias();

-- -----------------------------------------------------------------------------
-- 4. Denunciar
-- -----------------------------------------------------------------------------
-- security definer: current_user é o dono, então quem chamou vem do JWT
-- (meu_usuario_id, usuario_ativo).
create or replace function public.denunciar_avaliacao(
  p_idavaliacao integer,
  p_motivo      text,
  p_detalhe     text default null
)
returns bigint
language plpgsql security definer
set search_path = ''
as $$
declare
  v_eu      bigint := public.meu_usuario_id();
  v_detalhe text   := nullif(btrim(coalesce(p_detalhe, '')), '');
  v_av      record;
  v_id      bigint;
begin
  if v_eu is null then
    raise exception 'Entre na sua conta para denunciar uma avaliação.' using errcode = '42501';
  end if;
  if not public.usuario_ativo() then
    raise exception 'Sua conta está bloqueada. Fale com o suporte do AlugApp.' using errcode = '42501';
  end if;
  if p_motivo is null or p_motivo not in ('ofensiva', 'falsa', 'dados_pessoais', 'outro') then
    raise exception 'Escolha o motivo da denúncia.' using errcode = '22023';
  end if;

  -- for key share: a avaliação não some entre esta leitura e o insert (uma
  -- remoção em andamento espera ou já terminou, e então cai em "não encontrada").
  select a.idavaliacao, a.nota, a.comentario, a.idavaliador, a.idavaliado, a.idsolicitacao
    into v_av
  from public.avaliacao a
  where a.idavaliacao = p_idavaliacao
  for key share;

  if not found then
    raise exception 'Avaliação não encontrada.' using errcode = 'P0002';
  end if;
  if v_av.idavaliador = v_eu then
    raise exception 'Você não pode denunciar a própria avaliação.' using errcode = '42501';
  end if;

  if p_motivo = 'outro' and v_detalhe is null then
    raise exception 'Descreva o motivo da denúncia.' using errcode = '22023';
  end if;
  if char_length(v_detalhe) > 500 then
    raise exception 'O detalhe pode ter até 500 caracteres.' using errcode = '22001';
  end if;

  -- Uma denúncia de cada vez por pessoa: a checagem de repetida e a contagem
  -- do limite não correm em paralelo com outra denúncia da mesma pessoa.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('avaliacao_denuncia:' || v_eu::text, 0));

  if exists (
    select 1 from public.avaliacao_denuncia d
    where d.idavaliacao = p_idavaliacao
      and d.iddenunciante = v_eu
  ) then
    raise exception 'Você já denunciou esta avaliação.' using errcode = '23505';
  end if;

  -- Conta também as denúncias de avaliações que já foram apagadas.
  if (select count(*) from public.avaliacao_denuncia d
      where d.iddenunciante = v_eu
        and d.criada_em > now() - interval '24 hours') >= 10 then
    raise exception 'Você atingiu o limite de denúncias por hoje.' using errcode = '54000';
  end if;

  begin
    insert into public.avaliacao_denuncia (idavaliacao, iddenunciante, motivo, detalhe,
                                           nota_copia, comentario_copia, idsolicitacao,
                                           idavaliador, idavaliado)
    values (v_av.idavaliacao, v_eu, p_motivo, v_detalhe,
            v_av.nota, v_av.comentario, v_av.idsolicitacao, v_av.idavaliador, v_av.idavaliado)
    returning id into v_id;
  exception when foreign_key_violation then
    raise exception 'Avaliação não encontrada.' using errcode = 'P0002';
  end;

  return v_id;
end;
$$;

revoke all on function public.denunciar_avaliacao(integer, text, text) from public, anon, authenticated;
grant execute on function public.denunciar_avaliacao(integer, text, text) to authenticated;

-- -----------------------------------------------------------------------------
-- 5. Decisão do Admin
-- -----------------------------------------------------------------------------
create or replace function public.admin_decidir_denuncia_avaliacao(
  p_iddenuncia bigint,
  p_decisao    text,
  p_motivo     text
)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_motivo      text := btrim(coalesce(p_motivo, ''));
  v_idavaliacao integer;
  v_status      text;
begin
  if not public.is_admin() then
    raise exception 'Acesso restrito a administradores' using errcode = '42501';
  end if;
  if p_decisao is null or p_decisao not in ('remover', 'manter') then
    raise exception 'Decisão inválida.' using errcode = '22023';
  end if;
  if v_motivo = '' then
    raise exception 'Informe o motivo.' using errcode = '22023';
  end if;
  if char_length(v_motivo) > 500 then
    raise exception 'O motivo pode ter até 500 caracteres.' using errcode = '22001';
  end if;

  select d.idavaliacao into v_idavaliacao
  from public.avaliacao_denuncia d
  where d.id = p_iddenuncia;

  if not found then
    raise exception 'Denúncia não encontrada.' using errcode = 'P0002';
  end if;

  -- Trava a avaliação antes das denúncias: duas decisões sobre a mesma
  -- avaliação esperam uma pela outra, e a segunda encontra a denúncia já
  -- analisada.
  if v_idavaliacao is not null then
    perform 1 from public.avaliacao a where a.idavaliacao = v_idavaliacao for update;
  end if;

  select d.status, d.idavaliacao into v_status, v_idavaliacao
  from public.avaliacao_denuncia d
  where d.id = p_iddenuncia
  for update;

  if not found then
    raise exception 'Denúncia não encontrada.' using errcode = 'P0002';
  end if;
  if v_status <> 'aberta' then
    raise exception 'Esta denúncia já foi analisada.' using errcode = '22023';
  end if;
  -- Não acontece: trg_avaliacao_fecha_denuncias encerra as abertas antes de a
  -- avaliação ser apagada.
  if v_idavaliacao is null then
    raise exception 'A avaliação desta denúncia não existe mais.' using errcode = 'P0002';
  end if;

  if p_decisao = 'remover' then
    update public.avaliacao_denuncia d
       set status = 'removida', decidida_em = now(), decisao_motivo = v_motivo
     where d.idavaliacao = v_idavaliacao
       and d.status = 'aberta';

    delete from public.avaliacao a where a.idavaliacao = v_idavaliacao;

    perform public.registrar_audit_log_admin(
      'delete_review',
      'Avaliação #' || v_idavaliacao,
      'Denúncia #' || p_iddenuncia || ': ' || v_motivo
    );
  else
    update public.avaliacao_denuncia d
       set status = 'mantida', decidida_em = now(), decisao_motivo = v_motivo
     where d.idavaliacao = v_idavaliacao
       and d.status = 'aberta';

    perform public.registrar_audit_log_admin(
      'keep_review',
      'Avaliação #' || v_idavaliacao,
      'Denúncia #' || p_iddenuncia || ': ' || v_motivo
    );
  end if;
end;
$$;

revoke all on function public.admin_decidir_denuncia_avaliacao(bigint, text, text) from public, anon, authenticated;
grant execute on function public.admin_decidir_denuncia_avaliacao(bigint, text, text) to authenticated;

notify pgrst, 'reload schema';

commit;

-- -----------------------------------------------------------------------------
-- Conferência (rode depois; não grava nada):
--   select relrowsecurity from pg_class where oid = 'public.avaliacao_denuncia'::regclass;
--   -- esperado: true
--   select grantee, privilege_type from information_schema.role_table_grants
--   where table_schema = 'public' and table_name = 'avaliacao_denuncia'
--     and grantee in ('anon', 'authenticated', 'service_role')
--   order by grantee, privilege_type;
--   -- esperado: authenticated SELECT, service_role SELECT
--   select tgname from pg_trigger
--   where tgrelid = 'public.avaliacao'::regclass and tgname = 'trg_avaliacao_fecha_denuncias';
--   -- esperado: 1 linha
-- Depois, rode supabase/testes/teste_reputacao.sql (seção 2).
-- -----------------------------------------------------------------------------
