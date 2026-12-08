-- =============================================================================
-- Teste de 20261220_z_pix_pago_com_saldo.sql
-- =============================================================================
-- Rodar no Supabase: SQL Editor > New query > colar tudo > Run.
-- Roda como postgres, chamando mp_processar_pagamento_server como o
-- mp-webhook-worker faz (sem chamar o Mercado Pago).
-- O script só cria e altera linhas próprias: usuários de teste (auth.users e
-- users, e-mail @exemplo.invalid, CPF válido gerado aqui), conta Mercado Pago
-- fictícia, anúncio, pedido, transação, checkouts, pagamentos, alertas e
-- marcas de idempotência com ids "teste-pix-saldo-...". Nenhuma linha que já
-- existe é alterada (o reprocessamento é chamado só para o pedido de teste).
-- Cada caso roda dentro de um sub-bloco que termina com errcode 'P0001' e é
-- desfeito, então nada fica gravado, mesmo que algo falhe. Pode rodar em
-- produção.
-- Resultado: tabela com uma linha por teste (OK / FALHOU). Antes da migration
-- os casos 1, 5 e 6 dão FALHOU.
-- Pré-requisito: pelo menos 1 categoria.
-- =============================================================================

create temp table if not exists resultado_pix_saldo (
  ordem int, teste text, esperado text, obtido text, situacao text
);
truncate resultado_pix_saldo;

-- Devolve um CPF válido (só dígitos) que nenhum perfil usa.
create or replace function pg_temp.teste_cpf_livre()
returns text
language plpgsql
as $$
declare
  v_cpf  text;
  v_soma integer;
begin
  loop
    v_cpf := lpad((floor(random() * 1000000000))::bigint::text, 9, '0');
    v_soma := 0;
    for k in 1 .. 9 loop
      v_soma := v_soma + substr(v_cpf, k, 1)::int * (11 - k);
    end loop;
    v_cpf := v_cpf || (case when v_soma % 11 < 2 then 0 else 11 - v_soma % 11 end)::text;
    v_soma := 0;
    for k in 1 .. 10 loop
      v_soma := v_soma + substr(v_cpf, k, 1)::int * (12 - k);
    end loop;
    v_cpf := v_cpf || (case when v_soma % 11 < 2 then 0 else 11 - v_soma % 11 end)::text;
    exit when privado.cpf_valido(v_cpf)
      and not exists (select 1 from public.users u where u.cpf_hash = privado.hash_cpf(v_cpf));
  end loop;
  return v_cpf;
end;
$$;

-- Cria um usuário de teste (auth.users + users) e devolve id e auth_id.
create or replace function pg_temp.teste_criar_usuario(
  p_nome   text,
  out o_id   bigint,
  out o_auth uuid
)
language plpgsql
as $$
declare
  v_email text;
begin
  o_auth := gen_random_uuid();
  v_email := 'teste.pix.saldo.' || replace(o_auth::text, '-', '') || '@exemplo.invalid';

  insert into auth.users (id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data,
                          created_at, updated_at)
  values (o_auth, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          v_email, '{}'::jsonb, '{}'::jsonb, now(), now());

  insert into public.users (auth_id, "fullName", email, cpf, "birthDate", phone, gender,
                            cep, rua, numero, bairro, cidade, estado, created_at, is_banned)
  values (o_auth, p_nome, v_email, pg_temp.teste_cpf_livre(), date '1990-01-01',
          '(00) 9' || lpad((floor(random() * 10000))::int::text, 4, '0')
            || '-' || lpad((floor(random() * 10000))::int::text, 4, '0'),
          'other', '00000-000', 'Rua de Teste', '1', 'Centro', 'Brasília', 'DF', now(), false)
  returning id into o_id;
end;
$$;

