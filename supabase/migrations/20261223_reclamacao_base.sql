-- =============================================================================
-- Reclamação (Entrega 3), parte 1: base
--
--   * solicitacao_aluguel.status ganha 'em_reclamacao' (restrição de status de
--     20261201_status_aguardando_devolucao.sql). Entrada e saída só pelo
--     servidor (RPCs das migrations seguintes); a máquina de estados do app
--     (fn_solicitacao_protege_colunas) já recusa qualquer transição que não
--     conhece.
--   * Marcos do aluguel, gravados pelo servidor nas transições (gatilho
--     trg_solicitacao_marcos, para qualquer papel):
--       entrega_registrada_em   aprovado -> aguardando_entrega
--       recebido_em             aguardando_entrega -> em_andamento
--       devolucao_informada_em  em_andamento -> aguardando_devolucao
--     O app não grava nenhum dos três ('Não é permitido alterar os marcos do
--     aluguel.').
--   * users.restrito_por_acordo_desde: restrição por acordo descumprido
--     (preenchida e limpa só pelo servidor; gatilho trg_users_restricao_protege).
--   * Tabelas reclamacao e reclamacao_proposta (só leitura para as partes e o
--     administrador; só as funções security definer escrevem). Uma reclamação
--     por lado em cada aluguel. evidencia.idreclamacao passa a apontar para a
--     reclamação.
--   * dias_atraso_aluguel(id, data) e teto_reclamacao_centavos(id, lado,
--     motivos, data): tetos sempre a partir dos valores congelados no contrato.
--     Locador: reposição (se dano ou não devolvido) + diária de atraso x dias de
--     atraso. Locatário: o valor do aluguel. Com a taxa do AlugApp paga pelo
--     locador (20261220), quem aluga não paga taxa do AlugApp: não há acréscimo
--     da taxa no teto, nem a chave devolver_taxa_alugapp (e por isso também não
--     existe a tabela config_protecao do plano).
--   * Disponibilidade do anúncio: em 'em_reclamacao' o item só fica ocupado
--     enquanto está com o locatário (reclamação em andamento com 'nao_funciona'
--     ou 'nao_devolvido' e sem devolução registrada). public.item_ocupado(iditem)
--     reúne a regra; fn_atualiza_disponivel_item e o gatilho novo em reclamacao
--     (trg_reclamacao_disponibilidade) a usam. O aceite do pedido
--     (fn_solicitacao_protege_colunas, versão de
--     20261222_evidencias_maquina_estados.sql) também a usa: o locador não
--     aceita outro pedido enquanto o item está com o locatário durante a
--     reclamação.
--   * 'em_reclamacao' entra nas listas de aluguel em andamento: exclusão de
--     anúncio (física e lógica), de pedido, de conversa e de conta, anexo do
--     contrato (privado.status_pago) e local do aluguel.
--   * Avisos automáticos do aluguel (fn_notificar_solicitacao_update): a saída
--     de 'em_reclamacao' e as transições feitas pelos prazos automáticos têm
--     avisos próprios, então o aviso genérico ("Devolução confirmada!") não sai
--     nesses casos.
--   * Modelo de contrato v3 vigente (rito da reclamação, prazos, confirmações
--     automáticas, exceções de dinheiro, restrição, "por fora", disputa no
--     Mercado Pago, dossiê) e Termos de Uso 2026-12-v3. Os dois só trocam se
--     o vigente for anterior (rodar de novo depois da Entrega 4 não volta
--     para a v3).
--
-- Todas as regras novas valem só para aluguéis com contrato v3 (as RPCs e os
-- jobs conferem a versão gravada no contrato). Nenhum dado existente é
-- alterado. Pode rodar mais de uma vez.
-- Depende das Entregas 1 e 2 (contrato_aluguel, modelo v2, evidencia,
-- solicitacao_aluguel.encerrado_em): para com erro se elas não foram aplicadas.
-- Desfazer: supabase/rollback/20261223_reclamacao_base_rollback.sql
-- =============================================================================
begin;

do $$
begin
  if to_regclass('public.contrato_aluguel') is null
     or to_regclass('public.evidencia') is null
     or not exists (
       select 1 from information_schema.columns
       where table_schema = 'public' and table_name = 'solicitacao_aluguel' and column_name = 'encerrado_em'
     ) then
    raise exception 'Aplique antes as migrations das Entregas 1 e 2 (até 20261222_evidencias_maquina_estados.sql).';
  end if;
  if not exists (select 1 from public.modelo_contrato where versao = 'v2') then
    raise exception 'Aplique antes 20261221_evidencias.sql (modelo de contrato v2).';
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- 1. Status 'em_reclamacao'
-- -----------------------------------------------------------------------------
do $$
declare
  invalidos text;
begin
  select string_agg(idsolicitacao::text || '=' || coalesce(status, 'NULL'), ', ' order by idsolicitacao)
    into invalidos
  from public.solicitacao_aluguel
  where status is null
     or status not in ('pendente','aprovado','aguardando_pagamento','rejeitado','cancelado',
                       'aguardando_entrega','em_andamento','aguardando_devolucao','em_reclamacao',
                       'concluido');

  if invalidos is not null then
    raise exception 'Solicitações com status inválido (corrija antes): %', invalidos;
  end if;
end $$;

alter table public.solicitacao_aluguel
  drop constraint if exists solicitacao_aluguel_status_check;

alter table public.solicitacao_aluguel
  add constraint solicitacao_aluguel_status_check
  check (status in ('pendente','aprovado','aguardando_pagamento','rejeitado','cancelado',
                    'aguardando_entrega','em_andamento','aguardando_devolucao','em_reclamacao',
                    'concluido'));

-- -----------------------------------------------------------------------------
-- 2. Marcos do aluguel
-- -----------------------------------------------------------------------------
alter table public.solicitacao_aluguel
  add column if not exists entrega_registrada_em  timestamptz,
  add column if not exists recebido_em            timestamptz,
  add column if not exists devolucao_informada_em timestamptz;

comment on column public.solicitacao_aluguel.entrega_registrada_em is
  'Hora do servidor em que o locador registrou a entrega (aprovado -> aguardando_entrega). Só o servidor grava.';
comment on column public.solicitacao_aluguel.recebido_em is
  'Hora do servidor em que o recebimento foi confirmado, pelo locatário ou automaticamente (aguardando_entrega -> em_andamento). Só o servidor grava.';
comment on column public.solicitacao_aluguel.devolucao_informada_em is
  'Hora do servidor em que o locatário informou a devolução (em_andamento -> aguardando_devolucao). Só o servidor grava.';

-- security invoker: current_user é o papel de quem gravou. O app não escreve
-- nos marcos; a hora vem sempre do servidor, em qualquer papel (app, Edge
-- Functions, RPCs, jobs). Pedidos de antes desta migration ficam com os
-- marcos nulos.
create or replace function privado.fn_solicitacao_marcos()
returns trigger
language plpgsql security invoker
set search_path = ''
as $$
begin
  if current_user in ('anon', 'authenticated') then
    if tg_op = 'INSERT' then
      if new.entrega_registrada_em is not null
         or new.recebido_em is not null
         or new.devolucao_informada_em is not null then
        raise exception 'Não é permitido alterar os marcos do aluguel.' using errcode = '42501';
      end if;
    elsif new.entrega_registrada_em is distinct from old.entrega_registrada_em
          or new.recebido_em is distinct from old.recebido_em
          or new.devolucao_informada_em is distinct from old.devolucao_informada_em then
      raise exception 'Não é permitido alterar os marcos do aluguel.' using errcode = '42501';
    end if;
  end if;

  if tg_op = 'UPDATE' and new.status is distinct from old.status then
    if old.status = 'aprovado' and new.status = 'aguardando_entrega' then
      new.entrega_registrada_em := now();
    elsif old.status = 'aguardando_entrega' and new.status = 'em_andamento' then
      new.recebido_em := now();
    elsif old.status = 'em_andamento' and new.status = 'aguardando_devolucao' then
      new.devolucao_informada_em := now();
    end if;
  end if;

  return new;
end;
$$;
revoke all on function privado.fn_solicitacao_marcos() from public, anon, authenticated;

drop trigger if exists trg_solicitacao_marcos on public.solicitacao_aluguel;
create trigger trg_solicitacao_marcos
  before insert or update on public.solicitacao_aluguel
  for each row execute function privado.fn_solicitacao_marcos();

-- -----------------------------------------------------------------------------
-- 3. Restrição de conta por acordo descumprido
-- -----------------------------------------------------------------------------
alter table public.users
  add column if not exists restrito_por_acordo_desde timestamptz;

comment on column public.users.restrito_por_acordo_desde is
  'Desde quando a conta está restrita por acordo descumprido (não pede aluguel, não aceita pedidos, não anuncia; entra, usa o Chat e quita). Null = sem restrição. Só o servidor grava (privado.atualizar_restricao); sai sozinha quando a dívida é quitada.';

-- Mesmo padrão de anonimizado_em (20261218): o app não marca nem tira.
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

drop trigger if exists trg_users_restricao_protege on public.users;
create trigger trg_users_restricao_protege
  before insert or update on public.users
  for each row execute function privado.fn_users_restricao_protege();

-- -----------------------------------------------------------------------------
-- 4. Tabelas da reclamação
-- -----------------------------------------------------------------------------
create table if not exists public.reclamacao (
  idreclamacao            bigserial primary key,
  idsolicitacao           integer not null
                            references public.solicitacao_aluguel (idsolicitacao) on delete restrict,
  aberta_por              text not null check (aberta_por in ('locador', 'locatario')),
  motivos                 text[] not null
                            check (cardinality(motivos) between 1 and 3
                                   and motivos <@ array['nao_funciona', 'nao_entregue', 'dano',
                                                        'atraso', 'nao_devolvido']::text[]),
  descricao               text not null check (char_length(btrim(descricao)) between 1 and 2000),
  teto_centavos           bigint not null check (teto_centavos >= 0),
  status                  text not null default 'aberta'
                            check (status in ('aberta', 'pausada_mp', 'aguardando_pagamento',
                                              'aguardando_estorno', 'acordo_cumprido', 'sem_acordo',
                                              'acordo_descumprido', 'resolvida_no_mp')),
  valor_acordado_centavos bigint check (valor_acordado_centavos > 0),
  prazo_pagamento_em      timestamptz,
  por_fora_disponivel     boolean not null default false,
  por_fora_oferecido_em   timestamptz,
  recebido_confirmado_em  timestamptz,
  recebimento_negado_em   timestamptz,
  quitacao_pedida_em      timestamptz,
  quitado_em              timestamptz,
  estorno_tentativas      integer not null default 0 check (estorno_tentativas >= 0),
  estorno_ultimo_erro     text,
  item_devolvido_em       timestamptz,
  devolucao_contestada_em timestamptz,
  devolucao_validada_em   timestamptz,
  pausada_em              timestamptz,
  status_antes_pausa      text
                            check (status_antes_pausa in ('aberta', 'aguardando_pagamento', 'aguardando_estorno')),
  aberta_em               timestamptz not null default now(),
  encerrada_em            timestamptz,
  constraint reclamacao_um_por_lado unique (idsolicitacao, aberta_por),
  constraint reclamacao_pausa_coerente
    check ((status = 'pausada_mp') = (status_antes_pausa is not null)),
  constraint reclamacao_encerrada_coerente
    check ((status in ('acordo_cumprido', 'sem_acordo', 'acordo_descumprido', 'resolvida_no_mp'))
           = (encerrada_em is not null)),
  constraint reclamacao_acordo_tem_valor
    check (status not in ('aguardando_pagamento', 'aguardando_estorno', 'acordo_cumprido', 'acordo_descumprido')
           or valor_acordado_centavos is not null),
  constraint reclamacao_acordo_ate_teto
    check (valor_acordado_centavos is null or valor_acordado_centavos <= teto_centavos)
);

create index if not exists reclamacao_em_andamento_idx
  on public.reclamacao (status) where encerrada_em is null;

comment on table public.reclamacao is
  'RF051: reclamação de um lado do aluguel (contrato v3). aberta_por define quem paga: locador abriu -> o locatário paga a indenização; locatário abriu -> o locador estorna. Só o servidor grava; as partes e o administrador leem.';
comment on column public.reclamacao.teto_centavos is
  'Teto da última proposta (teto_reclamacao_centavos), a partir dos valores congelados no contrato.';
comment on column public.reclamacao.prazo_pagamento_em is
  'Prazo para pagar a indenização, estornar ou pagar por fora (72 h). Renovado quando a disputa no Mercado Pago termina sem reembolso e quando o pagamento por fora é liberado ou oferecido.';
comment on column public.reclamacao.quitacao_pedida_em is
  'Quem estorna pediu uma nova tentativa de estorno pelo app ("Tentar de novo" / "Quitar agora"). Limpa a cada tentativa que falha.';
comment on column public.reclamacao.estorno_tentativas is
  'Tentativas de estorno do acordo que falharam (a chave de idempotência do Mercado Pago usa este número).';
comment on column public.reclamacao.devolucao_validada_em is
  'Quando a devolução registrada na reclamação passou 48 h sem contestação (job_validar_devolucoes_reclamacao). Fato para a linha do tempo; nada muda de mãos.';
comment on column public.reclamacao.status_antes_pausa is
  'Status da reclamação antes da disputa no Mercado Pago (pausada_mp). A reclamação volta para ele se a disputa terminar sem reembolso.';

create table if not exists public.reclamacao_proposta (
  idproposta     bigserial primary key,
  idreclamacao   bigint not null references public.reclamacao (idreclamacao) on delete restrict,
  rodada         integer not null check (rodada between 1 and 3),
  autor          text not null check (autor in ('locador', 'locatario')),
  valor_centavos bigint not null check (valor_centavos > 0),
  mensagem       text check (mensagem is null or char_length(mensagem) <= 1000),
  criada_em      timestamptz not null default now(),
  prazo_em       timestamptz not null,
  resposta       text check (resposta in ('aceita', 'recusada', 'contraproposta', 'expirada', 'substituida')),
  respondida_em  timestamptz,
  constraint reclamacao_proposta_resposta_junto check ((resposta is null) = (respondida_em is null))
);

-- Uma proposta aberta por reclamação.
create unique index if not exists reclamacao_proposta_uma_aberta
  on public.reclamacao_proposta (idreclamacao) where resposta is null;
create index if not exists reclamacao_proposta_reclamacao_idx
  on public.reclamacao_proposta (idreclamacao, rodada);
create index if not exists reclamacao_proposta_prazo_idx
  on public.reclamacao_proposta (prazo_em) where resposta is null;

comment on table public.reclamacao_proposta is
  'RF051: propostas da reclamação (até 3 rodadas; na 3ª só aceitar ou recusar). Prazo de resposta de 72 h. Só o servidor grava.';

-- Prova anexada a uma reclamação (Entrega 2 criou a coluna sem a chave).
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.evidencia'::regclass
      and conname = 'evidencia_idreclamacao_fkey'
  ) then
    alter table public.evidencia
      add constraint evidencia_idreclamacao_fkey
      foreign key (idreclamacao) references public.reclamacao (idreclamacao) on delete restrict;
  end if;
