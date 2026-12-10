-- =============================================================================
-- Reclamação (Entrega 3), parte 3: dinheiro do acordo
--
-- Tabelas (só o servidor grava; as partes do aluguel e o administrador leem):
--   reclamacao_pagamento  checkouts da indenização (mp-criar-pagamento-
--                         indenizacao; valor_centavos = total cobrado: acordo +
--                         tarifa do meio) e o estorno do acordo (acordos-
--                         executar; reembolsado_antes_centavos gravado uma vez).
--                         As Edge Functions inserem com service_role; um gatilho
--                         confere cada linha com a reclamação e o aluguel. O
--                         meio pago (metodo_pagamento, tipo_pagamento) e a
--                         tarifa real do Mercado Pago
--                         (taxa_gateway_real_centavos) só vêm do webhook da
--                         indenização.
--   estorno_automatico    estorno total que o app faz com o token do locador:
--                         desistência que falhou, pagamento após cancelamento,
--                         pagamento duplicado. valor_centavos = total do
--                         pagamento. descumprido_em marca a dívida para a
--                         restrição (fica mesmo quando o locador pede "Tentar de
--                         novo" e o estorno volta a 'pendente').
--
-- Servidor (service_role):
--   mp_processar_indenizacao_server  webhook da referência 'ind-<id>':
--       idempotente por pagamento + status; aprovado com o valor de um
--       checkout registrado -> acordo_cumprido (ou quitado_em, se já
--       descumprido); valor diferente -> alerta divergencia_valor, nada muda;
--       aprovado sem nada devido -> alerta pagamento_duplicado (estorno
--       automático). Grava o meio pago e a tarifa real; aprovado com o
--       líquido (valor pago - tarifa real) abaixo do acordado (pago com o
--       saldo da conta Mercado Pago, por exemplo) -> alerta
--       indenizacao_liquido_menor (info); aprovado com um pagamento por fora
--       informado e ainda sem resposta -> alerta
--       indenizacao_possivel_pagamento_em_dobro e aviso
--       acordo_possivel_pagamento_em_dobro às duas partes.
--   mp_processar_pagamento_server    redefinida (ver abaixo).
--   acordos_para_executar_server     cria os estornos automáticos dos alertas
--       abertos (contrato v3) e lista o que estornar (privado.
--       acordos_para_executar; cada linha listada fica reservada em
--       processando_ate, com trava, e a lista começa pelas não reservadas há
--       mais tempo).
--   registrar_resultado_estorno_server (estorno feito com o por fora
--       informado e sem resposta -> alerta estorno_possivel_pagamento_em_dobro
--       e aviso acordo_possivel_pagamento_em_dobro às duas partes),
--   registrar_falha_estorno_server,
--   registrar_estorno_indefinido_server (estorno com resultado indefinido:
--       grava desde quando, sem contar tentativa; 24 h seguidas -> um alerta
--       estorno_indefinido; cada resultado definido limpa),
--   liberar_por_fora_server, acordos_vencidos_server,
--   marcar_descumprido_server        (só a Edge Function acordos-executar marca
--       descumprimento, depois de consultar o Mercado Pago; nenhum job SQL).
--       acordos_vencidos_server (privado.acordos_vencidos, com a mesma
--       reserva) só lista o prazo vencido há mais de 1 h e sem webhook do
--       pagamento na fila (privado.webhook_pendente_do_acordo; job preso em
--       processando há mais de 2 h não conta, e na indenização só contam as
--       notificações de pagamento ainda desconhecido da conta do locador);
--       marcar_descumprido_server confere de novo, com a mesma folga de 1 h.
-- App (authenticated): tentar_estorno_de_novo, oferecer_pagamento_por_fora,
--   confirmar_recebimento_por_fora, negar_recebimento_por_fora.
-- Interna: privado.atualizar_restricao(usuário): restrito_por_acordo_desde
--   preenchido enquanto houver acordo descumprido sem quitação (ou estorno
--   automático descumprido sem quitação) em que a pessoa paga.
-- Gatilho privado.fn_transacao_pausa_reclamacao (transacao_aluguel): disputa
--   (em_disputa, chargeback) pausa as reclamações abertas; reembolso total
--   encerra como resolvida_no_mp as abertas pelo locatário que estão
--   pausadas ou ainda sem acordo (aberta), e retoma as pausadas abertas pelo
--   locador; volta a pago/reembolsado_parcial retoma; a
--   retomada dá 72 h novas para propostas e pagamento. Reembolso que cobre o
--   estorno do acordo (total, ou reembolsado >= base + valor acordado) cumpre
--   o acordo do locatário que espera o estorno (ou quita o descumprido).
-- Gatilho privado.fn_reclamacao_reembolsado_antes (reclamacao): ao entrar em
--   aguardando_estorno, guarda o reembolsado da transação em
--   estorno_reembolsado_antes_centavos (a base do estorno do acordo).
-- Desistência com o estorno em aberto (pendente, falhou, recebimento negado
--   ou descumprido sem quitação): o aluguel não segue, só pode ser cancelado
--   (gatilho privado.fn_solicitacao_desistencia_pendente, para todos); o por
--   fora confirmado cancela o pedido; a transação reembolsada (webhook) dá o
--   estorno por feito (privado.fn_transacao_quita_desistencia). Vencidos e
--   descumprimento valem em qualquer status do aluguel.
-- public.fn_pagamento_apos_cancelamento (versão de 20261213) não avisa de novo
--   pagamento que já tem estorno automático.
--
-- Prazos: estorno do acordo que falha por causa técnica (conta do locador sem
-- acesso, prazo de estorno do MP vencido) ou pela 3ª vez -> pagamento por fora
-- liberado e 72 h; cada falha soma 1 em estorno_tentativas (chave de
-- idempotência do estorno). Indenização sem a conta do locador -> por fora
-- liberado e 72 h (liberar_por_fora_server, idempotente). Oferecer o por fora
-- dá 72 h para quem recebe responder. Negar o recebimento -> sem_acordo (ou
-- recebimento_negado: o locador pode tentar o estorno de novo pelo app ou
-- informar de novo o pagamento por fora), sem restrição.
--
-- mp_processar_pagamento_server parte do texto de
-- 20261220_z_pix_pago_com_saldo.sql (versão em produção; mantém o checkout de
-- Pix pago com saldo, o aviso pix_pago_com_saldo e a busca de checkout
-- anterior que casa saldo com Pix), mudando só:
--   (a) approved do pagamento do aluguel com a transação em em_disputa -> pago
--       (a mediação terminou sem reembolso; reembolsado_parcial se houver
--       reembolso);
--   (b) sem alerta reembolso_parcial quando o reembolsado é o estorno do
--       acordo registrado em reclamacao_pagamento;
--   (c) em_reclamacao nunca vira cancelado (o reembolso só cancela pedidos
--       antes da entrega, como antes);
--   (e) evento de um pagamento que não é o aprovado do aluguel (duplicado,
--       por exemplo: refunded, in_mediation, charged_back) não muda a
--       transação nem o pedido; disputa nele vira alerta. Pagamento aprovado
--       a mais conta como duplicado em qualquer status da transação, menos com
--       o pedido cancelado/rejeitado ou a transação cancelada (esses o gatilho
--       trg_pagamento_apos_cancelamento já avisa);
--   (f) idempotência: a chave pagamento:status:reembolsado não muda. Evento
--       com a chave já gravada só é processado quando, com o pedido e a
--       transação travados, é uma mudança real do pagamento aprovado do
--       aluguel (approved com a transação em_disputa; in_mediation com a
--       transação paga; charged_back com a transação paga ou em disputa), com
--       uma chave própria. Nesse reprocessamento, os avisos
--       pix_pago_com_saldo, divergencia_taxa_alugapp e reembolso_parcial não
--       se repetem;
--   (g) pagamento que não é o aprovado do aluguel não gera divergencia_valor
--       (o duplicado já tem o alerta pagamento_duplicado).
-- Assinatura, retorno e permissões da função não mudam.
--
-- Nenhum dado existente é alterado. Pode rodar mais de uma vez.
-- Depende de 20261224_reclamacao_rito.sql e de 20261220_z_pix_pago_com_saldo.sql.
-- Desfazer: supabase/rollback/20261225_reclamacao_dinheiro_rollback.sql
-- =============================================================================
begin;

do $$
begin
  if to_regprocedure('privado.reclamacao_encerrar(bigint, text)') is null then
    raise exception 'Aplique antes 20261224_reclamacao_rito.sql';
  end if;
  if to_regprocedure('privado.mp_reprocessar_pix_pago_com_saldo(integer)') is null then
    raise exception 'Aplique antes 20261220_z_pix_pago_com_saldo.sql';
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- 1. Pagamentos da reclamação (indenização e estorno do acordo)
-- -----------------------------------------------------------------------------
create table if not exists public.reclamacao_pagamento (
  id                         bigserial primary key,
  idreclamacao               bigint not null references public.reclamacao (idreclamacao) on delete restrict,
  tipo                       text not null check (tipo in ('indenizacao', 'estorno_acordo')),
  mp_preference_id           text,
  mp_payment_id              text unique,
  valor_centavos             bigint not null check (valor_centavos > 0),
  reembolsado_antes_centavos bigint check (reembolsado_antes_centavos >= 0),
  status                     text not null,
  metodo_pagamento           text,
  tipo_pagamento             text,
  taxa_gateway_real_centavos bigint check (taxa_gateway_real_centavos >= 0),
  criado_em                  timestamptz not null default now(),
  atualizado_em              timestamptz not null default now()
);

create index if not exists reclamacao_pagamento_reclamacao_idx
  on public.reclamacao_pagamento (idreclamacao, tipo);
create unique index if not exists reclamacao_pagamento_um_estorno_idx
  on public.reclamacao_pagamento (idreclamacao) where tipo = 'estorno_acordo';

comment on table public.reclamacao_pagamento is
  'Dinheiro do acordo da reclamação. indenizacao: checkout criado por mp-criar-pagamento-indenizacao (valor_centavos = total cobrado de quem paga: acordo + tarifa do meio; mp_payment_id, status, metodo_pagamento, tipo_pagamento e taxa_gateway_real_centavos vêm do webhook). estorno_acordo: estorno parcial do pagamento do aluguel no valor acordado (reembolsado_antes_centavos = reembolsado antes do pedido, para conferir no Mercado Pago). Só o servidor grava; as partes e o administrador leem.';
comment on column public.reclamacao_pagamento.metodo_pagamento is
  'Indenização: payment_method_id do pagamento no Mercado Pago (pix, account_money, visa...). Gravado só pelo webhook (mp_processar_indenizacao_server).';
comment on column public.reclamacao_pagamento.tipo_pagamento is
  'Indenização: payment_type_id do pagamento no Mercado Pago (bank_transfer, account_money, credit_card...). O checkout de Pix também aceita o saldo da conta Mercado Pago, cuja tarifa pode ser outra. Gravado só pelo webhook.';
comment on column public.reclamacao_pagamento.taxa_gateway_real_centavos is
  'Indenização: tarifa real do Mercado Pago (fee_details), descontada do locador. O locador recebe valor_centavos - taxa_gateway_real_centavos; abaixo do valor acordado, o administrador recebe o alerta indenizacao_liquido_menor. Gravado só pelo webhook.';

alter table public.reclamacao_pagamento enable row level security;
revoke all on public.reclamacao_pagamento from anon, authenticated;
revoke update, delete, truncate, references, trigger on public.reclamacao_pagamento from service_role;
grant select on public.reclamacao_pagamento to authenticated;
grant select, insert on public.reclamacao_pagamento to service_role;
grant usage, select on sequence public.reclamacao_pagamento_id_seq to service_role;

drop policy if exists reclamacao_pagamento_select_participante on public.reclamacao_pagamento;
create policy reclamacao_pagamento_select_participante on public.reclamacao_pagamento
  for select to authenticated
  using (
    exists (
      select 1
      from public.reclamacao r
      join public.solicitacao_aluguel s on s.idsolicitacao = r.idsolicitacao
      where r.idreclamacao = reclamacao_pagamento.idreclamacao
        and (select public.meu_usuario_id()) in (s.idlocador, s.idlocatario)
    )
  );

drop policy if exists reclamacao_pagamento_select_admin on public.reclamacao_pagamento;
create policy reclamacao_pagamento_select_admin on public.reclamacao_pagamento
  for select to authenticated
  using ((select public.is_admin()));

-- Confere as linhas que as Edge Functions inserem (service_role). As funções
-- do banco gravam como postgres e não passam por esta conferência. O meio
-- pago e a tarifa real nunca vêm na inserção: só o webhook da indenização
-- (mp_processar_indenizacao_server, chamado pelo servidor) os grava, com o
-- que o Mercado Pago informou.
create or replace function privado.fn_reclamacao_pagamento_confere()
returns trigger
language plpgsql security invoker
set search_path = ''
as $$
declare
  v_rec      record;
  v_aprovado text;
begin
  if current_user is distinct from 'service_role' then
    return new;
  end if;

  select r.idsolicitacao, r.aberta_por, r.status, r.valor_acordado_centavos, r.quitado_em
    into v_rec
  from public.reclamacao r
  where r.idreclamacao = new.idreclamacao;

  if not found
     or not (v_rec.status in ('aguardando_pagamento', 'aguardando_estorno')
             or (v_rec.status = 'acordo_descumprido' and v_rec.quitado_em is null)) then
    raise exception 'Este acordo não está aguardando pagamento.' using errcode = '23514';
  end if;

  if new.tipo = 'indenizacao' then
    if v_rec.aberta_por <> 'locador'
       or new.mp_preference_id is null
       or new.mp_payment_id is not null
       or new.valor_centavos < v_rec.valor_acordado_centavos
       or new.metodo_pagamento is not null
       or new.tipo_pagamento is not null
       or new.taxa_gateway_real_centavos is not null then
      raise exception 'Registro de indenização inconsistente.' using errcode = '23514';
    end if;
  else
    select t.mp_payment_id_aprovado into v_aprovado
    from public.transacao_aluguel t
    where t.idsolicitacao = v_rec.idsolicitacao;

    if v_rec.aberta_por <> 'locatario'
       or new.valor_centavos <> v_rec.valor_acordado_centavos
       or new.mp_payment_id is null
       or new.mp_payment_id is distinct from v_aprovado
       or new.reembolsado_antes_centavos is null
       or new.metodo_pagamento is not null
       or new.tipo_pagamento is not null
       or new.taxa_gateway_real_centavos is not null then
      raise exception 'Registro de estorno do acordo inconsistente.' using errcode = '23514';
    end if;
  end if;

  new.status := 'pendente';
  new.criado_em := now();
  new.atualizado_em := now();
  return new;
end;
$$;
revoke all on function privado.fn_reclamacao_pagamento_confere() from public, anon, authenticated, service_role;

drop trigger if exists trg_reclamacao_pagamento_confere on public.reclamacao_pagamento;
create trigger trg_reclamacao_pagamento_confere
  before insert on public.reclamacao_pagamento
  for each row execute function privado.fn_reclamacao_pagamento_confere();

-- -----------------------------------------------------------------------------
-- 2. Estornos automáticos
-- -----------------------------------------------------------------------------
create table if not exists public.estorno_automatico (
  id                     bigserial primary key,
  idsolicitacao          integer not null
                           references public.solicitacao_aluguel (idsolicitacao) on delete restrict,
  mp_payment_id          text not null unique,
  origem                 text not null
                           check (origem in ('desistencia', 'pagamento_apos_cancelamento', 'pagamento_duplicado')),
  idalerta               bigint references public.mp_alertas (id) on delete set null,
  valor_centavos         bigint not null check (valor_centavos > 0),
  status                 text not null default 'pendente'
                           check (status in ('pendente', 'feito', 'falhou', 'cumprido_por_fora',
                                             'recebimento_negado', 'descumprido')),
  tentativas             integer not null default 0 check (tentativas >= 0),
  ultimo_erro            text,
  prazo_em               timestamptz,
  por_fora_disponivel    boolean not null default false,
  por_fora_oferecido_em  timestamptz,
  recebido_confirmado_em timestamptz,
  recebimento_negado_em  timestamptz,
  descumprido_em         timestamptz,
  quitado_em             timestamptz,
  processando_ate        timestamptz,
  indefinido_desde       timestamptz,
  criado_em              timestamptz not null default now(),
  constraint estorno_automatico_descumprido_coerente
    check (status <> 'descumprido' or descumprido_em is not null),
  constraint estorno_automatico_falhou_com_prazo
    check (status <> 'falhou' or prazo_em is not null)
);

create index if not exists estorno_automatico_solicitacao_idx on public.estorno_automatico (idsolicitacao);
create index if not exists estorno_automatico_status_idx on public.estorno_automatico (status);

comment on table public.estorno_automatico is
  'Estorno total feito pelo app com o token do locador (desistência que falhou, pagamento após cancelamento, pagamento duplicado; contrato v3). valor_centavos = total do pagamento estornado. Falhou: o locador tem 72 h para "Tentar de novo" ou pagar por fora; depois, descumprido e restrição. Só o servidor grava; as partes e o administrador leem.';
comment on column public.estorno_automatico.descumprido_em is
  'Quando o estorno virou descumprido (marcar_descumprido_server). Com quitado_em nulo, o locador fica restrito, mesmo durante uma nova tentativa (status pendente).';

alter table public.estorno_automatico enable row level security;
revoke all on public.estorno_automatico from anon, authenticated;
revoke insert, update, delete, truncate, references, trigger on public.estorno_automatico from service_role;
grant select on public.estorno_automatico to authenticated, service_role;

drop policy if exists estorno_automatico_select_participante on public.estorno_automatico;
create policy estorno_automatico_select_participante on public.estorno_automatico
  for select to authenticated
  using (
    exists (
      select 1
      from public.solicitacao_aluguel s
      where s.idsolicitacao = estorno_automatico.idsolicitacao
        and (select public.meu_usuario_id()) in (s.idlocador, s.idlocatario)
    )
  );

drop policy if exists estorno_automatico_select_admin on public.estorno_automatico;
create policy estorno_automatico_select_admin on public.estorno_automatico
  for select to authenticated
  using ((select public.is_admin()));

-- Estorno da desistência ainda em aberto: pendente, falhou, recebimento negado
-- (o locatário respondeu que não recebeu o valor por fora: o dinheiro não
-- voltou) ou descumprido sem quitação. Enquanto isso, o aluguel não segue (só
-- pode ser cancelado).
create or replace function privado.desistencia_em_aberto(p_idsolicitacao integer)
returns boolean
language sql stable
set search_path = ''
as $$
  select exists (
    select 1
    from public.estorno_automatico e
    where e.idsolicitacao = p_idsolicitacao
      and e.origem = 'desistencia'
      and (e.status in ('pendente', 'falhou', 'recebimento_negado')
           or (e.status = 'descumprido' and e.quitado_em is null))
  );
$$;
revoke all on function privado.desistencia_em_aberto(integer) from public, anon, authenticated, service_role;

-- Aluguel aprovado ou aguardando a entrega com o estorno da desistência em
-- aberto: nenhuma transição além de cancelado (nem a entrega, nem a
-- confirmação do recebimento, manual ou automática, nem a reclamação). Vale
-- para todos, inclusive o servidor. Invoker: as partes do aluguel e o
-- administrador leem o estorno automático pelas políticas de leitura.
create or replace function privado.fn_solicitacao_desistencia_pendente()
returns trigger
language plpgsql security invoker
set search_path = ''
as $$
begin
  if new.status is distinct from old.status
     and old.status in ('aprovado', 'aguardando_entrega')
     and new.status is distinct from 'cancelado'
     and exists (
       select 1
       from public.estorno_automatico e
       where e.idsolicitacao = new.idsolicitacao
         and e.origem = 'desistencia'
         and (e.status in ('pendente', 'falhou', 'recebimento_negado')
              or (e.status = 'descumprido' and e.quitado_em is null))
     ) then
    raise exception 'O estorno da desistência deste aluguel ainda não foi resolvido. O aluguel não pode seguir.'
      using errcode = '22023';
  end if;
  return new;
end;
$$;
revoke all on function privado.fn_solicitacao_desistencia_pendente() from public, anon, authenticated, service_role;

drop trigger if exists trg_solicitacao_desistencia_pendente on public.solicitacao_aluguel;
create trigger trg_solicitacao_desistencia_pendente
  before update of status on public.solicitacao_aluguel
  for each row execute function privado.fn_solicitacao_desistencia_pendente();

-- Pagamento aprovado depois do cancelamento (versão de
-- 20261213_varredura_seguranca.sql). (20261225) Pagamento que já tem estorno
-- automático (desistência estornada, paga por fora ou ainda em aberto) não
-- gera o alerta de novo: a devolução dele já é acompanhada no estorno
-- automático, e o alerta criaria outro pedido de estorno do mesmo dinheiro
-- (um approved depois de uma mediação, por exemplo).
create or replace function public.fn_pagamento_apos_cancelamento()
returns trigger
language plpgsql security definer
set search_path = public
as $$
declare
  v_status_sol   text;
  v_status_trans text;
begin
  if new.status_mp is distinct from 'approved'
     or (tg_op = 'UPDATE' and old.status_mp is not distinct from 'approved') then
    return new;
  end if;

  if exists (select 1 from public.estorno_automatico e where e.mp_payment_id = new.mp_payment_id) then
    return new;
  end if;

  select s.status into v_status_sol
  from public.solicitacao_aluguel s where s.idsolicitacao = new.idsolicitacao;

  select t.status_pagamento into v_status_trans
  from public.transacao_aluguel t where t.idtransacao = new.idtransacao;

  if v_status_sol in ('cancelado', 'rejeitado') or v_status_trans = 'cancelado' then
    insert into public.mp_alertas (tipo, severidade, idsolicitacao, mp_payment_id, detalhes)
    values (
      'pagamento_apos_cancelamento',
      'critical',
      new.idsolicitacao,
      new.mp_payment_id,
      jsonb_build_object(
        'status_pedido', v_status_sol,
        'status_transacao', v_status_trans,
        'valor_centavos', new.valor_centavos,
        'acao', 'Estornar pelo painel do Mercado Pago'
      )
    );
  end if;

  return new;
end;
$$;
revoke all on function public.fn_pagamento_apos_cancelamento() from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 3. Restrição da conta
-- -----------------------------------------------------------------------------
-- Quem paga: reclamação aberta pelo locador -> locatário (indenização);
-- aberta pelo locatário -> locador (estorno). Estorno automático -> locador.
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

-- Avisa as duas partes do aluguel.
create or replace function privado.notificar_partes(
  p_idsolicitacao  integer,
  p_tipo           text,
  p_titulo         text,
  p_mensagem       text,
  p_valor_centavos bigint default null
)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_sol record;
begin
  select s.idlocador, s.idlocatario into v_sol
  from public.solicitacao_aluguel s
  where s.idsolicitacao = p_idsolicitacao;
  if not found then
    return;
  end if;
  perform privado.notificar(v_sol.idlocador, p_idsolicitacao, p_tipo, p_titulo, p_mensagem, p_valor_centavos);
  perform privado.notificar(v_sol.idlocatario, p_idsolicitacao, p_tipo, p_titulo, p_mensagem, p_valor_centavos);
end;
$$;
revoke all on function privado.notificar_partes(integer, text, text, text, bigint)
  from public, anon, authenticated, service_role;

-- Aviso às duas partes de que o mesmo valor pode ter sido pago duas vezes:
-- quem paga informou um pagamento por fora, quem recebe ainda não respondeu,
-- e o valor também saiu pelo Mercado Pago (indenização paga pelo app, estorno
-- do acordo ou estorno automático). O app não move esse dinheiro: a devolução,
-- se houver, é combinada entre as partes. O alerta para o administrador fica
-- com quem chama.
create or replace function privado.avisar_possivel_pagamento_em_dobro(
  p_idsolicitacao  integer,
  p_valor_centavos bigint
)
returns void
language plpgsql
set search_path = ''
as $$
begin
  perform privado.notificar_partes(p_idsolicitacao, 'acordo_possivel_pagamento_em_dobro',
    'Possível pagamento em dobro: "' || privado.nome_item_aluguel(p_idsolicitacao) || '"',
    'O valor de ' || public.formatar_brl_centavos(p_valor_centavos)
    || ' foi pago pelo Mercado Pago, e quem paga também tinha informado um pagamento por fora, ainda sem resposta.'
    || ' Se o valor foi pago das duas formas, combinem a devolução no Chat. O AlugApp foi avisado.',
    p_valor_centavos);
end;
$$;
revoke all on function privado.avisar_possivel_pagamento_em_dobro(integer, bigint)
  from public, anon, authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 4. Disputa no Mercado Pago pausa, encerra ou retoma a reclamação; reembolso
--    que cobre o estorno do acordo cumpre o acordo
-- -----------------------------------------------------------------------------
-- Reembolsado da transação quando a reclamação entra em aguardando_estorno
-- (base para conferir o estorno do acordo, mesmo antes de existir a linha em
-- reclamacao_pagamento). A volta da pausa (pausada_mp) não troca a base.
alter table public.reclamacao
  add column if not exists estorno_reembolsado_antes_centavos bigint
    check (estorno_reembolsado_antes_centavos >= 0);

comment on column public.reclamacao.estorno_reembolsado_antes_centavos is
  'Reembolsado do pagamento do aluguel (transacao_aluguel.valor_reembolsado_centavos) quando a reclamação entrou em aguardando_estorno. O estorno do acordo está feito quando o reembolsado chega a esta base + valor_acordado_centavos.';

create or replace function privado.fn_reclamacao_reembolsado_antes()
returns trigger
language plpgsql security invoker
set search_path = ''
as $$
begin
  if new.status = 'aguardando_estorno'
     and old.status is distinct from 'aguardando_estorno'
     and old.status is distinct from 'pausada_mp'
     and new.estorno_reembolsado_antes_centavos is null then
    select coalesce(t.valor_reembolsado_centavos, 0) into new.estorno_reembolsado_antes_centavos
    from public.transacao_aluguel t
    where t.idsolicitacao = new.idsolicitacao;
    new.estorno_reembolsado_antes_centavos := coalesce(new.estorno_reembolsado_antes_centavos, 0);
  end if;
  return new;
end;
$$;
revoke all on function privado.fn_reclamacao_reembolsado_antes() from public, anon, authenticated, service_role;

drop trigger if exists trg_reclamacao_reembolsado_antes on public.reclamacao;
create trigger trg_reclamacao_reembolsado_antes
  before update of status on public.reclamacao
  for each row execute function privado.fn_reclamacao_reembolsado_antes();

-- Disputa (em_disputa, chargeback): pausa as reclamações abertas.
-- Reembolso total (reembolsado): a reclamação aberta pelo locatário que está
-- pausada ou ainda aberta (sem acordo) termina como resolvida_no_mp; a aberta
-- pelo locador retoma de onde parou (se pausada).
-- Fim da disputa sem reembolso (pago, reembolsado_parcial): retoma. A retomada
-- dá 72 h novas para responder e para pagar.
-- Reembolso que cobre o estorno do acordo (reembolsado, ou o reembolsado da
-- transação >= base + valor acordado): reclamação do locatário aguardando o
-- estorno -> acordo_cumprido; acordo descumprido -> quitado
-- (registrar_resultado_estorno_server, como o estorno feito pelo app).
create or replace function privado.fn_transacao_pausa_reclamacao()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  r             record;
  v_item        text;
  v_mudou       boolean;
  v_disputa     boolean;
  v_reembolso   boolean;
  v_fim_disputa boolean;
  v_status      text;
  v_base        bigint;
  v_pausadas    integer := 0;
  v_retomadas   integer := 0;
begin
  v_mudou := new.status_pagamento is distinct from old.status_pagamento;
  if new.idsolicitacao is null
     or (not v_mudou
         and new.valor_reembolsado_centavos is not distinct from old.valor_reembolsado_centavos)
     or not exists (select 1 from public.reclamacao x
                    where x.idsolicitacao = new.idsolicitacao
                      and (x.encerrada_em is null
                           or (x.status = 'acordo_descumprido' and x.quitado_em is null))) then
    return null;
  end if;

  v_disputa     := v_mudou and new.status_pagamento in ('em_disputa', 'chargeback');
  v_reembolso   := v_mudou and new.status_pagamento = 'reembolsado';
  v_fim_disputa := v_mudou and new.status_pagamento in ('pago', 'reembolsado_parcial')
                   and old.status_pagamento in ('em_disputa', 'chargeback');

  -- Ordem das travas: pedido, depois reclamação.
  perform 1 from public.solicitacao_aluguel s where s.idsolicitacao = new.idsolicitacao for update;
  v_item := privado.nome_item_aluguel(new.idsolicitacao);

  for r in
    select x.idreclamacao, x.status, x.status_antes_pausa, x.aberta_por, x.valor_acordado_centavos,
           x.quitado_em, x.estorno_reembolsado_antes_centavos
    from public.reclamacao x
    where x.idsolicitacao = new.idsolicitacao
      and (x.encerrada_em is null or (x.status = 'acordo_descumprido' and x.quitado_em is null))
    order by x.idreclamacao
    for update
  loop
    if v_disputa then
      if r.status in ('aberta', 'aguardando_pagamento', 'aguardando_estorno') then
        update public.reclamacao
           set status = 'pausada_mp',
               status_antes_pausa = r.status,
               pausada_em = now()
         where idreclamacao = r.idreclamacao;
        v_pausadas := v_pausadas + 1;
      end if;
      continue;
    end if;

    v_status := r.status;

    -- Reembolso total com a reclamação do locatário ainda aberta, sem acordo:
    -- o Mercado Pago já devolveu todo o pagamento do aluguel e não sobra o que
    -- estornar num acordo. Termina como resolvida_no_mp (com o aviso desse
    -- encerramento). A do locador segue a regra de sempre.
    if v_reembolso and r.aberta_por = 'locatario' and r.status = 'aberta' then
      perform privado.reclamacao_encerrar(r.idreclamacao, 'resolvida_no_mp');
      continue;
    end if;

    if r.status = 'pausada_mp' then
      if v_reembolso and r.aberta_por = 'locatario' then
        perform privado.reclamacao_encerrar(r.idreclamacao, 'resolvida_no_mp');
        continue;
      end if;
      if not (v_reembolso or v_fim_disputa) then
        continue;
      end if;

      update public.reclamacao
         set status = r.status_antes_pausa,
             status_antes_pausa = null,
             pausada_em = null,
             prazo_pagamento_em = case
               when r.status_antes_pausa in ('aguardando_pagamento', 'aguardando_estorno')
                 then now() + interval '72 hours'
               else prazo_pagamento_em
             end
       where idreclamacao = r.idreclamacao;

      update public.reclamacao_proposta
         set prazo_em = now() + interval '72 hours'
       where idreclamacao = r.idreclamacao
         and resposta is null;

      v_status := r.status_antes_pausa;
    end if;

    -- O Mercado Pago já devolveu ao locatário o valor do estorno do acordo.
    if r.aberta_por = 'locatario'
       and (v_status = 'aguardando_estorno' or (v_status = 'acordo_descumprido' and r.quitado_em is null))
       and new.status_pagamento in ('reembolsado', 'reembolsado_parcial') then
      v_base := coalesce(
        (select p.reembolsado_antes_centavos from public.reclamacao_pagamento p
          where p.idreclamacao = r.idreclamacao and p.tipo = 'estorno_acordo'),
        r.estorno_reembolsado_antes_centavos);
      if new.status_pagamento = 'reembolsado'
         or (v_base is not null
             and coalesce(new.valor_reembolsado_centavos, 0) >= v_base + r.valor_acordado_centavos) then
        perform public.registrar_resultado_estorno_server('reclamacao', r.idreclamacao, true, false, null);
        continue;
      end if;
    end if;

    if v_status is distinct from r.status then
      v_retomadas := v_retomadas + 1;
    end if;
  end loop;

  if v_pausadas > 0 then
    perform privado.notificar_partes(new.idsolicitacao, 'reclamacao_pausada',
      'Reclamação pausada: "' || v_item || '"',
      'Foi aberta uma disputa no Mercado Pago sobre o pagamento deste aluguel. A reclamação fica pausada, com os prazos congelados, até a disputa terminar.');
  end if;
  if v_retomadas > 0 then
    perform privado.notificar_partes(new.idsolicitacao, 'reclamacao_retomada',
      'Reclamação retomada: "' || v_item || '"',
      case when v_reembolso
           then 'O Mercado Pago devolveu o pagamento do aluguel ao locatário. A reclamação aberta pelo locador continua de onde parou, com 72 horas novas para responder ou pagar.'
           else 'A disputa no Mercado Pago terminou sem reembolso. A reclamação continua de onde parou, com 72 horas novas para responder ou pagar.' end);
  end if;

  return null;
end;
$$;
revoke all on function privado.fn_transacao_pausa_reclamacao() from public, anon, authenticated, service_role;

drop trigger if exists trg_transacao_pausa_reclamacao on public.transacao_aluguel;
create trigger trg_transacao_pausa_reclamacao
  after update of status_pagamento, valor_reembolsado_centavos on public.transacao_aluguel
  for each row execute function privado.fn_transacao_pausa_reclamacao();

-- Pagamento do aluguel reembolsado (webhook ou reconciliação): o estorno da
-- desistência desse pagamento que estava pendente, falhou, com o recebimento
-- negado ou descumprido está feito, mesmo que o reembolso tenha saído fora do
-- acordos-executar (pelo mp-estornar-pagamento ou pelo locador direto no
-- Mercado Pago). Mesmo efeito do estorno feito pelo app
-- (registrar_resultado_estorno_server): quitação, restrição reavaliada e
-- alertas resolvidos.
create or replace function privado.fn_transacao_quita_desistencia()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  e record;
begin
  if new.idsolicitacao is null
     or new.mp_payment_id_aprovado is null
     or new.status_pagamento is not distinct from old.status_pagamento
     or new.status_pagamento <> 'reembolsado' then
    return null;
  end if;

  for e in
    select x.id
    from public.estorno_automatico x
    where x.idsolicitacao = new.idsolicitacao
      and x.mp_payment_id = new.mp_payment_id_aprovado
      and x.origem = 'desistencia'
      and (x.status in ('pendente', 'falhou', 'recebimento_negado')
           or (x.status = 'descumprido' and x.quitado_em is null))
    order by x.id
  loop
    perform public.registrar_resultado_estorno_server('estorno_automatico', e.id, true, false, null);
  end loop;
  return null;
end;
$$;
revoke all on function privado.fn_transacao_quita_desistencia() from public, anon, authenticated, service_role;

drop trigger if exists trg_transacao_quita_desistencia on public.transacao_aluguel;
create trigger trg_transacao_quita_desistencia
  after update of status_pagamento on public.transacao_aluguel
  for each row execute function privado.fn_transacao_quita_desistencia();

-- -----------------------------------------------------------------------------
-- 5. Webhook da indenização ('ind-<idreclamacao>')
-- -----------------------------------------------------------------------------
-- Recebe também o meio pago (payment_method_id, payment_type_id) e a tarifa
-- real do Mercado Pago (fee_details), gravados no registro do pagamento
-- (reclamacao_pagamento). O checkout de Pix aceita o saldo da conta Mercado
-- Pago, cuja tarifa pode ser outra: o locador recebe o valor pago menos a
-- tarifa real. Aprovado:
--   * líquido (valor pago - tarifa real) abaixo do valor acordado -> alerta
--     indenizacao_liquido_menor (info), como o pix_pago_com_saldo do aluguel;
--   * pagamento por fora informado e ainda sem resposta de quem recebe -> o
--     acordo fecha do mesmo jeito (o app recebeu o pagamento), com o alerta
--     indenizacao_possivel_pagamento_em_dobro e o aviso
--     acordo_possivel_pagamento_em_dobro às duas partes.
-- Os três parâmetros novos têm valor padrão: chamada com os 6 de antes
-- continua valendo (sem meio nem tarifa, sem o alerta do líquido).
-- (Versão anterior deste arquivo, com 6 parâmetros: removida.)
drop function if exists public.mp_processar_indenizacao_server(text, text, text, bigint, text, boolean);
create or replace function public.mp_processar_indenizacao_server(
  p_external_reference         text,
  p_mp_payment_id              text,
  p_mp_status                  text,
  p_amount_centavos            bigint,
  p_currency_id                text,
  p_live_mode                  boolean,
  p_metodo_pagamento           text default null,
  p_tipo_pagamento             text default null,
  p_taxa_gateway_real_centavos bigint default null
)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_pid    text := nullif(btrim(coalesce(p_mp_payment_id, '')), '');
  v_status text := lower(btrim(coalesce(p_mp_status, '')));
  v_metodo text := nullif(left(btrim(coalesce(p_metodo_pagamento, '')), 40), '');
  v_tipo   text := nullif(left(btrim(coalesce(p_tipo_pagamento, '')), 40), '');
  v_taxa   bigint := case when p_taxa_gateway_real_centavos >= 0 then p_taxa_gateway_real_centavos end;
  v_evento bigint;
  v_idrec  bigint;
  v_idsol  integer;
  v_sol    record;
  v_rec    record;
  v_pg_id    bigint;
  v_pg_valor bigint;
  v_item   text;
  v_result jsonb;
begin
  if coalesce(p_external_reference, '') !~ '^ind-[0-9]{1,18}$' or v_pid is null or v_status = '' then
    return jsonb_build_object('ok', false, 'motivo', 'dados_invalidos');
  end if;

  -- Idempotência: um processamento por pagamento + status.
  insert into public.webhook_eventos (provider, event_key, mp_payment_id, mp_status, refunded_centavos)
  values ('mercadopago', 'ind:' || v_pid || ':' || v_status, v_pid, v_status, 0)
  on conflict (provider, event_key) do nothing
  returning id into v_evento;
  if v_evento is null then
    return jsonb_build_object('ok', true, 'idempotent_noop', true);
  end if;

  v_idrec := substr(p_external_reference, 5)::bigint;
  select r.idsolicitacao into v_idsol from public.reclamacao r where r.idreclamacao = v_idrec;
  if v_idsol is null then
    insert into public.mp_alertas (tipo, severidade, mp_payment_id, detalhes)
    values ('divergencia_valor', 'warning', v_pid,
            jsonb_build_object('motivo', 'reclamação da indenização não encontrada',
                               'external_reference', p_external_reference, 'status_mp', v_status));
    return jsonb_build_object('ok', false, 'motivo', 'reclamacao_nao_encontrada');
  end if;

  select s.idsolicitacao, s.idlocador, s.idlocatario into v_sol
  from public.solicitacao_aluguel s where s.idsolicitacao = v_idsol for update;
  select r.* into v_rec from public.reclamacao r where r.idreclamacao = v_idrec for update;

  -- Checkout deste pagamento; senão, o mais recente ainda sem pagamento com o
  -- mesmo valor (o total cobrado: acordo + tarifa do meio); senão, um checkout
  -- já pago com o mesmo valor e pago de novo (o pagamento ganha linha própria).
  if v_rec.aberta_por = 'locador' and upper(coalesce(p_currency_id, '')) = 'BRL' then
    select p.id, p.valor_centavos into v_pg_id, v_pg_valor
    from public.reclamacao_pagamento p
    where p.idreclamacao = v_idrec and p.tipo = 'indenizacao' and p.mp_payment_id = v_pid
    for update;
    if not found then
      select p.id, p.valor_centavos into v_pg_id, v_pg_valor
      from public.reclamacao_pagamento p
      where p.idreclamacao = v_idrec
        and p.tipo = 'indenizacao'
        and p.mp_payment_id is null
        and p.valor_centavos = p_amount_centavos
      order by p.criado_em desc, p.id desc
      limit 1
      for update;
    end if;
    if not found then
      insert into public.reclamacao_pagamento (idreclamacao, tipo, mp_preference_id, mp_payment_id,
                                               valor_centavos, status)
      select v_idrec, 'indenizacao', p.mp_preference_id, v_pid, p.valor_centavos, 'pendente'
      from public.reclamacao_pagamento p
      where p.idreclamacao = v_idrec
        and p.tipo = 'indenizacao'
        and p.valor_centavos = p_amount_centavos
      order by p.criado_em desc, p.id desc
      limit 1
      returning id, valor_centavos into v_pg_id, v_pg_valor;
    end if;
  end if;

  if v_rec.aberta_por <> 'locador'
     or upper(coalesce(p_currency_id, '')) <> 'BRL'
     or v_pg_id is null
     or v_pg_valor is distinct from p_amount_centavos then
    insert into public.mp_alertas (tipo, severidade, idsolicitacao, mp_payment_id, detalhes)
    values ('divergencia_valor',
            case when v_status = 'approved' then 'critical' else 'warning' end,
            v_idsol, v_pid,
            jsonb_build_object(
              'origem', 'indenizacao',
              'idreclamacao', v_idrec,
              'esperado_centavos', (select coalesce(jsonb_agg(distinct p.valor_centavos), '[]'::jsonb)
                                    from public.reclamacao_pagamento p
                                    where p.idreclamacao = v_idrec and p.tipo = 'indenizacao'),
              'recebido_centavos', p_amount_centavos,
              'moeda', p_currency_id,
              'status_mp', v_status));
    return jsonb_build_object('ok', true, 'bloqueado', true, 'divergente', true, 'idreclamacao', v_idrec);
  end if;

  -- Meio e tarifa: o que o Mercado Pago informou neste evento; sem a
  -- informação (evento sem fee_details, por exemplo), fica o que já havia.
  update public.reclamacao_pagamento
     set mp_payment_id = v_pid,
         status = left(v_status, 40),
         metodo_pagamento = coalesce(v_metodo, metodo_pagamento),
         tipo_pagamento = coalesce(v_tipo, tipo_pagamento),
         taxa_gateway_real_centavos = coalesce(v_taxa, taxa_gateway_real_centavos),
         atualizado_em = now()
   where id = v_pg_id;

  if v_status = 'approved' then
    v_item := privado.nome_item_aluguel(v_idsol);
    if v_rec.status = 'aguardando_pagamento'
       or (v_rec.status = 'pausada_mp' and v_rec.status_antes_pausa = 'aguardando_pagamento') then
      perform privado.reclamacao_encerrar(v_idrec, 'acordo_cumprido');
      v_result := jsonb_build_object('ok', true, 'idreclamacao', v_idrec, 'status_reclamacao', 'acordo_cumprido');
    elsif v_rec.status = 'acordo_descumprido' and v_rec.quitado_em is null then
      update public.reclamacao
         set quitado_em = now(),
             quitacao_pedida_em = null
       where idreclamacao = v_idrec;
      perform privado.atualizar_restricao(v_sol.idlocatario);
      perform privado.notificar_partes(v_idsol, 'acordo_cumprido',
        'Acordo quitado: "' || v_item || '"',
        'A indenização de ' || public.formatar_brl_centavos(v_rec.valor_acordado_centavos)
        || ' foi paga pelo app e o acordo foi quitado.',
        v_rec.valor_acordado_centavos);
      v_result := jsonb_build_object('ok', true, 'idreclamacao', v_idrec, 'quitado', true);
    else
      -- Nada devido nesta reclamação: pagamento a mais, estornado pelo app
      -- (acordos_para_executar_server cria o estorno automático).
      insert into public.mp_alertas (tipo, severidade, idsolicitacao, mp_payment_id, detalhes)
      values ('pagamento_duplicado', 'critical', v_idsol, v_pid,
              jsonb_build_object('origem', 'indenizacao', 'idreclamacao', v_idrec,
                                 'status_reclamacao', v_rec.status, 'valor_centavos', p_amount_centavos));
      return jsonb_build_object('ok', true, 'idreclamacao', v_idrec, 'duplicado', true);
    end if;

    -- O locador recebe o valor pago menos a tarifa real do Mercado Pago. Pago
    -- com um meio de tarifa maior que a cobrada (o saldo da conta Mercado Pago
    -- no checkout de Pix, por exemplo), ele recebe menos que o acordado: o
    -- administrador é avisado. O acordo continua cumprido.
    if v_taxa is not null and p_amount_centavos - v_taxa < v_rec.valor_acordado_centavos then
      insert into public.mp_alertas (tipo, severidade, idsolicitacao, mp_payment_id, detalhes)
      values ('indenizacao_liquido_menor', 'info', v_idsol, v_pid,
              jsonb_build_object('idreclamacao', v_idrec,
                                 'valor_acordado_centavos', v_rec.valor_acordado_centavos,
                                 'valor_pago_centavos', p_amount_centavos,
                                 'taxa_gateway_real_centavos', v_taxa,
                                 'liquido_centavos', p_amount_centavos - v_taxa,
                                 'diferenca_centavos', v_rec.valor_acordado_centavos - (p_amount_centavos - v_taxa),
                                 'metodo_pagamento', v_metodo,
                                 'tipo_pagamento', v_tipo));
    end if;

    -- Pagamento por fora informado e ainda sem resposta do locador: o acordo
    -- também foi pago pelo app e pode ter sido pago duas vezes. O
    -- administrador e as duas partes ficam sabendo; a devolução, se houver, é
    -- combinada entre as partes (o app não move esse dinheiro).
    if v_rec.por_fora_oferecido_em is not null
       and v_rec.recebido_confirmado_em is null and v_rec.recebimento_negado_em is null then
      insert into public.mp_alertas (tipo, severidade, idsolicitacao, mp_payment_id, detalhes)
      values ('indenizacao_possivel_pagamento_em_dobro', 'warning', v_idsol, v_pid,
              jsonb_build_object('idreclamacao', v_idrec,
                                 'valor_acordado_centavos', v_rec.valor_acordado_centavos,
                                 'valor_pago_centavos', p_amount_centavos,
                                 'por_fora_oferecido_em', v_rec.por_fora_oferecido_em,
                                 'acao', 'Indenização paga pelo app com um pagamento por fora informado e sem resposta: pode ter havido pagamento em dobro. As partes foram avisadas.'));
      perform privado.avisar_possivel_pagamento_em_dobro(v_idsol, v_rec.valor_acordado_centavos);
    end if;
    return v_result;
  end if;

  if v_status in ('in_mediation', 'charged_back', 'refunded')
     and not exists (select 1 from public.estorno_automatico e where e.mp_payment_id = v_pid) then
    insert into public.mp_alertas (tipo, severidade, idsolicitacao, mp_payment_id, detalhes)
    values (case when v_status = 'refunded' then 'indenizacao_estornada' else 'indenizacao_contestada' end,
            'critical', v_idsol, v_pid,
            jsonb_build_object('idreclamacao', v_idrec, 'status_reclamacao', v_rec.status,
                               'status_mp', v_status, 'valor_centavos', p_amount_centavos));
  end if;

  return jsonb_build_object('ok', true, 'idreclamacao', v_idrec, 'status_mp', v_status);
end;
$$;

revoke all on function public.mp_processar_indenizacao_server(text, text, text, bigint, text, boolean, text, text, bigint)
  from public, anon, authenticated;
grant execute on function public.mp_processar_indenizacao_server(text, text, text, bigint, text, boolean, text, text, bigint)
  to service_role;

-- -----------------------------------------------------------------------------
-- 6. Webhook do pagamento do aluguel (parte de 20261220_z_pix_pago_com_saldo)
-- -----------------------------------------------------------------------------
create or replace function public.mp_processar_pagamento_server(
  p_external_reference           text,
  p_mp_payment_id                text,
  p_mp_status                    text,
  p_status_detail                text,
  p_amount_centavos              bigint,
  p_refunded_centavos            bigint,
  p_currency_id                  text,
  p_metodo_pagamento             text,
  p_tipo_pagamento               text,
  p_live_mode                    boolean,
  p_pago_em                      timestamptz default null,
  p_cartao_ultimos4              text default null,
  p_taxa_gateway_real_centavos   bigint default null,
  p_taxa_alugapp_real_centavos   bigint default null,
  p_total_pago_com_juros_centavos bigint default null
)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_event_key         text;
  v_inserted_event_id bigint;
  v_sol               record;
  v_trans             record;
  v_esperado_cents    bigint;
  v_valor_de_preferencia boolean := false;
  v_metodo_pago       text;
  v_metodo_ref        text;
  v_pref_metodo       text;
  v_pref_locador      bigint;
  v_pref_taxa_app     bigint;
  v_pref_taxa_gw      bigint;
  v_taxa_esperada     bigint;
  v_divergente        boolean := false;
  v_metodo_incompativel boolean := false;
  v_duplicado         boolean := false;
  v_outro_pagamento   boolean := false;
  v_reprocesso        boolean := false;
  v_rep_sol           integer;
  v_rep_status        text;
  v_rep_aprovado      text;
  v_novo_status_trans text;
  v_novo_status_sol   text;
  v_ultimos4          text;
  v_tipo_norm         text := lower(coalesce(p_tipo_pagamento, ''));
  v_metodo_norm       text := lower(coalesce(p_metodo_pagamento, ''));
begin
  v_ultimos4 := case when p_cartao_ultimos4 ~ '^[0-9]{4}$' then p_cartao_ultimos4 else null end;

  -- Idempotência dentro da mesma transação (payment_id + status + refunded_centavos)
  v_event_key := coalesce(p_mp_payment_id, '') || ':' || coalesce(p_mp_status, '') || ':' || coalesce(p_refunded_centavos, 0)::text;

  insert into public.webhook_eventos (
    provider, event_key, mp_payment_id, mp_status, refunded_centavos
  ) values (
    'mercadopago', v_event_key, p_mp_payment_id, p_mp_status, coalesce(p_refunded_centavos, 0)
  )
  on conflict (provider, event_key) do nothing
  returning id into v_inserted_event_id;

  if v_inserted_event_id is null then
    -- (20261225) Chave já gravada: repetição do mesmo evento (nada a fazer) ou
    -- mudança real que volta a um estado já visto. Com o pedido e a transação
    -- travados (mesma ordem do processamento abaixo), só é mudança real no
    -- pagamento aprovado do aluguel: approved com a transação em_disputa (a
    -- mediação terminou sem reembolso), in_mediation com a transação paga (nova
    -- disputa) ou charged_back com a transação paga ou em disputa. A mudança
    -- ganha uma chave própria; repetição verdadeira continua sem efeito.
    if coalesce(p_mp_status, '') not in ('approved', 'in_mediation', 'charged_back') then
      return jsonb_build_object('ok', true, 'idempotent_noop', true, 'event_key', v_event_key);
    end if;

    select s.idsolicitacao into v_rep_sol
    from public.solicitacao_aluguel s
    where s.codigo_referencia::text = p_external_reference
    for update;
    if v_rep_sol is not null then
      select t.status_pagamento, t.mp_payment_id_aprovado into v_rep_status, v_rep_aprovado
      from public.transacao_aluguel t
      where t.idsolicitacao = v_rep_sol
      for update;
    end if;

    if v_rep_aprovado is null
       or v_rep_aprovado is distinct from p_mp_payment_id
       or not ((p_mp_status = 'approved' and v_rep_status = 'em_disputa')
               or (p_mp_status = 'in_mediation' and v_rep_status in ('pago', 'reembolsado_parcial'))
               or (p_mp_status = 'charged_back' and v_rep_status in ('pago', 'reembolsado_parcial', 'em_disputa'))) then
      return jsonb_build_object('ok', true, 'idempotent_noop', true, 'event_key', v_event_key);
    end if;

    v_event_key := v_event_key || ':' || v_rep_status || ':'
                   || to_char(clock_timestamp() at time zone 'UTC', 'YYYYMMDDHH24MISSUS');
    insert into public.webhook_eventos (
      provider, event_key, mp_payment_id, mp_status, refunded_centavos
    ) values (
      'mercadopago', v_event_key, p_mp_payment_id, p_mp_status, coalesce(p_refunded_centavos, 0)
    )
    on conflict (provider, event_key) do nothing
    returning id into v_inserted_event_id;
    if v_inserted_event_id is null then
      return jsonb_build_object('ok', true, 'idempotent_noop', true, 'event_key', v_event_key);
    end if;
    v_reprocesso := true;
  end if;

  select s.*
    into v_sol
  from public.solicitacao_aluguel s
  where s.codigo_referencia::text = p_external_reference
  for update;

  if v_sol.idsolicitacao is null then
    insert into public.mp_alertas (tipo, severidade, mp_payment_id, detalhes)
    values (
      'divergencia_valor',
      'warning',
      p_mp_payment_id,
      jsonb_build_object('motivo', 'external_reference não encontrado', 'external_reference', p_external_reference, 'status_mp', p_mp_status)
    );
    return jsonb_build_object('ok', false, 'motivo', 'solicitacao_nao_encontrada');
  end if;

  v_esperado_cents := round(coalesce(v_sol.valor_total_previsto, 0) * 100)::bigint;

  -- Reserva para pagamento sem transação criada pelo servidor. Só acontece com
  -- Orders legadas (antes do split V1): sem marketplace_fee, sem taxa do AlugApp
  -- e sem meio escolhido, então aqui não dá para saber a alíquota e o valor do
  -- locador fica igual ao valor do pedido. Todo checkout da regra atual nasce em
  -- mp-criar-pagamento, que já grava a transação com o líquido do locador.
  insert into public.transacao_aluguel (
    idsolicitacao, iditem, idlocador, idlocatario,
    external_reference, valor_esperado_centavos, valor_locador_centavos, moeda, status_pagamento,
    data_inicio_real, data_fim_real, valor_final
  ) values (
    v_sol.idsolicitacao, v_sol.iditem, v_sol.idlocador, v_sol.idlocatario,
    p_external_reference, v_esperado_cents, v_esperado_cents, 'BRL', 'pendente',
    v_sol.data_inicio_prevista, v_sol.data_fim_prevista, v_sol.valor_total_previsto
  )
  on conflict (idsolicitacao) where idsolicitacao is not null do nothing;

  select * into v_trans
  from public.transacao_aluguel
  where idsolicitacao = v_sol.idsolicitacao
  for update;

  -- (20261225) Evento de um pagamento que não é o aprovado do aluguel
  -- (duplicado, por exemplo): registrado em pagamento, nunca muda a transação
  -- nem o pedido.
  v_outro_pagamento := v_trans.mp_payment_id_aprovado is not null
                       and v_trans.mp_payment_id_aprovado is distinct from p_mp_payment_id;

  -- Meio efetivamente pago, no mesmo formato de metodo_escolhido.
  v_metodo_pago := case
    when v_tipo_norm = 'bank_transfer' or v_metodo_norm = 'pix' then 'pix'
    when v_tipo_norm = 'credit_card' then 'cartao_credito'
    when v_tipo_norm = 'account_money' then 'saldo_mp'
    else null
  end;
  v_metodo_ref := v_trans.metodo_escolhido;

  -- Valor diferente do esperado atual: aceita se for o valor de um checkout que o
  -- próprio servidor criou para este pedido, no meio que foi pago. Cobre o Pix ou
  -- checkout gerado antes da troca de regra (taxa do AlugApp paga pelo locador,
  -- 20261220) e pago depois de o locatário abrir um checkout novo, mesmo de outro
  -- meio. Sem o meio pago informado, só vale checkout do meio escolhido atual.
  if p_amount_centavos <> v_trans.valor_esperado_centavos then
    select pg.metodo_escolhido, pg.valor_locador_centavos, pg.taxa_alugapp_centavos, pg.taxa_gateway_estimada_centavos
      into v_pref_metodo, v_pref_locador, v_pref_taxa_app, v_pref_taxa_gw
    from public.pagamento pg
    where pg.idsolicitacao = v_sol.idsolicitacao
      and pg.mp_preference_id is not null
      and pg.mp_payment_id is null
      and pg.valor_centavos = p_amount_centavos
      and (
        (v_metodo_pago is not null
          and (pg.metodo_escolhido = v_metodo_pago
               or (v_metodo_pago = 'saldo_mp' and pg.metodo_escolhido in ('account_money', 'pix'))))
        or (v_metodo_pago is null and pg.metodo_escolhido is not distinct from v_trans.metodo_escolhido)
      )
    order by coalesce(pg.metodo_escolhido = v_metodo_pago, false) desc, pg.atualizado_em desc
    limit 1;
    v_valor_de_preferencia := found;
    if v_valor_de_preferencia then
      v_metodo_ref := v_pref_metodo;
    end if;
  end if;

  -- Valida valor em centavos inteiros e moeda BRL. (20261225) Pagamento que
  -- não é o aprovado do aluguel não é conferido com o valor do aluguel: o
  -- duplicado já tem o alerta pagamento_duplicado.
  if not v_outro_pagamento
     and (upper(coalesce(p_currency_id, '')) <> 'BRL'
          or (p_amount_centavos <> v_trans.valor_esperado_centavos and not v_valor_de_preferencia)) then
    v_divergente := true;
    insert into public.mp_alertas (tipo, severidade, idsolicitacao, mp_payment_id, detalhes)
    values (
      'divergencia_valor',
      'critical',
      v_sol.idsolicitacao,
      p_mp_payment_id,
      jsonb_build_object(
        'esperado_centavos', v_trans.valor_esperado_centavos,
        'recebido_centavos', p_amount_centavos,
        'moeda', p_currency_id,
        'status_mp', p_mp_status
      )
    );
  end if;

  -- Valida coerência do meio efetivamente pago com o checkout que bate com o valor
  -- (o atual ou um anterior do mesmo pedido): impede pagar cartão com taxa de Pix.
  if p_mp_status = 'approved'
     and v_metodo_ref is not null
     and (v_tipo_norm <> '' or v_metodo_norm <> '') then
    if v_metodo_ref = 'pix'
       and not (v_tipo_norm in ('bank_transfer', 'account_money')
                or v_metodo_norm in ('pix', 'account_money')) then
      v_metodo_incompativel := true;
    elsif v_metodo_ref = 'cartao_credito'
       and v_tipo_norm <> 'credit_card' then
      v_metodo_incompativel := true;
    elsif v_metodo_ref in ('saldo_mp', 'account_money')
       and v_tipo_norm <> 'account_money' then
      v_metodo_incompativel := true;
    end if;

    if v_metodo_incompativel then
      v_divergente := true;
      insert into public.mp_alertas (tipo, severidade, idsolicitacao, mp_payment_id, detalhes)
      values (
        'divergencia_metodo',
        'critical',
        v_sol.idsolicitacao,
        p_mp_payment_id,
        jsonb_build_object(
          'metodo_esperado', v_metodo_ref,
          'tipo_mp_recebido', p_tipo_pagamento,
          'metodo_mp_recebido', p_metodo_pagamento,
          'valor_centavos', p_amount_centavos
        )
      );
    end if;

    -- Checkout de Pix pago com saldo da conta Mercado Pago: aceito (o Checkout
    -- Pro do Pix mostra o saldo para quem está logado). Só avisa o admin, porque
    -- a tarifa do Mercado Pago para saldo pode ser diferente da do Pix.
    if v_metodo_ref = 'pix'
       and (v_tipo_norm = 'account_money' or v_metodo_norm = 'account_money')
       and not v_reprocesso then
      insert into public.mp_alertas (tipo, severidade, idsolicitacao, mp_payment_id, detalhes)
      values (
        'pix_pago_com_saldo',
        'info',
        v_sol.idsolicitacao,
        p_mp_payment_id,
        jsonb_build_object(
          'valor_centavos', p_amount_centavos,
          'taxa_gateway_estimada_centavos', case when v_valor_de_preferencia then v_pref_taxa_gw
                                                 else v_trans.taxa_gateway_estimada_centavos end,
          'taxa_gateway_real_centavos', p_taxa_gateway_real_centavos
        )
      );
    end if;
  end if;

  -- Verifica duplicidade se o pedido já foi pago por outro mp_payment_id
  -- (20261225: em qualquer status da transação; pedido cancelado/rejeitado ou
  -- transação cancelada ficam com o alerta pagamento_apos_cancelamento).
  if p_mp_status = 'approved'
     and v_outro_pagamento
     and v_trans.status_pagamento <> 'cancelado'
     and v_sol.status not in ('cancelado', 'rejeitado') then
    v_duplicado := true;
    insert into public.mp_alertas (tipo, severidade, idsolicitacao, mp_payment_id, detalhes)
    values (
      'pagamento_duplicado',
      'critical',
      v_sol.idsolicitacao,
      p_mp_payment_id,
      jsonb_build_object(
        'payment_id_aprovado_anterior', v_trans.mp_payment_id_aprovado,
        'payment_id_duplicado', p_mp_payment_id,
        'valor_centavos', p_amount_centavos
      )
    );
  end if;

  -- Taxa do AlugApp registrada pelo Mercado Pago (application_fee) menor que a
  -- esperada: avisa o admin. Não muda status nem bloqueia o pagamento.
  v_taxa_esperada := case
    when v_valor_de_preferencia then v_pref_taxa_app
    else v_trans.taxa_alugapp_centavos
  end;
  if p_mp_status = 'approved'
     and not v_reprocesso
     and coalesce(p_refunded_centavos, 0) = 0
     and p_taxa_alugapp_real_centavos is not null
     and coalesce(v_taxa_esperada, 0) > 0
     and p_taxa_alugapp_real_centavos < v_taxa_esperada then
    insert into public.mp_alertas (tipo, severidade, idsolicitacao, mp_payment_id, detalhes)
    values (
      'divergencia_taxa_alugapp',
      'critical',
      v_sol.idsolicitacao,
      p_mp_payment_id,
      jsonb_build_object(
        'taxa_esperada_centavos', v_taxa_esperada,
        'taxa_recebida_centavos', p_taxa_alugapp_real_centavos,
        'valor_centavos', p_amount_centavos,
        'metodo', v_metodo_ref
      )
    );
  end if;

  insert into public.pagamento (
    idtransacao, idsolicitacao, idlocatario, mp_payment_id,
    gateway, metodo_escolhido,
    valor_locador_centavos, taxa_alugapp_centavos, taxa_gateway_estimada_centavos,
    taxa_gateway_real_centavos, total_pago_com_juros_centavos,
    status_mp, status_detail, valor_centavos, valor_reembolsado_centavos,
    moeda, metodo_pagamento, tipo_pagamento, cartao_ultimos4, live_mode,
    duplicidade_detectada, divergencia_detectada, pago_em, atualizado_em
  ) values (
    v_trans.idtransacao, v_sol.idsolicitacao, v_sol.idlocatario, p_mp_payment_id,
    coalesce(v_trans.gateway, 'mercadopago'), v_metodo_ref,
    case when v_valor_de_preferencia then coalesce(v_pref_locador, 0) else coalesce(v_trans.valor_locador_centavos, 0) end,
    case when v_valor_de_preferencia then coalesce(v_pref_taxa_app, 0) else coalesce(v_trans.taxa_alugapp_centavos, 0) end,
    case when v_valor_de_preferencia then coalesce(v_pref_taxa_gw, 0) else coalesce(v_trans.taxa_gateway_estimada_centavos, 0) end,
    p_taxa_gateway_real_centavos, p_total_pago_com_juros_centavos,
    p_mp_status, p_status_detail, p_amount_centavos, coalesce(p_refunded_centavos, 0),
    upper(coalesce(p_currency_id, 'BRL')), p_metodo_pagamento, p_tipo_pagamento, v_ultimos4, p_live_mode,
    v_duplicado, v_divergente, p_pago_em, now()
  )
  on conflict (mp_payment_id) where mp_payment_id is not null do update
  set status_mp = excluded.status_mp,
      status_detail = excluded.status_detail,
      valor_reembolsado_centavos = excluded.valor_reembolsado_centavos,
      taxa_gateway_real_centavos = coalesce(excluded.taxa_gateway_real_centavos, public.pagamento.taxa_gateway_real_centavos),
      total_pago_com_juros_centavos = coalesce(excluded.total_pago_com_juros_centavos, public.pagamento.total_pago_com_juros_centavos),
      metodo_pagamento = coalesce(excluded.metodo_pagamento, public.pagamento.metodo_pagamento),
      tipo_pagamento = coalesce(excluded.tipo_pagamento, public.pagamento.tipo_pagamento),
      cartao_ultimos4 = coalesce(excluded.cartao_ultimos4, public.pagamento.cartao_ultimos4),
      duplicidade_detectada = public.pagamento.duplicidade_detectada or excluded.duplicidade_detectada,
      divergencia_detectada = public.pagamento.divergencia_detectada or excluded.divergencia_detectada,
      pago_em = coalesce(public.pagamento.pago_em, excluded.pago_em),
      atualizado_em = now();

  if v_divergente or v_duplicado then
    return jsonb_build_object(
      'ok', true,
      'bloqueado', true,
      'divergente', v_divergente,
      'metodo_incompativel', v_metodo_incompativel,
      'duplicado', v_duplicado,
      'idsolicitacao', v_sol.idsolicitacao
    );
  end if;

  -- (20261225) Pagamento que não é o aprovado do aluguel: a transação e o
  -- pedido não mudam. Disputa nele vira alerta.
  if v_outro_pagamento then
    if p_mp_status in ('in_mediation', 'charged_back') then
      insert into public.mp_alertas (tipo, severidade, idsolicitacao, mp_payment_id, detalhes)
      values (
        p_mp_status,
        'critical',
        v_sol.idsolicitacao,
        p_mp_payment_id,
        jsonb_build_object(
          'status_detail', p_status_detail,
          'valor_centavos', p_amount_centavos,
          'payment_id_aprovado_do_aluguel', v_trans.mp_payment_id_aprovado
        )
      );
    end if;
    return jsonb_build_object(
      'ok', true,
      'ignorado', true,
      'motivo', 'outro_pagamento',
      'idsolicitacao', v_sol.idsolicitacao,
      'status_solicitacao', v_sol.status,
      'status_pagamento', v_trans.status_pagamento
    );
  end if;

  v_novo_status_trans := v_trans.status_pagamento;
  v_novo_status_sol   := v_sol.status;

  if p_mp_status in ('pending', 'in_process', 'authorized') then
    null;

  elsif p_mp_status = 'approved' then
    if coalesce(p_refunded_centavos, 0) > 0 and coalesce(p_refunded_centavos, 0) < p_amount_centavos then
      v_novo_status_trans := 'reembolsado_parcial';
      -- (20261225) Estorno do acordo de uma reclamação: esperado, sem alerta.
      -- No reprocessamento (fim da mediação), o reembolso já foi avisado.
      if not v_reprocesso and not exists (
        select 1
        from public.reclamacao_pagamento rp
        where rp.tipo = 'estorno_acordo'
          and rp.mp_payment_id = p_mp_payment_id
          and coalesce(rp.reembolsado_antes_centavos, 0) + rp.valor_centavos = p_refunded_centavos
      ) then
        insert into public.mp_alertas (tipo, severidade, idsolicitacao, mp_payment_id, detalhes)
        values (
          'reembolso_parcial',
          'warning',
          v_sol.idsolicitacao,
          p_mp_payment_id,
          jsonb_build_object('valor_centavos', p_amount_centavos, 'refunded_centavos', p_refunded_centavos)
        );
      end if;
    elsif v_trans.status_pagamento in ('pendente', 'em_disputa') then
      -- (20261225) em_disputa: a mediação terminou sem reembolso.
      v_novo_status_trans := 'pago';
      if v_sol.status = 'aguardando_pagamento' then
        v_novo_status_sol := 'aprovado';
      end if;
    end if;

  elsif p_mp_status in ('rejected', 'cancelled') then
    null;

  elsif p_mp_status = 'in_mediation' then
    if v_trans.status_pagamento in ('pago', 'reembolsado_parcial', 'pendente') then
      v_novo_status_trans := 'em_disputa';
    end if;
    insert into public.mp_alertas (tipo, severidade, idsolicitacao, mp_payment_id, detalhes)
    values (
      'in_mediation',
      'critical',
      v_sol.idsolicitacao,
      p_mp_payment_id,
      jsonb_build_object('status_detail', p_status_detail)
    );

  elsif p_mp_status = 'refunded' then
    if v_trans.status_pagamento in ('pago', 'reembolsado_parcial', 'em_disputa', 'pendente') then
      v_novo_status_trans := 'reembolsado';
      -- (20261225) em_reclamacao nunca vira cancelado: a reclamação decide.
      if v_sol.status in ('aguardando_pagamento', 'aprovado', 'aguardando_entrega') then
        v_novo_status_sol := 'cancelado';
      end if;
    end if;

  elsif p_mp_status = 'charged_back' then
    v_novo_status_trans := 'chargeback';
    insert into public.mp_alertas (tipo, severidade, idsolicitacao, mp_payment_id, detalhes)
    values (
      'charged_back',
      'critical',
      v_sol.idsolicitacao,
      p_mp_payment_id,
      jsonb_build_object('status_detail', p_status_detail, 'valor_centavos', p_amount_centavos)
    );
  end if;

  -- Pago por um checkout anterior: a transação passa a refletir os valores e o
  -- meio dele. Só enquanto ela vale: pendente, ou indo para pago /
  -- reembolsado_parcial. Transação cancelada ou reembolsada não muda de valores.
  if v_valor_de_preferencia
     and p_mp_status = 'approved'
     and v_trans.status_pagamento not in ('cancelado', 'reembolsado')
     and (v_trans.status_pagamento = 'pendente' or v_novo_status_trans in ('pago', 'reembolsado_parcial')) then
    update public.transacao_aluguel
    set valor_esperado_centavos        = p_amount_centavos,
        metodo_escolhido               = coalesce(v_metodo_ref, metodo_escolhido),
        valor_locador_centavos         = coalesce(v_pref_locador, valor_locador_centavos),
        taxa_alugapp_centavos          = coalesce(v_pref_taxa_app, taxa_alugapp_centavos),
        taxa_gateway_estimada_centavos = coalesce(v_pref_taxa_gw, taxa_gateway_estimada_centavos)
    where idtransacao = v_trans.idtransacao;
  end if;

  update public.transacao_aluguel
  set status_pagamento = v_novo_status_trans,
      valor_pago_centavos = case
        when p_mp_status = 'approved' then greatest(valor_pago_centavos, p_amount_centavos)
        else valor_pago_centavos
      end,
      valor_reembolsado_centavos = greatest(valor_reembolsado_centavos, coalesce(p_refunded_centavos, 0)),
      taxa_gateway_real_centavos = coalesce(p_taxa_gateway_real_centavos, taxa_gateway_real_centavos),
      taxa_alugapp_real_centavos = coalesce(p_taxa_alugapp_real_centavos, taxa_alugapp_real_centavos),
      total_pago_com_juros_centavos = coalesce(p_total_pago_com_juros_centavos, total_pago_com_juros_centavos),
      mp_payment_id_aprovado = case
        when p_mp_status = 'approved' and mp_payment_id_aprovado is null then p_mp_payment_id
        else mp_payment_id_aprovado
      end,
      atualizado_em = now()
  where idtransacao = v_trans.idtransacao;

  if v_novo_status_sol is distinct from v_sol.status then
    update public.solicitacao_aluguel
    set status = v_novo_status_sol
    where idsolicitacao = v_sol.idsolicitacao;
  end if;

  return jsonb_build_object(
    'ok', true,
    'idsolicitacao', v_sol.idsolicitacao,
    'status_solicitacao', v_novo_status_sol,
    'status_pagamento', v_novo_status_trans
  );
end;
$$;

revoke all on function public.mp_processar_pagamento_server(
  text, text, text, text, bigint, bigint, text, text, text, boolean, timestamptz, text, bigint, bigint, bigint
) from public, anon, authenticated;
grant execute on function public.mp_processar_pagamento_server(
  text, text, text, text, bigint, bigint, text, text, text, boolean, timestamptz, text, bigint, bigint, bigint
) to service_role;

-- -----------------------------------------------------------------------------
-- 7. Estornos: o que executar e o resultado
-- -----------------------------------------------------------------------------
-- Reserva (processando_ate): cada linha entregue a acordos-executar fica
-- reservada por um tempo (15 min para executar ou conferir; 6 h para o estorno
-- já descumprido, que só é conferido para quitar). Linha reservada não é
-- entregue de novo, e a lista começa pelas nunca entregues e depois pelas
-- entregues há mais tempo: linhas que não se resolvem não travam o limite da
-- lista. A trava (for update skip locked) impede duas execuções ao mesmo
-- tempo de pegarem a mesma linha.
alter table public.reclamacao add column if not exists processando_ate timestamptz;
comment on column public.reclamacao.processando_ate is
  'Reserva de acordos-executar: até quando a reclamação não é listada de novo para executar o estorno ou conferir o prazo vencido (privado.acordos_para_executar, privado.acordos_vencidos).';
comment on column public.estorno_automatico.processando_ate is
  'Reserva de acordos-executar: até quando o estorno não é listado de novo para executar ou conferir (privado.acordos_para_executar, privado.acordos_vencidos).';

-- Estorno com resultado indefinido (registrar_estorno_indefinido_server):
-- desde quando acordos-executar não consegue saber se o estorno saiu. Cada
-- resultado definido limpa; 24 h seguidas geram um alerta estorno_indefinido.
alter table public.reclamacao add column if not exists estorno_indefinido_desde timestamptz;
comment on column public.reclamacao.estorno_indefinido_desde is
  'Desde quando o estorno do acordo está com resultado indefinido em acordos-executar (falha de rede, 408, 409, 429, 5xx, estorno ainda em processamento no Mercado Pago). Limpo a cada resultado definido; 24 h seguidas geram um alerta estorno_indefinido.';
comment on column public.estorno_automatico.indefinido_desde is
  'Desde quando o estorno está com resultado indefinido em acordos-executar (falha de rede, 408, 409, 429, 5xx, estorno ainda em processamento no Mercado Pago). Limpo a cada resultado definido; 24 h seguidas geram um alerta estorno_indefinido.';

-- Pagamento do acordo com webhook do Mercado Pago ainda na fila (pendente ou
-- processando): o prazo vencido não é conferido nem vira descumprimento antes
-- de a fila andar. Estorno automático: o pagamento estornado. Reclamação
-- aberta pelo locatário (estorno do acordo): o pagamento do aluguel. Aberta
-- pelo locador (indenização): um pagamento da indenização já conhecido ou
-- uma notificação de pagamento da conta Mercado Pago do locador cujo id ainda
-- não é conhecido (o id do pagamento novo só aparece depois do webhook; a
-- notificação não traz o external_reference 'ind-<id>'). Notificação de um
-- pagamento já conhecido como outra coisa (pagamento de aluguel, pagamento de
-- outra reclamação, estorno automático) não segura esta indenização.
-- Job em processando há mais de 2 h está abandonado (o worker caiu no meio; a
-- reserva da fila, mp_reservar_fila_webhook, só pega pendente e nada o devolve
-- à fila) e não segura nada: a fila não guarda a hora da reserva, então conta
-- a partir de proxima_tentativa_em, a última hora em que o job ficou
-- disponível (a reserva é sempre depois dela). acordos-executar consulta o
-- Mercado Pago direto antes de marcar descumprimento.
create or replace function privado.webhook_pendente_do_acordo(p_tipo text, p_id bigint)
returns boolean
language sql stable
set search_path = ''
as $$
  select case p_tipo
    when 'estorno_automatico' then exists (
      select 1
      from public.estorno_automatico e
      join public.mp_webhook_queue q on q.mp_data_id = e.mp_payment_id
      where e.id = p_id
        and (q.status = 'pendente'
             or (q.status = 'processando' and q.proxima_tentativa_em > now() - interval '2 hours')))
    when 'reclamacao' then exists (
      select 1
      from public.reclamacao r
      join public.solicitacao_aluguel s on s.idsolicitacao = r.idsolicitacao
      left join public.transacao_aluguel t on t.idsolicitacao = r.idsolicitacao
      join public.mp_webhook_queue q
        on (q.status = 'pendente'
            or (q.status = 'processando' and q.proxima_tentativa_em > now() - interval '2 hours'))
      where r.idreclamacao = p_id
        and (
          (r.aberta_por = 'locatario' and q.mp_data_id = t.mp_payment_id_aprovado)
          or (r.aberta_por = 'locador'
              and (q.mp_data_id in (select rp.mp_payment_id
                                     from public.reclamacao_pagamento rp
                                     where rp.idreclamacao = r.idreclamacao
                                       and rp.mp_payment_id is not null)
                   or (q.mp_type = 'payment'
                       and (q.payload ->> 'user_id') in (select cr.external_account_id
                                                         from privado.contas_recebedor cr
                                                         where cr.idusuario = s.idlocador)
                       and not exists (select 1 from public.pagamento pg
                                       where pg.mp_payment_id = q.mp_data_id)
                       and not exists (select 1 from public.transacao_aluguel tx
                                       where tx.mp_payment_id_aprovado = q.mp_data_id)
                       and not exists (select 1 from public.reclamacao_pagamento rx
                                       where rx.mp_payment_id = q.mp_data_id
                                         and rx.idreclamacao <> r.idreclamacao)
                       and not exists (select 1 from public.estorno_automatico ex
                                       where ex.mp_payment_id = q.mp_data_id)))))
    )
    else false
  end;
$$;
revoke all on function privado.webhook_pendente_do_acordo(text, bigint) from public, anon, authenticated, service_role;

-- Antes de listar, cria os estornos automáticos dos alertas abertos de
-- pagamento após cancelamento e de pagamento duplicado (contrato v3,
-- pagamento ainda aprovado; o duplicado nunca é o pagamento do aluguel; o
-- cancelamento é conferido de novo). Lista: estorno do acordo de reclamação
-- aberta pelo locatário (aguardando_estorno sem por fora liberado, ou com
-- "Tentar de novo"; acordo_descumprido com "Tentar de novo" e sem quitação),
-- com o pagamento do aluguel em pago/reembolsado_parcial; e estornos
-- automáticos pendentes. Nunca com pagamento por fora informado e sem
-- resposta, nem com a reclamação pausada, nem linha reservada. Cada linha
-- listada fica reservada por 15 min. p_somente: só esses aluguéis (testes);
-- nulo = todos.
create or replace function privado.acordos_para_executar(p_limite integer, p_somente integer[])
returns table (
  tipo           text,
  id             bigint,
  idsolicitacao  integer,
  idlocador      bigint,
  mp_payment_id  text,
  valor_centavos bigint,
  tentativas     integer
)
language plpgsql
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_limite integer := least(greatest(coalesce(p_limite, 20), 1), 100);
  v_n      integer := 0;
  v_l      record;
begin
  insert into public.estorno_automatico (idsolicitacao, mp_payment_id, origem, idalerta, valor_centavos)
  select distinct on (a.mp_payment_id)
         a.idsolicitacao, a.mp_payment_id, a.tipo, a.id, v.valor
  from public.mp_alertas a
  join public.solicitacao_aluguel s on s.idsolicitacao = a.idsolicitacao
  join public.contrato_aluguel c on c.idsolicitacao = a.idsolicitacao
  left join public.transacao_aluguel t on t.idsolicitacao = a.idsolicitacao
  cross join lateral (
    select coalesce(
      (select pg.valor_centavos from public.pagamento pg
        where pg.mp_payment_id = a.mp_payment_id and pg.idsolicitacao = a.idsolicitacao
          and pg.status_mp = 'approved'),
      (select rp.valor_centavos from public.reclamacao_pagamento rp
        join public.reclamacao r on r.idreclamacao = rp.idreclamacao
        where rp.mp_payment_id = a.mp_payment_id and rp.tipo = 'indenizacao'
          and rp.status = 'approved' and r.idsolicitacao = a.idsolicitacao)
    ) as valor
  ) v
  where a.tipo in ('pagamento_apos_cancelamento', 'pagamento_duplicado')
    and not a.resolvido
    and a.mp_payment_id ~ '^[0-9]+$'
    and c.versao_numero >= 3
    and not s.eh_moderacao
    and (p_somente is null or a.idsolicitacao = any (p_somente))
    and v.valor > 0
    and (
      (a.tipo = 'pagamento_duplicado'
        and t.mp_payment_id_aprovado is not null
        and t.mp_payment_id_aprovado <> a.mp_payment_id)
      or (a.tipo = 'pagamento_apos_cancelamento'
        and (s.status in ('cancelado', 'rejeitado') or t.status_pagamento = 'cancelado'))
    )
    and not exists (select 1 from public.estorno_automatico e where e.mp_payment_id = a.mp_payment_id)
  order by a.mp_payment_id, a.id
  on conflict (mp_payment_id) do nothing;

  for v_l in
    select x.*
    from (
      select 'reclamacao'::text as l_tipo,
             r.idreclamacao as l_id,
             r.idsolicitacao as l_idsolicitacao,
             s.idlocador as l_idlocador,
             t.mp_payment_id_aprovado as l_mp_payment_id,
             r.valor_acordado_centavos as l_valor,
             r.estorno_tentativas as l_tentativas,
             r.processando_ate as l_reserva,
             coalesce(r.quitacao_pedida_em, r.prazo_pagamento_em, r.aberta_em) as l_ordem
      from public.reclamacao r
      join public.solicitacao_aluguel s on s.idsolicitacao = r.idsolicitacao
      join public.transacao_aluguel t on t.idsolicitacao = r.idsolicitacao
      where r.aberta_por = 'locatario'
        and (
          (r.status = 'aguardando_estorno' and (not r.por_fora_disponivel or r.quitacao_pedida_em is not null))
          or (r.status = 'acordo_descumprido' and r.quitado_em is null and r.quitacao_pedida_em is not null)
        )
        and not (r.por_fora_oferecido_em is not null
                 and r.recebido_confirmado_em is null and r.recebimento_negado_em is null)
        and r.valor_acordado_centavos > 0
        and t.status_pagamento in ('pago', 'reembolsado_parcial')
        and t.mp_payment_id_aprovado is not null
        and not s.eh_moderacao
        and (r.processando_ate is null or r.processando_ate < now())
        and (p_somente is null or r.idsolicitacao = any (p_somente))
      union all
      select 'estorno_automatico'::text,
             e.id,
             e.idsolicitacao,
             s.idlocador,
             e.mp_payment_id,
             e.valor_centavos,
             e.tentativas,
             e.processando_ate,
             e.criado_em
      from public.estorno_automatico e
      join public.solicitacao_aluguel s on s.idsolicitacao = e.idsolicitacao
      where e.status = 'pendente'
        and not (e.por_fora_oferecido_em is not null
                 and e.recebido_confirmado_em is null and e.recebimento_negado_em is null)
        and not s.eh_moderacao
        and (e.processando_ate is null or e.processando_ate < now())
        and (p_somente is null or e.idsolicitacao = any (p_somente))
    ) x
    order by coalesce(x.l_reserva, '-infinity'::timestamptz), x.l_ordem, x.l_tipo, x.l_id
  loop
    exit when v_n >= v_limite;
    -- Trava a linha (outra execução ao mesmo tempo pula) e confere a reserva de novo.
    if v_l.l_tipo = 'reclamacao' then
      perform 1 from public.reclamacao r
       where r.idreclamacao = v_l.l_id and (r.processando_ate is null or r.processando_ate < now())
       for update skip locked;
      if not found then
        continue;
      end if;
      update public.reclamacao set processando_ate = now() + interval '15 minutes' where idreclamacao = v_l.l_id;
    else
      perform 1 from public.estorno_automatico e
       where e.id = v_l.l_id and (e.processando_ate is null or e.processando_ate < now())
       for update skip locked;
      if not found then
        continue;
      end if;
      update public.estorno_automatico set processando_ate = now() + interval '15 minutes' where id = v_l.l_id;
    end if;
    tipo := v_l.l_tipo;
    id := v_l.l_id;
    idsolicitacao := v_l.l_idsolicitacao;
    idlocador := v_l.l_idlocador;
    mp_payment_id := v_l.l_mp_payment_id;
    valor_centavos := v_l.l_valor;
    tentativas := v_l.l_tentativas;
    return next;
    v_n := v_n + 1;
  end loop;
end;
$$;
revoke all on function privado.acordos_para_executar(integer, integer[]) from public, anon, authenticated, service_role;

create or replace function public.acordos_para_executar_server(p_limite integer)
returns table (
  tipo           text,
  id             bigint,
  idsolicitacao  integer,
  idlocador      bigint,
  mp_payment_id  text,
  valor_centavos bigint,
  tentativas     integer
)
language sql security definer
set search_path = ''
as $$
  select * from privado.acordos_para_executar(p_limite, null);
$$;

-- Resultado definido de um estorno (feito ou falha): ele não está mais
-- indefinido. Limpa o "indefinido desde" da linha e resolve o alerta
-- estorno_indefinido ainda aberto dela. Chamar com o pedido travado.
create or replace function privado.limpar_estorno_indefinido(p_tipo text, p_id bigint, p_idsol integer)
returns void
language plpgsql
set search_path = ''
as $$
begin
  if p_tipo = 'reclamacao' then
    update public.reclamacao
       set estorno_indefinido_desde = null
     where idreclamacao = p_id and estorno_indefinido_desde is not null;
  else
    update public.estorno_automatico
       set indefinido_desde = null
     where id = p_id and indefinido_desde is not null;
  end if;
  update public.mp_alertas a
     set resolvido = true
   where not a.resolvido
     and a.tipo = 'estorno_indefinido'
     and a.idsolicitacao = p_idsol
     and a.detalhes ->> 'tipo' = p_tipo
     and a.detalhes ->> 'id' = p_id::text;
end;
$$;
revoke all on function privado.limpar_estorno_indefinido(text, bigint, integer) from public, anon, authenticated, service_role;

-- Resultado de um pedido de estorno (acordos-executar).
-- ok: reclamação -> acordo_cumprido (ou quitado_em, se descumprida); estorno
-- automático -> feito (quitado_em, se descumprido) e alertas resolvidos.
-- Falha: soma 1 em tentativas sempre (a chave de idempotência usa o número).
--   Reclamação: causa técnica ou 3ª falha -> por fora liberado e 72 h (só na
--   primeira vez); "Tentar de novo" que falha só limpa quitacao_pedida_em.
--   Estorno: causa técnica ou 3ª falha -> falhou, por fora e 72 h; nova
--   tentativa que falha volta a falhou (mesmo prazo), a descumprido ou a
--   recebimento_negado.
-- ok com o por fora informado e sem resposta (estorno do acordo ou
-- automático): alerta estorno_possivel_pagamento_em_dobro e aviso
-- acordo_possivel_pagamento_em_dobro às duas partes.
-- Todo resultado (definido) limpa o "indefinido desde" da linha
-- (privado.limpar_estorno_indefinido).
create or replace function public.registrar_resultado_estorno_server(
  p_tipo          text,
  p_id            bigint,
  p_ok            boolean,
  p_causa_tecnica boolean,
  p_erro          text
)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_erro   text := left(nullif(btrim(coalesce(p_erro, '')), ''), 500);
  v_idsol  integer;
  v_sol    record;
  v_rec    record;
  v_est    record;
  v_tent   integer;
  v_libera boolean;
  v_item   text;
begin
  if p_tipo is null or p_tipo not in ('reclamacao', 'estorno_automatico') then
    raise exception 'Tipo inválido.' using errcode = '22023';
  end if;
  if p_ok is null then
    raise exception 'Resultado inválido.' using errcode = '22023';
  end if;

  if p_tipo = 'reclamacao' then
    select r.idsolicitacao into v_idsol from public.reclamacao r where r.idreclamacao = p_id;
    if v_idsol is null then
      raise exception 'Reclamação não encontrada.' using errcode = 'P0002';
    end if;
    select s.idsolicitacao, s.idlocador, s.idlocatario into v_sol
    from public.solicitacao_aluguel s where s.idsolicitacao = v_idsol for update;
    select r.* into v_rec from public.reclamacao r where r.idreclamacao = p_id for update;
    if v_rec.aberta_por <> 'locatario' then
      return;
    end if;
    v_item := privado.nome_item_aluguel(v_idsol);
    perform privado.limpar_estorno_indefinido('reclamacao', p_id, v_idsol);

    if p_ok then
      update public.reclamacao_pagamento
         set status = 'feito', atualizado_em = now()
       where idreclamacao = p_id and tipo = 'estorno_acordo' and status <> 'feito';

      if v_rec.status = 'aguardando_estorno'
         or (v_rec.status = 'pausada_mp' and v_rec.status_antes_pausa = 'aguardando_estorno') then
        update public.reclamacao
           set quitacao_pedida_em = null, estorno_ultimo_erro = null
         where idreclamacao = p_id;
        perform privado.reclamacao_encerrar(p_id, 'acordo_cumprido');
      elsif v_rec.status = 'acordo_descumprido' and v_rec.quitado_em is null then
        update public.reclamacao
           set quitado_em = now(), quitacao_pedida_em = null, estorno_ultimo_erro = null
         where idreclamacao = p_id;
        perform privado.atualizar_restricao(v_sol.idlocador);
        perform privado.notificar_partes(v_idsol, 'acordo_cumprido',
          'Acordo quitado: "' || v_item || '"',
          'O estorno de ' || public.formatar_brl_centavos(v_rec.valor_acordado_centavos)
          || ' foi feito e o acordo foi quitado.',
          v_rec.valor_acordado_centavos);
      else
        return;
      end if;

      -- O locador tinha informado que devolveu por fora e o locatário ainda
      -- não respondeu: o estorno também saiu pelo Mercado Pago (acordos-
      -- executar ou reembolso pelo webhook) e o valor pode ter sido pago duas
      -- vezes. Como na indenização: alerta e aviso às duas partes.
      if v_rec.por_fora_oferecido_em is not null
         and v_rec.recebido_confirmado_em is null and v_rec.recebimento_negado_em is null then
        insert into public.mp_alertas (tipo, severidade, idsolicitacao, mp_payment_id, detalhes)
        values ('estorno_possivel_pagamento_em_dobro', 'warning', v_idsol,
                coalesce((select p.mp_payment_id from public.reclamacao_pagamento p
                          where p.idreclamacao = p_id and p.tipo = 'estorno_acordo'),
                         (select t.mp_payment_id_aprovado from public.transacao_aluguel t
                          where t.idsolicitacao = v_idsol)),
                jsonb_build_object('origem', 'estorno_acordo',
                                   'idreclamacao', p_id,
                                   'valor_centavos', v_rec.valor_acordado_centavos,
                                   'por_fora_oferecido_em', v_rec.por_fora_oferecido_em,
                                   'acao', 'Estorno do acordo feito pelo Mercado Pago com uma devolução por fora informada e sem resposta: pode ter havido pagamento em dobro. As partes foram avisadas.'));
        perform privado.avisar_possivel_pagamento_em_dobro(v_idsol, v_rec.valor_acordado_centavos);
      end if;
      return;
    end if;

    if not (v_rec.status = 'aguardando_estorno'
            or (v_rec.status = 'acordo_descumprido' and v_rec.quitado_em is null)) then
      return;
    end if;

    v_tent := v_rec.estorno_tentativas + 1;
    v_libera := not v_rec.por_fora_disponivel and (coalesce(p_causa_tecnica, false) or v_tent >= 3);

    update public.reclamacao
       set estorno_tentativas = v_tent,
           estorno_ultimo_erro = v_erro,
           quitacao_pedida_em = null,
           por_fora_disponivel = por_fora_disponivel or v_libera,
           prazo_pagamento_em = case
             when v_libera and status = 'aguardando_estorno' then now() + interval '72 hours'
             else prazo_pagamento_em
           end
     where idreclamacao = p_id;

    if v_libera then
      perform privado.notificar(v_sol.idlocador, v_idsol, 'estorno_automatico_falhou',
        'Estorno do acordo não saiu: "' || v_item || '"',
        'O estorno de ' || public.formatar_brl_centavos(v_rec.valor_acordado_centavos)
        || ' não saiu pela sua conta do Mercado Pago. No Chat, tente de novo ou pague por fora ao locatário'
        || case when v_rec.status = 'aguardando_estorno'
                then ' em até 72 horas. Depois do prazo, sua conta fica restrita até quitar.'
                else ' para quitar o acordo.' end,
        v_rec.valor_acordado_centavos);
    end if;
    return;
  end if;

  -- Estorno automático
  select e.idsolicitacao into v_idsol from public.estorno_automatico e where e.id = p_id;
  if v_idsol is null then
    raise exception 'Estorno não encontrado.' using errcode = 'P0002';
  end if;
  select s.idsolicitacao, s.idlocador, s.idlocatario into v_sol
  from public.solicitacao_aluguel s where s.idsolicitacao = v_idsol for update;
  select e.* into v_est from public.estorno_automatico e where e.id = p_id for update;
  v_item := privado.nome_item_aluguel(v_idsol);
  perform privado.limpar_estorno_indefinido('estorno_automatico', p_id, v_idsol);

  if p_ok then
    -- (descumprido sem quitação: o estorno saiu fora do app depois do prazo;
    -- recebimento negado: o por fora não chegou, e o reembolso saiu depois.)
    if v_est.status in ('pendente', 'falhou', 'recebimento_negado')
       or (v_est.status = 'descumprido' and v_est.quitado_em is null) then
      update public.estorno_automatico
         set status = 'feito',
             ultimo_erro = null,
             quitado_em = case when descumprido_em is not null then now() else quitado_em end
       where id = p_id;

      update public.mp_alertas
         set resolvido = true
       where not resolvido
         and (id = v_est.idalerta
              or (idsolicitacao = v_est.idsolicitacao
                  and mp_payment_id = v_est.mp_payment_id
                  and tipo in ('pagamento_apos_cancelamento', 'pagamento_duplicado', 'estorno_falhou_recebedor')));

      if v_est.descumprido_em is not null then
        perform privado.atualizar_restricao(v_sol.idlocador);
        perform privado.notificar_partes(v_idsol, 'acordo_cumprido',
          'Estorno feito: "' || v_item || '"',
          'O estorno de ' || public.formatar_brl_centavos(v_est.valor_centavos)
          || ' foi feito e a pendência foi quitada.',
          v_est.valor_centavos);
      end if;

      -- Devolução por fora informada e sem resposta do locatário, e o estorno
      -- também saiu pelo Mercado Pago (desistência, por exemplo): o valor pode
      -- ter sido pago duas vezes. Alerta e aviso às duas partes.
      if v_est.por_fora_oferecido_em is not null
         and v_est.recebido_confirmado_em is null and v_est.recebimento_negado_em is null then
        insert into public.mp_alertas (tipo, severidade, idsolicitacao, mp_payment_id, detalhes)
        values ('estorno_possivel_pagamento_em_dobro', 'warning', v_idsol, v_est.mp_payment_id,
                jsonb_build_object('origem', v_est.origem,
                                   'idestorno', p_id,
                                   'valor_centavos', v_est.valor_centavos,
                                   'por_fora_oferecido_em', v_est.por_fora_oferecido_em,
                                   'acao', 'Estorno automático feito pelo Mercado Pago com uma devolução por fora informada e sem resposta: pode ter havido pagamento em dobro. As partes foram avisadas.'));
        perform privado.avisar_possivel_pagamento_em_dobro(v_idsol, v_est.valor_centavos);
      end if;
    end if;
    return;
  end if;

  if v_est.status <> 'pendente' then
    return;
  end if;

  v_tent := v_est.tentativas + 1;
  if v_est.descumprido_em is not null then
    -- Nova tentativa de quitar um estorno descumprido.
    update public.estorno_automatico
       set status = 'descumprido', tentativas = v_tent, ultimo_erro = v_erro, por_fora_disponivel = true
     where id = p_id;
  elsif v_est.recebimento_negado_em is not null then
    -- "Tentar de novo" depois do recebimento do por fora negado: volta a
    -- recebimento_negado, sem prazo nem restrição (o caso fica registrado).
    update public.estorno_automatico
       set status = 'recebimento_negado', tentativas = v_tent, ultimo_erro = v_erro
     where id = p_id;
  elsif v_est.por_fora_disponivel then
    -- "Tentar de novo" depois da falha: volta a falhou, com o mesmo prazo.
    update public.estorno_automatico
       set status = 'falhou', tentativas = v_tent, ultimo_erro = v_erro,
           prazo_em = coalesce(prazo_em, now() + interval '72 hours')
     where id = p_id;
  elsif coalesce(p_causa_tecnica, false) or v_tent >= 3 then
    update public.estorno_automatico
       set status = 'falhou', tentativas = v_tent, ultimo_erro = v_erro,
           por_fora_disponivel = true, prazo_em = now() + interval '72 hours'
     where id = p_id;
    perform privado.notificar(v_sol.idlocador, v_idsol, 'estorno_automatico_falhou',
      'Estorno não saiu: "' || v_item || '"',
      'O estorno de ' || public.formatar_brl_centavos(v_est.valor_centavos)
      || ' ao locatário não saiu pela sua conta do Mercado Pago. No Chat, tente de novo ou pague por fora em até 72 horas. Depois do prazo, sua conta fica restrita até quitar.',
      v_est.valor_centavos);
  else
    update public.estorno_automatico
       set tentativas = v_tent, ultimo_erro = v_erro
     where id = p_id;
  end if;
end;
$$;

-- Desistência (ou outro estorno total) que falhou em mp-estornar-pagamento.
-- Cria ou atualiza o estorno automático como 'falhou', com por fora liberado
-- e 72 h (o prazo não é renovado por novas falhas). Devolve o id, ou null
-- quando nada é criado: aluguel inexistente, contrato anterior à v3 (o Admin
-- vê o alerta estorno_falhou_recebedor, como antes), pagamento que não
-- confere com a origem ou sem valor conhecido.
create or replace function public.registrar_falha_estorno_server(
  p_idsolicitacao integer,
  p_mp_payment_id text,
  p_origem        text,
  p_erro          text
)
returns bigint
language plpgsql security definer
set search_path = ''
as $$
declare
  v_pid    text := nullif(btrim(coalesce(p_mp_payment_id, '')), '');
  v_erro   text := left(nullif(btrim(coalesce(p_erro, '')), ''), 500);
  v_sol    record;
  v_trans  record;
  v_versao integer;
  v_valor  bigint;
  v_alerta bigint;
  v_id     bigint;
  v_est    record;
  v_item   text;
  v_msg    text;
begin
  if p_origem is null or p_origem not in ('desistencia', 'pagamento_apos_cancelamento', 'pagamento_duplicado') then
    raise exception 'Origem inválida.' using errcode = '22023';
  end if;
  if v_pid is null then
    raise exception 'Pagamento inválido.' using errcode = '22023';
  end if;

  select s.idsolicitacao, s.idlocador, s.idlocatario, s.status into v_sol
  from public.solicitacao_aluguel s where s.idsolicitacao = p_idsolicitacao for update;
  if not found then
    return null;
  end if;

  select c.versao_numero into v_versao from public.contrato_aluguel c where c.idsolicitacao = p_idsolicitacao;
  if coalesce(v_versao, 0) < 3 then
    return null;
  end if;

  select t.mp_payment_id_aprovado, t.valor_pago_centavos into v_trans
  from public.transacao_aluguel t where t.idsolicitacao = p_idsolicitacao;
  if (p_origem = 'desistencia' and v_trans.mp_payment_id_aprovado is distinct from v_pid)
     or (p_origem = 'pagamento_duplicado'
         and (v_trans.mp_payment_id_aprovado is null or v_trans.mp_payment_id_aprovado = v_pid)) then
    return null;
  end if;

  v_valor := coalesce(
    (select pg.valor_centavos from public.pagamento pg
      where pg.mp_payment_id = v_pid and pg.idsolicitacao = p_idsolicitacao and pg.valor_centavos > 0),
    case when v_trans.mp_payment_id_aprovado = v_pid then nullif(v_trans.valor_pago_centavos, 0) end);
  if coalesce(v_valor, 0) <= 0 then
    return null;
  end if;

  select a.id into v_alerta
  from public.mp_alertas a
  where a.idsolicitacao = p_idsolicitacao
    and a.mp_payment_id = v_pid
    and not a.resolvido
    and a.tipo in ('estorno_falhou_recebedor', 'pagamento_apos_cancelamento', 'pagamento_duplicado')
  order by a.id desc
  limit 1;

  v_item := privado.nome_item_aluguel(p_idsolicitacao);
  v_msg  := 'O estorno de ' || public.formatar_brl_centavos(v_valor)
            || ' ao locatário não saiu pela sua conta do Mercado Pago. No Chat, tente de novo ou pague por fora em até 72 horas. Depois do prazo, sua conta fica restrita até quitar.';

  insert into public.estorno_automatico (idsolicitacao, mp_payment_id, origem, idalerta, valor_centavos,
                                         status, tentativas, ultimo_erro, prazo_em, por_fora_disponivel)
  values (p_idsolicitacao, v_pid, p_origem, v_alerta, v_valor,
          'falhou', 1, v_erro, now() + interval '72 hours', true)
  on conflict (mp_payment_id) do nothing
  returning id into v_id;

  if v_id is not null then
    perform privado.notificar(v_sol.idlocador, p_idsolicitacao, 'estorno_automatico_falhou',
      'Estorno não saiu: "' || v_item || '"', v_msg, v_valor);
    return v_id;
  end if;

  select e.* into v_est from public.estorno_automatico e where e.mp_payment_id = v_pid for update;
  if v_est.idsolicitacao is distinct from p_idsolicitacao then
    return null;
  end if;

  if v_est.status = 'pendente' then
    -- Nova tentativa depois do recebimento do por fora negado volta a
    -- recebimento_negado (sem prazo nem restrição), como em
    -- registrar_resultado_estorno_server.
    update public.estorno_automatico
       set status = case when descumprido_em is not null then 'descumprido'
                         when recebimento_negado_em is not null then 'recebimento_negado'
                         else 'falhou' end,
           tentativas = tentativas + 1,
           ultimo_erro = v_erro,
           por_fora_disponivel = true,
           prazo_em = coalesce(prazo_em, now() + interval '72 hours'),
           idalerta = coalesce(idalerta, v_alerta)
     where id = v_est.id;
    if not v_est.por_fora_disponivel then
      perform privado.notificar(v_sol.idlocador, p_idsolicitacao, 'estorno_automatico_falhou',
        'Estorno não saiu: "' || v_item || '"', v_msg, v_valor);
    end if;
  elsif v_est.status in ('falhou', 'descumprido', 'recebimento_negado') then
    update public.estorno_automatico
       set tentativas = tentativas + 1, ultimo_erro = v_erro
     where id = v_est.id;
  end if;
  -- Falha (resultado definido): não está mais indefinido.
  perform privado.limpar_estorno_indefinido('estorno_automatico', v_est.id, p_idsolicitacao);

  return v_est.id;
end;
$$;

-- Estorno com resultado indefinido em acordos-executar (falha de rede ou
-- leitura, 408, 409, 429, 5xx, estorno ainda em processamento no Mercado
-- Pago): não conta tentativa nem muda a chave de idempotência (repetir o
-- pedido com a mesma chave não estorna duas vezes; tratar como falha poderia
-- pagar em dobro). Grava desde quando o estorno está indefinido (a linha
-- ainda à espera do estorno: reclamação do locatário aguardando_estorno ou
-- descumprida sem quitação; estorno automático pendente). 24 h seguidas
-- indefinido: um alerta estorno_indefinido (warning) para o Admin conferir no
-- Mercado Pago, um só por período (cada resultado definido limpa o período e
-- resolve o alerta). Devolve true quando grava o alerta. p_motivo: código
-- curto da causa (sem token nem dado pessoal).
create or replace function public.registrar_estorno_indefinido_server(p_tipo text, p_id bigint, p_motivo text)
returns boolean
language plpgsql security definer
set search_path = ''
as $$
declare
  v_motivo text := left(nullif(btrim(coalesce(p_motivo, '')), ''), 100);
  v_idsol  integer;
  v_desde  timestamptz;
  v_valor  bigint;
  v_pid    text;
begin
  if p_tipo is null or p_tipo not in ('reclamacao', 'estorno_automatico') then
    raise exception 'Tipo inválido.' using errcode = '22023';
  end if;

  if p_tipo = 'reclamacao' then
    select r.idsolicitacao into v_idsol from public.reclamacao r where r.idreclamacao = p_id;
  else
    select e.idsolicitacao into v_idsol from public.estorno_automatico e where e.id = p_id;
  end if;
  if v_idsol is null then
    return false;
  end if;

  -- Ordem das travas: pedido, depois a linha (o alerta referencia o pedido).
  perform 1 from public.solicitacao_aluguel s where s.idsolicitacao = v_idsol for update;

  if p_tipo = 'reclamacao' then
    update public.reclamacao r
       set estorno_indefinido_desde = coalesce(r.estorno_indefinido_desde, now())
     where r.idreclamacao = p_id
       and r.aberta_por = 'locatario'
       and (r.status = 'aguardando_estorno'
            or (r.status = 'acordo_descumprido' and r.quitado_em is null))
    returning r.estorno_indefinido_desde, r.valor_acordado_centavos into v_desde, v_valor;
    if v_desde is not null then
      v_pid := coalesce((select p.mp_payment_id from public.reclamacao_pagamento p
                         where p.idreclamacao = p_id and p.tipo = 'estorno_acordo'
                         order by p.id limit 1),
                        (select t.mp_payment_id_aprovado from public.transacao_aluguel t
                         where t.idsolicitacao = v_idsol));
    end if;
  else
    update public.estorno_automatico e
       set indefinido_desde = coalesce(e.indefinido_desde, now())
     where e.id = p_id
       and e.status = 'pendente'
    returning e.indefinido_desde, e.valor_centavos, e.mp_payment_id into v_desde, v_valor, v_pid;
  end if;

  if v_desde is null or v_desde > now() - interval '24 hours' then
    return false;
  end if;
  if exists (select 1 from public.mp_alertas a
             where a.tipo = 'estorno_indefinido'
               and a.idsolicitacao = v_idsol
               and a.detalhes ->> 'tipo' = p_tipo
               and a.detalhes ->> 'id' = p_id::text
               and a.criado_em >= v_desde) then
    return false;
  end if;

  insert into public.mp_alertas (tipo, severidade, idsolicitacao, mp_payment_id, detalhes)
  values ('estorno_indefinido', 'warning', v_idsol, v_pid,
          jsonb_build_object('tipo', p_tipo,
                             'id', p_id,
                             'valor_centavos', v_valor,
                             'indefinido_desde', v_desde,
                             'motivo', v_motivo,
                             'acao', 'Há 24 h o app não consegue saber se o estorno saiu no Mercado Pago (sem resposta, erro do Mercado Pago ou estorno ainda em processamento). O app segue tentando com a mesma chave, sem contar tentativa. Confira o pagamento no painel do Mercado Pago.'));
  return true;
end;
$$;

-- Indenização sem a conta Mercado Pago do locador (ausente ou revogada):
-- libera o pagamento por fora. Na primeira liberação de um acordo aguardando
-- pagamento, o prazo passa a ser de 72 h a partir de agora. Idempotente:
-- chamada de novo (a cada ciclo do acordos-executar), não muda nada. Não faz
-- nada fora de reclamação aberta pelo locador aguardando pagamento (ou
-- descumprida sem quitação).
create or replace function public.liberar_por_fora_server(p_idreclamacao bigint)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_idsol integer;
  v_rec   record;
  v_prazo timestamptz;
  v_item  text;
begin
  select r.idsolicitacao into v_idsol from public.reclamacao r where r.idreclamacao = p_idreclamacao;
  if v_idsol is null then
    raise exception 'Reclamação não encontrada.' using errcode = 'P0002';
  end if;
  perform 1 from public.solicitacao_aluguel s where s.idsolicitacao = v_idsol for update;
  select r.* into v_rec from public.reclamacao r where r.idreclamacao = p_idreclamacao for update;

  if v_rec.aberta_por <> 'locador'
     or v_rec.por_fora_disponivel
     or not (v_rec.status = 'aguardando_pagamento'
             or (v_rec.status = 'acordo_descumprido' and v_rec.quitado_em is null)) then
    return;
  end if;

  v_prazo := case when v_rec.status = 'aguardando_pagamento'
                  then greatest(coalesce(v_rec.prazo_pagamento_em, now()), now() + interval '72 hours')
                  else v_rec.prazo_pagamento_em end;

  update public.reclamacao
     set por_fora_disponivel = true,
         prazo_pagamento_em = v_prazo
   where idreclamacao = p_idreclamacao;

  v_item := privado.nome_item_aluguel(v_idsol);
  perform privado.notificar_partes(v_idsol, 'acordo_pagamento_pendente',
    'Pagamento por fora: "' || v_item || '"',
    'Não dá para pagar a indenização de ' || public.formatar_brl_centavos(v_rec.valor_acordado_centavos)
    || ' pelo app, porque a conta do Mercado Pago do locador não está conectada. Combinem o pagamento por fora no Chat'
    || case when v_rec.status = 'aguardando_pagamento'
            then ' até ' || to_char(v_prazo at time zone 'America/Sao_Paulo', 'DD/MM/YYYY "às" HH24:MI') || '.'
            else '.' end,
    v_rec.valor_acordado_centavos);
end;
$$;

-- Acordos e estornos com prazo vencido, para acordos-executar conferir no
-- Mercado Pago. Reclamação: aguardando_pagamento (indenização) ou
-- aguardando_estorno depois de o por fora ser liberado e sem "Tentar de novo"
-- pendente (enquanto o app ainda tenta estornar sozinho, ninguém é cobrado).
-- Estorno automático: falhou com o prazo vencido, ou descumprido sem quitação
-- (ja_descumprido: só confere se o estorno saiu fora do app, para quitar).
-- A desistência entra em qualquer status do aluguel. Nunca com por fora
-- informado e sem resposta, nem reclamação pausada (pausada_mp não entra).
-- O prazo só conta como vencido 1 h depois (pagamento feito no fim do prazo
-- ainda pode estar chegando), e nunca com webhook do pagamento ainda na fila
-- (privado.webhook_pendente_do_acordo). Cada linha listada fica reservada por
-- 15 min (6 h a já descumprida). reembolsado_antes_centavos (estorno do
-- acordo): o gravado no registro do estorno ou, sem registro, a base gravada
-- quando o acordo foi fechado. p_somente: só esses aluguéis (testes); nulo =
-- todos.
create or replace function privado.acordos_vencidos(p_limite integer, p_somente integer[])
returns table (
  tipo                       text,
  id                         bigint,
  idsolicitacao              integer,
  idlocador                  bigint,
  mp_payment_id              text,
  valor_centavos             bigint,
  reembolsado_antes_centavos bigint,
  ja_descumprido             boolean
)
language plpgsql
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_limite integer := least(greatest(coalesce(p_limite, 20), 1), 100);
  v_n      integer := 0;
  v_l      record;
begin
  for v_l in
    select x.*
    from (
      select 'reclamacao'::text as l_tipo,
             r.idreclamacao as l_id,
             r.idsolicitacao as l_idsolicitacao,
             s.idlocador as l_idlocador,
             case when r.aberta_por = 'locatario' then t.mp_payment_id_aprovado end as l_mp_payment_id,
             r.valor_acordado_centavos as l_valor,
             coalesce((select rp.reembolsado_antes_centavos
                         from public.reclamacao_pagamento rp
                        where rp.idreclamacao = r.idreclamacao and rp.tipo = 'estorno_acordo'),
                      r.estorno_reembolsado_antes_centavos) as l_reembolsado_antes,
             false as l_ja_descumprido,
             r.processando_ate as l_reserva,
             r.prazo_pagamento_em as l_prazo
      from public.reclamacao r
      join public.solicitacao_aluguel s on s.idsolicitacao = r.idsolicitacao
      left join public.transacao_aluguel t on t.idsolicitacao = r.idsolicitacao
      where r.prazo_pagamento_em < now() - interval '1 hour'
        and not s.eh_moderacao
        and not (r.por_fora_oferecido_em is not null
                 and r.recebido_confirmado_em is null and r.recebimento_negado_em is null)
        and (
          (r.status = 'aguardando_pagamento' and r.aberta_por = 'locador')
          or (r.status = 'aguardando_estorno' and r.aberta_por = 'locatario'
              and r.por_fora_disponivel and r.quitacao_pedida_em is null)
        )
        and (r.processando_ate is null or r.processando_ate < now())
        and (p_somente is null or r.idsolicitacao = any (p_somente))
        and not privado.webhook_pendente_do_acordo('reclamacao', r.idreclamacao)
      union all
      select 'estorno_automatico'::text,
             e.id,
             e.idsolicitacao,
             s.idlocador,
             e.mp_payment_id,
             e.valor_centavos,
             0::bigint,
             e.status = 'descumprido',
             e.processando_ate,
             coalesce(e.prazo_em, e.descumprido_em)
      from public.estorno_automatico e
      join public.solicitacao_aluguel s on s.idsolicitacao = e.idsolicitacao
      where ((e.status = 'falhou' and e.prazo_em < now() - interval '1 hour')
             or (e.status = 'descumprido' and e.quitado_em is null))
        and not s.eh_moderacao
        and not (e.por_fora_oferecido_em is not null
                 and e.recebido_confirmado_em is null and e.recebimento_negado_em is null)
        and (e.processando_ate is null or e.processando_ate < now())
        and (p_somente is null or e.idsolicitacao = any (p_somente))
        and not privado.webhook_pendente_do_acordo('estorno_automatico', e.id)
    ) x
    order by coalesce(x.l_reserva, '-infinity'::timestamptz), x.l_prazo, x.l_tipo, x.l_id
  loop
    exit when v_n >= v_limite;
    -- Trava a linha (outra execução ao mesmo tempo pula) e confere a reserva de novo.
    if v_l.l_tipo = 'reclamacao' then
      perform 1 from public.reclamacao r
       where r.idreclamacao = v_l.l_id and (r.processando_ate is null or r.processando_ate < now())
       for update skip locked;
      if not found then
        continue;
      end if;
      update public.reclamacao set processando_ate = now() + interval '15 minutes' where idreclamacao = v_l.l_id;
    else
      perform 1 from public.estorno_automatico e
       where e.id = v_l.l_id and (e.processando_ate is null or e.processando_ate < now())
       for update skip locked;
      if not found then
        continue;
      end if;
      update public.estorno_automatico
         set processando_ate = now() + case when v_l.l_ja_descumprido then interval '6 hours'
                                            else interval '15 minutes' end
       where id = v_l.l_id;
    end if;
    tipo := v_l.l_tipo;
    id := v_l.l_id;
    idsolicitacao := v_l.l_idsolicitacao;
    idlocador := v_l.l_idlocador;
    mp_payment_id := v_l.l_mp_payment_id;
    valor_centavos := v_l.l_valor;
    reembolsado_antes_centavos := v_l.l_reembolsado_antes;
    ja_descumprido := v_l.l_ja_descumprido;
    return next;
    v_n := v_n + 1;
  end loop;
end;
$$;
revoke all on function privado.acordos_vencidos(integer, integer[]) from public, anon, authenticated, service_role;

drop function if exists public.acordos_vencidos_server(integer);
create or replace function public.acordos_vencidos_server(p_limite integer)
returns table (
  tipo                       text,
  id                         bigint,
  idsolicitacao              integer,
  idlocador                  bigint,
  mp_payment_id              text,
  valor_centavos             bigint,
  reembolsado_antes_centavos bigint,
  ja_descumprido             boolean
)
language sql security definer
set search_path = ''
as $$
  select * from privado.acordos_vencidos(p_limite, null);
$$;

-- Descumprimento, depois de acordos-executar consultar o Mercado Pago e não
-- achar o pagamento/estorno. Confere de novo as condições de
-- acordos_vencidos_server (o prazo vencido há mais de 1 h, a mesma folga da
-- lista, e nenhum webhook do pagamento na fila); se não valem mais, não faz
-- nada.
create or replace function public.marcar_descumprido_server(p_tipo text, p_id bigint)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_idsol integer;
  v_sol   record;
  v_rec   record;
  v_est   record;
begin
  if p_tipo is null or p_tipo not in ('reclamacao', 'estorno_automatico') then
    raise exception 'Tipo inválido.' using errcode = '22023';
  end if;

  if p_tipo = 'reclamacao' then
    select r.idsolicitacao into v_idsol from public.reclamacao r where r.idreclamacao = p_id;
    if v_idsol is null then
      return;
    end if;
    select s.idsolicitacao, s.idlocador, s.idlocatario, s.eh_moderacao into v_sol
    from public.solicitacao_aluguel s where s.idsolicitacao = v_idsol for update;
    select r.* into v_rec from public.reclamacao r where r.idreclamacao = p_id for update;

    if v_sol.eh_moderacao
       or v_rec.prazo_pagamento_em is null
       or v_rec.prazo_pagamento_em >= now() - interval '1 hour'
       or privado.webhook_pendente_do_acordo('reclamacao', p_id)
       or (v_rec.por_fora_oferecido_em is not null
           and v_rec.recebido_confirmado_em is null and v_rec.recebimento_negado_em is null)
       or not ((v_rec.status = 'aguardando_pagamento' and v_rec.aberta_por = 'locador')
               or (v_rec.status = 'aguardando_estorno' and v_rec.aberta_por = 'locatario'
                   and v_rec.por_fora_disponivel and v_rec.quitacao_pedida_em is null)) then
      return;
    end if;

    perform privado.reclamacao_encerrar(p_id, 'acordo_descumprido');
    perform privado.atualizar_restricao(
      case v_rec.aberta_por when 'locador' then v_sol.idlocatario else v_sol.idlocador end);
    return;
  end if;

  select e.idsolicitacao into v_idsol from public.estorno_automatico e where e.id = p_id;
  if v_idsol is null then
    return;
  end if;
  select s.idsolicitacao, s.idlocador, s.idlocatario, s.status, s.eh_moderacao into v_sol
  from public.solicitacao_aluguel s where s.idsolicitacao = v_idsol for update;
  select e.* into v_est from public.estorno_automatico e where e.id = p_id for update;

  -- A desistência vale em qualquer status do aluguel (o aluguel não segue
  -- enquanto ela está em aberto; ver trg_solicitacao_desistencia_pendente).
  if v_sol.eh_moderacao
     or v_est.status <> 'falhou'
     or v_est.prazo_em >= now() - interval '1 hour'
     or privado.webhook_pendente_do_acordo('estorno_automatico', p_id)
     or (v_est.por_fora_oferecido_em is not null
         and v_est.recebido_confirmado_em is null and v_est.recebimento_negado_em is null) then
    return;
  end if;

  update public.estorno_automatico
     set status = 'descumprido', descumprido_em = now()
   where id = p_id;
  perform privado.atualizar_restricao(v_sol.idlocador);
  perform privado.notificar_partes(v_idsol, 'acordo_descumprido',
    'Estorno não feito: "' || privado.nome_item_aluguel(v_idsol) || '"',
    'O estorno de ' || public.formatar_brl_centavos(v_est.valor_centavos)
    || ' não foi feito no prazo. O locador ainda pode quitar pelo Chat.',
    v_est.valor_centavos);
end;
$$;

revoke all on function public.acordos_para_executar_server(integer) from public, anon, authenticated;
revoke all on function public.registrar_resultado_estorno_server(text, bigint, boolean, boolean, text) from public, anon, authenticated;
revoke all on function public.registrar_falha_estorno_server(integer, text, text, text) from public, anon, authenticated;
revoke all on function public.liberar_por_fora_server(bigint) from public, anon, authenticated;
revoke all on function public.acordos_vencidos_server(integer) from public, anon, authenticated;
revoke all on function public.marcar_descumprido_server(text, bigint) from public, anon, authenticated;
revoke all on function public.registrar_estorno_indefinido_server(text, bigint, text) from public, anon, authenticated;
grant execute on function public.acordos_para_executar_server(integer) to service_role;
grant execute on function public.registrar_resultado_estorno_server(text, bigint, boolean, boolean, text) to service_role;
grant execute on function public.registrar_falha_estorno_server(integer, text, text, text) to service_role;
grant execute on function public.liberar_por_fora_server(bigint) to service_role;
grant execute on function public.acordos_vencidos_server(integer) to service_role;
grant execute on function public.marcar_descumprido_server(text, bigint) to service_role;
grant execute on function public.registrar_estorno_indefinido_server(text, bigint, text) to service_role;

-- -----------------------------------------------------------------------------
-- 8. RPCs do app: tentar de novo e pagamento por fora
-- -----------------------------------------------------------------------------
-- Só o locador. Reclamação aberta pelo locatário com o estorno falhando (por
-- fora liberado) ou acordo descumprido sem quitação -> quitacao_pedida_em
-- (acordos-executar tenta de novo). Estorno automático falhou, descumprido ou
-- com o recebimento do por fora negado -> pendente (a restrição, se houver,
-- continua até o estorno sair; o recebimento negado continua sem restrição:
-- se a nova tentativa falhar, volta a recebimento_negado).
create or replace function public.tentar_estorno_de_novo(p_tipo text, p_id bigint)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_eu    bigint := public.meu_usuario_id();
  v_idsol integer;
  v_sol   record;
  v_rec   record;
  v_est   record;
  v_trans text;
begin
  if p_tipo is null or p_tipo not in ('reclamacao', 'estorno_automatico') then
    raise exception 'Tipo inválido.' using errcode = '22023';
  end if;

  if p_tipo = 'reclamacao' then
    select r.idsolicitacao into v_idsol from public.reclamacao r where r.idreclamacao = p_id;
  else
    select e.idsolicitacao into v_idsol from public.estorno_automatico e where e.id = p_id;
  end if;

  select s.idsolicitacao, s.idlocador, s.idlocatario, s.status into v_sol
  from public.solicitacao_aluguel s where s.idsolicitacao = v_idsol for update;
  if not found or v_eu is null or (v_eu is distinct from v_sol.idlocador and v_eu is distinct from v_sol.idlocatario) then
    if p_tipo = 'reclamacao' then
      raise exception 'Reclamação não encontrada.' using errcode = 'P0002';
    end if;
    raise exception 'Estorno não encontrado.' using errcode = 'P0002';
  end if;
  if v_eu <> v_sol.idlocador then
    raise exception 'Só o locador pode tentar o estorno de novo.' using errcode = '42501';
  end if;

  if p_tipo = 'reclamacao' then
    select r.* into v_rec from public.reclamacao r where r.idreclamacao = p_id for update;
    if v_rec.status = 'pausada_mp' then
      raise exception 'A reclamação está pausada por uma disputa no Mercado Pago.' using errcode = '22023';
    end if;
    if v_rec.aberta_por <> 'locatario'
       or not (v_rec.status = 'aguardando_estorno'
               or (v_rec.status = 'acordo_descumprido' and v_rec.quitado_em is null)) then
      raise exception 'Não há estorno pendente neste acordo.' using errcode = '22023';
    end if;
    if v_rec.status = 'aguardando_estorno' and not v_rec.por_fora_disponivel then
      raise exception 'O estorno já está sendo feito pelo app.' using errcode = '22023';
    end if;
    if v_rec.por_fora_oferecido_em is not null
       and v_rec.recebido_confirmado_em is null and v_rec.recebimento_negado_em is null then
      raise exception 'Você já informou o pagamento por fora. Aguarde a confirmação.' using errcode = '22023';
    end if;
    select t.status_pagamento into v_trans from public.transacao_aluguel t where t.idsolicitacao = v_idsol;
    if v_trans is null or v_trans not in ('pago', 'reembolsado_parcial') then
      raise exception 'O pagamento do aluguel não pode mais ser estornado pelo app. Pague por fora.' using errcode = '22023';
    end if;

    update public.reclamacao
       set quitacao_pedida_em = coalesce(quitacao_pedida_em, now()),
           processando_ate = null
     where idreclamacao = p_id;
    return;
  end if;

  select e.* into v_est from public.estorno_automatico e where e.id = p_id for update;
  if not (v_est.status in ('falhou', 'recebimento_negado')
          or (v_est.status = 'descumprido' and v_est.quitado_em is null)) then
    if v_est.status = 'pendente' then
      raise exception 'O estorno já está sendo feito pelo app.' using errcode = '22023';
    end if;
    raise exception 'Não há estorno pendente.' using errcode = '22023';
  end if;
  if v_est.por_fora_oferecido_em is not null
     and v_est.recebido_confirmado_em is null and v_est.recebimento_negado_em is null then
    raise exception 'Você já informou o pagamento por fora. Aguarde a confirmação.' using errcode = '22023';
  end if;
  update public.estorno_automatico
     set status = 'pendente',
         processando_ate = null
   where id = p_id;
end;
$$;

-- Quem paga informa que pagou por fora (só com o por fora liberado). Quem
-- recebe tem 72 h para confirmar ou negar; enquanto isso, nada vence nem é
-- estornado pelo app. Estorno automático com o recebimento negado: o locador
-- pode informar de novo (volta a falhou, com a nova informação).
create or replace function public.oferecer_pagamento_por_fora(p_tipo text, p_id bigint)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_eu        bigint := public.meu_usuario_id();
  v_idsol     integer;
  v_sol       record;
  v_rec       record;
  v_est       record;
  v_pagador   bigint;
  v_recebedor bigint;
  v_valor     bigint;
begin
  if p_tipo is null or p_tipo not in ('reclamacao', 'estorno_automatico') then
    raise exception 'Tipo inválido.' using errcode = '22023';
  end if;

  if p_tipo = 'reclamacao' then
    select r.idsolicitacao into v_idsol from public.reclamacao r where r.idreclamacao = p_id;
  else
    select e.idsolicitacao into v_idsol from public.estorno_automatico e where e.id = p_id;
  end if;

  select s.idsolicitacao, s.idlocador, s.idlocatario into v_sol
  from public.solicitacao_aluguel s where s.idsolicitacao = v_idsol for update;
  if not found or v_eu is null or (v_eu is distinct from v_sol.idlocador and v_eu is distinct from v_sol.idlocatario) then
    if p_tipo = 'reclamacao' then
      raise exception 'Reclamação não encontrada.' using errcode = 'P0002';
    end if;
    raise exception 'Estorno não encontrado.' using errcode = 'P0002';
  end if;

  if p_tipo = 'reclamacao' then
    select r.* into v_rec from public.reclamacao r where r.idreclamacao = p_id for update;
    v_pagador := case v_rec.aberta_por when 'locador' then v_sol.idlocatario else v_sol.idlocador end;
    v_recebedor := case v_rec.aberta_por when 'locador' then v_sol.idlocador else v_sol.idlocatario end;
    v_valor := v_rec.valor_acordado_centavos;
    if v_eu <> v_pagador then
      raise exception 'Só quem paga pode informar o pagamento por fora.' using errcode = '42501';
    end if;
    if v_rec.status = 'pausada_mp' then
      raise exception 'A reclamação está pausada por uma disputa no Mercado Pago.' using errcode = '22023';
    end if;
    if not (v_rec.status in ('aguardando_pagamento', 'aguardando_estorno')
            or (v_rec.status = 'acordo_descumprido' and v_rec.quitado_em is null)) then
      raise exception 'Não há pagamento pendente neste acordo.' using errcode = '22023';
    end if;
    if not v_rec.por_fora_disponivel then
      raise exception 'O pagamento por fora não está liberado.' using errcode = '22023';
    end if;
    if v_rec.por_fora_oferecido_em is not null
       and v_rec.recebido_confirmado_em is null and v_rec.recebimento_negado_em is null then
      raise exception 'Você já informou o pagamento por fora. Aguarde a confirmação.' using errcode = '22023';
    end if;
    if v_rec.quitacao_pedida_em is not null then
      raise exception 'Há uma nova tentativa de estorno em andamento. Aguarde o resultado.' using errcode = '22023';
    end if;

    update public.reclamacao
       set por_fora_oferecido_em = now(),
           recebido_confirmado_em = null,
           recebimento_negado_em = null,
           prazo_pagamento_em = case when status in ('aguardando_pagamento', 'aguardando_estorno')
                                     then now() + interval '72 hours' else prazo_pagamento_em end
     where idreclamacao = p_id;
  else
    select e.* into v_est from public.estorno_automatico e where e.id = p_id for update;
    v_pagador := v_sol.idlocador;
    v_recebedor := v_sol.idlocatario;
    v_valor := v_est.valor_centavos;
    if v_eu <> v_pagador then
      raise exception 'Só quem paga pode informar o pagamento por fora.' using errcode = '42501';
    end if;
    if v_est.status = 'pendente' and v_est.por_fora_disponivel then
      raise exception 'Há uma nova tentativa de estorno em andamento. Aguarde o resultado.' using errcode = '22023';
    end if;
    if not (v_est.status in ('falhou', 'recebimento_negado')
            or (v_est.status = 'descumprido' and v_est.quitado_em is null)) then
      raise exception 'Não há pagamento pendente neste estorno.' using errcode = '22023';
    end if;
    if not v_est.por_fora_disponivel then
      raise exception 'O pagamento por fora não está liberado.' using errcode = '22023';
    end if;
    if v_est.por_fora_oferecido_em is not null
       and v_est.recebido_confirmado_em is null and v_est.recebimento_negado_em is null then
      raise exception 'Você já informou o pagamento por fora. Aguarde a confirmação.' using errcode = '22023';
    end if;

    -- Recebimento negado (o "Tentar de novo" pode nunca sair, com a conta do
    -- locador desconectada): o locador informa de novo o pagamento por fora. A
    -- negativa anterior sai da linha (só o necessário para a nova resposta; o
    -- aviso por_fora_negado continua nos avisos das partes) e o estorno volta a
    -- falhou com o por fora informado: quem recebe confirma (cumprido_por_fora)
    -- ou nega de novo (recebimento_negado). Enquanto não há resposta, nada
    -- vence nem restringe, como no primeiro pagamento por fora.
    update public.estorno_automatico
       set por_fora_oferecido_em = now(),
           recebido_confirmado_em = null,
           recebimento_negado_em = null,
           status = case when status = 'recebimento_negado' then 'falhou' else status end,
           prazo_em = case when status in ('falhou', 'recebimento_negado') then now() + interval '72 hours'
                           else prazo_em end
     where id = p_id;
  end if;

  perform privado.notificar(v_recebedor, v_idsol, 'por_fora_oferecido',
    'Pagamento por fora: "' || privado.nome_item_aluguel(v_idsol) || '"',
    'A outra parte informou que pagou ' || public.formatar_brl_centavos(v_valor)
    || ' por fora. Confirme no Chat, em até 72 horas, se recebeu.',
    v_valor);
end;
$$;

-- Quem recebe confirma: reclamação -> acordo_cumprido (ou quitado_em, se
-- descumprida); estorno -> cumprido_por_fora (ou quitado_em, se descumprido).
create or replace function public.confirmar_recebimento_por_fora(p_tipo text, p_id bigint)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_eu        bigint := public.meu_usuario_id();
  v_idsol     integer;
  v_sol       record;
  v_rec       record;
  v_est       record;
  v_recebedor bigint;
  v_item      text;
begin
  if p_tipo is null or p_tipo not in ('reclamacao', 'estorno_automatico') then
    raise exception 'Tipo inválido.' using errcode = '22023';
  end if;

  if p_tipo = 'reclamacao' then
    select r.idsolicitacao into v_idsol from public.reclamacao r where r.idreclamacao = p_id;
  else
    select e.idsolicitacao into v_idsol from public.estorno_automatico e where e.id = p_id;
  end if;

  select s.idsolicitacao, s.idlocador, s.idlocatario into v_sol
  from public.solicitacao_aluguel s where s.idsolicitacao = v_idsol for update;
  if not found or v_eu is null or (v_eu is distinct from v_sol.idlocador and v_eu is distinct from v_sol.idlocatario) then
    if p_tipo = 'reclamacao' then
      raise exception 'Reclamação não encontrada.' using errcode = 'P0002';
    end if;
    raise exception 'Estorno não encontrado.' using errcode = 'P0002';
  end if;
  v_item := privado.nome_item_aluguel(v_idsol);

  if p_tipo = 'reclamacao' then
    select r.* into v_rec from public.reclamacao r where r.idreclamacao = p_id for update;
    v_recebedor := case v_rec.aberta_por when 'locador' then v_sol.idlocador else v_sol.idlocatario end;
    if v_eu <> v_recebedor then
      raise exception 'Só quem recebe pode responder ao pagamento por fora.' using errcode = '42501';
    end if;
    if v_rec.por_fora_oferecido_em is null
       or v_rec.recebido_confirmado_em is not null or v_rec.recebimento_negado_em is not null
       or not (v_rec.status in ('aguardando_pagamento', 'aguardando_estorno')
               or (v_rec.status = 'pausada_mp' and v_rec.status_antes_pausa in ('aguardando_pagamento', 'aguardando_estorno'))
               or (v_rec.status = 'acordo_descumprido' and v_rec.quitado_em is null)) then
      raise exception 'Não há pagamento por fora para responder.' using errcode = '22023';
    end if;

    update public.reclamacao set recebido_confirmado_em = now() where idreclamacao = p_id;
    if v_rec.status = 'acordo_descumprido' then
      update public.reclamacao set quitado_em = now(), quitacao_pedida_em = null where idreclamacao = p_id;
      perform privado.atualizar_restricao(
        case v_rec.aberta_por when 'locador' then v_sol.idlocatario else v_sol.idlocador end);
      perform privado.notificar_partes(v_idsol, 'acordo_cumprido',
        'Acordo quitado: "' || v_item || '"',
        'O pagamento por fora de ' || public.formatar_brl_centavos(v_rec.valor_acordado_centavos)
        || ' foi confirmado e o acordo foi quitado.',
        v_rec.valor_acordado_centavos);
    else
      perform privado.reclamacao_encerrar(p_id, 'acordo_cumprido');
    end if;
    return;
  end if;

  select e.* into v_est from public.estorno_automatico e where e.id = p_id for update;
  if v_eu <> v_sol.idlocatario then
    raise exception 'Só quem recebe pode responder ao pagamento por fora.' using errcode = '42501';
  end if;
  if v_est.por_fora_oferecido_em is null
     or v_est.recebido_confirmado_em is not null or v_est.recebimento_negado_em is not null
     or not (v_est.status = 'falhou' or (v_est.status = 'descumprido' and v_est.quitado_em is null)) then
    raise exception 'Não há pagamento por fora para responder.' using errcode = '22023';
  end if;

  update public.estorno_automatico
     set recebido_confirmado_em = now(),
         status = case when status = 'falhou' then 'cumprido_por_fora' else status end,
         quitado_em = case when status = 'descumprido' then now() else quitado_em end
   where id = p_id;
  update public.mp_alertas
     set resolvido = true
   where not resolvido
     and (id = v_est.idalerta
          or (idsolicitacao = v_est.idsolicitacao
              and mp_payment_id = v_est.mp_payment_id
              and tipo in ('pagamento_apos_cancelamento', 'pagamento_duplicado', 'estorno_falhou_recebedor')));
  if v_est.status = 'descumprido' then
    perform privado.atualizar_restricao(v_sol.idlocador);
  end if;
  -- Desistência resolvida por fora: o pedido termina cancelado (a transação
  -- fica paga, porque o Mercado Pago não devolveu nada). O pagamento não vira
  -- "pagamento após cancelamento": o estorno automático dele já existe.
  if v_est.origem = 'desistencia' then
    update public.solicitacao_aluguel
       set status = 'cancelado'
     where idsolicitacao = v_idsol
       and status in ('aprovado', 'aguardando_entrega');
  end if;
  perform privado.notificar_partes(v_idsol, 'acordo_cumprido',
    'Estorno pago por fora: "' || v_item || '"',
    'O locatário confirmou que recebeu ' || public.formatar_brl_centavos(v_est.valor_centavos)
    || ' por fora. O estorno está resolvido.',
    v_est.valor_centavos);
end;
$$;

-- Quem recebe nega: reclamação -> sem_acordo; estorno -> recebimento_negado;
-- sem restrição. Num acordo (ou estorno) já descumprido, só registra a
-- negativa: a restrição continua e quem paga pode informar de novo.
create or replace function public.negar_recebimento_por_fora(p_tipo text, p_id bigint)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_eu        bigint := public.meu_usuario_id();
  v_idsol     integer;
  v_sol       record;
  v_rec       record;
  v_est       record;
  v_recebedor bigint;
  v_valor     bigint;
begin
  if p_tipo is null or p_tipo not in ('reclamacao', 'estorno_automatico') then
    raise exception 'Tipo inválido.' using errcode = '22023';
  end if;

  if p_tipo = 'reclamacao' then
    select r.idsolicitacao into v_idsol from public.reclamacao r where r.idreclamacao = p_id;
  else
    select e.idsolicitacao into v_idsol from public.estorno_automatico e where e.id = p_id;
  end if;

  select s.idsolicitacao, s.idlocador, s.idlocatario into v_sol
  from public.solicitacao_aluguel s where s.idsolicitacao = v_idsol for update;
  if not found or v_eu is null or (v_eu is distinct from v_sol.idlocador and v_eu is distinct from v_sol.idlocatario) then
    if p_tipo = 'reclamacao' then
      raise exception 'Reclamação não encontrada.' using errcode = 'P0002';
    end if;
    raise exception 'Estorno não encontrado.' using errcode = 'P0002';
  end if;

  if p_tipo = 'reclamacao' then
    select r.* into v_rec from public.reclamacao r where r.idreclamacao = p_id for update;
    v_recebedor := case v_rec.aberta_por when 'locador' then v_sol.idlocador else v_sol.idlocatario end;
    v_valor := v_rec.valor_acordado_centavos;
    if v_eu <> v_recebedor then
      raise exception 'Só quem recebe pode responder ao pagamento por fora.' using errcode = '42501';
    end if;
    if v_rec.status = 'pausada_mp' then
      raise exception 'A reclamação está pausada por uma disputa no Mercado Pago.' using errcode = '22023';
    end if;
    if v_rec.por_fora_oferecido_em is null
       or v_rec.recebido_confirmado_em is not null or v_rec.recebimento_negado_em is not null
       or not (v_rec.status in ('aguardando_pagamento', 'aguardando_estorno')
               or (v_rec.status = 'acordo_descumprido' and v_rec.quitado_em is null)) then
      raise exception 'Não há pagamento por fora para responder.' using errcode = '22023';
    end if;

    update public.reclamacao set recebimento_negado_em = now() where idreclamacao = p_id;
    if v_rec.status <> 'acordo_descumprido' then
      perform privado.reclamacao_encerrar(p_id, 'sem_acordo');
    end if;
  else
    select e.* into v_est from public.estorno_automatico e where e.id = p_id for update;
    v_valor := v_est.valor_centavos;
    if v_eu <> v_sol.idlocatario then
      raise exception 'Só quem recebe pode responder ao pagamento por fora.' using errcode = '42501';
    end if;
    if v_est.por_fora_oferecido_em is null
       or v_est.recebido_confirmado_em is not null or v_est.recebimento_negado_em is not null
       or not (v_est.status = 'falhou' or (v_est.status = 'descumprido' and v_est.quitado_em is null)) then
      raise exception 'Não há pagamento por fora para responder.' using errcode = '22023';
    end if;

    update public.estorno_automatico
       set recebimento_negado_em = now(),
           status = case when status = 'falhou' then 'recebimento_negado' else status end
     where id = p_id;
  end if;

  perform privado.notificar_partes(v_idsol, 'por_fora_negado',
    'Pagamento por fora negado: "' || privado.nome_item_aluguel(v_idsol) || '"',
    'Quem recebe respondeu que não recebeu ' || public.formatar_brl_centavos(v_valor)
    || ' por fora. No Chat, você pode gerar o dossiê com os registros do aluguel.',
    v_valor);
end;
$$;

revoke all on function public.tentar_estorno_de_novo(text, bigint) from public, anon;
revoke all on function public.oferecer_pagamento_por_fora(text, bigint) from public, anon;
revoke all on function public.confirmar_recebimento_por_fora(text, bigint) from public, anon;
revoke all on function public.negar_recebimento_por_fora(text, bigint) from public, anon;
grant execute on function public.tentar_estorno_de_novo(text, bigint) to authenticated;
grant execute on function public.oferecer_pagamento_por_fora(text, bigint) to authenticated;
grant execute on function public.confirmar_recebimento_por_fora(text, bigint) to authenticated;
grant execute on function public.negar_recebimento_por_fora(text, bigint) to authenticated;

notify pgrst, 'reload schema';

commit;