-- Pedido de teste aguardando pagamento, com a transação do checkout atual
-- (meio p_metodo, valor p_valor em centavos), como mp-criar-pagamento grava.
create or replace function pg_temp.teste_pedido(
  p_metodo  text,
  p_valor   bigint,
  out o_sol   integer,
  out o_ref   text,
  out o_trans bigint,
  out o_locatario bigint
)
language plpgsql
as $$
declare
  a_id bigint; a_auth uuid;
  b_id bigint; b_auth uuid;
  v_cat  integer;
  v_item integer;
  v_ini  date := public.hoje_brasilia() + 10;
  v_fim  date := public.hoje_brasilia() + 13;  -- 3 diárias de R$ 25,00
begin
  select c.idcategoria into v_cat from public.categoria c order by c.idcategoria limit 1;
  if v_cat is null then
    raise exception 'É necessária 1 categoria para o teste';
  end if;

  select * into a_id, a_auth from pg_temp.teste_criar_usuario('Lia Teste Pix Saldo');
  select * into b_id, b_auth from pg_temp.teste_criar_usuario('Beto Teste Pix Saldo');

  insert into privado.contas_recebedor (idusuario, gateway, external_account_id, status)
  values (a_id, 'mercadopago', 'teste-pix-saldo-' || a_id, 'ativa');

  insert into public.item (nome, descricao, idcategoria, valor_aluguel_diario, idlocador, estado, disponivel)
  values ('Item teste pix saldo', 'teste', v_cat, 25, a_auth, 'Novo', true)
  returning iditem into v_item;

  insert into public.solicitacao_aluguel (iditem, idlocador, idlocatario, data_inicio_prevista,
                                          data_fim_prevista, valor_total_previsto, status)
  values (v_item, a_id, b_id, v_ini, v_fim, 75, 'pendente')
  returning idsolicitacao into o_sol;

  update public.solicitacao_aluguel set status = 'aguardando_pagamento' where idsolicitacao = o_sol;

  select s.codigo_referencia::text into o_ref
  from public.solicitacao_aluguel s where s.idsolicitacao = o_sol;

  insert into public.transacao_aluguel (idsolicitacao, iditem, idlocador, idlocatario,
                                        external_reference, valor_esperado_centavos, valor_locador_centavos,
                                        taxa_alugapp_centavos, taxa_gateway_estimada_centavos,
                                        metodo_escolhido, moeda, status_pagamento,
                                        data_inicio_real, data_fim_real, valor_final)
  values (o_sol, v_item, a_id, b_id, o_ref, p_valor, 6750, 750, p_valor - 7500,
          p_metodo, 'BRL', 'pendente', v_ini, v_fim, 75)
  returning idtransacao into o_trans;

  o_locatario := b_id;
end;
$$;

-- Estado do pedido: transação / pedido / alertas (tipo:severidade[:resolvido]).
create or replace function pg_temp.teste_estado(p_sol integer)
returns text
language sql
as $$
  select t.status_pagamento || ' / ' || s.status || ' / '
         || coalesce((select string_agg(a.tipo || ':' || a.severidade
                                        || case when a.resolvido then ':resolvido' else '' end,
                                        ', ' order by a.tipo)
                      from public.mp_alertas a where a.idsolicitacao = p_sol), 'sem alerta')
  from public.solicitacao_aluguel s
  join public.transacao_aluguel t on t.idsolicitacao = s.idsolicitacao
  where s.idsolicitacao = p_sol;
$$;

do $$
declare
  v_sol   integer;
  v_ref   text;
  v_trans bigint;
  v_loc   bigint;
  v_pid   text;
  v_n1    integer;
  v_n2    integer;
  v_txt   text;
  r text[] := '{}';
