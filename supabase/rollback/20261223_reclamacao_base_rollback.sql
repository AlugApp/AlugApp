-- =============================================================================
-- Desfaz 20261223_reclamacao_base.sql.
--   * as funções redefinidas voltam às versões anteriores:
--     fn_atualiza_disponivel_item, datas_reservadas_item,
--     fn_item_bloqueia_delete_ativo e fn_solicitacao_bloqueia_delete_ativo
--     (20261125_fluxo_aluguel_blindagem.sql), fn_item_exclusao_logica
--     (20261204_item_exclusao_logica.sql), fn_conversa_preferencia_blindagem
--     (20261210_conversa_apagar_silenciar.sql), local_do_aluguel
--     (20261215_entrega_retirada.sql), privado.status_pago
--     (20261217_contrato_aluguel.sql), privado.usuario_tem_aluguel_ativo
--     (20261218_guarda_exclusao.sql), fn_notificar_solicitacao_update
--     (20261125_notificacoes_plataforma.sql), fn_solicitacao_protege_colunas
--     (20261222_evidencias_maquina_estados.sql) e termos_versao_vigente
--     ('2026-12-v2', da Entrega 2);
--   * o modelo v2 volta a ser o vigente; o v3 é apagado se nenhum contrato o
--     usa (senão fica, não vigente);
--   * remove os gatilhos trg_reclamacao_disponibilidade,
--     trg_solicitacao_marcos e trg_users_restricao_protege, as funções novas,
--     as tabelas reclamacao_proposta e reclamacao (e a chave de
--     evidencia.idreclamacao), as colunas users.restrito_por_acordo_desde e
--     solicitacao_aluguel.entrega_registrada_em, recebido_em e
--     devolucao_informada_em, e 'em_reclamacao' da restrição de status.
--
-- Para com erro se as migrations seguintes da Entrega 3 ainda estiverem
-- aplicadas (rode antes os rollbacks de 20261226, 20261225 e 20261224, nesta
-- ordem), se houver reclamação gravada, aluguel em 'em_reclamacao' ou conta
-- restrita: são registros dos aluguéis e de dívidas. Os marcos gravados nos
-- aluguéis (datas de entrega, recebimento e devolução informada) se perdem.
-- Termos: publicar junto o app com VERSAO_TERMOS = '2026-12-v2'.
-- Pode rodar mais de uma vez.
-- =============================================================================
begin;

do $$
declare
  v_total bigint;
begin
  if to_regprocedure('public.abrir_reclamacao(integer, text[], text, bigint, text, uuid[])') is not null
     or to_regclass('public.reclamacao_pagamento') is not null
     or to_regclass('public.reclamacao_aviso') is not null then
    raise exception 'Rode antes os rollbacks de 20261226_jobs_protecao, 20261225_reclamacao_dinheiro e 20261224_reclamacao_rito, nesta ordem.';
  end if;

  if to_regclass('public.reclamacao') is not null then
    execute 'select count(*) from public.reclamacao' into v_total;
    if v_total > 0 then
      raise exception 'Existem % reclamações gravadas. Guarde uma cópia de public.reclamacao e public.reclamacao_proposta antes de decidir.', v_total;
    end if;
  end if;

  select count(*) into v_total from public.solicitacao_aluguel where status = 'em_reclamacao';
  if v_total > 0 then
    raise exception 'Existem % aluguéis em reclamação.', v_total;
  end if;

  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'users' and column_name = 'restrito_por_acordo_desde'
  ) then
    execute 'select count(*) from public.users where restrito_por_acordo_desde is not null' into v_total;
    if v_total > 0 then
      raise exception 'Existem % contas restritas por acordo descumprido.', v_total;
    end if;
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- Modelo e Termos
-- -----------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from public.modelo_contrato m where m.versao = 'v3' and m.vigente) then
    update public.modelo_contrato set vigente = false where versao = 'v3';
    update public.modelo_contrato set vigente = true where versao = 'v2';
  end if;

  if not exists (select 1 from public.contrato_aluguel c where c.versao_modelo = 'v3') then
    delete from public.modelo_contrato where versao = 'v3' and not vigente;
  end if;
end $$;

create or replace function public.termos_versao_vigente()
returns text
language sql immutable
set search_path = ''
as $$
  select '2026-12-v2'::text;
$$;
revoke all on function public.termos_versao_vigente() from public, anon, authenticated;
grant execute on function public.termos_versao_vigente() to anon, authenticated;

-- -----------------------------------------------------------------------------
-- Funções nas versões anteriores
-- -----------------------------------------------------------------------------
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
    and s.status in ('aprovado', 'aguardando_entrega', 'em_andamento', 'aguardando_devolucao');
$$;

create or replace function privado.status_pago(p_status text)
returns boolean
language sql immutable
set search_path = ''
as $$
  select coalesce(p_status in ('aprovado', 'aguardando_entrega', 'em_andamento', 'aguardando_devolucao', 'concluido'), false);
