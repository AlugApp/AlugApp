-- =============================================================================
-- Pix pago com saldo da conta Mercado Pago
-- =============================================================================
-- O checkout de Pix (Checkout Pro) também mostra o saldo da conta Mercado Pago
-- para quem está logado. mp_processar_pagamento_server recusava esse pagamento
-- como "divergencia_metodo" (crítico): o Mercado Pago aprovava, mas o pedido
-- ficava em "Aguardando pagamento".
--
-- Mudanças em mp_processar_pagamento_server (parte da versão de
-- 20261220_taxa_paga_pelo_locador.sql):
-- 1. Checkout de Pix aceita pagamento com saldo (account_money). Cartão e
--    boleto num checkout de Pix continuam recusados, e o checkout de saldo
--    continua aceitando só saldo.
-- 2. Quando isso acontece, grava um aviso "pix_pago_com_saldo" (info) em
--    mp_alertas, com a tarifa estimada e a real, sem bloquear.
-- 3. Valor de um checkout anterior pago com saldo também casa com um checkout
--    de Pix do mesmo pedido (preferindo o checkout do mesmo meio).
--
-- Também cria privado.mp_reprocessar_pix_pago_com_saldo(p_idsolicitacao) e a
-- roda uma vez: os pagamentos já travados por esse motivo (alerta aberto,
-- pagamento aprovado, transação pendente, pedido aguardando pagamento) passam
-- de novo pela regra corrigida, com os dados que o próprio servidor gravou em
-- public.pagamento; o alerta de divergência é marcado como resolvido.
--
-- O "z" no nome mantém esta migration depois de 20261220_taxa_paga_pelo_locador
-- e antes de 20261221. Não muda assinatura, retorno nem permissões da função.
-- Pode rodar mais de uma vez.
-- Teste: supabase/testes/teste_pix_pago_com_saldo.sql
-- Desfazer: supabase/rollback/20261220_z_pix_pago_com_saldo_rollback.sql
-- =============================================================================

begin;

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
    return jsonb_build_object('ok', true, 'idempotent_noop', true, 'event_key', v_event_key);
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

  -- Valida valor em centavos inteiros e moeda BRL
  if upper(coalesce(p_currency_id, '')) <> 'BRL'
     or (p_amount_centavos <> v_trans.valor_esperado_centavos and not v_valor_de_preferencia) then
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
       and (v_tipo_norm = 'account_money' or v_metodo_norm = 'account_money') then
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
  if p_mp_status = 'approved'
     and v_trans.status_pagamento in ('pago', 'reembolsado_parcial')
     and v_trans.mp_payment_id_aprovado is not null
     and v_trans.mp_payment_id_aprovado <> p_mp_payment_id then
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

  v_novo_status_trans := v_trans.status_pagamento;
  v_novo_status_sol   := v_sol.status;

  if p_mp_status in ('pending', 'in_process', 'authorized') then
    null;

  elsif p_mp_status = 'approved' then
    if coalesce(p_refunded_centavos, 0) > 0 and coalesce(p_refunded_centavos, 0) < p_amount_centavos then
      v_novo_status_trans := 'reembolsado_parcial';
      insert into public.mp_alertas (tipo, severidade, idsolicitacao, mp_payment_id, detalhes)
      values (
        'reembolso_parcial',
        'warning',
        v_sol.idsolicitacao,
        p_mp_payment_id,
        jsonb_build_object('valor_centavos', p_amount_centavos, 'refunded_centavos', p_refunded_centavos)
      );
    elsif v_trans.status_pagamento = 'pendente' then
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
-- Reprocessa pagamentos já travados por esse motivo
-- -----------------------------------------------------------------------------
-- Só postgres roda (nenhum papel do app tem execute). p_idsolicitacao limita a
-- um pedido; nulo = todos os travados. Devolve quantos pedidos foram liberados.
create or replace function privado.mp_reprocessar_pix_pago_com_saldo(p_idsolicitacao integer default null)
returns integer
language plpgsql
set search_path = public
as $$
declare
  r          record;
  v_res      jsonb;
  v_liberados integer := 0;
begin
  for r in
    select distinct on (pg.mp_payment_id)
           pg.mp_payment_id, pg.status_detail, pg.valor_centavos, pg.valor_reembolsado_centavos,
           pg.moeda, pg.metodo_pagamento, pg.tipo_pagamento, pg.live_mode, pg.pago_em,
           pg.cartao_ultimos4, pg.taxa_gateway_real_centavos, pg.total_pago_com_juros_centavos,
           s.codigo_referencia::text as referencia
    from public.mp_alertas a
    join public.pagamento pg on pg.mp_payment_id = a.mp_payment_id
                            and pg.idsolicitacao = a.idsolicitacao
    join public.solicitacao_aluguel s on s.idsolicitacao = a.idsolicitacao
    join public.transacao_aluguel t on t.idsolicitacao = a.idsolicitacao
    where a.tipo = 'divergencia_metodo'
      and not a.resolvido
      and a.detalhes ->> 'metodo_esperado' = 'pix'
      and a.detalhes ->> 'tipo_mp_recebido' = 'account_money'
      and (p_idsolicitacao is null or a.idsolicitacao = p_idsolicitacao)
      and pg.status_mp = 'approved'
      and t.status_pagamento = 'pendente'
      and t.mp_payment_id_aprovado is null
      and s.status = 'aguardando_pagamento'
    order by pg.mp_payment_id
  loop
    -- A marca de idempotência deste evento (gravada quando ele foi recusado)
    -- sai para o evento passar de novo; a função a grava outra vez.
    delete from public.webhook_eventos
    where provider = 'mercadopago'
      and event_key = r.mp_payment_id || ':approved:' || coalesce(r.valor_reembolsado_centavos, 0)::text;

    v_res := public.mp_processar_pagamento_server(
      r.referencia, r.mp_payment_id, 'approved', r.status_detail, r.valor_centavos,
      coalesce(r.valor_reembolsado_centavos, 0), r.moeda, r.metodo_pagamento, r.tipo_pagamento,
      r.live_mode, r.pago_em, r.cartao_ultimos4, r.taxa_gateway_real_centavos, null,
      r.total_pago_com_juros_centavos);

    if v_res ->> 'status_pagamento' = 'pago' then
      update public.mp_alertas
      set resolvido = true
      where tipo = 'divergencia_metodo'
        and mp_payment_id = r.mp_payment_id
        and not resolvido;
      v_liberados := v_liberados + 1;
    end if;
  end loop;

  return v_liberados;
end;
$$;

revoke all on function privado.mp_reprocessar_pix_pago_com_saldo(integer) from public, anon, authenticated, service_role;

select privado.mp_reprocessar_pix_pago_com_saldo(null) as pedidos_liberados;

notify pgrst, 'reload schema';

commit;