begin
  reset role;
  perform set_config('request.jwt.claims', '', false);
  perform set_config('request.jwt.claim.sub', '', false);

  -- 1. Checkout de Pix pago com saldo da conta Mercado Pago: aceito, com aviso.
  begin
    select * into v_sol, v_ref, v_trans, v_loc from pg_temp.teste_pedido('pix', 7575);
    perform public.mp_processar_pagamento_server(
      v_ref, 'teste-pix-saldo-' || v_sol || '-1', 'approved', 'accredited', 7575, 0, 'BRL',
      'account_money', 'account_money', false, now(), null, 374, null, null);
    raise exception using errcode = 'P0001', message = pg_temp.teste_estado(v_sol);
  exception when others then
    r := r || array['Checkout de Pix pago com saldo', 'pago / aprovado / pix_pago_com_saldo:info', sqlerrm];
  end;

  -- 2. Checkout de Pix pago com Pix: como antes.
  begin
    select * into v_sol, v_ref, v_trans, v_loc from pg_temp.teste_pedido('pix', 7575);
    perform public.mp_processar_pagamento_server(
      v_ref, 'teste-pix-saldo-' || v_sol || '-2', 'approved', 'accredited', 7575, 0, 'BRL',
      'pix', 'bank_transfer', false, now(), null, 75, null, null);
    raise exception using errcode = 'P0001', message = pg_temp.teste_estado(v_sol);
  exception when others then
    r := r || array['Checkout de Pix pago com Pix', 'pago / aprovado / sem alerta', sqlerrm];
  end;

  -- 3. Checkout de Pix pago com cartão: continua recusado.
  begin
    select * into v_sol, v_ref, v_trans, v_loc from pg_temp.teste_pedido('pix', 7575);
    perform public.mp_processar_pagamento_server(
      v_ref, 'teste-pix-saldo-' || v_sol || '-3', 'approved', 'accredited', 7575, 0, 'BRL',
      'visa', 'credit_card', false, now(), '1234', 374, null, null);
    raise exception using errcode = 'P0001', message = pg_temp.teste_estado(v_sol);
  exception when others then
    r := r || array['Checkout de Pix pago com cartão', 'pendente / aguardando_pagamento / divergencia_metodo:critical', sqlerrm];
  end;

  -- 4. Checkout de saldo pago com Pix: continua recusado.
  begin
    select * into v_sol, v_ref, v_trans, v_loc from pg_temp.teste_pedido('saldo_mp', 7874);
    perform public.mp_processar_pagamento_server(
      v_ref, 'teste-pix-saldo-' || v_sol || '-4', 'approved', 'accredited', 7874, 0, 'BRL',
      'pix', 'bank_transfer', false, now(), null, 75, null, null);
    raise exception using errcode = 'P0001', message = pg_temp.teste_estado(v_sol);
  exception when others then
    r := r || array['Checkout de saldo pago com Pix', 'pendente / aguardando_pagamento / divergencia_metodo:critical', sqlerrm];
  end;

  -- 5. Pix antigo (R$ 75,75) pago com saldo depois de abrir um checkout de
  --    cartão (R$ 78,74): aceito pelo valor do checkout de Pix.
  begin
    select * into v_sol, v_ref, v_trans, v_loc from pg_temp.teste_pedido('cartao_credito', 7874);
    insert into public.pagamento (idtransacao, idsolicitacao, idlocatario, mp_preference_id, gateway,
                                  metodo_escolhido, valor_locador_centavos, taxa_alugapp_centavos,
                                  taxa_gateway_estimada_centavos, status_mp, valor_centavos,
                                  valor_reembolsado_centavos, moeda, live_mode, duplicidade_detectada,
                                  divergencia_detectada, atualizado_em)
    values (v_trans, v_sol, v_loc, 'teste-pix-saldo-pref-' || v_sol, 'mercadopago',
            'pix', 6750, 750, 75, 'pending', 7575, 0, 'BRL', false, false, false, now() - interval '5 minutes');
    perform public.mp_processar_pagamento_server(
      v_ref, 'teste-pix-saldo-' || v_sol || '-5', 'approved', 'accredited', 7575, 0, 'BRL',
      'account_money', 'account_money', false, now(), null, 374, null, null);
    select pg_temp.teste_estado(v_sol) || ' / ' || t.metodo_escolhido || ' / ' || t.valor_esperado_centavos
      into v_txt
    from public.transacao_aluguel t where t.idtransacao = v_trans;
    raise exception using errcode = 'P0001', message = v_txt;
  exception when others then
    r := r || array['Pix antigo pago com saldo depois de abrir cartão',
                    'pago / aprovado / pix_pago_com_saldo:info / pix / 7575', sqlerrm];
  end;

  -- 6. Pagamento já travado pela regra antiga: o reprocessamento libera uma vez
  --    (a segunda chamada não faz nada).
  begin
    select * into v_sol, v_ref, v_trans, v_loc from pg_temp.teste_pedido('pix', 7575);
    v_pid := 'teste-pix-saldo-' || v_sol || '-6';
    -- Como a regra antiga deixou: checkout pago gravado, alerta crítico aberto,
    -- marca de idempotência do evento, transação pendente.
    insert into public.pagamento (idtransacao, idsolicitacao, idlocatario, mp_payment_id, gateway,
                                  metodo_escolhido, valor_locador_centavos, taxa_alugapp_centavos,
                                  taxa_gateway_estimada_centavos, taxa_gateway_real_centavos,
                                  status_mp, status_detail, valor_centavos, valor_reembolsado_centavos,
                                  moeda, metodo_pagamento, tipo_pagamento, live_mode,
                                  duplicidade_detectada, divergencia_detectada, pago_em, atualizado_em)
    values (v_trans, v_sol, v_loc, v_pid, 'mercadopago',
            'pix', 6750, 750, 75, 374,
            'approved', 'accredited', 7575, 0,
            'BRL', 'account_money', 'account_money', false,
            false, true, now(), now());
    insert into public.mp_alertas (tipo, severidade, idsolicitacao, mp_payment_id, detalhes)
    values ('divergencia_metodo', 'critical', v_sol, v_pid,
            jsonb_build_object('metodo_esperado', 'pix', 'tipo_mp_recebido', 'account_money',
                               'metodo_mp_recebido', 'account_money', 'valor_centavos', 7575));
    insert into public.webhook_eventos (provider, event_key, mp_payment_id, mp_status, refunded_centavos)
    values ('mercadopago', v_pid || ':approved:0', v_pid, 'approved', 0);

    v_n1 := privado.mp_reprocessar_pix_pago_com_saldo(v_sol);
    v_n2 := privado.mp_reprocessar_pix_pago_com_saldo(v_sol);
    select v_n1 || ' / ' || v_n2 || ' / ' || pg_temp.teste_estado(v_sol)
           || ' / ' || case when t.mp_payment_id_aprovado = v_pid and t.valor_pago_centavos = 7575
                            then 'pagamento gravado' else 'pagamento não gravado' end
      into v_txt
    from public.transacao_aluguel t where t.idtransacao = v_trans;
    raise exception using errcode = 'P0001', message = v_txt;
  exception when others then
    r := r || array['Reprocessar pagamento travado pela regra antiga',
                    '1 / 0 / pago / aprovado / divergencia_metodo:critical:resolvido, pix_pago_com_saldo:info / pagamento gravado',
                    sqlerrm];
  end;

  reset role;
  for i in 1 .. coalesce(array_length(r, 1), 0) / 3 loop
    insert into resultado_pix_saldo values (
      i, r[(i - 1) * 3 + 1], r[(i - 1) * 3 + 2], r[(i - 1) * 3 + 3],
      case when r[(i - 1) * 3 + 2] = r[(i - 1) * 3 + 3] then 'OK' else 'FALHOU' end
    );
  end loop;
end $$;

-- Garante que nada do teste ficou gravado.
insert into resultado_pix_saldo
select 99, 'Nada do teste ficou gravado', '0',
       ((select count(*) from public.users where email like 'teste.pix.saldo.%@exemplo.invalid')
        + (select count(*) from public.pagamento where mp_payment_id like 'teste-pix-saldo-%'
                                                  or mp_preference_id like 'teste-pix-saldo-%')
        + (select count(*) from public.webhook_eventos where event_key like 'teste-pix-saldo-%'))::text,
       null;
update resultado_pix_saldo set situacao = case when esperado = obtido then 'OK' else 'FALHOU' end
where ordem = 99;

select teste, esperado, obtido, situacao
from resultado_pix_saldo
order by ordem;