end $$;

create index if not exists evidencia_idreclamacao_idx
  on public.evidencia (idreclamacao) where idreclamacao is not null;

-- Leitura: as duas partes do aluguel e o administrador. Nenhuma escrita pela
-- API (nem pela service role): só as funções security definer do dono.
alter table public.reclamacao enable row level security;
alter table public.reclamacao_proposta enable row level security;
revoke all on public.reclamacao, public.reclamacao_proposta from anon, authenticated;
revoke insert, update, delete, truncate on public.reclamacao, public.reclamacao_proposta from service_role;
grant select on public.reclamacao, public.reclamacao_proposta to authenticated, service_role;

drop policy if exists reclamacao_select_participante on public.reclamacao;
create policy reclamacao_select_participante on public.reclamacao
  for select to authenticated
  using (
    exists (
      select 1 from public.solicitacao_aluguel s
      where s.idsolicitacao = reclamacao.idsolicitacao
        and (select public.meu_usuario_id()) in (s.idlocador, s.idlocatario)
    )
  );

drop policy if exists reclamacao_select_admin on public.reclamacao;
create policy reclamacao_select_admin on public.reclamacao
  for select to authenticated
  using ((select public.is_admin()));

drop policy if exists reclamacao_proposta_select_participante on public.reclamacao_proposta;
create policy reclamacao_proposta_select_participante on public.reclamacao_proposta
  for select to authenticated
  using (
    exists (
      select 1
      from public.reclamacao r
      join public.solicitacao_aluguel s on s.idsolicitacao = r.idsolicitacao
      where r.idreclamacao = reclamacao_proposta.idreclamacao
        and (select public.meu_usuario_id()) in (s.idlocador, s.idlocatario)
    )
  );