$$;
revoke all on function privado.status_pago(text) from public, anon, authenticated, service_role;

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
                       'aguardando_entrega', 'em_andamento', 'aguardando_devolucao')
      and (s.idlocador = p_iduser
           or s.idlocatario = p_iduser
           or (u.auth_id is not null and i.idlocador = u.auth_id))
  );
$$;
revoke all on function privado.usuario_tem_aluguel_ativo(bigint) from public, anon, authenticated, service_role;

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
        and s.status in ('pendente', 'aguardando_pagamento', 'aprovado', 'aguardando_entrega', 'em_andamento', 'aguardando_devolucao')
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
        and s.status in ('pendente', 'aguardando_pagamento', 'aprovado', 'aguardando_entrega', 'em_andamento', 'aguardando_devolucao')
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
    new.disponivel := not exists (
      select 1 from public.solicitacao_aluguel s
      where s.iditem = new.iditem
        and s.eh_moderacao = false
        and s.status in ('aguardando_pagamento', 'aprovado', 'aguardando_entrega', 'em_andamento', 'aguardando_devolucao')
    );
  end if;

  if new.excluido_em is not null then
    new.disponivel := false;
  end if;

  return new;
end;
$$;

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
        and s.status in ('pendente', 'aguardando_pagamento', 'aprovado', 'aguardando_entrega', 'em_andamento', 'aguardando_devolucao')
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
       and old.status in ('aguardando_pagamento', 'aprovado', 'aguardando_entrega', 'em_andamento', 'aguardando_devolucao') then
      raise exception 'Não é possível excluir uma solicitação de aluguel ativa'
        using errcode = '42501';
    end if;
  end if;
  return old;
end;
$$;

create or replace function public.datas_reservadas_item(p_iditem integer)
returns table (data_inicio_prevista date, data_fim_prevista date)
language sql stable security definer
set search_path = public
as $$
  select s.data_inicio_prevista, s.data_fim_prevista
  from public.solicitacao_aluguel s
  where s.iditem = p_iditem
    and s.eh_moderacao = false
    and s.status in ('aguardando_pagamento', 'aprovado', 'aguardando_entrega', 'em_andamento', 'aguardando_devolucao')
    and s.data_fim_prevista >= public.hoje_brasilia()
  order by s.data_inicio_prevista;
$$;

create or replace function public.fn_atualiza_disponivel_item()
returns trigger
language plpgsql security definer
set search_path = public
as $$
declare
  v_iditem integer := coalesce(new.iditem, old.iditem);
  v_tem_ativo boolean;
begin
  if coalesce(new.eh_moderacao, old.eh_moderacao, false) or v_iditem is null then
    return coalesce(new, old);
  end if;

  select exists (
    select 1
    from public.solicitacao_aluguel s
    where s.iditem = v_iditem
      and s.eh_moderacao = false
      and s.status in ('aguardando_pagamento', 'aprovado', 'aguardando_entrega', 'em_andamento', 'aguardando_devolucao')
  ) into v_tem_ativo;

  update public.item
  set disponivel = not v_tem_ativo
  where iditem = v_iditem;

  return coalesce(new, old);
end;
$$;

-- Aceitar pedido: versão de 20261222_evidencias_maquina_estados.sql (o aceite
-- não olha a reclamação).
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
  'Máquina de estados do aluguel. security invoker de propósito (#187); exige conta Mercado Pago ativa ao aceitar; contrato v2+ exige as provas (evidencias_completas) na entrega, no recebimento e na devolução.';

-- -----------------------------------------------------------------------------
-- Objetos novos
-- -----------------------------------------------------------------------------
drop trigger if exists trg_reclamacao_disponibilidade on public.reclamacao;
drop function if exists privado.fn_reclamacao_disponibilidade();
drop function if exists public.item_ocupado(integer);
drop function if exists privado.reclamacao_retem_item(integer);
drop function if exists public.teto_reclamacao_centavos(integer, text, text[], date);
drop function if exists public.dias_atraso_aluguel(integer, date);

alter table public.evidencia drop constraint if exists evidencia_idreclamacao_fkey;
drop index if exists public.evidencia_idreclamacao_idx;
drop table if exists public.reclamacao_proposta;
drop table if exists public.reclamacao;

drop trigger if exists trg_users_restricao_protege on public.users;
drop function if exists privado.fn_users_restricao_protege();
alter table public.users drop column if exists restrito_por_acordo_desde;

drop trigger if exists trg_solicitacao_marcos on public.solicitacao_aluguel;
drop function if exists privado.fn_solicitacao_marcos();
alter table public.solicitacao_aluguel
  drop column if exists entrega_registrada_em,
  drop column if exists recebido_em,
  drop column if exists devolucao_informada_em;

alter table public.solicitacao_aluguel
  drop constraint if exists solicitacao_aluguel_status_check;
alter table public.solicitacao_aluguel
  add constraint solicitacao_aluguel_status_check
  check (status in ('pendente','aprovado','aguardando_pagamento','rejeitado','cancelado',
                    'aguardando_entrega','em_andamento','aguardando_devolucao','concluido'));

notify pgrst, 'reload schema';

commit;