drop policy if exists reclamacao_proposta_select_admin on public.reclamacao_proposta;
create policy reclamacao_proposta_select_admin on public.reclamacao_proposta
  for select to authenticated
  using ((select public.is_admin()));

-- -----------------------------------------------------------------------------
-- 5. Dias de atraso e teto
-- -----------------------------------------------------------------------------
-- Respondem ao servidor, ao administrador e às partes do aluguel; para
-- qualquer outra pessoa devolvem nulo (não revelam datas nem valores).
create or replace function public.dias_atraso_aluguel(p_idsolicitacao integer, p_data_ref date)
returns integer
language sql stable security definer
set search_path = ''
as $$
  select greatest(0, p_data_ref - s.data_fim_prevista)
  from public.solicitacao_aluguel s
  where s.idsolicitacao = p_idsolicitacao
    and (
      privado.chamada_do_servidor()
      or public.is_admin()
      or public.meu_usuario_id() in (s.idlocador, s.idlocatario)
    );
$$;

-- Locador: reposição (se 'dano' ou 'nao_devolvido' está nos motivos) + diária
-- de atraso x dias de atraso até p_data_ref (sempre). Locatário: valor do
-- aluguel. Valores congelados no contrato; nulo sem contrato.
create or replace function public.teto_reclamacao_centavos(
  p_idsolicitacao integer,
  p_aberta_por    text,
  p_motivos       text[],
  p_data_ref      date
)
returns bigint
language sql stable security definer
set search_path = ''
as $$
  select case p_aberta_por
           when 'locatario' then c.valor_aluguel_centavos
           when 'locador' then
             (case when coalesce(p_motivos && array['dano', 'nao_devolvido']::text[], false)
                   then c.valor_reposicao_centavos else 0 end)
             + c.diaria_atraso_centavos * greatest(0, p_data_ref - s.data_fim_prevista)
         end
  from public.contrato_aluguel c
  join public.solicitacao_aluguel s on s.idsolicitacao = c.idsolicitacao
  where c.idsolicitacao = p_idsolicitacao
    and (
      privado.chamada_do_servidor()
      or public.is_admin()
      or public.meu_usuario_id() in (s.idlocador, s.idlocatario)
    );
$$;

revoke all on function public.dias_atraso_aluguel(integer, date) from public, anon;
grant execute on function public.dias_atraso_aluguel(integer, date) to authenticated, service_role;
revoke all on function public.teto_reclamacao_centavos(integer, text, text[], date) from public, anon;
grant execute on function public.teto_reclamacao_centavos(integer, text, text[], date) to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 6. Item ocupado (disponibilidade do anúncio)
-- -----------------------------------------------------------------------------
-- O item está com o locatário durante a reclamação: reclamação em andamento
-- com 'nao_funciona' ou 'nao_devolvido' e sem devolução registrada (ou com a
-- devolução contestada, que limpa item_devolvido_em). Interna.
create or replace function privado.reclamacao_retem_item(p_idsolicitacao integer)
returns boolean
language sql stable
set search_path = ''
as $$
  select exists (
    select 1
    from public.reclamacao r
    where r.idsolicitacao = p_idsolicitacao
      and r.status in ('aberta', 'pausada_mp', 'aguardando_pagamento', 'aguardando_estorno')
      and r.motivos && array['nao_funciona', 'nao_devolvido']::text[]
      and r.item_devolvido_em is null
  );
$$;
revoke all on function privado.reclamacao_retem_item(integer) from public, anon, authenticated, service_role;

-- Anúncio com aluguel em andamento que ocupa o item: os status de antes e
-- 'em_reclamacao' só enquanto o item está com o locatário. Diz o mesmo que
-- item.disponivel (que todos já veem): não revela se há reclamação.
-- authenticated precisa executar: fn_item_exclusao_logica (security invoker)
-- a usa quando um administrador reativa um anúncio.
create or replace function public.item_ocupado(p_iditem integer)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.solicitacao_aluguel s
    where s.iditem = p_iditem
      and s.eh_moderacao = false
      and (
        s.status in ('aguardando_pagamento', 'aprovado', 'aguardando_entrega', 'em_andamento', 'aguardando_devolucao')
        or (s.status = 'em_reclamacao' and privado.reclamacao_retem_item(s.idsolicitacao))
      )
  );
$$;
revoke all on function public.item_ocupado(integer) from public, anon;
grant execute on function public.item_ocupado(integer) to authenticated, service_role;

-- Mesma função de 20261125_fluxo_aluguel_blindagem.sql; a lista de status
-- virou public.item_ocupado.
create or replace function public.fn_atualiza_disponivel_item()
returns trigger
language plpgsql security definer
set search_path = public
as $$
declare
  v_iditem integer := coalesce(new.iditem, old.iditem);
begin
  if coalesce(new.eh_moderacao, old.eh_moderacao, false) or v_iditem is null then
    return coalesce(new, old);
  end if;

  update public.item
  set disponivel = not public.item_ocupado(v_iditem)
  where iditem = v_iditem;

  return coalesce(new, old);
end;
$$;

-- A reclamação muda quem está com o item: recalcula a disponibilidade.
create or replace function privado.fn_reclamacao_disponibilidade()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  v_iditem integer;
begin
  select s.iditem into v_iditem
  from public.solicitacao_aluguel s
  where s.idsolicitacao = new.idsolicitacao;

  if v_iditem is not null then
    update public.item
    set disponivel = not public.item_ocupado(v_iditem)
    where iditem = v_iditem;
  end if;

  return null;
end;
$$;
revoke all on function privado.fn_reclamacao_disponibilidade() from public, anon, authenticated;

drop trigger if exists trg_reclamacao_disponibilidade on public.reclamacao;
create trigger trg_reclamacao_disponibilidade
  after insert or update of status, motivos, item_devolvido_em on public.reclamacao
  for each row execute function privado.fn_reclamacao_disponibilidade();

-- Mesma função de 20261125_fluxo_aluguel_blindagem.sql: as datas do aluguel em
-- reclamação só ficam reservadas enquanto o item está com o locatário.
create or replace function public.datas_reservadas_item(p_iditem integer)
returns table (data_inicio_prevista date, data_fim_prevista date)
language sql stable security definer
set search_path = public
as $$
  select s.data_inicio_prevista, s.data_fim_prevista
  from public.solicitacao_aluguel s
  where s.iditem = p_iditem
    and s.eh_moderacao = false
    and (
      s.status in ('aguardando_pagamento', 'aprovado', 'aguardando_entrega', 'em_andamento', 'aguardando_devolucao')
      or (s.status = 'em_reclamacao' and privado.reclamacao_retem_item(s.idsolicitacao))
    )
    and s.data_fim_prevista >= public.hoje_brasilia()
  order by s.data_inicio_prevista;
$$;

-- Aceitar pedido: versão de 20261222_evidencias_maquina_estados.sql com uma
-- mudança. O conflito do aceite passa a contar também o aluguel em
-- 'em_reclamacao' enquanto o item está com o locatário (public.item_ocupado).
-- Sem isso, um pedido pendente feito enquanto o item estava livre (reclamação
-- só de dano, devolução registrada na reclamação) podia ser aceito depois que
-- a reclamação voltava a reter o item (devolução contestada, "não devolvido"
-- acrescentado). A criação do pedido já esbarra em item.disponivel.
create or replace function public.fn_solicitacao_protege_colunas()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_eu bigint;
  v_hoje date := public.hoje_brasilia();
  v_conflito boolean;
  v_pago boolean;
begin
  if new.observacoes is not null then
    new.observacoes := public.censurar_texto(new.observacoes);
  end if;

  -- Operações internas (service_role / postgres) têm permissão controlada pelas RPCs.
  if current_user not in ('anon', 'authenticated') then
    return new;
  end if;

  if new.idsolicitacao        is distinct from old.idsolicitacao
     or new.iditem            is distinct from old.iditem
     or new.idlocador         is distinct from old.idlocador
     or new.idlocatario       is distinct from old.idlocatario
     or new.data_inicio_prevista is distinct from old.data_inicio_prevista
     or new.data_fim_prevista    is distinct from old.data_fim_prevista
     or new.valor_total_previsto is distinct from old.valor_total_previsto
     or new.codigo_referencia    is distinct from old.codigo_referencia
     or new.eh_moderacao         is distinct from old.eh_moderacao then
    raise exception 'Não é permitido alterar dados estruturais, datas ou valores da solicitação'
      using errcode = '42501';
  end if;

  if old.eh_moderacao then
    if not public.is_admin() then
      raise exception 'Canal de moderação restrito a administradores' using errcode = '42501';
    end if;
    return new;
  end if;

  if new.status is not distinct from old.status then
    return new;
  end if;

  if old.status in ('concluido', 'cancelado', 'rejeitado') then
    raise exception 'Solicitação em estado terminal não pode ser alterada' using errcode = '42501';
  end if;

  v_eu := public.meu_usuario_id();
  if v_eu is null or (v_eu <> old.idlocador and v_eu <> old.idlocatario) then
    raise exception 'Apenas participantes podem atualizar esta solicitação' using errcode = '42501';
  end if;

  -- Locador aceita pedido -> exige conta MP conectada, entra em aguardando_pagamento (TTL 24h)
  if old.status = 'pendente' and new.status = 'aguardando_pagamento' then
    if v_eu <> old.idlocador then
      raise exception 'Apenas o locador pode aceitar a solicitação' using errcode = '42501';
    end if;
    if not public.locador_tem_conta_recebedor_ativa(old.idlocador, 'mercadopago') then
      raise exception 'Conecte sua conta Mercado Pago antes de aceitar a solicitação de aluguel'
        using errcode = '42501';
    end if;
    if old.data_inicio_prevista < v_hoje then
      raise exception 'Esta solicitação expirou pois a data de início já passou' using errcode = '22023';
    end if;

    perform pg_advisory_xact_lock(old.iditem);

    select exists (
      select 1
      from public.solicitacao_aluguel s
      where s.iditem = old.iditem
        and s.idsolicitacao <> old.idsolicitacao
        and s.eh_moderacao = false
        and s.status in ('aguardando_pagamento', 'aprovado', 'aguardando_entrega', 'em_andamento', 'aguardando_devolucao')
    ) into v_conflito;

    -- 20261223: aluguel em reclamação com o item ainda com o locatário
    -- (public.item_ocupado, security definer: este gatilho é security invoker
    -- e o app não acessa privado.reclamacao_retem_item).
    v_conflito := v_conflito or public.item_ocupado(old.iditem);

    if v_conflito then
      raise exception 'Este item já possui outro aluguel ativo ou aguardando pagamento' using errcode = '23505';
    end if;

    new.pagamento_expira_em := now() + interval '24 hours';

    update public.solicitacao_aluguel
    set status = 'rejeitado'
    where iditem = old.iditem
      and idsolicitacao <> old.idsolicitacao
      and eh_moderacao = false
      and status = 'pendente';

    return new;
  end if;

  -- Locador rejeita pedido pendente
  if old.status = 'pendente' and new.status = 'rejeitado' then
    if v_eu <> old.idlocador then
      raise exception 'Apenas o locador pode rejeitar a solicitação' using errcode = '42501';
    end if;
    return new;
  end if;

  -- Locatário cancela pedido pendente
  if old.status = 'pendente' and new.status = 'cancelado' then
    if v_eu <> old.idlocatario then
      raise exception 'Apenas o locatário pode cancelar a solicitação pendente' using errcode = '42501';
    end if;
    return new;
  end if;

  -- BLOQUEIO ZERO TRUST: cliente NUNCA pode confirmar pagamento (aguardando_pagamento -> aprovado)
  if old.status = 'aguardando_pagamento' and new.status = 'aprovado' then
    raise exception 'Confirmação de pagamento é exclusiva do servidor (webhook Mercado Pago)'
      using errcode = '42501';
  end if;

  -- Cancelamento em aguardando_pagamento (qualquer participante antes do pagamento)
  if old.status = 'aguardando_pagamento' and new.status = 'cancelado' then
    select exists (
      select 1 from public.transacao_aluguel t
      where t.idsolicitacao = old.idsolicitacao
        and t.status_pagamento in ('pago', 'reembolsado_parcial')
    ) into v_pago;
    if v_pago then
      raise exception 'Pagamento já aprovado; use o fluxo de estorno no servidor' using errcode = '42501';
    end if;
    return new;
  end if;

  -- Cancelamento após pagamento e antes da entrega: exige estorno oficial no servidor
  if old.status in ('aprovado', 'aguardando_entrega') and new.status = 'cancelado' then
    select exists (
      select 1 from public.transacao_aluguel t
      where t.idsolicitacao = old.idsolicitacao
        and t.status_pagamento in ('pago', 'reembolsado_parcial')
    ) into v_pago;
    if v_pago then
      raise exception 'Aluguel pago deve ser cancelado via estorno oficial no servidor' using errcode = '42501';
    end if;
    return new;
  end if;

  -- Locador registra a entrega: provas (contrato v2+) ou foto antes da entrega
  if old.status = 'aprovado' and new.status = 'aguardando_entrega' then
    if v_eu <> old.idlocador then
      raise exception 'Apenas o locador pode registrar a foto antes da entrega' using errcode = '42501';
    end if;
    if coalesce(public.versao_contrato_aluguel(old.idsolicitacao), 0) >= 2 then
      if not public.evidencias_completas(old.idsolicitacao, 'entrega') then
        raise exception 'Registre as provas da entrega antes de continuar.' using errcode = '22023';
      end if;
    elsif coalesce(btrim(new.foto_antes_url), '') = '' then
      raise exception 'A foto do estado do item antes da entrega é obrigatória' using errcode = '22023';
    end if;
    return new;
  end if;

  -- Locatário confirma recebimento: provas (contrato v2+) ou foto
  if old.status = 'aguardando_entrega' and new.status = 'em_andamento' then
    if v_eu <> old.idlocatario then
      raise exception 'Apenas o locatário pode confirmar o recebimento' using errcode = '42501';
    end if;
    if coalesce(public.versao_contrato_aluguel(old.idsolicitacao), 0) >= 2 then
      if not public.evidencias_completas(old.idsolicitacao, 'recebimento') then
        raise exception 'Registre as provas do recebimento antes de continuar.' using errcode = '22023';
      end if;
    elsif coalesce(btrim(new.foto_recebimento_url), '') = '' then
      raise exception 'A foto de confirmação do recebimento é obrigatória' using errcode = '22023';
    end if;
    return new;
  end if;

  -- Locatário informa devolução -> aguardando_devolucao (M5); contrato v2+ exige as provas
  if old.status = 'em_andamento' and new.status = 'aguardando_devolucao' then
    if v_eu <> old.idlocatario then
      raise exception 'Apenas o locatário pode informar a devolução' using errcode = '42501';
    end if;
    if coalesce(public.versao_contrato_aluguel(old.idsolicitacao), 0) >= 2
       and not public.evidencias_completas(old.idsolicitacao, 'devolucao') then
      raise exception 'Registre as provas da devolução antes de continuar.' using errcode = '22023';
    end if;
    return new;
  end if;

  -- Locador confirma devolução/vistoria -> concluido (M5)
  if old.status = 'aguardando_devolucao' and new.status = 'concluido' then
    if v_eu <> old.idlocador then
      raise exception 'Apenas o locador pode confirmar a devolução e concluir o aluguel' using errcode = '42501';
    end if;
    return new;
  end if;

  raise exception 'Transição de status inválida (% -> %)', old.status, new.status using errcode = '42501';
end;
$$;

comment on function public.fn_solicitacao_protege_colunas() is
  'Máquina de estados do aluguel. security invoker de propósito (#187); exige conta Mercado Pago ativa ao aceitar; contrato v2+ exige as provas (evidencias_completas) na entrega, no recebimento e na devolução; o aceite também conflita com aluguel em reclamação que ainda retém o item (item_ocupado, 20261223).';

-- -----------------------------------------------------------------------------
-- 7. 'em_reclamacao' nas listas de aluguel em andamento
-- -----------------------------------------------------------------------------
-- Mesmas funções de 20261125_fluxo_aluguel_blindagem.sql, só com a lista nova.
create or replace function public.fn_item_bloqueia_delete_ativo()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if current_user in ('anon', 'authenticated') and not public.is_admin() then
    if exists (
      select 1 from public.solicitacao_aluguel s
      where s.iditem = old.iditem
        and s.eh_moderacao = false
        and s.status in ('pendente', 'aguardando_pagamento', 'aprovado', 'aguardando_entrega', 'em_andamento', 'aguardando_devolucao', 'em_reclamacao')
    ) then
      raise exception 'Não é possível excluir um anúncio com solicitações ou aluguéis ativos'
        using errcode = '42501';
    end if;
  end if;
  return old;
end;
$$;

create or replace function public.fn_solicitacao_bloqueia_delete_ativo()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if current_user in ('anon', 'authenticated') and not public.is_admin() then
    if not old.eh_moderacao
       and old.status in ('aguardando_pagamento', 'aprovado', 'aguardando_entrega', 'em_andamento', 'aguardando_devolucao', 'em_reclamacao') then
      raise exception 'Não é possível excluir uma solicitação de aluguel ativa'
        using errcode = '42501';
    end if;
  end if;
  return old;
end;
$$;

-- Mesma função de 20261204_item_exclusao_logica.sql: 'em_reclamacao' na
-- remoção; na reativação, a disponibilidade vem de public.item_ocupado.
create or replace function public.fn_item_exclusao_logica()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_usuario_app boolean := current_user in ('anon', 'authenticated') and not public.is_admin();
begin
  -- Remoção
  if old.excluido_em is null and new.excluido_em is not null then
    if v_usuario_app and exists (
      select 1 from public.solicitacao_aluguel s
      where s.iditem = old.iditem
        and s.eh_moderacao = false
        and s.status in ('pendente', 'aguardando_pagamento', 'aprovado', 'aguardando_entrega', 'em_andamento', 'aguardando_devolucao', 'em_reclamacao')
    ) then
      raise exception 'Não é possível excluir um anúncio com solicitações ou aluguéis ativos'
        using errcode = '42501';
    end if;
    new.excluido_em := now();
  end if;

  -- Reativação
  if old.excluido_em is not null and new.excluido_em is null then
    if v_usuario_app then
      raise exception 'Somente administradores podem reativar um anúncio removido'
        using errcode = '42501';
    end if;
    new.disponivel := not public.item_ocupado(new.iditem);
  end if;

  if new.excluido_em is not null then
    new.disponivel := false;
  end if;

  return new;
end;
$$;

-- Mesma função de 20261210_conversa_apagar_silenciar.sql, só com a lista nova.
create or replace function public.fn_conversa_preferencia_blindagem()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_old public.conversa_preferencia%rowtype;
  v_apagando boolean;
begin
  if tg_op = 'UPDATE' then
    v_old := old;
  end if;
  new.atualizado_em := now();

  if current_user not in ('anon', 'authenticated') then
    return new;
  end if;

  new.idusuario := public.meu_usuario_id();
  if tg_op = 'UPDATE' then
    new.idoutro := old.idoutro;
  end if;

  -- O app não escolhe essas datas e limites: só o servidor, ao apagar.
  new.apagada_em := v_old.apagada_em;
  new.ultima_solicitacao := v_old.ultima_solicitacao;
  new.ultima_conversa := v_old.ultima_conversa;

  v_apagando := new.oculta and not coalesce(v_old.oculta, false);
  if v_apagando then
    if exists (
      select 1 from public.solicitacao_aluguel s
      where coalesce(s.eh_moderacao, false) = false
        and s.status in ('pendente', 'aguardando_pagamento', 'aprovado', 'aguardando_entrega', 'em_andamento', 'aguardando_devolucao', 'em_reclamacao')
        and ((s.idlocador = new.idusuario and s.idlocatario = new.idoutro)
          or (s.idlocador = new.idoutro and s.idlocatario = new.idusuario))
    ) then
      raise exception 'Não dá para apagar a conversa enquanto houver um pedido pendente ou um aluguel em andamento com esta pessoa.'
        using errcode = '22023';
    end if;

    new.apagada_em := now();
    select max(s.idsolicitacao) into new.ultima_solicitacao
    from public.solicitacao_aluguel s
    where (s.idlocador = new.idusuario and s.idlocatario = new.idoutro)
       or (s.idlocador = new.idoutro and s.idlocatario = new.idusuario);
    select max(c.idconversa) into new.ultima_conversa
    from public.conversa_item c
    where (c.idlocador = new.idusuario and c.idinteressado = new.idoutro)
       or (c.idlocador = new.idoutro and c.idinteressado = new.idusuario);
  end if;

  return new;
end;
$$;

-- Mesma função de 20261218_guarda_exclusao.sql, só com a lista nova: conta
-- com aluguel em reclamação não é excluída nem anonimizada.
create or replace function privado.usuario_tem_aluguel_ativo(p_iduser bigint)
returns boolean
language sql stable
set search_path = ''
as $$
  select exists (
    select 1
    from public.solicitacao_aluguel s
    left join public.item i on i.iditem = s.iditem
    left join public.users u on u.id = p_iduser
    where not coalesce(s.eh_moderacao, false)
      and s.status in ('pendente', 'aguardando_pagamento', 'aprovado',
                       'aguardando_entrega', 'em_andamento', 'aguardando_devolucao',
                       'em_reclamacao')
      and (s.idlocador = p_iduser
           or s.idlocatario = p_iduser
           or (u.auth_id is not null and i.idlocador = u.auth_id))
  );
$$;
revoke all on function privado.usuario_tem_aluguel_ativo(bigint) from public, anon, authenticated, service_role;

-- Mesma função de 20261217_contrato_aluguel.sql: aluguel em reclamação foi
-- pago (o anexo que faltar é gerado também nele).
create or replace function privado.status_pago(p_status text)
returns boolean
language sql immutable
set search_path = ''
as $$
  select coalesce(p_status in ('aprovado', 'aguardando_entrega', 'em_andamento', 'aguardando_devolucao',
                               'em_reclamacao', 'concluido'), false);
$$;
revoke all on function privado.status_pago(text) from public, anon, authenticated, service_role;

-- Mesma função de 20261215_entrega_retirada.sql: durante a reclamação as
-- partes continuam vendo o local (o item pode voltar ao locador).
create or replace function public.local_do_aluguel(p_idsolicitacao integer)
returns table (
  modalidade text,
  endereco text,
  latitude double precision,
  longitude double precision,
  pode_alterar boolean
)
language sql stable security definer
set search_path = public
as $$
  select
    s.modalidade_entrega,
    coalesce(l.endereco, nullif(concat_ws(', ',
      nullif(btrim(u.rua), ''), nullif(btrim(u.numero), ''), nullif(btrim(u.complemento), ''),
      nullif(btrim(u.bairro), ''), nullif(btrim(u.cidade), ''), nullif(btrim(u.estado), '')
    ), '')),
    l.latitude,
    l.longitude,
    u.id = public.meu_usuario_id() and s.status in ('aprovado', 'aguardando_entrega')
  from public.solicitacao_aluguel s
  join public.users u
    on u.id = case when s.modalidade_entrega = 'entrega' then s.idlocatario else s.idlocador end
  left join public.solicitacao_local l on l.idsolicitacao = s.idsolicitacao
  where s.idsolicitacao = p_idsolicitacao
    and not s.eh_moderacao
    and public.meu_usuario_id() in (s.idlocador, s.idlocatario)
    and s.status in ('aprovado', 'aguardando_entrega', 'em_andamento', 'aguardando_devolucao', 'em_reclamacao');
$$;

-- -----------------------------------------------------------------------------
-- 8. Avisos automáticos do aluguel
-- -----------------------------------------------------------------------------
-- Mesma função de 20261125_notificacoes_plataforma.sql, com um desvio no
-- início: não manda o aviso genérico quando o aluguel entra ou sai de
-- 'em_reclamacao' (as funções da reclamação avisam) nem quando a mudança vem
-- de um prazo automático (os jobs marcam alugapp.transicao_automatica = 'on'
-- na própria transação e mandam o aviso deles: "Recebimento confirmado
-- automaticamente", "Aluguel concluído automaticamente").
create or replace function public.fn_notificar_solicitacao_update()
returns trigger
language plpgsql security definer
set search_path = public
as $$
declare
  v_item_nome text;
  v_locador_nome text;
  v_locatario_nome text;
  v_valor_cents bigint;
  v_status_pag text;
begin
  if coalesce(new.eh_moderacao, false) or new.status is not distinct from old.status then
    return new;
  end if;

  -- Reclamação e prazos automáticos mandam os próprios avisos (20261223).
  if old.status = 'em_reclamacao' or new.status = 'em_reclamacao'
     or coalesce(current_setting('alugapp.transicao_automatica', true), '') = 'on' then
    return new;
  end if;

  select nome into v_item_nome from public.item where iditem = new.iditem;
  select "fullName" into v_locador_nome from public.users where id = new.idlocador;
  select "fullName" into v_locatario_nome from public.users where id = new.idlocatario;

  v_item_nome := coalesce(v_item_nome, 'Item');
  v_locador_nome := coalesce(v_locador_nome, 'Locador');
  v_locatario_nome := coalesce(v_locatario_nome, 'Locatário');
  v_valor_cents := round(coalesce(new.valor_total_previsto, 0) * 100)::bigint;

  if new.status = 'aguardando_pagamento' then
    insert into public.notificacoes_app (idusuario, idsolicitacao, tipo, titulo, mensagem, valor_centavos)
    values (
      new.idlocatario,
      new.idsolicitacao,
      'solicitacao_aceita',
      'Pedido de "' || v_item_nome || '" aceito!',
      'Pague ' || public.formatar_brl_centavos(v_valor_cents) || ' pelo Mercado Pago no Chat para liberar a entrega.',
      v_valor_cents
    );

  elsif new.status = 'rejeitado' then
    insert into public.notificacoes_app (idusuario, idsolicitacao, tipo, titulo, mensagem)
    values (
      new.idlocatario,
      new.idsolicitacao,
      'solicitacao_recusada',
      'Pedido de "' || v_item_nome || '" recusado',
      v_locador_nome || ' não pôde aceitar a solicitação desta vez.'
    );

  elsif new.status = 'aguardando_entrega' then
    insert into public.notificacoes_app (idusuario, idsolicitacao, tipo, titulo, mensagem)
    values (
      new.idlocatario,
      new.idsolicitacao,
      'entrega_pronta',
      '"' || v_item_nome || '" está pronto para entrega!',
      'Acesse o Chat e confirme o recebimento com uma foto quando retirar o item.'
    );

  elsif new.status = 'em_andamento' then
    insert into public.notificacoes_app (idusuario, idsolicitacao, tipo, titulo, mensagem)
    values (
      new.idlocador,
      new.idsolicitacao,
      'entrega_confirmada',
      v_locatario_nome || ' confirmou o recebimento de "' || v_item_nome || '"',
      'O aluguel está em andamento até a devolução combinada.'
    );

  elsif new.status = 'aguardando_devolucao' then
    insert into public.notificacoes_app (idusuario, idsolicitacao, tipo, titulo, mensagem)
    values (
      new.idlocador,
      new.idsolicitacao,
      'devolucao_informada',
      v_locatario_nome || ' informou a devolução de "' || v_item_nome || '"',
      'Confira as condições do item e confirme a devolução no Chat.'
    );

  elsif new.status = 'concluido' then
    insert into public.notificacoes_app (idusuario, idsolicitacao, tipo, titulo, mensagem)
    values
      (
        new.idlocatario,
        new.idsolicitacao,
        'aluguel_concluido',
        'Aluguel de "' || v_item_nome || '" concluído!',
        'Devolução confirmada! Você já pode avaliar ' || v_locador_nome || ' no Chat.'
      ),
      (
        new.idlocador,
        new.idsolicitacao,
        'aluguel_concluido',
        'Aluguel de "' || v_item_nome || '" concluído!',
        'Devolução finalizada! Você já pode avaliar ' || v_locatario_nome || ' no Chat.'
      );

  elsif new.status = 'cancelado' then
    select status_pagamento into v_status_pag
    from public.transacao_aluguel
    where idsolicitacao = new.idsolicitacao;

    -- Se já houve estorno confirmado, trg_notificar_transacao_pagamento envia a notificação detalhada
    if coalesce(v_status_pag, '') = 'reembolsado' then
      return new;
    end if;

    if old.status = 'aguardando_pagamento'
       and new.pagamento_expira_em is not null
       and new.pagamento_expira_em < now() then
      insert into public.notificacoes_app (idusuario, idsolicitacao, tipo, titulo, mensagem)
      values
        (
          new.idlocatario,
          new.idsolicitacao,
          'pagamento_expirado',
          'Prazo expirado para "' || v_item_nome || '"',
          'O prazo de 24h para pagamento encerrou e o pedido foi cancelado.'
        ),
        (
          new.idlocador,
          new.idsolicitacao,
          'pagamento_expirado',
          'Prazo de pagamento expirado ("' || v_item_nome || '")',
          'O locatário não concluiu o pagamento no prazo; o item voltou a ficar disponível.'
        );
    else
      insert into public.notificacoes_app (idusuario, idsolicitacao, tipo, titulo, mensagem)
      values
        (
          new.idlocatario,
          new.idsolicitacao,
          'aluguel_cancelado',
          'Aluguel de "' || v_item_nome || '" cancelado',
          'A solicitação foi encerrada e o item foi liberado.'
        ),
        (
          new.idlocador,
          new.idsolicitacao,
          'aluguel_cancelado',
          'Aluguel de "' || v_item_nome || '" cancelado',
          'A solicitação foi cancelada e o item voltou a ficar disponível.'
        );
    end if;
  end if;

  return new;
end;
$$;

-- -----------------------------------------------------------------------------
-- 9. Modelo de contrato v3 e Termos de Uso 2026-12-v3
-- -----------------------------------------------------------------------------
-- Cópia do v2 (20261221, com a frase da devolução de 463e19d): cláusulas 1 a 7
-- iguais, salvo a referência da cláusula 4; cláusula 8 ganha os pagamentos que
-- voltam; cláusulas 9 a 15 novas (confirmações automáticas, reclamação, acordo,
-- pagamento por fora, descumprimento e restrição, dossiê, registros); aceite,
-- provas e versão viram 16, 17 e 18. Mesmos marcadores do v2. O replace tira o
-- \r de arquivos salvos com CRLF. Depois de aplicado, o texto da v3 não muda
-- (trg_modelo_contrato_imutavel).
insert into public.modelo_contrato (versao, numero, texto, vigente)
values ('v3', 3, replace($modelo$CONTRATO DE ALUGUEL DE ITEM

RESUMO
Item: {{item_nome}} (anúncio nº {{item_id}} no AlugApp)
Período: de {{data_inicio}} a {{data_fim}}
Valor do aluguel: {{valor_aluguel}} (sem a tarifa do meio de pagamento)
Valor de reposição: {{valor_reposicao}}
Diária de atraso: {{diaria_atraso}} por dia

1. QUEM SÃO AS PARTES
LOCADOR: {{locador_nome}}, id AlugApp {{locador_id}}. É quem oferece o item.
LOCATÁRIO: {{locatario_nome}}, id AlugApp {{locatario_id}}. É quem aluga e recebe o item.
A identificação das duas partes (nome completo e CPF com parte dos números oculta) fica num anexo, que o AlugApp gera depois que o pagamento é confirmado. No app, só as duas partes veem o anexo. A identificação completa fica guardada pelo AlugApp e só é fornecida quando a lei exigir.

2. O QUE ESTÁ SENDO ALUGADO
O LOCADOR aluga ao LOCATÁRIO o item "{{item_nome}}", do anúncio nº {{item_id}} no AlugApp.
O aluguel vai de {{data_inicio}} a {{data_fim}}. O LOCATÁRIO devolve o item até {{data_fim}}.

3. VALOR DO ALUGUEL
O LOCATÁRIO paga {{valor_aluguel}} pelo período, pelo app, mais a tarifa do meio de pagamento (Pix ou cartão), que aparece antes de pagar.
O pagamento vai para a conta do LOCADOR no meio de pagamento.
A taxa do AlugApp é de 10% do valor do aluguel e é descontada do valor que o LOCADOR recebe; o meio de pagamento repassa essa taxa diretamente ao AlugApp. Num aluguel de R$ 10,00, por exemplo, o LOCADOR recebe R$ 9,00.

4. O PAPEL DO AlugApp
O AlugApp é só um intermediário: aproximou as partes e guarda os registros deste aluguel.
- O AlugApp não é parte deste contrato. Não é dono nem guardião do item e não fica com ele em nenhum momento.
- O AlugApp não cobra caução, não garante o item e não garante que as partes vão cumprir este contrato.
- O AlugApp não guarda o dinheiro do aluguel nem valores em disputa, e não responde por perda, dano ou atraso do item, nem pela conduta do LOCADOR ou do LOCATÁRIO.
- O AlugApp não decide disputas entre as partes nem define valores (veja a cláusula 10).
Ao anunciar, o LOCADOR declarou: "Entendo que o AlugApp não cobra caução nem garante o item. A proteção vem do contrato e das provas."
O uso do app segue os Termos de Uso do AlugApp.

5. ESTADO E CUIDADOS COM O ITEM
O estado do item fica registrado no app com {{registro_item}}: na entrega, pelo LOCADOR, e no recebimento e na devolução, pelo LOCATÁRIO.
O LOCATÁRIO usa o item com cuidado e só para o uso normal dele.

6. VALOR DE REPOSIÇÃO: ITEM PERDIDO OU QUEBRADO
O valor de reposição deste item é {{valor_reposicao}}. Foi o LOCADOR quem informou esse valor no anúncio.
- Se o item se perder, não for devolvido ou quebrar sem conserto, o LOCATÁRIO paga ao LOCADOR o valor de reposição: {{valor_reposicao}}.
- Se o item quebrar e tiver conserto, o LOCATÁRIO paga o conserto, até o limite de {{valor_reposicao}}.
Esse valor não é cobrado antes do aluguel e não fica guardado com o AlugApp: o AlugApp não cobra caução. É uma obrigação direta do LOCATÁRIO com o LOCADOR, combinada neste contrato.

7. ATRASO NA DEVOLUÇÃO
Se o item for devolvido depois de {{data_fim}}, o LOCATÁRIO paga ao LOCADOR {{diaria_atraso}} por dia de atraso.

8. DESISTÊNCIA ANTES DA ENTREGA E PAGAMENTOS QUE VOLTAM
Enquanto o LOCADOR não registrar no app a entrega do item, o LOCATÁRIO pode desistir do aluguel pelo app e receber de volta todo o valor pago.
Também volta todo pagamento feito sem aluguel válido: o pagamento que chega depois de o pedido ser cancelado ou recusado e o pagamento repetido do mesmo aluguel.
Esses estornos são feitos pelo servidor do AlugApp, no meio de pagamento, a partir da conta do LOCADOR, que recebeu o dinheiro. Se um deles falhar (por exemplo, por falta de saldo ou conta desconectada), o LOCADOR é avisado e tem 72 horas para tentar de novo pelo app ou devolver o valor por fora (cláusula 12). Depois disso, vale a cláusula 13.
Enquanto o estorno de uma desistência estiver em aberto (em andamento, com falha, com o recebimento por fora negado ou com o prazo vencido sem quitação), o aluguel não segue: o item não é entregue nem recebido pelo app, não cabe reclamação e o aluguel só pode ser cancelado. Quando o valor volta ao LOCATÁRIO, pelo meio de pagamento ou por fora com o recebimento confirmado, o aluguel é cancelado.

9. CONFIRMAÇÕES AUTOMÁTICAS
- Recebimento: se o LOCATÁRIO não confirmar o recebimento nem abrir reclamação em até 48 horas depois do mais tardio entre o início do aluguel (00:00 de {{data_inicio}}, horário de Brasília) e o registro da entrega pelo LOCADOR, o recebimento é confirmado automaticamente.
- Devolução: se o LOCADOR não confirmar a devolução nem abrir reclamação em até 48 horas depois de o LOCATÁRIO informar a devolução, o aluguel é concluído automaticamente.
O app avisa as partes antes de cada confirmação automática. Elas não movem dinheiro.

10. PROBLEMAS: RECLAMAÇÃO NO APP
Atraso, dano, perda ou outro problema com este aluguel são tratados entre o LOCADOR e o LOCATÁRIO por uma reclamação no app. O AlugApp não decide quem tem razão e não define valores.
Quem pode reclamar e quando:
- LOCATÁRIO, item com problema ou que não funciona: ao receber o item, no lugar de confirmar o recebimento, até a confirmação automática do recebimento. Exige prova: foto e, se o anúncio exige vídeo, vídeo.
- LOCATÁRIO, item não entregue: depois de o LOCADOR registrar a entrega, a partir de 00:00 de {{data_inicio}} até a confirmação automática do recebimento. Antes do registro da entrega, vale a desistência da cláusula 8.
- LOCADOR, dano: até 48 horas depois de o LOCATÁRIO informar a devolução. Exige prova: foto e, se o anúncio exige vídeo, vídeo.
- LOCADOR, atraso: no mesmo prazo, se a devolução foi informada depois de {{data_fim}}. Pode vir junto com o dano.
- LOCADOR, item não devolvido: a partir de 7 dias depois de {{data_fim}}, se a devolução não foi informada; ou até 48 horas depois de o LOCATÁRIO informar a devolução, se o item não chegou.
Cada parte abre no máximo uma reclamação neste aluguel. Enquanto houver reclamação em andamento, o aluguel fica em reclamação e só é concluído quando todas terminam.
Quem abre faz a primeira proposta de valor. A outra parte tem 72 horas para aceitar, recusar ou fazer uma contraproposta. São no máximo 3 rodadas; na terceira, só cabe aceitar ou recusar. Recusa, prazo vencido ou fim das rodadas encerram a reclamação sem acordo. Silêncio nunca é aceite.
Limite de valor de cada proposta:
- reclamação do LOCADOR: o valor de reposição ({{valor_reposicao}}), quando há dano ou o item não foi devolvido, mais {{diaria_atraso}} por dia de atraso;
- reclamação do LOCATÁRIO: o valor do aluguel ({{valor_aluguel}}).
Os dias de atraso contam de {{data_fim}} até a devolução informada, até a devolução registrada na reclamação ou, se o item não voltou, até a data da proposta.
Se o item está com o LOCATÁRIO durante a reclamação, ele registra a devolução no app, com prova; o LOCADOR pode responder "não recebi" em até 48 horas. Sem essa resposta, a devolução registrada vale. Na reclamação de item não devolvido, o LOCADOR pode acrescentar o dano em até 48 horas depois da devolução registrada; as propostas recomeçam da primeira rodada, com o novo limite.

11. ACORDO E PAGAMENTO
Há acordo quando uma parte aceita a proposta da outra. Quem paga tem 72 horas para cumprir o acordo:
- reclamação do LOCADOR: o LOCATÁRIO paga o valor acordado pelo app, no meio de pagamento, direto para a conta do LOCADOR, mais a tarifa do meio de pagamento. O AlugApp não cobra taxa sobre esse valor.
- reclamação do LOCATÁRIO: o valor acordado volta ao LOCATÁRIO como estorno parcial do pagamento deste aluguel, feito pelo servidor do AlugApp a partir da conta do LOCADOR. Vale sempre o valor acordado; nenhuma das partes informa o valor do estorno.
Se o pagamento do aluguel entrar em disputa ou contestação no Mercado Pago, a reclamação fica pausada e os prazos param. Se a disputa terminar sem devolução, a reclamação continua de onde parou, com 72 horas novas para responder e para pagar.
Se o Mercado Pago devolver ao LOCATÁRIO todo o pagamento do aluguel, com ou sem disputa:
- a reclamação aberta pelo LOCATÁRIO que ainda não tem acordo termina, e nenhum acordo de estorno é mais aceito neste aluguel;
- o acordo de estorno já fechado não precisa mais ser pago, porque o valor já voltou ao LOCATÁRIO;
- a reclamação aberta pelo LOCADOR continua de onde parou, com 72 horas novas para responder e para pagar.

12. QUANDO O APP NÃO CONSEGUE MOVER O DINHEIRO: PAGAMENTO POR FORA
Se o app não conseguir fazer o pagamento ou o estorno (por exemplo, prazo de estorno do meio de pagamento vencido, falhas repetidas ou conta do LOCADOR desconectada), quem paga pode pagar por fora, por Pix direto à outra parte, e avisar no app. Quem recebe confirma ou nega no app o recebimento. Com a confirmação, a obrigação está cumprida.
Ninguém sofre restrição por falha técnica do app ou do meio de pagamento.
Se quem recebe negar o recebimento, o fato fica registrado e:
- num acordo que ainda não foi descumprido, a reclamação termina sem acordo, sem restrição automática;
- num acordo ou estorno já descumprido (cláusula 13), a restrição continua, e quem paga pode informar de novo um pagamento por fora ou quitar pelo app;
- num estorno da cláusula 8 que ainda não foi descumprido, não há restrição automática, e o LOCADOR pode tentar o estorno de novo pelo app ou informar de novo um pagamento por fora; no estorno de uma desistência, o aluguel continua parado até o valor voltar ao LOCATÁRIO.
Se o Mercado Pago devolver ao LOCATÁRIO todo o pagamento do aluguel, o estorno do acordo e o da desistência não precisam mais ser feitos (cláusulas 8 e 11).

13. ACORDO DESCUMPRIDO E RESTRIÇÃO DA CONTA
Se quem paga não cumprir o acordo no prazo, tendo como pagar, o acordo fica descumprido. Antes disso, o servidor do AlugApp confere no meio de pagamento que o pagamento não foi feito. O mesmo vale para o LOCADOR que não devolver no prazo um valor da cláusula 8.
A conta de quem deve fica restrita: não pode pedir aluguel, aceitar pedidos, anunciar nem renovar anúncios, e os anúncios dela não recebem pedidos. Os pedidos que ela fez antes da restrição não podem ser aceitos enquanto a restrição durar. Quem estiver esperando resposta num anúncio dela é avisado de que o locador não pode aceitar pedidos no momento e pode cancelar o pedido.
A conta restrita continua entrando no app, usando o Chat, cancelando ou recusando pedidos e terminando os aluguéis que já estavam em andamento, e pode quitar a qualquer momento, pelo app ou por fora. A restrição sai sozinha quando tudo o que a pessoa deve está quitado.
A equipe do AlugApp pode remover a restrição, sempre com o motivo registrado (por exemplo, quando a pessoa comprova que pagou fora do app). A remoção tira só a restrição: o valor devido continua devido entre as partes e pode ser quitado pelo app ou por fora, e um novo descumprimento restringe a conta de novo.

14. SEM ACORDO: DOSSIÊ E JUSTIÇA
Se a reclamação terminar sem acordo ou com o acordo descumprido, cada parte pode gerar no app um dossiê em PDF com o anexo de identificação, este contrato e os aceites, a linha do tempo do aluguel, a lista de provas (com impressões digitais, horários e carimbos de tempo), as propostas e respostas e as mensagens do Chat do aluguel. O AlugApp guarda a impressão digital (código SHA-256) de cada dossiê gerado.
Cada parte pode levar o caso à Justiça e usar o dossiê e os registros do app como prova.

15. REGISTROS GUARDADOS PELO AlugApp
O AlugApp guarda os registros deste aluguel por 5 anos depois do fim do aluguel: este contrato e o anexo de identificação, os aceites (com data, hora e endereço IP), os pagamentos, as reclamações e as propostas, os dossiês gerados e as mensagens do chat.
As fotos e os vídeos do estado do item ficam guardados pelo prazo informado nos Termos de Uso.
O AlugApp pode fornecer esses registros às partes, ou às autoridades quando a lei exigir.

16. ACEITE ELETRÔNICO
Este contrato é aceito dentro do app: pelo LOCATÁRIO ao pedir o aluguel e pelo LOCADOR antes de aceitar o pedido.
Em cada aceite, o servidor do AlugApp registra a data, a hora e o endereço IP. Também guarda a impressão digital deste texto (código SHA-256), que permite conferir depois que ele não mudou.
Cada parte declara que leu este contrato, entendeu e concorda com ele.

17. PROVAS DO ESTADO DO ITEM E O QUE ELAS PROVAM
Os registros da cláusula 5 são feitos com a câmera, ao vivo, dentro do app. Na entrega, no recebimento e na devolução, o aluguel só avança no app depois desses registros. Durante o aluguel, cada parte também pode registrar outras fotos e vídeos. As provas da reclamação (cláusula 10), do problema e da devolução do item, são feitas do mesmo jeito.
Quando o registro tem vídeo, quem grava diz em voz alta, no início, o código de 4 números que o app mostra na hora.
Para cada arquivo, o servidor do AlugApp registra a hora e a impressão digital (código SHA-256) e pede um carimbo de tempo a uma entidade independente.
Esta prova mostra que o arquivo, com a impressão digital indicada, foi enviado pela conta indicada entre a emissão do código e o registro no servidor, e que não foi alterado desde então. Com carimbo de tempo, uma entidade independente confirma que a impressão digital existia naquele horário. A prova não garante que o arquivo foi capturado pela câmera do app, quem segurava o celular, nem que o item mudou de mãos.

18. VERSÃO
Modelo de contrato {{versao}} do AlugApp.$modelo$, E'\r', ''), false)
on conflict (versao) do nothing;

-- v3 vira o vigente só se o vigente de hoje é anterior a ela (rodar de novo
-- depois de um v4 não volta para a v3). Primeiro sai o antigo: só um vigente
-- (modelo_contrato_um_vigente).
do $$
begin
  if not exists (select 1 from public.modelo_contrato m where m.vigente and m.numero >= 3) then
    update public.modelo_contrato set vigente = false where vigente and versao <> 'v3';
    update public.modelo_contrato set vigente = true where versao = 'v3' and not vigente;
  end if;
end $$;

-- Termos de Uso 2026-12-v3. Só troca se a vigente é a v1, a v2 ou a própria
-- v3: rodar de novo depois dos Termos v4 (Entrega 4) não volta para a v3.
do $do$
begin
  if public.termos_versao_vigente() in ('2026-12-v1', '2026-12-v2', '2026-12-v3') then
    execute $f$
      create or replace function public.termos_versao_vigente()
      returns text
      language sql immutable
      set search_path = ''
      as $body$
        select '2026-12-v3'::text;
      $body$
    $f$;
  end if;
end
$do$;
revoke all on function public.termos_versao_vigente() from public, anon, authenticated;
grant execute on function public.termos_versao_vigente() to anon, authenticated;

notify pgrst, 'reload schema';

commit;
