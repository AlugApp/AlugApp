-- =============================================================================
-- Teste da reclamação (Entrega 3)
-- =============================================================================
-- Rodar no Supabase, depois de aplicar as migrations da Entrega 3
-- (20261223_reclamacao_base.sql em diante): SQL Editor > New query > colar
-- tudo > Run.
-- Simula os papéis com os mesmos mecanismos da API (role + JWT):
--   * visitante (anon);
--   * usuários logados (não administradores, não banidos) criados pelo próprio
--     script; o administrador é simulado pelo JWT de um deles;
--   * servidor: service_role com JWT de service_role (Edge Functions) e o
--     postgres sem JWT (SQL Editor, pg_cron).
-- O script só cria e altera linhas próprias: usuários de teste (auth.users e
-- users, e-mail @exemplo.invalid, CPF válido gerado aqui), anúncios, pedidos
-- (com o contrato do modelo vigente), provas (só linhas de public.evidencia,
-- nenhum arquivo), reclamações, propostas e, nas seções de dinheiro,
-- transação, pagamentos e alertas de teste dos próprios pedidos (ids de
-- pagamento de 20 dígitos começando por 7000000; os do Mercado Pago têm bem
-- menos). Nas seções 1 e 3, a conta Mercado Pago de teste do locador de
-- teste (privado.contas_recebedor, sem token); na 3, também notificações de
-- teste na fila do webhook (mp_webhook_queue), com os ids de pagamento de
-- teste, que nunca são gravadas. Na seção 4, também dossiês e avisos
-- de prazo dos próprios pedidos;
-- as contas de teste são anonimizadas (privado.anonimizar_usuario) e os jobs
-- rodam pelas funções internas com a lista dos próprios pedidos e contas; a
-- guarda de 5 anos apaga só registros dos próprios pedidos (apagar prova e
-- contrato exige o SQL Editor, conectado como postgres). Nenhuma linha que já
-- existe é alterada. As listas de acordos-executar (o que executar, os
-- vencidos) são chamadas pelas funções internas só com os próprios pedidos:
-- os estornos automáticos criados a partir de alertas e as reservas
-- (processando_ate) só tocam linhas do teste. As "viagens no tempo" são
-- updates de datas das próprias linhas. Cada seção roda dentro de um
-- sub-bloco que termina com errcode 'P0001' e é desfeito, então nada fica
-- gravado, mesmo que algo falhe. Pode rodar em produção.
-- Resultado: tabela com uma linha por teste (OK / FALHOU), na ordem das seções.
-- Cada seção termina com a linha "Seção N executada até o fim" (esperado ok).
-- Se a seção parou no meio, essa linha traz o erro; se a linha nem existir, o
-- fim do script a grava como "ausente" (FALHOU).
-- As mensagens esperadas são cópias das das migrations da Entrega 3.
-- Linhas "servidor (service_role)" usam set role service_role: se vier
-- "permission denied to set role", o teste não rodou (não é falha da
-- migration).
-- Depois desta entrega, a seção 1 de teste_provas.sql (Entrega 2) mostra o
-- modelo v3 e os Termos v3 no lugar do v2: é o esperado. Depois da
-- 20270101_termos_v4 (Entrega 4), ela mostra os Termos v4, também esperado.
-- Pré-requisito: pelo menos 1 categoria.
--
-- Seções (cada uma é um bloco do $$ ... $$ e numera a partir de N*100):
--   1. Base: status, marcos, tetos, tabelas, disponibilidade, aceite com o
--      item retido pela reclamação, contrato v3 (20261223_reclamacao_base)
--   2. Rito: abrir, propor, aceitar, recusar, devolução contestável,
--      acrescentar dano, pausa (20261224_reclamacao_rito)
--   3. Dinheiro: indenização (meio e tarifa reais, líquido abaixo do acordo,
--      paga pelo app com o por fora sem resposta), estorno do acordo (feito
--      pelo MP com o por fora sem resposta: pagamento em dobro), por fora,
--      descumprimento (só com o prazo vencido há mais de 1 h), restrição e
--      quitação, estorno automático, desistência em aberto (inclusive com o
--      recebimento do por fora negado, que o locador pode tentar de novo, e
--      com o reembolso no MP e o por fora sem resposta), disputa no MP,
--      pagamento duplicado (20261225_reclamacao_dinheiro)
--   4. Prazos e guarda: confirmação e conclusão automáticas, devolução não
--      contestada, propostas vencidas, lembretes, nenhum job marca
--      descumprimento, guarda dos arquivos, aviso 30 dias antes de apagar
--      as provas, guarda de 5 anos, cpf_hash (o estorno com o recebimento
--      do por fora negado conta como em aberto) (20261226_jobs_protecao)
--   5. Restrição da conta: quem está restrito não pede, não aceita, não
--      anuncia, não renova anúncio e a prévia recusa; edita o anúncio, usa o
--      Chat, cancela e rejeita pedido, paga por fora, tenta o estorno de novo
--      e leva até o fim um aluguel já aprovado; anúncio de dono restrito não
--      recebe pedido e quem esperava resposta nele é avisado; pedido de quem
--      ficou restrito não é aceito; quitação; remoção pelo administrador
--      (dívida dispensada não restringe; descumprimento novo, mesmo no mesmo
--      instante da remoção, restringe) (20261227_restricao_conta)
-- =============================================================================

create temp table if not exists resultado_reclamacao (
  ordem int, secao text, papel text, teste text, esperado text, obtido text, situacao text
);
truncate resultado_reclamacao;

-- Devolve um CPF válido (só dígitos) que nenhum perfil usa. Rodar como postgres
-- (lê privado.cpf_valido e privado.hash_cpf).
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

-- Cria um usuário de teste (auth.users + users) e devolve id, auth_id, e-mail e
-- CPF. Em produção, users tem NOT NULL em "fullName", email, cpf, "birthDate",
-- phone, gender, created_at e is_banned. p_com_cpf só por compatibilidade
-- (passe true). Só é chamada, como postgres, dentro dos sub-blocos desfeitos.
create or replace function pg_temp.teste_criar_usuario(
  p_nome    text,
  p_com_cpf boolean,
  out o_id    bigint,
  out o_auth  uuid,
  out o_email text,
  out o_cpf   text
)
language plpgsql
as $$
begin
  o_cpf := pg_temp.teste_cpf_livre();
  o_auth := gen_random_uuid();
  o_email := 'teste.reclamacao.' || replace(o_auth::text, '-', '') || '@exemplo.invalid';

  insert into auth.users (id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data,
                          created_at, updated_at)
  values (o_auth, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          o_email, '{}'::jsonb, '{}'::jsonb, now(), now());

  insert into public.users (auth_id, "fullName", email, cpf, "birthDate", phone, gender,
                            cep, rua, numero, bairro, cidade, estado, created_at, is_banned)
  values (o_auth, p_nome, o_email, o_cpf, date '1990-01-01',
          '(00) 9' || lpad((floor(random() * 10000))::int::text, 4, '0')
            || '-' || lpad((floor(random() * 10000))::int::text, 4, '0'),
          'other', '00000-000', 'Rua de Teste', '1', 'Centro', 'Brasília', 'DF', now(), false)
  returning id into o_id;
end;
$$;

-- JWT da requisição: de um usuário (p_auth), de administrador (p_admin) ou
-- nenhum (p_auth nulo: servidor no SQL Editor). Chamar como postgres; o papel
-- (set role) é trocado no bloco que chama.
create or replace function pg_temp.teste_jwt(p_auth uuid, p_email text, p_admin boolean default false)
returns void
language plpgsql
as $$
begin
  if p_auth is null then
    perform set_config('request.jwt.claims', '', false);
  elsif p_admin then
    perform set_config('request.jwt.claims',
      json_build_object('sub', p_auth, 'role', 'authenticated', 'email', p_email,
                        'app_metadata', json_build_object('role', 'admin'))::text, false);
  else
    perform set_config('request.jwt.claims',
      json_build_object('sub', p_auth, 'role', 'authenticated', 'email', p_email)::text, false);
  end if;
  perform set_config('request.jwt.claim.sub', coalesce(p_auth::text, ''), false);
end;
$$;

-- JWT de service_role (Edge Functions). O papel é trocado no bloco que chama.
create or replace function pg_temp.teste_jwt_servidor()
returns void
language plpgsql
as $$
begin
  perform set_config('request.jwt.claims', '{"role":"service_role"}', false);
  perform set_config('request.jwt.claim.sub', '', false);
end;
$$;

-- Anúncio de teste gravado como servidor (dono p_dono = auth_id), completo
-- para receber pedidos. Diária R$ 25,00 (diária de atraso igual), reposição
-- R$ 1.500,00.
create or replace function pg_temp.teste_item(p_dono uuid, p_video boolean)
returns integer
language plpgsql
as $$
declare
  v_cat  integer;
  v_item integer;
begin
  select c.idcategoria into v_cat from public.categoria c order by c.idcategoria limit 1;
  if v_cat is null then
    raise exception 'É necessária 1 categoria para o teste' using errcode = '55000';
  end if;

  insert into public.item (nome, descricao, idcategoria, valor_aluguel_diario, idlocador, estado,
                           valor_reposicao, aviso_sem_caucao_aceito_em, disponivel, exige_video)
  values (case when p_video then 'Câmera teste reclamação' else 'Furadeira teste reclamação' end,
          'teste', v_cat, 25, p_dono, 'Novo', 1500, now(), true, p_video)
  returning iditem into v_item;
  return v_item;
end;
$$;

-- Pedido de teste gravado como servidor (status pendente), de daqui a 10 dias
-- a daqui a 13 (R$ 75,00), com o contrato do modelo vigente, pelo mesmo
-- caminho do app (o gatilho regenera o texto e confere o hash). Valores
-- congelados: aluguel 7500, reposição 150000, diária de atraso 2500.
create or replace function pg_temp.teste_pedido(p_item integer, p_locador bigint, p_locatario bigint)
returns integer
language plpgsql
as $$
declare
  v_ini    date := public.hoje_brasilia() + 10;
  v_fim    date := public.hoje_brasilia() + 13;
  v_versao text;
  v_texto  text;
  v_sol    integer;
begin
  select m.versao into v_versao from public.modelo_contrato m where m.vigente;
  v_texto := privado.montar_texto_contrato(v_versao, p_item, v_ini, v_fim, p_locatario);

  insert into public.solicitacao_aluguel (iditem, idlocador, idlocatario, data_inicio_prevista,
                                          data_fim_prevista, valor_total_previsto, status, hash_contrato_visto)
  values (p_item, p_locador, p_locatario, v_ini, v_fim, 75, 'pendente', privado.hash_texto(v_texto))
  returning idsolicitacao into v_sol;

  return v_sol;
end;
$$;

-- Aluguel de teste num anúncio próprio, levado pelo servidor até p_status
-- (pendente, aprovado, aguardando_entrega, em_andamento ou
-- aguardando_devolucao), passando pelas transições (os marcos são gravados).
create or replace function pg_temp.teste_aluguel(p_dono uuid, p_locador bigint, p_locatario bigint,
                                                 p_status text, p_video boolean default false)
returns integer
language plpgsql
as $$
declare
  v_sol integer;
  v_s   text;
begin
  v_sol := pg_temp.teste_pedido(pg_temp.teste_item(p_dono, p_video), p_locador, p_locatario);
  if p_status <> 'pendente' then
    foreach v_s in array array['aprovado', 'aguardando_entrega', 'em_andamento', 'aguardando_devolucao'] loop
      update public.solicitacao_aluguel set status = v_s where idsolicitacao = v_sol;
      exit when v_s = p_status;
    end loop;
  end if;
  return v_sol;
end;
$$;

-- Prova registrada, como as Edge Functions fazem (iniciar e registrar), sem
-- arquivo no bucket. Devolve o id. Chamar como postgres.
create or replace function pg_temp.teste_prova(p_autor bigint, p_sol integer, p_momento text, p_tipo text)
returns uuid
language plpgsql
as $$
declare
  v jsonb;
begin
  v := public.evidencia_iniciar_server(p_autor, p_sol, p_momento, p_tipo);
  perform public.evidencia_registrar_server(
    (v ->> 'id')::uuid,
    encode(sha256(convert_to(gen_random_uuid()::text, 'UTF8')), 'hex'),
    1000,
    case when p_tipo = 'foto' then 'image/jpeg' else 'video/webm' end);
  return (v ->> 'id')::uuid;
end;
$$;

-- Chama uma RPC do app como o usuário (JWT dele e role authenticated) e
-- devolve o resultado ('ok' quando a função não devolve nada) ou a mensagem
-- de erro. Chamar como postgres; volta a postgres sem JWT.
create or replace function pg_temp.teste_rpc(p_auth uuid, p_email text, p_sql text)
returns text
language plpgsql
as $$
declare
  v text;
begin
  perform pg_temp.teste_jwt(p_auth, p_email);
  begin
    set role authenticated;
    execute p_sql into v;
    reset role;
  exception when others then
    reset role;
    perform pg_temp.teste_jwt(null, null);
    return sqlerrm;
  end;
  perform pg_temp.teste_jwt(null, null);
  return coalesce(nullif(v, ''), 'ok');
end;
$$;

-- Transação de teste do aluguel (linha própria), no status pedido, com o
-- pagamento aprovado p_payment (valor 7500, nada reembolsado).
create or replace function pg_temp.teste_transacao(p_sol integer, p_status text, p_payment text)
returns integer
language plpgsql
as $$
declare
  v_trans integer;
begin
  insert into public.transacao_aluguel (idsolicitacao, iditem, idlocador, idlocatario,
                                        external_reference, valor_esperado_centavos, valor_locador_centavos,
                                        valor_pago_centavos, moeda, status_pagamento, mp_payment_id_aprovado,
                                        data_inicio_real, data_fim_real, valor_final)
  select s.idsolicitacao, s.iditem, s.idlocador, s.idlocatario,
         'teste-reclamacao-' || s.idsolicitacao, 7500, 6750,
         7500, 'BRL', p_status, p_payment,
         s.data_inicio_prevista, s.data_fim_prevista, 75
  from public.solicitacao_aluguel s
  where s.idsolicitacao = p_sol
  returning idtransacao into v_trans;
  return v_trans;
end;
$$;

-- Proposta em aberto da reclamação.
create or replace function pg_temp.teste_proposta_aberta(p_rec bigint)
returns bigint
language sql
as $$
  select p.idproposta from public.reclamacao_proposta p
  where p.idreclamacao = p_rec and p.resposta is null;
$$;

-- Id de pagamento do Mercado Pago de teste: 20 dígitos começando por 7000000
-- (os reais têm bem menos dígitos), p_n-ésimo pagamento do pedido p_sol.
create or replace function pg_temp.teste_pid(p_sol integer, p_n integer)
returns text
language sql
as $$
  select '7000000' || lpad(p_sol::text, 9, '0') || lpad(p_n::text, 4, '0');
$$;

-- Executa SQL como as Edge Functions (service_role com JWT de service_role) e
-- devolve 'ok' ou a mensagem de erro. Chamar como postgres; volta a postgres
-- sem JWT.
create or replace function pg_temp.teste_servidor(p_sql text)
returns text
language plpgsql
as $$
begin
  perform pg_temp.teste_jwt_servidor();
  begin
    set role service_role;
    execute p_sql;
    reset role;
  exception when others then
    reset role;
    perform pg_temp.teste_jwt(null, null);
    return sqlerrm;
  end;
  perform pg_temp.teste_jwt(null, null);
  return 'ok';
end;
$$;

-- '72 h' quando o prazo é daqui a 72 horas (com 2 minutos de folga).
create or replace function pg_temp.teste_72h(p_prazo timestamptz)
returns text
language sql
as $$
  select case
    when p_prazo is null then 'sem prazo'
    when abs(extract(epoch from (p_prazo - now())) - 259200) < 120 then '72 h'
    else 'prazo diferente'
  end;
$$;

-- Aluguel com contrato v2 (gravado à mão, como os anteriores à v3), levado
-- até aguardando_entrega. Devolve o id do pedido.
create or replace function pg_temp.teste_aluguel_v2(p_dono uuid, p_locador bigint, p_locatario bigint)
returns integer
language plpgsql
as $$
declare
  v_hoje date := public.hoje_brasilia();
  v_sol  integer;
  v_item integer;
  v_txt  text;
begin
  insert into public.solicitacao_aluguel (iditem, idlocador, idlocatario, data_inicio_prevista,
                                          data_fim_prevista, valor_total_previsto, status)
  values (pg_temp.teste_item(p_dono, false), p_locador, p_locatario, v_hoje + 10, v_hoje + 13, 75, 'pendente')
  returning idsolicitacao, iditem into v_sol, v_item;
  v_txt := privado.montar_texto_contrato('v2', v_item, v_hoje + 10, v_hoje + 13, p_locatario);
  insert into public.contrato_aluguel (idsolicitacao, versao_modelo, versao_numero, texto, hash_sha256,
                                       valor_aluguel_centavos, valor_reposicao_centavos,
                                       diaria_atraso_centavos, exige_video, aceite_locatario_em)
  values (v_sol, 'v2', 2, v_txt, privado.hash_texto(v_txt), 7500, 150000, 2500, false, now());
  update public.solicitacao_aluguel set status = 'aprovado' where idsolicitacao = v_sol;
  update public.solicitacao_aluguel set status = 'aguardando_entrega' where idsolicitacao = v_sol;
  return v_sol;
end;
$$;

-- Acordo de reclamação aberta pelo locatário ("não entregue", entrega
-- registrada há 1 h), com a transação paga pelo pagamento
-- teste_pid(pedido, 1). p_aceitar: o locador aceita (aguardando_estorno no
-- valor p_valor); senão a reclamação fica aberta. Devolve o id da reclamação.
create or replace function pg_temp.teste_acordo_estorno(
  p_loc_auth uuid, p_loc_id bigint, p_loc_email text,
  p_lt_auth uuid, p_lt_id bigint, p_lt_email text,
  p_valor bigint, p_aceitar boolean default true
)
returns bigint
language plpgsql
as $$
declare
  v_sol integer;
  v_txt text;
  v_rec bigint;
begin
  v_sol := pg_temp.teste_aluguel(p_loc_auth, p_loc_id, p_lt_id, 'aguardando_entrega');
  update public.solicitacao_aluguel
     set data_inicio_prevista = public.hoje_brasilia() - 1,
         data_fim_prevista = public.hoje_brasilia() + 2,
         entrega_registrada_em = now() - interval '1 hour'
   where idsolicitacao = v_sol;
  perform pg_temp.teste_transacao(v_sol, 'pago', pg_temp.teste_pid(v_sol, 1));

  v_txt := pg_temp.teste_rpc(p_lt_auth, p_lt_email, format(
    'select public.abrir_reclamacao(%s, array[''nao_entregue''], ''Não recebi'', %s, null)', v_sol, p_valor));
  if v_txt !~ '^[0-9]+$' then
    raise exception 'teste_acordo_estorno (abrir): %', v_txt;
  end if;
  v_rec := v_txt::bigint;

  if p_aceitar then
    v_txt := pg_temp.teste_rpc(p_loc_auth, p_loc_email, format(
      'select public.responder_proposta(%s, ''aceita'')', pg_temp.teste_proposta_aberta(v_rec)));
    if v_txt <> 'ok' then
      raise exception 'teste_acordo_estorno (aceitar): %', v_txt;
    end if;
  end if;
  return v_rec;
end;
$$;

-- Acordo de reclamação aberta pelo locador ("disse que devolveu, mas não
-- recebi", logo depois da devolução informada), com a transação paga pelo
-- pagamento teste_pid(pedido, 1). p_aceitar: o locatário aceita
-- (aguardando_pagamento no valor p_valor). Devolve o id da reclamação.
create or replace function pg_temp.teste_acordo_indenizacao(
  p_loc_auth uuid, p_loc_id bigint, p_loc_email text,
  p_lt_auth uuid, p_lt_id bigint, p_lt_email text,
  p_valor bigint, p_aceitar boolean default true
)
returns bigint
language plpgsql
as $$
declare
  v_sol integer;
  v_txt text;
  v_rec bigint;
begin
  v_sol := pg_temp.teste_aluguel(p_loc_auth, p_loc_id, p_lt_id, 'aguardando_devolucao');
  perform pg_temp.teste_transacao(v_sol, 'pago', pg_temp.teste_pid(v_sol, 1));

  v_txt := pg_temp.teste_rpc(p_loc_auth, p_loc_email, format(
    'select public.abrir_reclamacao(%s, array[''nao_devolvido''], ''Disse que devolveu, mas não recebi'', %s, null)',
    v_sol, p_valor));
  if v_txt !~ '^[0-9]+$' then
    raise exception 'teste_acordo_indenizacao (abrir): %', v_txt;
  end if;
  v_rec := v_txt::bigint;

  if p_aceitar then
    v_txt := pg_temp.teste_rpc(p_lt_auth, p_lt_email, format(
      'select public.responder_proposta(%s, ''aceita'')', pg_temp.teste_proposta_aberta(v_rec)));
    if v_txt <> 'ok' then
      raise exception 'teste_acordo_indenizacao (aceitar): %', v_txt;
    end if;
  end if;
  return v_rec;
end;
$$;

-- Se a lista do que executar (privado.acordos_para_executar, a mesma de
-- acordos_para_executar_server) traz a reclamação ou o estorno (p_tipo, p_id)
-- de um pedido do locador de teste: 'listado, valor V, tentativas T' ou 'não
-- listado' (p_id nulo: só chama e devolve 'ok'). Chama só com os pedidos do
-- locador de teste (p_somente): os estornos automáticos criados a partir de
-- alertas e as reservas (processando_ate) só tocam linhas do teste. A reserva
-- da linha conferida é limpa antes, para a conferência não depender da
-- chamada anterior.
create or replace function pg_temp.teste_para_executar(p_locador bigint, p_tipo text, p_id bigint)
returns text
language plpgsql
as $$
declare
  v_somente integer[];
  v         text;
begin
  select coalesce(array_agg(s.idsolicitacao), '{}') into v_somente
  from public.solicitacao_aluguel s where s.idlocador = p_locador;

  if p_id is null then
    perform 1 from privado.acordos_para_executar(100, v_somente);
    return 'ok';
  end if;

  if p_tipo = 'reclamacao' then
    update public.reclamacao set processando_ate = null where idreclamacao = p_id;
  else
    update public.estorno_automatico set processando_ate = null where id = p_id;
  end if;

  select 'listado, valor ' || x.valor_centavos || ', tentativas ' || x.tentativas
    into v
  from privado.acordos_para_executar(100, v_somente) x
  where x.idlocador = p_locador
    and x.tipo = p_tipo
    and x.id = p_id;
  return coalesce(v, 'não listado');
end;
$$;

-- Se a lista dos vencidos (privado.acordos_vencidos, a mesma de
-- acordos_vencidos_server) traz (p_tipo, p_id): 'listado, valor V' ou 'não
-- listado'. Chama só com o pedido da linha; a reserva da linha é limpa antes.
create or replace function pg_temp.teste_vencidos(p_tipo text, p_id bigint)
returns text
language plpgsql
as $$
declare
  v_sol integer;
  v     text;
begin
  if p_tipo = 'reclamacao' then
    select r.idsolicitacao into v_sol from public.reclamacao r where r.idreclamacao = p_id;
    update public.reclamacao set processando_ate = null where idreclamacao = p_id;
  else
    select e.idsolicitacao into v_sol from public.estorno_automatico e where e.id = p_id;
    update public.estorno_automatico set processando_ate = null where id = p_id;
  end if;

  select 'listado, valor ' || x.valor_centavos
    into v
  from privado.acordos_vencidos(100, array[v_sol]) x
  where x.tipo = p_tipo and x.id = p_id;
  return coalesce(v, 'não listado');
end;
$$;

-- Restrição da conta: 'livre' ou 'restrita'.
create or replace function pg_temp.teste_restricao(p_id bigint)
returns text
language sql
as $$
  select case when u.restrito_por_acordo_desde is null then 'livre' else 'restrita' end
  from public.users u where u.id = p_id;
$$;

-- Webhook do pagamento do aluguel como o mp-webhook-worker chama (Pix).
create or replace function pg_temp.teste_webhook(p_sol integer, p_payment text, p_status text,
                                                 p_amount bigint, p_refunded bigint)
returns jsonb
language sql
as $$
  select public.mp_processar_pagamento_server(
    (select s.codigo_referencia::text from public.solicitacao_aluguel s where s.idsolicitacao = p_sol),
    p_payment, p_status, null, p_amount, p_refunded, 'BRL', 'pix', 'bank_transfer', false,
    now(), null, null, null, null);
$$;

-- Reclamação do locador ("disse que devolveu, mas não recebi") recusada pelo
-- locatário: sem_acordo e aluguel concluido, com uma prova registrada do
-- locador no momento 'reclamacao' (sem arquivo). Devolve o id da reclamação.
create or replace function pg_temp.teste_reclamacao_sem_acordo(
  p_loc_auth uuid, p_loc_id bigint, p_loc_email text,
  p_lt_auth uuid, p_lt_id bigint, p_lt_email text
)
returns bigint
language plpgsql
as $$
declare
  v_rec bigint;
  v_sol integer;
  v_txt text;
begin
  v_rec := pg_temp.teste_acordo_indenizacao(p_loc_auth, p_loc_id, p_loc_email,
                                            p_lt_auth, p_lt_id, p_lt_email, 1000, false);
  select r.idsolicitacao into v_sol from public.reclamacao r where r.idreclamacao = v_rec;
  perform pg_temp.teste_prova(p_loc_id, v_sol, 'reclamacao', 'foto');
  v_txt := pg_temp.teste_rpc(p_lt_auth, p_lt_email, format(
    'select public.responder_proposta(%s, ''recusada'')', pg_temp.teste_proposta_aberta(v_rec)));
  if v_txt <> 'ok' then
    raise exception 'teste_reclamacao_sem_acordo (recusar): %', v_txt;
  end if;
  return v_rec;
end;
$$;

-- Avisos de um tipo para uma pessoa num pedido.
create or replace function pg_temp.teste_avisos(p_usuario bigint, p_sol integer, p_tipo text)
returns text
language sql
as $$
  select count(*)::text from public.notificacoes_app n
  where n.idusuario = p_usuario and n.idsolicitacao = p_sol and n.tipo = p_tipo;
$$;

-- O que sobra dos registros de um pedido e da reclamação dele: contrato /
-- provas / reclamações / propostas / avisos de prazo / dossiês / pedido.
create or replace function pg_temp.teste_registros(p_sol integer, p_rec bigint)
returns text
language sql
as $$
  select (select count(*) from public.contrato_aluguel c where c.idsolicitacao = p_sol)
         || ' / ' || (select count(*) from public.evidencia e where e.idsolicitacao = p_sol)
         || ' / ' || (select count(*) from public.reclamacao r where r.idsolicitacao = p_sol)
         || ' / ' || (select count(*) from public.reclamacao_proposta p where p.idreclamacao = p_rec)
         || ' / ' || (select count(*) from public.reclamacao_aviso a
                      where a.ref_tipo = 'reclamacao' and a.ref_id = p_rec)
         || ' / ' || (select count(*) from public.dossie_gerado d where d.idreclamacao = p_rec)
         || ' / ' || case when exists (select 1 from public.solicitacao_aluguel s where s.idsolicitacao = p_sol)
                          then 'pedido fica' else 'pedido apagado' end;
$$;

-- ============================================================================
-- 1. Base: status, marcos, tetos, tabelas, disponibilidade, contrato v3
-- ============================================================================
do $$
declare
  a_id bigint; a_auth uuid; a_email text; a_cpf text;   -- locatário
  b_id bigint; b_auth uuid; b_email text; b_cpf text;   -- locador
  c_id bigint; c_auth uuid; c_email text; c_cpf text;   -- terceiro
  v_item integer; v_item2 integer; v_item3 integer;
  v_sol integer; v_sol2 integer; v_sol_app integer; v_pend_c integer;
  v_rec bigint;
  v_prev jsonb;
  v_ini date := public.hoje_brasilia() + 10;
  v_fim date := public.hoje_brasilia() + 13;
  v_txt text;
  v_n integer;
  r text[] := '{}';
  m_conflito constant text := 'Este item já possui outro aluguel ativo ou aguardando pagamento';
  m_marcos constant text := 'Não é permitido alterar os marcos do aluguel.';
  m_restricao constant text := 'Não é permitido alterar a restrição da conta.';
  m_excluir constant text := 'Não é possível excluir um anúncio com solicitações ou aluguéis ativos';
  m_provas constant text := 'Esta prova mostra que o arquivo, com a impressão digital indicada, foi enviado pela conta indicada entre a emissão do código e o registro no servidor, e que não foi alterado desde então. Com carimbo de tempo, uma entidade independente confirma que a impressão digital existia naquele horário. A prova não garante que o arquivo foi capturado pela câmera do app, quem segurava o celular, nem que o item mudou de mãos.';
  m_fim_v3 constant text := E'18. VERSÃO\nModelo de contrato {{versao}} do AlugApp.';
begin
  begin
    -- -------------------------------------------------------------- preparação
    reset role;
    perform pg_temp.teste_jwt(null, null);

    select * into a_id, a_auth, a_email, a_cpf from pg_temp.teste_criar_usuario('Ana Teste Reclamação', true);
    select * into b_id, b_auth, b_email, b_cpf from pg_temp.teste_criar_usuario('Bruno Teste Reclamação', true);
    select * into c_id, c_auth, c_email, c_cpf from pg_temp.teste_criar_usuario('Carla Teste Reclamação', true);
    v_item := pg_temp.teste_item(b_auth, false);
    v_item2 := pg_temp.teste_item(b_auth, true);
    v_item3 := pg_temp.teste_item(b_auth, false);
    -- Aceitar pedido exige conta Mercado Pago ativa do locador.
    insert into privado.contas_recebedor (idusuario, gateway, external_account_id, status)
    values (b_id, 'mercadopago', 'teste-reclamacao-' || b_id, 'ativa');

    -- -------------------------------------------------------------- servidor
    select coalesce(string_agg(m.versao || ' (' || m.numero || ')', ', '), 'nenhum')
      into v_txt
    from public.modelo_contrato m
    where m.vigente;
    r := r || array['servidor', 'Modelo de contrato vigente', 'v3 (3)', v_txt];

    select case when split_part(m3.texto, E'\n8. ', 1)
                     = replace(split_part(m2.texto, E'\n8. ', 1),
                               '- O AlugApp não decide disputas entre as partes (veja a cláusula 9).',
                               '- O AlugApp não decide disputas entre as partes nem define valores (veja a cláusula 10).')
                then 'cláusulas 1 a 7 iguais às do v2' else 'cláusulas 1 a 7 diferentes do v2' end
           || ' / ' || case when strpos(m3.texto, m_provas) > 0
                            then 'com o texto do que as provas provam' else 'sem o texto do que as provas provam' end
           || ' / ' || case when strpos(m3.texto, '- reclamação do LOCATÁRIO: o valor do aluguel ({{valor_aluguel}}).') > 0
                            then 'teto do locatário = valor do aluguel' else 'sem o teto do locatário' end
           || ' / ' || case when right(m3.texto, length(m_fim_v3)) = m_fim_v3
                            then 'termina na cláusula 18 (versão)' else 'final diferente' end
           || ' / ' || case when strpos(m3.texto, E'\r') > 0 then 'com CR' else 'sem CR' end
      into v_txt
    from public.modelo_contrato m2
    cross join public.modelo_contrato m3
    where m2.versao = 'v2' and m3.versao = 'v3';
    r := r || array['servidor', 'Texto do modelo v3',
                    'cláusulas 1 a 7 iguais às do v2 / com o texto do que as provas provam'
                    || ' / teto do locatário = valor do aluguel / termina na cláusula 18 (versão) / sem CR',
                    coalesce(v_txt, '(sem v2 ou sem v3)')];

    -- Regras do dinheiro e da restrição escritas no modelo (cláusulas 8, 11, 12 e 13).
    select case when strpos(split_part(split_part(m3.texto, E'\n8. ', 2), E'\n9. ', 1),
                            'Enquanto o estorno de uma desistência estiver em aberto') > 0
                then 'desistência em aberto trava o aluguel' else 'sem a trava da desistência' end
           || ' / ' || case when strpos(split_part(split_part(m3.texto, E'\n11. ', 2), E'\n12. ', 1),
                                        'Se o Mercado Pago devolver ao LOCATÁRIO todo o pagamento do aluguel, com ou sem disputa:') > 0
                            then 'reembolso total com ou sem disputa' else 'sem o reembolso total' end
           || ' / ' || case when strpos(split_part(split_part(m3.texto, E'\n12. ', 2), E'\n13. ', 1),
                                        'num acordo ou estorno já descumprido') > 0
                             and strpos(split_part(split_part(m3.texto, E'\n12. ', 2), E'\n13. ', 1),
                                        'pode tentar o estorno de novo pelo app ou informar de novo um pagamento por fora') > 0
                            then 'por fora negado nos três casos' else 'por fora negado incompleto' end
           || ' / ' || case when strpos(split_part(split_part(m3.texto, E'\n13. ', 2), E'\n14. ', 1),
                                        'anunciar nem renovar anúncios') > 0
                             and strpos(split_part(split_part(m3.texto, E'\n13. ', 2), E'\n14. ', 1),
                                        'Os pedidos que ela fez antes da restrição não podem ser aceitos') > 0
                             and strpos(split_part(split_part(m3.texto, E'\n13. ', 2), E'\n14. ', 1),
                                        'Quem estiver esperando resposta num anúncio dela é avisado') > 0
                             and strpos(split_part(split_part(m3.texto, E'\n13. ', 2), E'\n14. ', 1),
                                        'A equipe do AlugApp pode remover a restrição') > 0
                            then 'restrição completa' else 'restrição incompleta' end
      into v_txt
    from public.modelo_contrato m3
    where m3.versao = 'v3';
    r := r || array['servidor', 'Modelo v3: desistência, reembolso total, por fora negado e restrição',
                    'desistência em aberto trava o aluguel / reembolso total com ou sem disputa'
                    || ' / por fora negado nos três casos / restrição completa',
                    coalesce(v_txt, '(sem v3)')];

    -- Marcos gravados pelo servidor nas transições (qualquer papel).
    v_sol := pg_temp.teste_pedido(v_item, b_id, a_id);
    -- Pedido de C no mesmo anúncio, feito enquanto o item estava livre: o
    -- servidor aprova o de A sem rejeitar os outros, e o de C fica pendente.
    v_pend_c := pg_temp.teste_pedido(v_item, b_id, c_id);
    update public.solicitacao_aluguel set status = 'aprovado' where idsolicitacao = v_sol;
    update public.solicitacao_aluguel set status = 'aguardando_entrega' where idsolicitacao = v_sol;
    select case when s.entrega_registrada_em is not null and s.recebido_em is null and s.devolucao_informada_em is null
                then 'só a entrega' else 'entrega=' || coalesce(s.entrega_registrada_em::text, 'nulo')
                     || ' recebido=' || coalesce(s.recebido_em::text, 'nulo')
                     || ' devolução=' || coalesce(s.devolucao_informada_em::text, 'nulo') end
      into v_txt
    from public.solicitacao_aluguel s where s.idsolicitacao = v_sol;
    r := r || array['servidor', 'aprovado -> aguardando_entrega grava entrega_registrada_em', 'só a entrega', v_txt];

    update public.solicitacao_aluguel set status = 'em_andamento' where idsolicitacao = v_sol;
    update public.solicitacao_aluguel set status = 'aguardando_devolucao' where idsolicitacao = v_sol;
    select case when s.entrega_registrada_em is not null and s.recebido_em is not null
                     and s.devolucao_informada_em is not null
                then 'três marcos gravados' else 'faltam marcos' end
      into v_txt
    from public.solicitacao_aluguel s where s.idsolicitacao = v_sol;
    r := r || array['servidor', 'Recebimento e devolução informada gravam recebido_em e devolucao_informada_em',
                    'três marcos gravados', v_txt];

    -- Tetos e dias de atraso (valores congelados no contrato).
    r := r || array['servidor', 'Contrato do pedido (versão / aluguel / reposição / diária)',
                    '3 / 7500 / 150000 / 2500',
                    coalesce((select c.versao_numero || ' / ' || c.valor_aluguel_centavos || ' / '
                                     || c.valor_reposicao_centavos || ' / ' || c.diaria_atraso_centavos
                              from public.contrato_aluguel c where c.idsolicitacao = v_sol), '(sem contrato)')];

    -- -------------------------------------------------------------- visitante
    perform set_config('request.jwt.claims', '{"role":"anon"}', false);
    perform set_config('request.jwt.claim.sub', '', false);
    set role anon;

    -- Depois de 20270101_termos_v4 (Entrega 4) a vigente é a v4: também vale.
    begin
      v_txt := public.termos_versao_vigente();
      r := r || array['anon', 'Ler termos_versao_vigente()', '2026-12-v3 ou 2026-12-v4',
                      case when v_txt in ('2026-12-v3', '2026-12-v4') then '2026-12-v3 ou 2026-12-v4'
                           else v_txt end];
    exception when others then
      r := r || array['anon', 'Ler termos_versao_vigente()', '2026-12-v3 ou 2026-12-v4', 'erro: ' || sqlerrm];
    end;

    begin
      perform public.teto_reclamacao_centavos(v_sol, 'locatario', array['nao_entregue'], v_fim);
      r := r || array['anon', 'Chamar teto_reclamacao_centavos', 'permission denied for function teto_reclamacao_centavos', 'chamou'];
    exception when others then
      r := r || array['anon', 'Chamar teto_reclamacao_centavos', 'permission denied for function teto_reclamacao_centavos', sqlerrm];
    end;

    reset role;

    -- -------------------------------------------------------------- locatário A
    perform pg_temp.teste_jwt(a_auth, a_email);
    set role authenticated;

    begin
      r := r || array['locatário A', 'Teto do locador com dano e atraso, 3 dias de atraso',
                      '157500',
                      coalesce(public.teto_reclamacao_centavos(v_sol, 'locador', array['dano', 'atraso'], v_fim + 3)::text, '(nulo)')];
      r := r || array['locatário A', 'Teto do locador só com atraso, 2 dias / com não devolvido, sem atraso',
                      '5000 / 150000',
                      coalesce(public.teto_reclamacao_centavos(v_sol, 'locador', array['atraso'], v_fim + 2)::text, '(nulo)')
                      || ' / ' || coalesce(public.teto_reclamacao_centavos(v_sol, 'locador', array['nao_devolvido'], v_fim)::text, '(nulo)')];
      r := r || array['locatário A', 'Teto do locatário em não entregue', '7500',
                      coalesce(public.teto_reclamacao_centavos(v_sol, 'locatario', array['nao_entregue'], v_fim)::text, '(nulo)')];
      r := r || array['locatário A', 'Dias de atraso (3 dias depois do fim / 1 dia antes)', '3 / 0',
                      coalesce(public.dias_atraso_aluguel(v_sol, v_fim + 3)::text, '(nulo)')
                      || ' / ' || coalesce(public.dias_atraso_aluguel(v_sol, v_fim - 1)::text, '(nulo)')];
    exception when others then
      r := r || array['locatário A', 'Tetos e dias de atraso', 'sem erro', 'erro: ' || sqlerrm];
    end;

    begin
      update public.solicitacao_aluguel set recebido_em = now() - interval '1 day' where idsolicitacao = v_sol;
      r := r || array['locatário A', 'Gravar recebido_em pelo app', m_marcos, 'gravou'];
    exception when others then
      r := r || array['locatário A', 'Gravar recebido_em pelo app', m_marcos, sqlerrm];
    end;

    begin
      insert into public.reclamacao (idsolicitacao, aberta_por, motivos, descricao, teto_centavos)
      values (v_sol, 'locatario', array['nao_entregue'], 'teste', 7500);
      r := r || array['locatário A', 'Inserir em reclamacao pela API', 'permission denied for table reclamacao', 'inseriu'];
    exception when others then
      r := r || array['locatário A', 'Inserir em reclamacao pela API', 'permission denied for table reclamacao', sqlerrm];
    end;

    begin
      update public.users set restrito_por_acordo_desde = now() where id = a_id;
      r := r || array['locatário A', 'Gravar a própria restrito_por_acordo_desde', m_restricao, 'gravou'];
    exception when others then
      r := r || array['locatário A', 'Gravar a própria restrito_por_acordo_desde', m_restricao, sqlerrm];
    end;

    -- Pedido pelo app: contrato do modelo v3; marcos não entram no INSERT.
    begin
      v_prev := public.previa_contrato(v_item2, v_ini, v_fim);
      insert into public.solicitacao_aluguel (iditem, idlocador, idlocatario, data_inicio_prevista,
                                              data_fim_prevista, valor_total_previsto, status, hash_contrato_visto,
                                              recebido_em)
      values (v_item2, b_id, a_id, v_ini, v_fim, 75, 'pendente', v_prev ->> 'hash', now());
      r := r || array['locatário A', 'Pedir pelo app com recebido_em preenchido', m_marcos, 'inseriu'];
    exception when others then
      r := r || array['locatário A', 'Pedir pelo app com recebido_em preenchido', m_marcos, sqlerrm];
    end;

    begin
      begin
        v_prev := public.previa_contrato(v_item2, v_ini, v_fim);
        insert into public.solicitacao_aluguel (iditem, idlocador, idlocatario, data_inicio_prevista,
                                                data_fim_prevista, valor_total_previsto, status, hash_contrato_visto)
        values (v_item2, b_id, a_id, v_ini, v_fim, 75, 'pendente', v_prev ->> 'hash')
        returning idsolicitacao into v_sol_app;
        select c.versao_modelo || ' / ' || c.versao_numero
               || ' / ' || case when strpos(c.texto, 'Modelo de contrato v3 do AlugApp.') > 0
                                then 'texto da v3' else 'texto sem a v3' end
               || ' / versão lida pelo app: ' || coalesce(public.versao_contrato_aluguel(v_sol_app)::text, '(nulo)')
          into v_txt
        from public.contrato_aluguel c
        where c.idsolicitacao = v_sol_app;
        raise exception using errcode = 'P0001', message = coalesce(v_txt, '(sem contrato)');
      end;
    exception when others then
      r := r || array['locatário A', 'Pedir pelo app: contrato v3 (versão / número / texto)',
                      'v3 / 3 / texto da v3 / versão lida pelo app: 3', sqlerrm];
    end;

    reset role;

    -- -------------------------------------------------------------- locador B
    perform pg_temp.teste_jwt(b_auth, b_email);
    set role authenticated;

    begin
      update public.solicitacao_aluguel set status = 'em_reclamacao' where idsolicitacao = v_sol;
      r := r || array['locador B', 'Pôr o aluguel em em_reclamacao pelo app',
                      'Transição de status inválida (aguardando_devolucao -> em_reclamacao)', 'mudou'];
    exception when others then
      r := r || array['locador B', 'Pôr o aluguel em em_reclamacao pelo app',
                      'Transição de status inválida (aguardando_devolucao -> em_reclamacao)', sqlerrm];
    end;

    reset role;

    -- -------------------------------------------------------------- terceira C
    perform pg_temp.teste_jwt(c_auth, c_email);
    set role authenticated;

    begin
      r := r || array['terceira C', 'Teto e dias de atraso de aluguel alheio', '(nulo) / (nulo)',
                      coalesce(public.teto_reclamacao_centavos(v_sol, 'locador', array['dano'], v_fim)::text, '(nulo)')
                      || ' / ' || coalesce(public.dias_atraso_aluguel(v_sol, v_fim + 3)::text, '(nulo)')];
    exception when others then
      r := r || array['terceira C', 'Teto e dias de atraso de aluguel alheio', '(nulo) / (nulo)', 'erro: ' || sqlerrm];
    end;

    reset role;

    -- ------------------------------------------- servidor: reclamação e item
    perform pg_temp.teste_jwt(null, null);
    select count(*) into v_n from public.notificacoes_app where idsolicitacao = v_sol;
    update public.solicitacao_aluguel set status = 'em_reclamacao' where idsolicitacao = v_sol;
    r := r || array['servidor', 'Entrar em em_reclamacao não manda o aviso genérico do aluguel', '0',
                    ((select count(*) from public.notificacoes_app where idsolicitacao = v_sol) - v_n)::text];

    insert into public.reclamacao (idsolicitacao, aberta_por, motivos, descricao, teto_centavos)
    values (v_sol, 'locador', array['nao_devolvido'], 'teste', 150000)
    returning idreclamacao into v_rec;

    select i.disponivel::text
           || ' / ' || case when exists (select 1 from public.datas_reservadas_item(v_item) d
                                         where d.data_inicio_prevista = v_ini)
                            then 'datas reservadas' else 'datas livres' end
      into v_txt
    from public.item i where i.iditem = v_item;
    r := r || array['servidor', 'Item com reclamação "não devolvido" em andamento (disponível / datas)',
                    'false / datas reservadas', v_txt];

    -- O pedido de C, feito quando o item estava livre, não pode ser aceito
    -- enquanto a reclamação retém o item (desfeito se aceitar).
    perform pg_temp.teste_jwt(b_auth, b_email);
    set role authenticated;
    begin
      update public.solicitacao_aluguel set status = 'aguardando_pagamento' where idsolicitacao = v_pend_c;
      raise exception using errcode = 'P0001', message = case when found then 'aceitou' else 'nada mudou' end;
    exception when others then
      r := r || array['locador B', 'Aceitar outro pedido com o item retido pela reclamação (desfeito se aceitar)',
                      m_conflito, sqlerrm];
    end;
    reset role;
    perform pg_temp.teste_jwt(null, null);

    update public.reclamacao set motivos = array['dano'] where idreclamacao = v_rec;
    select i.disponivel::text
           || ' / ' || case when exists (select 1 from public.datas_reservadas_item(v_item) d
                                         where d.data_inicio_prevista = v_ini)
                            then 'datas reservadas' else 'datas livres' end
      into v_txt
    from public.item i where i.iditem = v_item;
    r := r || array['servidor', 'Item com reclamação só de dano (disponível / datas)', 'true / datas livres', v_txt];

    -- Controle: com o item de volta ao locador, o aceite passa do conflito
    -- (desfeito).
    perform pg_temp.teste_jwt(b_auth, b_email);
    set role authenticated;
    begin
      update public.solicitacao_aluguel set status = 'aguardando_pagamento' where idsolicitacao = v_pend_c;
      raise exception using errcode = 'P0001', message = 'passou do conflito';
    exception when others then
      r := r || array['locador B', 'Aceitar outro pedido com a reclamação só de dano (desfeito)', 'passou do conflito',
                      case when sqlerrm = m_conflito then sqlerrm else 'passou do conflito' end];
    end;
    reset role;
    perform pg_temp.teste_jwt(null, null);

    update public.reclamacao set motivos = array['nao_devolvido'] where idreclamacao = v_rec;
    update public.reclamacao set item_devolvido_em = now() where idreclamacao = v_rec;
    r := r || array['servidor', 'Item com devolução registrada na reclamação fica disponível', 'true',
                    (select i.disponivel::text from public.item i where i.iditem = v_item)];
    update public.reclamacao set item_devolvido_em = null where idreclamacao = v_rec;

    r := r || array['servidor', 'Conta com aluguel em reclamação tem aluguel ativo / aluguel em reclamação é pago',
                    'true / true',
                    privado.usuario_tem_aluguel_ativo(a_id)::text || ' / ' || privado.status_pago('em_reclamacao')::text];

    begin
      update public.users set restrito_por_acordo_desde = now() where id = a_id;
      update public.users set restrito_por_acordo_desde = null where id = a_id;
      r := r || array['servidor', 'Servidor grava e limpa a restrição', 'gravou e limpou', 'gravou e limpou'];
    exception when others then
      r := r || array['servidor', 'Servidor grava e limpa a restrição', 'gravou e limpou', 'erro: ' || sqlerrm];
    end;

    -- Transição automática (jobs): sem o aviso genérico "Devolução confirmada!".
    v_sol2 := pg_temp.teste_pedido(v_item3, b_id, a_id);
    update public.solicitacao_aluguel set status = 'aguardando_devolucao' where idsolicitacao = v_sol2;
    perform set_config('alugapp.transicao_automatica', 'on', false);
    update public.solicitacao_aluguel set status = 'concluido' where idsolicitacao = v_sol2;
    perform set_config('alugapp.transicao_automatica', 'off', false);
    r := r || array['servidor', 'Conclusão automática não manda o aviso genérico (aluguel_concluido)', '0',
                    (select count(*) from public.notificacoes_app
                     where idsolicitacao = v_sol2 and tipo = 'aluguel_concluido')::text];

    -- -------------------------------------------------------------- locador B
    perform pg_temp.teste_jwt(b_auth, b_email);
    set role authenticated;

    begin
      update public.item set excluido_em = now() where iditem = v_item;
      r := r || array['locador B', 'Remover anúncio com aluguel em reclamação', m_excluir, 'removeu'];
    exception when others then
      r := r || array['locador B', 'Remover anúncio com aluguel em reclamação', m_excluir, sqlerrm];
    end;

    begin
      r := r || array['locador B', 'Ler a reclamação do próprio aluguel / local do aluguel', '1 / 1',
                      (select count(*) from public.reclamacao where idreclamacao = v_rec)::text
                      || ' / ' || (select count(*) from public.local_do_aluguel(v_sol))::text];
    exception when others then
      r := r || array['locador B', 'Ler a reclamação do próprio aluguel / local do aluguel', '1 / 1', 'erro: ' || sqlerrm];
    end;

    reset role;

    -- -------------------------------------------------------------- terceira C
    perform pg_temp.teste_jwt(c_auth, c_email);
    set role authenticated;
    begin
      r := r || array['terceira C', 'Ler reclamação de aluguel alheio', '0',
                      (select count(*) from public.reclamacao where idreclamacao = v_rec)::text];
    exception when others then
      r := r || array['terceira C', 'Ler reclamação de aluguel alheio', '0', 'erro: ' || sqlerrm];
    end;
    reset role;

    perform pg_temp.teste_jwt(c_auth, c_email, true);
    set role authenticated;
    begin
      r := r || array['administrador', 'Ler reclamação (só leitura)', '1',
                      (select count(*) from public.reclamacao where idreclamacao = v_rec)::text];
    exception when others then
      r := r || array['administrador', 'Ler reclamação (só leitura)', '1', 'erro: ' || sqlerrm];
    end;
    reset role;

    -- -------------------------------------------------------------- servidor
    perform pg_temp.teste_jwt_servidor();
    begin
      set role service_role;
      begin
        insert into public.reclamacao_proposta (idreclamacao, rodada, autor, valor_centavos, prazo_em)
        values (v_rec, 1, 'locador', 100, now() + interval '72 hours');
        r := r || array['servidor (service_role)', 'Inserir proposta direto na tabela',
                        'permission denied for table reclamacao_proposta', 'inseriu'];
      exception when others then
        r := r || array['servidor (service_role)', 'Inserir proposta direto na tabela',
                        'permission denied for table reclamacao_proposta', sqlerrm];
      end;
      reset role;
    exception when others then
      r := r || array['servidor (service_role)', 'Inserir proposta direto na tabela',
                      'permission denied for table reclamacao_proposta', 'erro: ' || sqlerrm];
    end;
    reset role;
    perform pg_temp.teste_jwt(null, null);

    r := r || array['script', 'Seção 1 executada até o fim', 'ok', 'ok'];
    raise exception using errcode = 'P0001', message = 'fim';
  exception
    when sqlstate 'P0001' then
      if sqlerrm <> 'fim' then
        r := r || array['script', 'Seção 1 executada até o fim', 'ok', 'erro: ' || sqlerrm];
      end if;
    when others then
      r := r || array['script', 'Seção 1 executada até o fim', 'ok', 'erro: ' || sqlstate || ': ' || sqlerrm];
  end;

  reset role;
  perform set_config('request.jwt.claims', '', false);
  perform set_config('request.jwt.claim.sub', '', false);
  perform set_config('alugapp.transicao_automatica', 'off', false);

  for i in 1 .. coalesce(array_length(r, 1), 0) / 4 loop
    insert into resultado_reclamacao values (
      100 + i, '1. Base da reclamação',
      r[(i - 1) * 4 + 1], r[(i - 1) * 4 + 2], r[(i - 1) * 4 + 3], r[(i - 1) * 4 + 4],
      case when r[(i - 1) * 4 + 3] = r[(i - 1) * 4 + 4] then 'OK' else 'FALHOU' end
    );
  end loop;
exception when others then
  reset role;
  raise;
end $$;

-- ============================================================================
-- 2. Rito: abrir, propor, aceitar, recusar, devolução contestável
-- ============================================================================
do $$
declare
  a_id bigint; a_auth uuid; a_email text; a_cpf text;   -- locatário
  b_id bigint; b_auth uuid; b_email text; b_cpf text;   -- locador
  c_id bigint; c_auth uuid; c_email text; c_cpf text;   -- terceira
  v_s1 integer; v_s2 integer; v_s3 integer; v_s4 integer; v_s5 integer; v_s6 integer; v_s7 integer; v_s8 integer;
  v_r1 bigint; v_r2 bigint; v_r3 bigint; v_r4a bigint; v_r4b bigint; v_r5 bigint; v_r6 bigint;
  v_p bigint;
  v_ev uuid; v_ev2 uuid;
  v_item integer;
  v_teto bigint;
  v_txt text;
  v_hoje date := public.hoje_brasilia();
  r text[] := '{}';
  m_motivo constant text := 'Este motivo não pode ser aberto nesta etapa do aluguel.';
  m_prazo constant text := 'O prazo para abrir esta reclamação acabou.';
  m_ja constant text := 'Você já abriu uma reclamação neste aluguel.';
  m_prova constant text := 'Anexe a prova do problema antes de abrir a reclamação.';
  m_prova_inv constant text := 'Prova inválida para esta reclamação.';
  m_rodada constant text := 'Nesta rodada só é possível aceitar ou recusar.';
  m_fechada constant text := 'Esta proposta não está mais aberta.';
  m_pausada constant text := 'A reclamação está pausada por uma disputa no Mercado Pago.';
  m_participante constant text := 'Apenas participantes do aluguel podem abrir reclamação.';
  m_versao constant text := 'Este aluguel não tem reclamação pelo app.';
  m_aguarde constant text := 'Aguarde a resposta da outra parte.';
  m_prop_nf constant text := 'Proposta não encontrada.';
  m_resposta constant text := 'Resposta inválida.';
  m_dev_provas constant text := 'Registre as provas da devolução antes de continuar.';
  m_dev_so_locatario constant text := 'Só o locatário registra a devolução do item.';
  m_dev_ja constant text := 'A devolução já foi registrada.';
  m_contestar_so_locador constant text := 'Só o locador pode contestar a devolução.';
  m_contestar_prazo constant text := 'O prazo para contestar a devolução acabou.';
  m_dano_so_locador constant text := 'Só o locador, na reclamação de item não devolvido, acrescenta dano.';
  m_dano_ja constant text := 'O dano já está nesta reclamação.';
  m_prova_locatario constant text := 'Esta prova é do locatário.';
  m_prova_etapa constant text := 'Esta prova não cabe nesta etapa do aluguel.';
begin
  begin
    -- -------------------------------------------------------------- preparação
    reset role;
    perform pg_temp.teste_jwt(null, null);

    select * into a_id, a_auth, a_email, a_cpf from pg_temp.teste_criar_usuario('Ana Teste Rito', true);
    select * into b_id, b_auth, b_email, b_cpf from pg_temp.teste_criar_usuario('Bruno Teste Rito', true);
    select * into c_id, c_auth, c_email, c_cpf from pg_temp.teste_criar_usuario('Carla Teste Rito', true);

    -- ------------------------------------- locatário: "não entregue" (janela)
    v_s1 := pg_temp.teste_aluguel(b_auth, b_id, a_id, 'aguardando_entrega');

    r := r || array['locatário A', 'Não entregue antes do início do aluguel', m_motivo,
      pg_temp.teste_rpc(a_auth, a_email, format(
        'select public.abrir_reclamacao(%s, array[''nao_entregue''], ''Não recebi'', 5000, null)', v_s1))];
    r := r || array['locador B', 'Locador abre "não entregue"', m_motivo,
      pg_temp.teste_rpc(b_auth, b_email, format(
        'select public.abrir_reclamacao(%s, array[''nao_entregue''], ''Não recebi'', 5000, null)', v_s1))];
    r := r || array['terceira C', 'Abrir reclamação em aluguel alheio', m_participante,
      pg_temp.teste_rpc(c_auth, c_email, format(
        'select public.abrir_reclamacao(%s, array[''nao_entregue''], ''Não recebi'', 5000, null)', v_s1))];

    -- Viagem no tempo: início 3 dias atrás, entrega registrada há 49 h.
    update public.solicitacao_aluguel
       set data_inicio_prevista = v_hoje - 3, data_fim_prevista = v_hoje + 2,
           entrega_registrada_em = now() - interval '49 hours'
     where idsolicitacao = v_s1;
    r := r || array['locatário A', 'Não entregue 49 h depois do registro da entrega', m_prazo,
      pg_temp.teste_rpc(a_auth, a_email, format(
        'select public.abrir_reclamacao(%s, array[''nao_entregue''], ''Não recebi'', 5000, null)', v_s1))];

    update public.solicitacao_aluguel
       set entrega_registrada_em = now() - interval '47 hours'
     where idsolicitacao = v_s1;
    r := r || array['locatário A', 'Valor R$ 0,00', 'Informe um valor entre R$ 0,01 e o teto de R$ 75,00.',
      pg_temp.teste_rpc(a_auth, a_email, format(
        'select public.abrir_reclamacao(%s, array[''nao_entregue''], ''Não recebi'', 0, null)', v_s1))];
    r := r || array['locatário A', 'Valor acima do teto (R$ 75,01)', 'Informe um valor entre R$ 0,01 e o teto de R$ 75,00.',
      pg_temp.teste_rpc(a_auth, a_email, format(
        'select public.abrir_reclamacao(%s, array[''nao_entregue''], ''Não recebi'', 7501, null)', v_s1))];

    v_txt := pg_temp.teste_rpc(a_auth, a_email, format(
      'select public.abrir_reclamacao(%s, array[''nao_entregue''], ''Não recebi'', 5000, ''Quero o valor de volta'')', v_s1));
    r := r || array['locatário A', 'Abrir "não entregue" 47 h depois do registro da entrega', 'aberta',
                    case when v_txt ~ '^[0-9]+$' then 'aberta' else v_txt end];
    v_r1 := case when v_txt ~ '^[0-9]+$' then v_txt::bigint end;

    select rc.status || ' / ' || s.status || ' / rodada ' || p.rodada || ' do ' || p.autor || ', ' || p.valor_centavos
           || case when p.prazo_em - p.criada_em = interval '72 hours' then ', prazo 72 h' else ', prazo diferente' end
      into v_txt
    from public.reclamacao rc
    join public.solicitacao_aluguel s on s.idsolicitacao = rc.idsolicitacao
    join public.reclamacao_proposta p on p.idreclamacao = rc.idreclamacao
    where rc.idreclamacao = v_r1;
    r := r || array['servidor', 'Reclamação aberta (status / aluguel / proposta)',
                    'aberta / em_reclamacao / rodada 1 do locatario, 5000, prazo 72 h', coalesce(v_txt, '(sem reclamação)')];
    r := r || array['servidor', 'Aviso "reclamação aberta" para o locador', '1',
                    (select count(*) from public.notificacoes_app n
                     where n.idusuario = b_id and n.idsolicitacao = v_s1 and n.tipo = 'reclamacao_aberta')::text];
    r := r || array['servidor', 'Item com "não entregue" fica disponível', 'true',
                    (select i.disponivel::text from public.item i
                     join public.solicitacao_aluguel s on s.iditem = i.iditem where s.idsolicitacao = v_s1)];

    r := r || array['locatário A', 'Abrir a segunda reclamação do mesmo lado', m_ja,
      pg_temp.teste_rpc(a_auth, a_email, format(
        'select public.abrir_reclamacao(%s, array[''nao_entregue''], ''De novo'', 5000, null)', v_s1))];

    -- --------------------------------- locatário: "não funciona" (com prova)
    v_s2 := pg_temp.teste_aluguel(b_auth, b_id, a_id, 'aprovado');
    r := r || array['locatário A', 'Não funciona com o aluguel aprovado (antes da entrega)', m_motivo,
      pg_temp.teste_rpc(a_auth, a_email, format(
        'select public.abrir_reclamacao(%s, array[''nao_funciona''], ''Veio quebrado'', 5000, null)', v_s2))];

    update public.solicitacao_aluguel set status = 'aguardando_entrega' where idsolicitacao = v_s2;
    r := r || array['locatário A', 'Não funciona sem prova', m_prova,
      pg_temp.teste_rpc(a_auth, a_email, format(
        'select public.abrir_reclamacao(%s, array[''nao_funciona''], ''Veio quebrado'', 5000, null)', v_s2))];

    v_ev := pg_temp.teste_prova(a_id, v_s2, 'recebimento', 'foto');
    r := r || array['locatário A', 'Não funciona com prova de outro momento (recebimento)', m_prova_inv,
      pg_temp.teste_rpc(a_auth, a_email, format(
        'select public.abrir_reclamacao(%s, array[''nao_funciona''], ''Veio quebrado'', 5000, null, array[%L]::uuid[])',
        v_s2, v_ev))];

    v_ev2 := pg_temp.teste_prova(a_id, v_s2, 'reclamacao', 'foto');
    r := r || array['locatário A', 'Dois motivos do locatário', m_motivo,
      pg_temp.teste_rpc(a_auth, a_email, format(
        'select public.abrir_reclamacao(%s, array[''nao_funciona'', ''nao_entregue''], ''Veio quebrado'', 5000, null, array[%L]::uuid[])',
        v_s2, v_ev2))];

    v_txt := pg_temp.teste_rpc(a_auth, a_email, format(
      'select public.abrir_reclamacao(%s, array[''nao_funciona''], ''Veio quebrado'', 5000, null, array[%L]::uuid[])',
      v_s2, v_ev2));
    r := r || array['locatário A', 'Abrir "não funciona" com a foto da reclamação', 'aberta',
                    case when v_txt ~ '^[0-9]+$' then 'aberta' else v_txt end];
    v_r2 := case when v_txt ~ '^[0-9]+$' then v_txt::bigint end;

    r := r || array['servidor', 'Prova ligada à reclamação / item com o locatário fica indisponível', 'ligada / false',
                    case when (select e.idreclamacao from public.evidencia e where e.id = v_ev2) = v_r2
                         then 'ligada' else 'não ligada' end
                    || ' / ' || (select i.disponivel::text from public.item i
                                 join public.solicitacao_aluguel s on s.iditem = i.iditem where s.idsolicitacao = v_s2)];

    -- ------------------------------------------- locador: dano e atraso
    v_s3 := pg_temp.teste_aluguel(b_auth, b_id, a_id, 'aguardando_devolucao');
    r := r || array['locador B', 'Atraso com a devolução informada antes da data de fim', m_motivo,
      pg_temp.teste_rpc(b_auth, b_email, format(
        'select public.abrir_reclamacao(%s, array[''atraso''], ''Atrasou'', 1000, null)', v_s3))];
    r := r || array['locador B', 'Dano sem prova', m_prova,
      pg_temp.teste_rpc(b_auth, b_email, format(
        'select public.abrir_reclamacao(%s, array[''dano''], ''Voltou riscado'', 1000, null)', v_s3))];
    r := r || array['locatário A', 'Locatário abre "dano"', m_motivo,
      pg_temp.teste_rpc(a_auth, a_email, format(
        'select public.abrir_reclamacao(%s, array[''dano''], ''Voltou riscado'', 1000, null)', v_s3))];

    v_ev := pg_temp.teste_prova(b_id, v_s3, 'reclamacao', 'foto');
    update public.solicitacao_aluguel
       set devolucao_informada_em = now() - interval '49 hours'
     where idsolicitacao = v_s3;
    r := r || array['locador B', 'Dano 49 h depois da devolução informada', m_prazo,
      pg_temp.teste_rpc(b_auth, b_email, format(
        'select public.abrir_reclamacao(%s, array[''dano''], ''Voltou riscado'', 1000, null, array[%L]::uuid[])',
        v_s3, v_ev))];

    -- Devolução informada agora, 3 dias depois da data de fim.
    update public.solicitacao_aluguel
       set data_inicio_prevista = v_hoje - 6, data_fim_prevista = v_hoje - 3,
           devolucao_informada_em = now() - interval '1 minute'
     where idsolicitacao = v_s3;
    select 150000 + 2500 * (privado.data_brasilia(s.devolucao_informada_em) - s.data_fim_prevista)
      into v_teto
    from public.solicitacao_aluguel s where s.idsolicitacao = v_s3;

    r := r || array['locador B', 'Dano e atraso acima do teto',
                    'Informe um valor entre R$ 0,01 e o teto de ' || public.formatar_brl_centavos(v_teto) || '.',
      pg_temp.teste_rpc(b_auth, b_email, format(
        'select public.abrir_reclamacao(%s, array[''dano'', ''atraso''], ''Voltou riscado e atrasado'', %s, null, array[%L]::uuid[])',
        v_s3, v_teto + 1, v_ev))];

    v_txt := pg_temp.teste_rpc(b_auth, b_email, format(
      'select public.abrir_reclamacao(%s, array[''dano'', ''atraso''], ''Voltou riscado e atrasado'', 100000, null, array[%L]::uuid[])',
      v_s3, v_ev));
    r := r || array['locador B', 'Abrir dano e atraso com foto', 'aberta',
                    case when v_txt ~ '^[0-9]+$' then 'aberta' else v_txt end];
    v_r3 := case when v_txt ~ '^[0-9]+$' then v_txt::bigint end;
    r := r || array['servidor', 'Teto gravado / motivos', v_teto || ' / {atraso,dano}',
                    coalesce((select rc.teto_centavos || ' / ' || rc.motivos::text
                              from public.reclamacao rc where rc.idreclamacao = v_r3), '(sem reclamação)')];

    -- ------------------------------------------------- rodadas de proposta
    v_p := pg_temp.teste_proposta_aberta(v_r3);
    r := r || array['locador B', 'Responder à própria proposta', m_aguarde,
      pg_temp.teste_rpc(b_auth, b_email, format('select public.responder_proposta(%s, ''aceita'')', v_p))];
    r := r || array['terceira C', 'Responder a proposta de aluguel alheio', m_prop_nf,
      pg_temp.teste_rpc(c_auth, c_email, format('select public.responder_proposta(%s, ''aceita'')', v_p))];
    r := r || array['locatário A', 'Resposta desconhecida', m_resposta,
      pg_temp.teste_rpc(a_auth, a_email, format('select public.responder_proposta(%s, ''talvez'')', v_p))];
    r := r || array['locatário A', 'Contraproposta de R$ 0,00',
                    'Informe um valor entre R$ 0,01 e o teto de ' || public.formatar_brl_centavos(v_teto) || '.',
      pg_temp.teste_rpc(a_auth, a_email, format('select public.responder_proposta(%s, ''contraproposta'', 0)', v_p))];
    r := r || array['locatário A', 'Contraproposta (rodada 2)', 'ok',
      pg_temp.teste_rpc(a_auth, a_email, format(
        'select public.responder_proposta(%s, ''contraproposta'', 50000, ''Posso pagar metade'')', v_p))];
    r := r || array['locatário A', 'Responder de novo à proposta da rodada 1', m_fechada,
      pg_temp.teste_rpc(a_auth, a_email, format('select public.responder_proposta(%s, ''aceita'')', v_p))];

    v_p := pg_temp.teste_proposta_aberta(v_r3);
    r := r || array['locador B', 'Contraproposta (rodada 3)', 'ok',
      pg_temp.teste_rpc(b_auth, b_email, format('select public.responder_proposta(%s, ''contraproposta'', 80000)', v_p))];

    v_p := pg_temp.teste_proposta_aberta(v_r3);
    r := r || array['locatário A', 'Contraproposta na 3ª rodada', m_rodada,
      pg_temp.teste_rpc(a_auth, a_email, format('select public.responder_proposta(%s, ''contraproposta'', 70000)', v_p))];
    r := r || array['locatário A', 'Aceitar na 3ª rodada', 'ok',
      pg_temp.teste_rpc(a_auth, a_email, format('select public.responder_proposta(%s, ''aceita'')', v_p))];

    select rc.status || ' / ' || rc.valor_acordado_centavos
           || case when abs(extract(epoch from rc.prazo_pagamento_em - now()) - 259200) < 60
                   then ' / prazo 72 h' else ' / prazo diferente' end
           || ' / ' || s.status
      into v_txt
    from public.reclamacao rc
    join public.solicitacao_aluguel s on s.idsolicitacao = rc.idsolicitacao
    where rc.idreclamacao = v_r3;
    r := r || array['servidor', 'Acordo do locador (status / valor / prazo / aluguel)',
                    'aguardando_pagamento / 80000 / prazo 72 h / em_reclamacao', coalesce(v_txt, '(sem reclamação)')];
    r := r || array['servidor', 'Rodadas (rodada, autor, resposta)',
                    '1 locador contraproposta, 2 locatario contraproposta, 3 locador aceita',
                    coalesce((select string_agg(p.rodada || ' ' || p.autor || ' ' || coalesce(p.resposta, 'aberta'), ', '
                                                order by p.idproposta)
                              from public.reclamacao_proposta p where p.idreclamacao = v_r3), '(sem propostas)')];

    -- Acordo da reclamação do locatário: estorno.
    v_p := pg_temp.teste_proposta_aberta(v_r1);
    r := r || array['locador B', 'Aceitar a proposta do locatário', 'ok',
      pg_temp.teste_rpc(b_auth, b_email, format('select public.responder_proposta(%s, ''aceita'')', v_p))];
    r := r || array['servidor', 'Acordo do locatário (status / valor)', 'aguardando_estorno / 5000',
                    coalesce((select rc.status || ' / ' || rc.valor_acordado_centavos
                              from public.reclamacao rc where rc.idreclamacao = v_r1), '(sem reclamação)')];

    -- Recusa: sem acordo e o aluguel conclui.
    v_p := pg_temp.teste_proposta_aberta(v_r2);
    r := r || array['locador B', 'Recusar a proposta', 'ok',
      pg_temp.teste_rpc(b_auth, b_email, format('select public.responder_proposta(%s, ''recusada'')', v_p))];
    select rc.status || ' / ' || s.status
           || case when s.encerrado_em is not null and rc.encerrada_em is not null
                   then ' / encerrados com data' else ' / sem data de fim' end
      into v_txt
    from public.reclamacao rc
    join public.solicitacao_aluguel s on s.idsolicitacao = rc.idsolicitacao
    where rc.idreclamacao = v_r2;
    r := r || array['servidor', 'Recusa (reclamação / aluguel / datas)', 'sem_acordo / concluido / encerrados com data',
                    coalesce(v_txt, '(sem reclamação)')];
    r := r || array['servidor', 'Aviso de "sem acordo" para as duas partes', '2',
                    (select count(*) from public.notificacoes_app n
                     where n.idsolicitacao = v_s2 and n.tipo = 'reclamacao_sem_acordo')::text];

    -- ------------------------------------------------ duas reclamações
    v_s4 := pg_temp.teste_aluguel(b_auth, b_id, a_id, 'aguardando_entrega');
    update public.solicitacao_aluguel
       set data_inicio_prevista = v_hoje - 1, data_fim_prevista = v_hoje + 2,
           entrega_registrada_em = now() - interval '1 hour'
     where idsolicitacao = v_s4;
    v_txt := pg_temp.teste_rpc(a_auth, a_email, format(
      'select public.abrir_reclamacao(%s, array[''nao_entregue''], ''Não recebi'', 3000, null)', v_s4));
    v_r4a := case when v_txt ~ '^[0-9]+$' then v_txt::bigint end;
    r := r || array['locatário A', 'Abrir "não entregue" (primeira reclamação)', 'aberta',
                    case when v_txt ~ '^[0-9]+$' then 'aberta' else v_txt end];

    r := r || array['locador B', 'Não devolvido antes de 7 dias depois do fim', m_motivo,
      pg_temp.teste_rpc(b_auth, b_email, format(
        'select public.abrir_reclamacao(%s, array[''nao_devolvido''], ''Não devolveu'', 10000, null)', v_s4))];

    update public.solicitacao_aluguel
       set data_inicio_prevista = v_hoje - 10, data_fim_prevista = v_hoje - 8
     where idsolicitacao = v_s4;
    v_txt := pg_temp.teste_rpc(b_auth, b_email, format(
      'select public.abrir_reclamacao(%s, array[''nao_devolvido''], ''Não devolveu'', 10000, null)', v_s4));
    v_r4b := case when v_txt ~ '^[0-9]+$' then v_txt::bigint end;
    r := r || array['locador B', 'Não devolvido 8 dias depois do fim (segunda reclamação)', 'aberta',
                    case when v_txt ~ '^[0-9]+$' then 'aberta' else v_txt end];
    r := r || array['servidor', 'Duas reclamações (aluguel / item disponível)', 'em_reclamacao / false',
                    (select s.status || ' / ' || i.disponivel::text from public.solicitacao_aluguel s
                     join public.item i on i.iditem = s.iditem where s.idsolicitacao = v_s4)];

    v_p := pg_temp.teste_proposta_aberta(v_r4a);
    perform pg_temp.teste_rpc(b_auth, b_email, format('select public.responder_proposta(%s, ''recusada'')', v_p));
    r := r || array['servidor', 'Uma encerrada e outra aberta (reclamações / aluguel)', 'sem_acordo, aberta / em_reclamacao',
                    (select string_agg(rc.status, ', ' order by rc.idreclamacao) from public.reclamacao rc
                     where rc.idsolicitacao = v_s4)
                    || ' / ' || (select s.status from public.solicitacao_aluguel s where s.idsolicitacao = v_s4)];

    v_p := pg_temp.teste_proposta_aberta(v_r4b);
    perform pg_temp.teste_rpc(a_auth, a_email, format('select public.responder_proposta(%s, ''recusada'')', v_p));
    r := r || array['servidor', 'As duas encerradas (aluguel)', 'concluido',
                    (select s.status from public.solicitacao_aluguel s where s.idsolicitacao = v_s4)];

    -- ---------------- "disse que devolveu, mas não recebi" e devolução
    v_s5 := pg_temp.teste_aluguel(b_auth, b_id, a_id, 'aguardando_devolucao');
    v_txt := pg_temp.teste_rpc(b_auth, b_email, format(
      'select public.abrir_reclamacao(%s, array[''nao_devolvido''], ''Disse que devolveu, mas não recebi'', 20000, null)', v_s5));
    v_r5 := case when v_txt ~ '^[0-9]+$' then v_txt::bigint end;
    r := r || array['locador B', 'Não devolvido logo depois da devolução informada', 'aberta',
                    case when v_txt ~ '^[0-9]+$' then 'aberta' else v_txt end];
    r := r || array['servidor', 'Item com "não devolvido" fica indisponível', 'false',
                    (select i.disponivel::text from public.item i
                     join public.solicitacao_aluguel s on s.iditem = i.iditem where s.idsolicitacao = v_s5)];

    r := r || array['locatário A', 'Registrar devolução sem prova', m_dev_provas,
      pg_temp.teste_rpc(a_auth, a_email, format(
        'select public.registrar_devolucao_reclamacao(%s, ''{}''::uuid[])', v_r5))];
    r := r || array['locador B', 'Locador registra a devolução', m_dev_so_locatario,
      pg_temp.teste_rpc(b_auth, b_email, format(
        'select public.registrar_devolucao_reclamacao(%s, ''{}''::uuid[])', v_r5))];

    v_ev := pg_temp.teste_prova(a_id, v_s5, 'devolucao_reclamacao', 'foto');
    r := r || array['locatário A', 'Registrar devolução com foto', 'ok',
      pg_temp.teste_rpc(a_auth, a_email, format(
        'select public.registrar_devolucao_reclamacao(%s, array[%L]::uuid[])', v_r5, v_ev))];
    r := r || array['servidor', 'Devolução registrada (item disponível / prova ligada)', 'true / ligada',
                    (select i.disponivel::text from public.item i
                     join public.solicitacao_aluguel s on s.iditem = i.iditem where s.idsolicitacao = v_s5)
                    || ' / ' || case when (select e.idreclamacao from public.evidencia e where e.id = v_ev) = v_r5
                                     then 'ligada' else 'não ligada' end];
    r := r || array['locatário A', 'Registrar a devolução de novo', m_dev_ja,
      pg_temp.teste_rpc(a_auth, a_email, format(
        'select public.registrar_devolucao_reclamacao(%s, ''{}''::uuid[])', v_r5))];
    r := r || array['locatário A', 'Locatário contesta a devolução', m_contestar_so_locador,
      pg_temp.teste_rpc(a_auth, a_email, format('select public.contestar_devolucao(%s)', v_r5))];
    r := r || array['locador B', 'Contestar a devolução ("não recebi")', 'ok',
      pg_temp.teste_rpc(b_auth, b_email, format('select public.contestar_devolucao(%s)', v_r5))];
    r := r || array['servidor', 'Devolução contestada (devolução / contestação / item disponível)',
                    'nula / com data / false',
                    (select case when rc.item_devolvido_em is null then 'nula' else 'com data' end
                            || ' / ' || case when rc.devolucao_contestada_em is not null then 'com data' else 'nula' end
                            || ' / ' || i.disponivel::text
                     from public.reclamacao rc
                     join public.solicitacao_aluguel s on s.idsolicitacao = rc.idsolicitacao
                     join public.item i on i.iditem = s.iditem
                     where rc.idreclamacao = v_r5)];

    v_ev := pg_temp.teste_prova(a_id, v_s5, 'devolucao_reclamacao', 'foto');
    r := r || array['locatário A', 'Registrar a devolução de novo depois da contestação', 'ok',
      pg_temp.teste_rpc(a_auth, a_email, format(
        'select public.registrar_devolucao_reclamacao(%s, array[%L]::uuid[])', v_r5, v_ev))];
    update public.reclamacao set item_devolvido_em = now() - interval '49 hours' where idreclamacao = v_r5;
    r := r || array['locador B', 'Contestar 49 h depois da devolução registrada', m_contestar_prazo,
      pg_temp.teste_rpc(b_auth, b_email, format('select public.contestar_devolucao(%s)', v_r5))];
    update public.reclamacao set item_devolvido_em = now() - interval '1 hour' where idreclamacao = v_r5;

    -- ------------------------------------------------- acrescentar dano
    v_p := pg_temp.teste_proposta_aberta(v_r5);
    r := r || array['locatário A', 'Contraproposta (rodada 2) antes do dano', 'ok',
      pg_temp.teste_rpc(a_auth, a_email, format('select public.responder_proposta(%s, ''contraproposta'', 10000)', v_p))];
    r := r || array['locatário A', 'Locatário acrescenta dano', m_dano_so_locador,
      pg_temp.teste_rpc(a_auth, a_email, format(
        'select public.acrescentar_dano(%s, 30000, null, ''{}''::uuid[])', v_r5))];
    r := r || array['locador B', 'Acrescentar dano sem prova', m_prova,
      pg_temp.teste_rpc(b_auth, b_email, format(
        'select public.acrescentar_dano(%s, 30000, null, ''{}''::uuid[])', v_r5))];
    v_ev := pg_temp.teste_prova(b_id, v_s5, 'reclamacao', 'foto');
    r := r || array['locador B', 'Acrescentar dano com foto', 'ok',
      pg_temp.teste_rpc(b_auth, b_email, format(
        'select public.acrescentar_dano(%s, 30000, ''Voltou quebrado'', array[%L]::uuid[])', v_r5, v_ev))];
    r := r || array['servidor', 'Depois do dano (motivos / propostas)',
                    '{dano,nao_devolvido} / 1 locador contraproposta, 2 locatario substituida, 1 locador aberta',
                    (select rc.motivos::text from public.reclamacao rc where rc.idreclamacao = v_r5)
                    || ' / ' || (select string_agg(p.rodada || ' ' || p.autor || ' ' || coalesce(p.resposta, 'aberta'), ', '
                                                   order by p.idproposta)
                                 from public.reclamacao_proposta p where p.idreclamacao = v_r5)];
    r := r || array['locador B', 'Acrescentar dano de novo', m_dano_ja,
      pg_temp.teste_rpc(b_auth, b_email, format(
        'select public.acrescentar_dano(%s, 30000, null, ''{}''::uuid[])', v_r5))];

    -- ------------------------------------------ disputa no Mercado Pago
    v_s6 := pg_temp.teste_aluguel(b_auth, b_id, a_id, 'aguardando_entrega');
    update public.solicitacao_aluguel
       set data_inicio_prevista = v_hoje - 1, data_fim_prevista = v_hoje + 2,
           entrega_registrada_em = now() - interval '1 hour'
     where idsolicitacao = v_s6;
    perform pg_temp.teste_transacao(v_s6, 'em_disputa', 'teste-reclamacao-' || v_s6);
    v_txt := pg_temp.teste_rpc(a_auth, a_email, format(
      'select public.abrir_reclamacao(%s, array[''nao_entregue''], ''Não recebi'', 4000, null)', v_s6));
    v_r6 := case when v_txt ~ '^[0-9]+$' then v_txt::bigint end;
    r := r || array['locatário A', 'Abrir com a transação em disputa (status / antes da pausa)', 'pausada_mp / aberta',
                    coalesce((select rc.status || ' / ' || rc.status_antes_pausa
                              from public.reclamacao rc where rc.idreclamacao = v_r6), v_txt)];
    v_p := pg_temp.teste_proposta_aberta(v_r6);
    r := r || array['locador B', 'Responder com a reclamação pausada', m_pausada,
      pg_temp.teste_rpc(b_auth, b_email, format('select public.responder_proposta(%s, ''aceita'')', v_p))];

    -- ------------------------------------------------ contrato v2 e provas
    insert into public.solicitacao_aluguel (iditem, idlocador, idlocatario, data_inicio_prevista,
                                            data_fim_prevista, valor_total_previsto, status)
    values (pg_temp.teste_item(b_auth, false), b_id, a_id, v_hoje + 10, v_hoje + 13, 75, 'pendente')
    returning idsolicitacao, iditem into v_s7, v_item;
    v_txt := privado.montar_texto_contrato('v2', v_item, v_hoje + 10, v_hoje + 13, a_id);
    insert into public.contrato_aluguel (idsolicitacao, versao_modelo, versao_numero, texto, hash_sha256,
                                         valor_aluguel_centavos, valor_reposicao_centavos,
                                         diaria_atraso_centavos, exige_video, aceite_locatario_em)
    values (v_s7, 'v2', 2, v_txt, privado.hash_texto(v_txt), 7500, 150000, 2500, false, now());
    update public.solicitacao_aluguel set status = 'aprovado' where idsolicitacao = v_s7;
    update public.solicitacao_aluguel set status = 'aguardando_entrega' where idsolicitacao = v_s7;
    r := r || array['locatário A', 'Abrir reclamação em aluguel com contrato v2', m_versao,
      pg_temp.teste_rpc(a_auth, a_email, format(
        'select public.abrir_reclamacao(%s, array[''nao_entregue''], ''Não recebi'', 1000, null)', v_s7))];
    begin
      perform public.evidencia_iniciar_server(a_id, v_s7, 'reclamacao', 'foto');
      r := r || array['servidor', 'Prova da reclamação em aluguel com contrato v2', m_prova_etapa, 'iniciou'];
    exception when others then
      r := r || array['servidor', 'Prova da reclamação em aluguel com contrato v2', m_prova_etapa, sqlerrm];
    end;

    v_s8 := pg_temp.teste_aluguel(b_auth, b_id, a_id, 'aguardando_entrega');
    begin
      perform public.evidencia_iniciar_server(b_id, v_s8, 'reclamacao', 'foto');
      r := r || array['servidor', 'Prova da reclamação do locador no recebimento', m_prova_locatario, 'iniciou'];
    exception when others then
      r := r || array['servidor', 'Prova da reclamação do locador no recebimento', m_prova_locatario, sqlerrm];
    end;
    begin
      perform public.evidencia_iniciar_server(a_id, v_s8, 'devolucao_reclamacao', 'foto');
      r := r || array['servidor', 'Prova de devolução da reclamação fora da reclamação', m_prova_etapa, 'iniciou'];
    exception when others then
      r := r || array['servidor', 'Prova de devolução da reclamação fora da reclamação', m_prova_etapa, sqlerrm];
    end;

    r := r || array['script', 'Seção 2 executada até o fim', 'ok', 'ok'];
    raise exception using errcode = 'P0001', message = 'fim';
  exception
    when sqlstate 'P0001' then
      if sqlerrm <> 'fim' then
        r := r || array['script', 'Seção 2 executada até o fim', 'ok', 'erro: ' || sqlerrm];
      end if;
    when others then
      r := r || array['script', 'Seção 2 executada até o fim', 'ok', 'erro: ' || sqlstate || ': ' || sqlerrm];
  end;

  reset role;
  perform set_config('request.jwt.claims', '', false);
  perform set_config('request.jwt.claim.sub', '', false);

  for i in 1 .. coalesce(array_length(r, 1), 0) / 4 loop
    insert into resultado_reclamacao values (
      200 + i, '2. Rito da reclamação',
      r[(i - 1) * 4 + 1], r[(i - 1) * 4 + 2], r[(i - 1) * 4 + 3], r[(i - 1) * 4 + 4],
      case when r[(i - 1) * 4 + 3] = r[(i - 1) * 4 + 4] then 'OK' else 'FALHOU' end
    );
  end loop;
exception when others then
  reset role;
  raise;
end $$;

-- ============================================================================
-- 3. Dinheiro do acordo: indenização, estornos, por fora, pausa no MP
-- ============================================================================
do $$
declare
  a_id bigint; a_auth uuid; a_email text; a_cpf text;   -- locatário
  b_id bigint; b_auth uuid; b_email text; b_cpf text;   -- locador
  c_id bigint; c_auth uuid; c_email text; c_cpf text;   -- terceira
  v_r1 bigint; v_r2 bigint; v_r3 bigint; v_r4 bigint; v_r5 bigint;
  v_r6 bigint; v_r7 bigint; v_r8 bigint; v_r9 bigint; v_r10 bigint;
  v_r11 bigint; v_r12 bigint; v_r13 bigint; v_r14 bigint; v_r15 bigint;
  v_r16 bigint; v_r17 bigint; v_r18 bigint; v_r19 bigint;
  v_sol integer;
  v_sol2 integer;
  v_e   bigint;
  v_e2  bigint;
  v_p   bigint;
  v_j   jsonb;
  v_txt text;
  v_ts  timestamptz;
  v_res text;   -- resultado de uma chamada, guardado antes de ler o estado (em outro comando)
  r text[] := '{}';
  m_ind_inconsistente constant text := 'Registro de indenização inconsistente.';
  m_est_inconsistente constant text := 'Registro de estorno do acordo inconsistente.';
  m_so_locador_tentar constant text := 'Só o locador pode tentar o estorno de novo.';
  m_so_quem_paga constant text := 'Só quem paga pode informar o pagamento por fora.';
  m_ja_informou constant text := 'Você já informou o pagamento por fora. Aguarde a confirmação.';
  m_so_quem_recebe constant text := 'Só quem recebe pode responder ao pagamento por fora.';
  m_rec_nf constant text := 'Reclamação não encontrada.';
  m_tipo constant text := 'Tipo inválido.';
  m_ja_app constant text := 'O estorno já está sendo feito pelo app.';
  m_desist constant text := 'O estorno da desistência deste aluguel ainda não foi resolvido. O aluguel não pode seguir.';
  m_ja_devolvido constant text := 'O pagamento deste aluguel já foi devolvido por inteiro pelo Mercado Pago.';
  m_nao_aberta constant text := 'Esta proposta não está mais aberta.';
begin
  begin
    -- -------------------------------------------------------------- preparação
    reset role;
    perform pg_temp.teste_jwt(null, null);

    select * into a_id, a_auth, a_email, a_cpf from pg_temp.teste_criar_usuario('Ana Teste Dinheiro', true);
    select * into b_id, b_auth, b_email, b_cpf from pg_temp.teste_criar_usuario('Bruno Teste Dinheiro', true);
    select * into c_id, c_auth, c_email, c_cpf from pg_temp.teste_criar_usuario('Carla Teste Dinheiro', true);

    -- ------------------------------------------ indenização (locador abriu)
    v_r1 := pg_temp.teste_acordo_indenizacao(b_auth, b_id, b_email, a_auth, a_id, a_email, 10000);
    select rc.idsolicitacao into v_sol from public.reclamacao rc where rc.idreclamacao = v_r1;

    r := r || array['servidor (service_role)', 'Registrar checkout da indenização abaixo do acordo', m_ind_inconsistente,
      pg_temp.teste_servidor(format(
        'insert into public.reclamacao_pagamento (idreclamacao, tipo, mp_preference_id, valor_centavos, status) '
        || 'values (%s, ''indenizacao'', ''teste-pref-%s'', 9999, ''pendente'')', v_r1, v_r1))];
    r := r || array['servidor (service_role)', 'Registrar checkout da indenização já com meio e tarifa', m_ind_inconsistente,
      pg_temp.teste_servidor(format(
        'insert into public.reclamacao_pagamento (idreclamacao, tipo, mp_preference_id, valor_centavos, status, '
        || 'metodo_pagamento, tipo_pagamento, taxa_gateway_real_centavos) '
        || 'values (%s, ''indenizacao'', ''teste-pref-%s'', 10100, ''pendente'', ''pix'', ''bank_transfer'', 100)',
        v_r1, v_r1))];
    r := r || array['servidor (service_role)', 'Registrar checkout da indenização (acordo + tarifa)', 'ok',
      pg_temp.teste_servidor(format(
        'insert into public.reclamacao_pagamento (idreclamacao, tipo, mp_preference_id, valor_centavos, status) '
        || 'values (%s, ''indenizacao'', ''teste-pref-%s'', 10100, ''pendente'')', v_r1, v_r1))];
    r := r || array['servidor (service_role)', 'Registrar estorno do acordo numa indenização', m_est_inconsistente,
      pg_temp.teste_servidor(format(
        'insert into public.reclamacao_pagamento (idreclamacao, tipo, mp_payment_id, valor_centavos, '
        || 'reembolsado_antes_centavos, status) values (%s, ''estorno_acordo'', %L, 10000, 0, ''pendente'')',
        v_r1, pg_temp.teste_pid(v_sol, 1)))];

    v_j := public.mp_processar_indenizacao_server('ind-' || v_r1, pg_temp.teste_pid(v_sol, 11), 'approved', 10099, 'BRL', false);
    r := r || array['servidor', 'Indenização aprovada com valor diferente (resultado / reclamação / alerta)',
                    'bloqueado / aguardando_pagamento / divergencia_valor',
                    case when (v_j ->> 'bloqueado') = 'true' then 'bloqueado' else coalesce(v_j::text, 'nulo') end
                    || ' / ' || (select rc.status from public.reclamacao rc where rc.idreclamacao = v_r1)
                    || ' / ' || coalesce((select string_agg(a.tipo, ', ') from public.mp_alertas a
                                          where a.mp_payment_id = pg_temp.teste_pid(v_sol, 11)), 'sem alerta')];

    -- Pix com a tarifa cobrada (R$ 1,00): o locador recebe os R$ 100,00 acordados.
    v_j := public.mp_processar_indenizacao_server('ind-' || v_r1, pg_temp.teste_pid(v_sol, 12), 'approved', 10100, 'BRL', false,
                                                  'pix', 'bank_transfer', 100);
    r := r || array['servidor', 'Indenização aprovada com o valor do checkout (reclamação / aluguel / checkout)',
                    'acordo_cumprido / concluido / approved',
                    coalesce((select rc.status || ' / ' || s.status
                              from public.reclamacao rc
                              join public.solicitacao_aluguel s on s.idsolicitacao = rc.idsolicitacao
                              where rc.idreclamacao = v_r1), '(sem reclamação)')
                    || ' / ' || coalesce((select p.status from public.reclamacao_pagamento p
                                          where p.mp_payment_id = pg_temp.teste_pid(v_sol, 12)), 'sem pagamento')];
    r := r || array['servidor', 'Aviso de acordo cumprido para as duas partes', '2',
                    (select count(*) from public.notificacoes_app n
                     where n.idsolicitacao = v_sol and n.tipo = 'acordo_cumprido')::text];
    r := r || array['servidor', 'Meio e tarifa gravados pelo webhook (meio / tipo / tarifa / alertas do pagamento)',
                    'pix / bank_transfer / 100 / sem alerta',
                    coalesce((select coalesce(p.metodo_pagamento, 'nulo') || ' / ' || coalesce(p.tipo_pagamento, 'nulo')
                                     || ' / ' || coalesce(p.taxa_gateway_real_centavos::text, 'nula')
                              from public.reclamacao_pagamento p
                              where p.mp_payment_id = pg_temp.teste_pid(v_sol, 12)), 'sem pagamento')
                    || ' / ' || coalesce((select string_agg(a.tipo, ', ') from public.mp_alertas a
                                          where a.mp_payment_id = pg_temp.teste_pid(v_sol, 12)), 'sem alerta')];

    -- Mesmo pagamento e mesmo status de novo, numa chamada só com os 6
    -- parâmetros de antes (sem meio nem tarifa), que continua valendo.
    v_j := public.mp_processar_indenizacao_server('ind-' || v_r1, pg_temp.teste_pid(v_sol, 12), 'approved', 10100, 'BRL', false);
    r := r || array['servidor', 'Mesmo pagamento e mesmo status de novo', 'true',
                    coalesce(v_j ->> 'idempotent_noop', coalesce(v_j::text, 'nulo'))];

    v_j := public.mp_processar_indenizacao_server('ind-' || v_r1, pg_temp.teste_pid(v_sol, 13), 'approved', 10100, 'BRL', false);
    r := r || array['servidor', 'Mesmo checkout pago de novo depois do acordo (resultado / alerta / registros)',
                    'duplicado / pagamento_duplicado / 2',
                    case when (v_j ->> 'duplicado') = 'true' then 'duplicado' else coalesce(v_j::text, 'nulo') end
                    || ' / ' || coalesce((select string_agg(a.tipo, ', ') from public.mp_alertas a
                                          where a.mp_payment_id = pg_temp.teste_pid(v_sol, 13)), 'sem alerta')
                    || ' / ' || (select count(*) from public.reclamacao_pagamento p where p.idreclamacao = v_r1)::text];

    v_txt := pg_temp.teste_para_executar(b_id, null, null);
    r := r || array['servidor', 'Estorno automático do pagamento a mais (origem / valor / status)',
                    'pagamento_duplicado / 10100 / pendente',
                    case when v_txt <> 'ok' then v_txt
                         else coalesce((select e.origem || ' / ' || e.valor_centavos || ' / ' || e.status
                                        from public.estorno_automatico e
                                        where e.mp_payment_id = pg_temp.teste_pid(v_sol, 13)), 'nenhum') end];

    -- ---------------------------------------- estorno do acordo (locatário abriu)
    v_r2 := pg_temp.teste_acordo_estorno(b_auth, b_id, b_email, a_auth, a_id, a_email, 5000);
    select rc.idsolicitacao into v_sol from public.reclamacao rc where rc.idreclamacao = v_r2;

    r := r || array['servidor', 'Estorno do acordo listado para executar', 'listado, valor 5000, tentativas 0',
                    pg_temp.teste_para_executar(b_id, 'reclamacao', v_r2)];
    r := r || array['servidor (service_role)', 'Registrar estorno do acordo com valor diferente do acordado', m_est_inconsistente,
      pg_temp.teste_servidor(format(
        'insert into public.reclamacao_pagamento (idreclamacao, tipo, mp_payment_id, valor_centavos, '
        || 'reembolsado_antes_centavos, status) values (%s, ''estorno_acordo'', %L, 4000, 0, ''pendente'')',
        v_r2, pg_temp.teste_pid(v_sol, 1)))];
    r := r || array['servidor (service_role)', 'Registrar estorno do acordo com tarifa', m_est_inconsistente,
      pg_temp.teste_servidor(format(
        'insert into public.reclamacao_pagamento (idreclamacao, tipo, mp_payment_id, valor_centavos, '
        || 'reembolsado_antes_centavos, status, taxa_gateway_real_centavos) '
        || 'values (%s, ''estorno_acordo'', %L, 5000, 0, ''pendente'', 50)',
        v_r2, pg_temp.teste_pid(v_sol, 1)))];
    r := r || array['servidor (service_role)', 'Registrar estorno do acordo', 'ok',
      pg_temp.teste_servidor(format(
        'insert into public.reclamacao_pagamento (idreclamacao, tipo, mp_payment_id, valor_centavos, '
        || 'reembolsado_antes_centavos, status) values (%s, ''estorno_acordo'', %L, 5000, 0, ''pendente'')',
        v_r2, pg_temp.teste_pid(v_sol, 1)))];

    perform public.registrar_resultado_estorno_server('reclamacao', v_r2, false, false, 'erro 1');
    perform public.registrar_resultado_estorno_server('reclamacao', v_r2, false, false, 'erro 2');
    r := r || array['servidor', 'Duas falhas comuns (tentativas / por fora / lista)',
                    '2 / false / listado, valor 5000, tentativas 2',
                    (select rc.estorno_tentativas || ' / ' || rc.por_fora_disponivel
                     from public.reclamacao rc where rc.idreclamacao = v_r2)
                    || ' / ' || pg_temp.teste_para_executar(b_id, 'reclamacao', v_r2)];
    r := r || array['locador B', 'Tentar de novo enquanto o app ainda tenta', m_ja_app,
      pg_temp.teste_rpc(b_auth, b_email, format('select public.tentar_estorno_de_novo(''reclamacao'', %s)', v_r2))];

    perform public.registrar_resultado_estorno_server('reclamacao', v_r2, false, false, 'erro 3');
    r := r || array['servidor', 'Terceira falha comum (tentativas / por fora / prazo / lista)',
                    '3 / true / 72 h / não listado',
                    (select rc.estorno_tentativas || ' / ' || rc.por_fora_disponivel || ' / '
                            || pg_temp.teste_72h(rc.prazo_pagamento_em)
                     from public.reclamacao rc where rc.idreclamacao = v_r2)
                    || ' / ' || pg_temp.teste_para_executar(b_id, 'reclamacao', v_r2)];
    r := r || array['servidor', 'Aviso de estorno que não saiu para o locador', '1',
                    (select count(*) from public.notificacoes_app n
                     where n.idusuario = b_id and n.idsolicitacao = v_sol and n.tipo = 'estorno_automatico_falhou')::text];

    r := r || array['locatário A', 'Tentar o estorno de novo', m_so_locador_tentar,
      pg_temp.teste_rpc(a_auth, a_email, format('select public.tentar_estorno_de_novo(''reclamacao'', %s)', v_r2))];
    r := r || array['locador B', 'Tentar o estorno de novo', 'ok',
      pg_temp.teste_rpc(b_auth, b_email, format('select public.tentar_estorno_de_novo(''reclamacao'', %s)', v_r2))];
    r := r || array['servidor', 'Depois de "Tentar de novo" volta à lista', 'listado, valor 5000, tentativas 3',
                    pg_temp.teste_para_executar(b_id, 'reclamacao', v_r2)];

    select rc.prazo_pagamento_em into v_ts from public.reclamacao rc where rc.idreclamacao = v_r2;
    perform public.registrar_resultado_estorno_server('reclamacao', v_r2, false, false, 'erro 4');
    r := r || array['servidor', 'Nova tentativa que falha (tentativas / pedido / prazo / lista)',
                    '4 / limpo / mesmo prazo / não listado',
                    (select rc.estorno_tentativas
                            || ' / ' || case when rc.quitacao_pedida_em is null then 'limpo' else 'pendente' end
                            || ' / ' || case when rc.prazo_pagamento_em = v_ts then 'mesmo prazo' else 'prazo mudou' end
                     from public.reclamacao rc where rc.idreclamacao = v_r2)
                    || ' / ' || pg_temp.teste_para_executar(b_id, 'reclamacao', v_r2)];

    r := r || array['locatário A', 'Informar pagamento por fora sendo quem recebe', m_so_quem_paga,
      pg_temp.teste_rpc(a_auth, a_email, format('select public.oferecer_pagamento_por_fora(''reclamacao'', %s)', v_r2))];
    r := r || array['locador B', 'Informar pagamento por fora', 'ok',
      pg_temp.teste_rpc(b_auth, b_email, format('select public.oferecer_pagamento_por_fora(''reclamacao'', %s)', v_r2))];
    r := r || array['locador B', 'Informar pagamento por fora de novo', m_ja_informou,
      pg_temp.teste_rpc(b_auth, b_email, format('select public.oferecer_pagamento_por_fora(''reclamacao'', %s)', v_r2))];
    r := r || array['locador B', 'Tentar de novo com o pagamento por fora informado', m_ja_informou,
      pg_temp.teste_rpc(b_auth, b_email, format('select public.tentar_estorno_de_novo(''reclamacao'', %s)', v_r2))];
    r := r || array['locador B', 'Confirmar o próprio pagamento por fora', m_so_quem_recebe,
      pg_temp.teste_rpc(b_auth, b_email, format('select public.confirmar_recebimento_por_fora(''reclamacao'', %s)', v_r2))];
    r := r || array['terceira C', 'Negar recebimento em aluguel alheio', m_rec_nf,
      pg_temp.teste_rpc(c_auth, c_email, format('select public.negar_recebimento_por_fora(''reclamacao'', %s)', v_r2))];
    r := r || array['locatário A', 'Negar o recebimento por fora', 'ok',
      pg_temp.teste_rpc(a_auth, a_email, format('select public.negar_recebimento_por_fora(''reclamacao'', %s)', v_r2))];
    r := r || array['servidor', 'Recebimento negado (reclamação / conta do locador / avisos)', 'sem_acordo / livre / 2',
                    (select rc.status from public.reclamacao rc where rc.idreclamacao = v_r2)
                    || ' / ' || pg_temp.teste_restricao(b_id)
                    || ' / ' || (select count(*) from public.notificacoes_app n
                                 where n.idsolicitacao = v_sol and n.tipo = 'por_fora_negado')::text];

    -- ------------------------------------- falha por causa técnica e por fora
    v_r3 := pg_temp.teste_acordo_estorno(b_auth, b_id, b_email, a_auth, a_id, a_email, 3000);
    perform public.registrar_resultado_estorno_server('reclamacao', v_r3, false, true, 'token revogado');
    r := r || array['servidor', 'Primeira falha por causa técnica (tentativas / por fora / prazo)', '1 / true / 72 h',
                    (select rc.estorno_tentativas || ' / ' || rc.por_fora_disponivel || ' / '
                            || pg_temp.teste_72h(rc.prazo_pagamento_em)
                     from public.reclamacao rc where rc.idreclamacao = v_r3)];
    perform pg_temp.teste_rpc(b_auth, b_email, format('select public.oferecer_pagamento_por_fora(''reclamacao'', %s)', v_r3));
    r := r || array['locatário A', 'Confirmar o recebimento por fora', 'ok',
      pg_temp.teste_rpc(a_auth, a_email, format('select public.confirmar_recebimento_por_fora(''reclamacao'', %s)', v_r3))];
    r := r || array['servidor', 'Por fora confirmado (reclamação / aluguel)', 'acordo_cumprido / concluido',
                    (select rc.status || ' / ' || s.status
                     from public.reclamacao rc
                     join public.solicitacao_aluguel s on s.idsolicitacao = rc.idsolicitacao
                     where rc.idreclamacao = v_r3)];

    -- ------------------------------------------ descumprimento e quitação
    v_r4 := pg_temp.teste_acordo_estorno(b_auth, b_id, b_email, a_auth, a_id, a_email, 2000);
    perform public.registrar_resultado_estorno_server('reclamacao', v_r4, false, true, 'conta desconectada');
    perform public.marcar_descumprido_server('reclamacao', v_r4);
    r := r || array['servidor', 'Dentro do prazo (vencidos / depois de marcar descumprido)', 'não listado / aguardando_estorno',
                    pg_temp.teste_vencidos('reclamacao', v_r4)
                    || ' / ' || (select rc.status from public.reclamacao rc where rc.idreclamacao = v_r4)];

    -- Viagem no tempo: o prazo de 72 h venceu há 1 minuto (a lista e a marcação
    -- esperam 1 h).
    update public.reclamacao set prazo_pagamento_em = now() - interval '1 minute' where idreclamacao = v_r4;
    perform public.marcar_descumprido_server('reclamacao', v_r4);
    r := r || array['servidor', 'Prazo vencido há 1 minuto (vencidos / depois de marcar descumprido)',
                    'não listado / aguardando_estorno',
                    pg_temp.teste_vencidos('reclamacao', v_r4)
                    || ' / ' || (select rc.status from public.reclamacao rc where rc.idreclamacao = v_r4)];
    -- Venceu há 2 h.
    update public.reclamacao set prazo_pagamento_em = now() - interval '2 hours' where idreclamacao = v_r4;
    r := r || array['servidor', 'Prazo vencido há 2 h sem estorno (vencidos)', 'listado, valor 2000',
                    pg_temp.teste_vencidos('reclamacao', v_r4)];
    -- Webhook do pagamento do aluguel ainda na fila: o prazo não é conferido.
    insert into public.mp_webhook_queue (mp_type, mp_data_id, live_mode, payload, status)
    select 'payment', t.mp_payment_id_aprovado, false, '{}'::jsonb, 'pendente'
    from public.transacao_aluguel t
    join public.reclamacao rc on rc.idsolicitacao = t.idsolicitacao
    where rc.idreclamacao = v_r4;
    r := r || array['servidor', 'Prazo vencido com webhook do pagamento na fila (vencidos)', 'não listado',
                    pg_temp.teste_vencidos('reclamacao', v_r4)];
    update public.mp_webhook_queue q
       set status = 'processado'
      from public.transacao_aluguel t
      join public.reclamacao rc on rc.idsolicitacao = t.idsolicitacao
     where rc.idreclamacao = v_r4
       and q.mp_data_id = t.mp_payment_id_aprovado
       and q.status = 'pendente';
    perform public.marcar_descumprido_server('reclamacao', v_r4);
    r := r || array['servidor', 'Descumprido (reclamação / aluguel / conta do locador)', 'acordo_descumprido / concluido / restrita',
                    (select rc.status || ' / ' || s.status
                     from public.reclamacao rc
                     join public.solicitacao_aluguel s on s.idsolicitacao = rc.idsolicitacao
                     where rc.idreclamacao = v_r4)
                    || ' / ' || pg_temp.teste_restricao(b_id)];
    r := r || array['servidor', 'Aviso de restrição para o locador', '1',
                    (select count(*) from public.notificacoes_app n
                     where n.idusuario = b_id and n.tipo = 'restricao_aplicada')::text];
    r := r || array['locador B', 'Quitar: tentar o estorno de novo', 'ok',
      pg_temp.teste_rpc(b_auth, b_email, format('select public.tentar_estorno_de_novo(''reclamacao'', %s)', v_r4))];
    r := r || array['servidor', 'Quitação listada para executar', 'listado, valor 2000, tentativas 1',
                    pg_temp.teste_para_executar(b_id, 'reclamacao', v_r4)];
    perform public.registrar_resultado_estorno_server('reclamacao', v_r4, true, false, null);
    r := r || array['servidor', 'Estorno da quitação feito (quitação / conta do locador / aviso)', 'quitado / livre / 1',
                    (select case when rc.quitado_em is null then 'sem quitação' else 'quitado' end
                     from public.reclamacao rc where rc.idreclamacao = v_r4)
                    || ' / ' || pg_temp.teste_restricao(b_id)
                    || ' / ' || (select count(*) from public.notificacoes_app n
                                 where n.idusuario = b_id and n.tipo = 'restricao_removida')::text];

    -- ------------------------------- indenização descumprida e paga depois
    v_r5 := pg_temp.teste_acordo_indenizacao(b_auth, b_id, b_email, a_auth, a_id, a_email, 8000);
    select rc.idsolicitacao into v_sol from public.reclamacao rc where rc.idreclamacao = v_r5;
    update public.reclamacao set prazo_pagamento_em = now() - interval '2 hours' where idreclamacao = v_r5;
    r := r || array['servidor', 'Indenização vencida (vencidos)', 'listado, valor 8000',
                    pg_temp.teste_vencidos('reclamacao', v_r5)];
    perform public.marcar_descumprido_server('reclamacao', v_r5);
    r := r || array['servidor', 'Indenização descumprida (reclamação / conta do locatário)', 'acordo_descumprido / restrita',
                    (select rc.status from public.reclamacao rc where rc.idreclamacao = v_r5)
                    || ' / ' || pg_temp.teste_restricao(a_id)];
    r := r || array['servidor (service_role)', 'Registrar checkout para quitar a indenização', 'ok',
      pg_temp.teste_servidor(format(
        'insert into public.reclamacao_pagamento (idreclamacao, tipo, mp_preference_id, valor_centavos, status) '
        || 'values (%s, ''indenizacao'', ''teste-pref-%s'', 8080, ''pendente'')', v_r5, v_r5))];
    v_j := public.mp_processar_indenizacao_server('ind-' || v_r5, pg_temp.teste_pid(v_sol, 11), 'approved', 8080, 'BRL', false);
    r := r || array['servidor', 'Quitação paga pelo app (resultado / quitação / conta do locatário)', 'quitado / quitado / livre',
                    case when (v_j ->> 'quitado') = 'true' then 'quitado' else coalesce(v_j::text, 'nulo') end
                    || ' / ' || (select case when rc.quitado_em is null then 'sem quitação' else 'quitado' end
                                 from public.reclamacao rc where rc.idreclamacao = v_r5)
                    || ' / ' || pg_temp.teste_restricao(a_id)];

    -- ------------------------- indenização sem a conta MP do locador (por fora)
    v_r6 := pg_temp.teste_acordo_indenizacao(b_auth, b_id, b_email, a_auth, a_id, a_email, 6000);
    select rc.idsolicitacao into v_sol from public.reclamacao rc where rc.idreclamacao = v_r6;
    perform public.liberar_por_fora_server(v_r6);
    select rc.prazo_pagamento_em into v_ts from public.reclamacao rc where rc.idreclamacao = v_r6;
    perform public.liberar_por_fora_server(v_r6);
    r := r || array['servidor', 'Liberar o por fora duas vezes (por fora / prazo / mesmo prazo / avisos)',
                    'true / 72 h / mesmo prazo / 2',
                    (select rc.por_fora_disponivel || ' / ' || pg_temp.teste_72h(v_ts)
                            || ' / ' || case when rc.prazo_pagamento_em = v_ts then 'mesmo prazo' else 'prazo mudou' end
                     from public.reclamacao rc where rc.idreclamacao = v_r6)
                    || ' / ' || (select count(*) from public.notificacoes_app n
                                 where n.idsolicitacao = v_sol and n.tipo = 'acordo_pagamento_pendente'
                                   and n.titulo like 'Pagamento por fora:%')::text];
    begin
      perform public.liberar_por_fora_server(-1);
      r := r || array['servidor', 'Liberar o por fora de reclamação inexistente', m_rec_nf, 'executou'];
    exception when others then
      r := r || array['servidor', 'Liberar o por fora de reclamação inexistente', m_rec_nf, sqlerrm];
    end;

    r := r || array['locatário A', 'Informar pagamento por fora da indenização', 'ok',
      pg_temp.teste_rpc(a_auth, a_email, format('select public.oferecer_pagamento_por_fora(''reclamacao'', %s)', v_r6))];
    update public.reclamacao set prazo_pagamento_em = now() - interval '2 hours' where idreclamacao = v_r6;
    perform public.marcar_descumprido_server('reclamacao', v_r6);
    r := r || array['servidor', 'Por fora informado e prazo vencido (vencidos / depois de marcar descumprido)',
                    'não listado / aguardando_pagamento',
                    pg_temp.teste_vencidos('reclamacao', v_r6)
                    || ' / ' || (select rc.status from public.reclamacao rc where rc.idreclamacao = v_r6)];
    r := r || array['locador B', 'Confirmar o recebimento por fora da indenização', 'ok',
      pg_temp.teste_rpc(b_auth, b_email, format('select public.confirmar_recebimento_por_fora(''reclamacao'', %s)', v_r6))];
    r := r || array['servidor', 'Indenização paga por fora (reclamação / conta do locatário)', 'acordo_cumprido / livre',
                    (select rc.status from public.reclamacao rc where rc.idreclamacao = v_r6)
                    || ' / ' || pg_temp.teste_restricao(a_id)];

    -- ------------------- indenização paga com o saldo da conta (líquido menor)
    v_r12 := pg_temp.teste_acordo_indenizacao(b_auth, b_id, b_email, a_auth, a_id, a_email, 10000);
    select rc.idsolicitacao into v_sol from public.reclamacao rc where rc.idreclamacao = v_r12;
    perform pg_temp.teste_servidor(format(
      'insert into public.reclamacao_pagamento (idreclamacao, tipo, mp_preference_id, valor_centavos, status) '
      || 'values (%s, ''indenizacao'', ''teste-pref-%s'', 10100, ''pendente'')', v_r12, v_r12));
    -- Checkout de Pix pago com o saldo da conta: tarifa real de R$ 1,50 (a
    -- cobrada foi R$ 1,00), o locador recebe R$ 99,50.
    v_j := public.mp_processar_indenizacao_server('ind-' || v_r12, pg_temp.teste_pid(v_sol, 11), 'approved', 10100, 'BRL', false,
                                                  'account_money', 'account_money', 150);
    r := r || array['servidor', 'Indenização paga com o saldo, líquido abaixo do acordo (reclamação / tipo gravado / alerta, severidade e líquido)',
                    'acordo_cumprido / account_money / indenizacao_liquido_menor info 9950',
                    (select rc.status from public.reclamacao rc where rc.idreclamacao = v_r12)
                    || ' / ' || coalesce((select p.tipo_pagamento from public.reclamacao_pagamento p
                                          where p.mp_payment_id = pg_temp.teste_pid(v_sol, 11)), 'sem pagamento')
                    || ' / ' || coalesce((select string_agg(a.tipo || ' ' || a.severidade || ' '
                                                            || coalesce(a.detalhes ->> 'liquido_centavos', '?'), ', ')
                                          from public.mp_alertas a
                                          where a.mp_payment_id = pg_temp.teste_pid(v_sol, 11)), 'sem alerta')];

    -- ---------- indenização paga pelo app com o por fora informado e sem resposta
    -- (checkout criado antes de o locatário informar o pagamento por fora)
    v_r13 := pg_temp.teste_acordo_indenizacao(b_auth, b_id, b_email, a_auth, a_id, a_email, 6000);
    select rc.idsolicitacao into v_sol from public.reclamacao rc where rc.idreclamacao = v_r13;
    perform pg_temp.teste_servidor(format(
      'insert into public.reclamacao_pagamento (idreclamacao, tipo, mp_preference_id, valor_centavos, status) '
      || 'values (%s, ''indenizacao'', ''teste-pref-%s'', 6060, ''pendente'')', v_r13, v_r13));
    perform public.liberar_por_fora_server(v_r13);
    r := r || array['locatário A', 'Informar pagamento por fora com um checkout já criado', 'ok',
      pg_temp.teste_rpc(a_auth, a_email, format('select public.oferecer_pagamento_por_fora(''reclamacao'', %s)', v_r13))];
    v_j := public.mp_processar_indenizacao_server('ind-' || v_r13, pg_temp.teste_pid(v_sol, 11), 'approved', 6060, 'BRL', false,
                                                  'pix', 'bank_transfer', 60);
    r := r || array['servidor', 'Checkout pago com o por fora sem resposta (reclamação / alertas do pagamento / avisos às partes)',
                    'acordo_cumprido / indenizacao_possivel_pagamento_em_dobro / locador e locatário',
                    (select rc.status from public.reclamacao rc where rc.idreclamacao = v_r13)
                    || ' / ' || coalesce((select string_agg(a.tipo, ', ') from public.mp_alertas a
                                          where a.mp_payment_id = pg_temp.teste_pid(v_sol, 11)), 'sem alerta')
                    || ' / ' || coalesce((select string_agg(case n.idusuario when b_id then 'locador'
                                                                             when a_id then 'locatário'
                                                                             else 'outro' end, ' e '
                                                            order by case n.idusuario when b_id then 1 else 2 end)
                                          from public.notificacoes_app n
                                          where n.idsolicitacao = v_sol and n.tipo = 'acordo_possivel_pagamento_em_dobro'),
                                         'nenhum')];

    -- ------ estorno do acordo feito pelo Mercado Pago com a devolução por fora
    -- ------ informada e sem resposta do locatário
    v_r14 := pg_temp.teste_acordo_estorno(b_auth, b_id, b_email, a_auth, a_id, a_email, 3000);
    select rc.idsolicitacao into v_sol from public.reclamacao rc where rc.idreclamacao = v_r14;
    perform public.registrar_resultado_estorno_server('reclamacao', v_r14, false, true, 'conta desconectada');
    r := r || array['locador B', 'Informar a devolução por fora do estorno do acordo', 'ok',
      pg_temp.teste_rpc(b_auth, b_email, format('select public.oferecer_pagamento_por_fora(''reclamacao'', %s)', v_r14))];
    -- O estorno sai pelo Mercado Pago antes da resposta (acordos-executar ou webhook).
    perform public.registrar_resultado_estorno_server('reclamacao', v_r14, true, false, null);
    r := r || array['servidor', 'Estorno do acordo feito com o por fora sem resposta (reclamação / alerta e severidade / avisos às partes)',
                    'acordo_cumprido / estorno_possivel_pagamento_em_dobro warning / locador e locatário',
                    (select rc.status from public.reclamacao rc where rc.idreclamacao = v_r14)
                    || ' / ' || coalesce((select string_agg(a.tipo || ' ' || a.severidade, ', ') from public.mp_alertas a
                                          where a.idsolicitacao = v_sol and a.tipo like '%pagamento_em_dobro'), 'sem alerta')
                    || ' / ' || coalesce((select string_agg(case n.idusuario when b_id then 'locador'
                                                                             when a_id then 'locatário'
                                                                             else 'outro' end, ' e '
                                                            order by case n.idusuario when b_id then 1 else 2 end)
                                          from public.notificacoes_app n
                                          where n.idsolicitacao = v_sol and n.tipo = 'acordo_possivel_pagamento_em_dobro'),
                                         'nenhum')];
    -- O mesmo estorno registrado de novo (o webhook depois do acordos-executar).
    perform public.registrar_resultado_estorno_server('reclamacao', v_r14, true, false, null);
    r := r || array['servidor', 'Mesmo estorno registrado de novo (alertas / avisos)', '1 / 2',
                    (select count(*) from public.mp_alertas a
                     where a.idsolicitacao = v_sol and a.tipo = 'estorno_possivel_pagamento_em_dobro')::text
                    || ' / ' || (select count(*) from public.notificacoes_app n
                                 where n.idsolicitacao = v_sol and n.tipo = 'acordo_possivel_pagamento_em_dobro')::text];

    -- ------------------------------------- desistência cujo estorno falhou
    v_sol := pg_temp.teste_aluguel(b_auth, b_id, a_id, 'aprovado');
    perform pg_temp.teste_transacao(v_sol, 'pago', pg_temp.teste_pid(v_sol, 1));
    v_e := public.registrar_falha_estorno_server(v_sol, pg_temp.teste_pid(v_sol, 1), 'desistencia', 'conta_mp_revogada');
    r := r || array['servidor', 'Desistência que falhou (status / tentativas / prazo / por fora / valor)',
                    'falhou / 1 / 72 h / true / 7500',
                    coalesce((select e.status || ' / ' || e.tentativas || ' / ' || pg_temp.teste_72h(e.prazo_em)
                                     || ' / ' || e.por_fora_disponivel || ' / ' || e.valor_centavos
                              from public.estorno_automatico e where e.id = v_e), 'nenhum estorno')];
    r := r || array['servidor', 'Aviso de estorno que não saiu para o locador', '1',
                    (select count(*) from public.notificacoes_app n
                     where n.idusuario = b_id and n.idsolicitacao = v_sol and n.tipo = 'estorno_automatico_falhou')::text];
    select e.prazo_em into v_ts from public.estorno_automatico e where e.id = v_e;
    v_e2 := public.registrar_falha_estorno_server(v_sol, pg_temp.teste_pid(v_sol, 1), 'desistencia', 'conta_mp_revogada');
    r := r || array['servidor', 'Desistência que falhou de novo (mesmo estorno / tentativas / prazo)', 'mesmo / 2 / mesmo prazo',
                    case when v_e2 = v_e then 'mesmo' else coalesce(v_e2::text, 'nulo') end
                    || ' / ' || (select e.tentativas || ' / ' || case when e.prazo_em = v_ts then 'mesmo prazo' else 'prazo mudou' end
                                 from public.estorno_automatico e where e.id = v_e)];
    r := r || array['servidor', 'Falha de pagamento que não é o do aluguel', 'nulo',
                    coalesce(public.registrar_falha_estorno_server(v_sol, pg_temp.teste_pid(v_sol, 2), 'desistencia', 'x')::text, 'nulo')];

    r := r || array['locatário A', 'Tentar o estorno automático de novo', m_so_locador_tentar,
      pg_temp.teste_rpc(a_auth, a_email, format('select public.tentar_estorno_de_novo(''estorno_automatico'', %s)', v_e))];
    r := r || array['locador B', 'Tentar o estorno automático de novo', 'ok',
      pg_temp.teste_rpc(b_auth, b_email, format('select public.tentar_estorno_de_novo(''estorno_automatico'', %s)', v_e))];
    r := r || array['servidor', 'Estorno automático listado para executar', 'listado, valor 7500, tentativas 2',
                    pg_temp.teste_para_executar(b_id, 'estorno_automatico', v_e)];
    select case when count(*) > 0 then 'listado' else 'não listado' end into v_txt
    from privado.acordos_para_executar(100, array[v_sol]) x
    where x.tipo = 'estorno_automatico' and x.id = v_e;
    r := r || array['servidor', 'Listado para executar de novo em menos de 15 min (reservado)', 'não listado', v_txt];
    perform public.registrar_resultado_estorno_server('estorno_automatico', v_e, false, false, 'erro');
    r := r || array['servidor', 'Nova tentativa que falha (status / tentativas / prazo)', 'falhou / 3 / mesmo prazo',
                    (select e.status || ' / ' || e.tentativas || ' / '
                            || case when e.prazo_em = v_ts then 'mesmo prazo' else 'prazo mudou' end
                     from public.estorno_automatico e where e.id = v_e)];

    update public.estorno_automatico set prazo_em = now() - interval '1 minute' where id = v_e;
    perform public.marcar_descumprido_server('estorno_automatico', v_e);
    r := r || array['servidor', 'Prazo do estorno vencido há 1 minuto (vencidos / depois de marcar descumprido)',
                    'não listado / falhou',
                    pg_temp.teste_vencidos('estorno_automatico', v_e)
                    || ' / ' || (select e.status from public.estorno_automatico e where e.id = v_e)];
    update public.estorno_automatico set prazo_em = now() - interval '2 hours' where id = v_e;
    r := r || array['servidor', 'Prazo do estorno vencido há 2 h (vencidos)', 'listado, valor 7500',
                    pg_temp.teste_vencidos('estorno_automatico', v_e)];
    select case when count(*) > 0 then 'listado' else 'não listado' end into v_txt
    from privado.acordos_vencidos(100, array[v_sol]) x
    where x.tipo = 'estorno_automatico' and x.id = v_e;
    r := r || array['servidor', 'Vencido listado de novo em menos de 15 min (reservado)', 'não listado', v_txt];
    -- Webhook do pagamento estornado ainda na fila: não confere nem marca.
    insert into public.mp_webhook_queue (mp_type, mp_data_id, live_mode, payload, status)
    values ('payment', pg_temp.teste_pid(v_sol, 1), false, '{}'::jsonb, 'pendente');
    perform public.marcar_descumprido_server('estorno_automatico', v_e);
    r := r || array['servidor', 'Webhook do pagamento na fila (vencidos / depois de marcar descumprido)',
                    'não listado / falhou',
                    pg_temp.teste_vencidos('estorno_automatico', v_e)
                    || ' / ' || (select e.status from public.estorno_automatico e where e.id = v_e)];
    update public.mp_webhook_queue
       set status = 'processado'
     where mp_data_id = pg_temp.teste_pid(v_sol, 1) and status = 'pendente';
    perform public.marcar_descumprido_server('estorno_automatico', v_e);
    r := r || array['servidor', 'Estorno descumprido (status / conta do locador)', 'descumprido / restrita',
                    (select e.status from public.estorno_automatico e where e.id = v_e)
                    || ' / ' || pg_temp.teste_restricao(b_id)];
    perform pg_temp.teste_rpc(b_auth, b_email, format('select public.tentar_estorno_de_novo(''estorno_automatico'', %s)', v_e));
    r := r || array['servidor', 'Nova tentativa depois do descumprimento (status / conta do locador)', 'pendente / restrita',
                    (select e.status from public.estorno_automatico e where e.id = v_e)
                    || ' / ' || pg_temp.teste_restricao(b_id)];
    perform public.registrar_resultado_estorno_server('estorno_automatico', v_e, true, false, null);
    r := r || array['servidor', 'Estorno feito (status / quitação / conta do locador)', 'feito / quitado / livre',
                    (select e.status || ' / ' || case when e.quitado_em is null then 'sem quitação' else 'quitado' end
                     from public.estorno_automatico e where e.id = v_e)
                    || ' / ' || pg_temp.teste_restricao(b_id)];

    -- ------------------ desistência em aberto: o aluguel não segue e o reembolso
    -- ------------------ feito fora do app quita o estorno
    v_sol := pg_temp.teste_aluguel(b_auth, b_id, a_id, 'aprovado');
    perform pg_temp.teste_transacao(v_sol, 'pago', pg_temp.teste_pid(v_sol, 1));
    v_j := pg_temp.teste_webhook(v_sol, pg_temp.teste_pid(v_sol, 1), 'approved', 7500, 0);
    v_e := public.registrar_falha_estorno_server(v_sol, pg_temp.teste_pid(v_sol, 1), 'desistencia', 'conta_mp_revogada');
    begin
      update public.solicitacao_aluguel set status = 'aguardando_entrega' where idsolicitacao = v_sol;
      r := r || array['servidor', 'Aluguel segue (aguardando_entrega) com o estorno da desistência em aberto', m_desist, 'seguiu'];
    exception when others then
      r := r || array['servidor', 'Aluguel segue (aguardando_entrega) com o estorno da desistência em aberto', m_desist, sqlerrm];
    end;
    begin
      update public.solicitacao_aluguel set status = 'cancelado' where idsolicitacao = v_sol;
      r := r || array['servidor', 'Cancelar o aluguel com o estorno da desistência em aberto', 'cancelado',
                      (select s.status from public.solicitacao_aluguel s where s.idsolicitacao = v_sol)];
    exception when others then
      r := r || array['servidor', 'Cancelar o aluguel com o estorno da desistência em aberto', 'cancelado', sqlerrm];
    end;
    -- Viagem no tempo: o prazo de 72 h venceu há 2 h.
    update public.estorno_automatico set prazo_em = now() - interval '2 hours' where id = v_e;
    r := r || array['servidor', 'Desistência vencida com o aluguel cancelado (vencidos)', 'listado, valor 7500',
                    pg_temp.teste_vencidos('estorno_automatico', v_e)];
    perform public.marcar_descumprido_server('estorno_automatico', v_e);
    r := r || array['servidor', 'Desistência descumprida com o aluguel cancelado (estorno / conta do locador / vencidos)',
                    'descumprido / restrita / listado, valor 7500',
                    (select e.status from public.estorno_automatico e where e.id = v_e)
                    || ' / ' || pg_temp.teste_restricao(b_id)
                    || ' / ' || pg_temp.teste_vencidos('estorno_automatico', v_e)];
    v_j := pg_temp.teste_webhook(v_sol, pg_temp.teste_pid(v_sol, 1), 'refunded', 7500, 7500);
    r := r || array['servidor', 'Reembolso pelo webhook (estorno / quitação / transação / aluguel / conta do locador)',
                    'feito / quitado / reembolsado / cancelado / livre',
                    (select e.status || ' / ' || case when e.quitado_em is null then 'sem quitação' else 'quitado' end
                     from public.estorno_automatico e where e.id = v_e)
                    || ' / ' || (select t.status_pagamento || ' / ' || s.status
                                 from public.transacao_aluguel t
                                 join public.solicitacao_aluguel s on s.idsolicitacao = t.idsolicitacao
                                 where t.idsolicitacao = v_sol)
                    || ' / ' || pg_temp.teste_restricao(b_id)];

    v_sol := pg_temp.teste_aluguel(b_auth, b_id, a_id, 'aprovado');
    perform pg_temp.teste_transacao(v_sol, 'pago', pg_temp.teste_pid(v_sol, 1));
    -- (o alerta que mp-estornar-pagamento grava quando o estorno falha)
    insert into public.mp_alertas (tipo, severidade, idsolicitacao, mp_payment_id, detalhes)
    values ('estorno_falhou_recebedor', 'critical', v_sol, pg_temp.teste_pid(v_sol, 1), '{}'::jsonb);
    v_e := public.registrar_falha_estorno_server(v_sol, pg_temp.teste_pid(v_sol, 1), 'desistencia', 'conta_mp_revogada');
    v_j := pg_temp.teste_webhook(v_sol, pg_temp.teste_pid(v_sol, 1), 'refunded', 7500, 7500);
    r := r || array['servidor', 'Desistência que falhou e saiu depois no MP (estorno / aluguel / alerta estorno_falhou resolvido)',
                    'feito / cancelado / sem alerta aberto',
                    (select e.status from public.estorno_automatico e where e.id = v_e)
                    || ' / ' || (select s.status from public.solicitacao_aluguel s where s.idsolicitacao = v_sol)
                    || ' / ' || case when exists (select 1 from public.mp_alertas a
                                                  where a.idsolicitacao = v_sol and not a.resolvido
                                                    and a.tipo in ('estorno_falhou_recebedor', 'pagamento_apos_cancelamento'))
                                     then 'com alerta aberto' else 'sem alerta aberto' end];

    -- Desistência com o recebimento do por fora negado: o valor não voltou, o
    -- aluguel continua parado (só pode ser cancelado) e o reembolso feito
    -- depois no Mercado Pago dá o estorno por feito.
    v_sol := pg_temp.teste_aluguel(b_auth, b_id, a_id, 'aprovado');
    perform pg_temp.teste_transacao(v_sol, 'pago', pg_temp.teste_pid(v_sol, 1));
    v_j := pg_temp.teste_webhook(v_sol, pg_temp.teste_pid(v_sol, 1), 'approved', 7500, 0);
    v_e := public.registrar_falha_estorno_server(v_sol, pg_temp.teste_pid(v_sol, 1), 'desistencia', 'conta_mp_revogada');
    perform pg_temp.teste_rpc(b_auth, b_email, format('select public.oferecer_pagamento_por_fora(''estorno_automatico'', %s)', v_e));
    r := r || array['locatário A', 'Negar o recebimento por fora da desistência', 'ok',
      pg_temp.teste_rpc(a_auth, a_email, format('select public.negar_recebimento_por_fora(''estorno_automatico'', %s)', v_e))];
    begin
      update public.solicitacao_aluguel set status = 'aguardando_entrega' where idsolicitacao = v_sol;
      r := r || array['servidor', 'Aluguel segue (aguardando_entrega) com o recebimento do por fora negado', m_desist, 'seguiu'];
    exception when others then
      r := r || array['servidor', 'Aluguel segue (aguardando_entrega) com o recebimento do por fora negado', m_desist, sqlerrm];
    end;
    -- O locador pode tentar o estorno de novo; se falhar, volta a
    -- recebimento_negado, sem prazo nem restrição.
    r := r || array['locatário A', 'Tentar de novo o estorno com o recebimento negado', m_so_locador_tentar,
      pg_temp.teste_rpc(a_auth, a_email, format('select public.tentar_estorno_de_novo(''estorno_automatico'', %s)', v_e))];
    v_res := pg_temp.teste_rpc(b_auth, b_email, format('select public.tentar_estorno_de_novo(''estorno_automatico'', %s)', v_e));
    r := r || array['locador B', 'Tentar de novo o estorno com o recebimento negado (resposta / status)', 'ok / pendente',
      v_res || ' / ' || (select e.status from public.estorno_automatico e where e.id = v_e)];
    select case when count(*) > 0 then 'listado' else 'não listado' end into v_txt
    from privado.acordos_para_executar(100, array[v_sol]) x
    where x.tipo = 'estorno_automatico' and x.id = v_e;
    r := r || array['servidor', 'Nova tentativa depois do recebimento negado listada para executar', 'listado', v_txt];
    perform public.registrar_resultado_estorno_server('estorno_automatico', v_e, false, false, 'erro');
    -- Viagem no tempo: o prazo antigo do por fora venceu há 2 h.
    update public.estorno_automatico set prazo_em = now() - interval '2 hours' where id = v_e;
    perform public.marcar_descumprido_server('estorno_automatico', v_e);
    r := r || array['servidor', 'Nova tentativa que falha (status / vencidos / conta do locador)',
                    'recebimento_negado / não listado / livre',
                    (select e.status from public.estorno_automatico e where e.id = v_e)
                    || ' / ' || pg_temp.teste_vencidos('estorno_automatico', v_e)
                    || ' / ' || pg_temp.teste_restricao(b_id)];
    v_j := pg_temp.teste_webhook(v_sol, pg_temp.teste_pid(v_sol, 1), 'refunded', 7500, 7500);
    r := r || array['servidor', 'Reembolso no MP depois do recebimento negado (estorno / aluguel / conta do locador)',
                    'feito / cancelado / livre',
                    (select e.status from public.estorno_automatico e where e.id = v_e)
                    || ' / ' || (select s.status from public.solicitacao_aluguel s where s.idsolicitacao = v_sol)
                    || ' / ' || pg_temp.teste_restricao(b_id)];

    -- Desistência com o recebimento negado e a conta Mercado Pago do locador
    -- desconectada: o "Tentar de novo" volta a falhar; o locador informa de
    -- novo o pagamento por fora e vale a nova resposta do locatário.
    v_sol := pg_temp.teste_aluguel(b_auth, b_id, a_id, 'aprovado');
    perform pg_temp.teste_transacao(v_sol, 'pago', pg_temp.teste_pid(v_sol, 1));
    v_e := public.registrar_falha_estorno_server(v_sol, pg_temp.teste_pid(v_sol, 1), 'desistencia', 'conta_mp_revogada');
    perform pg_temp.teste_rpc(b_auth, b_email, format('select public.oferecer_pagamento_por_fora(''estorno_automatico'', %s)', v_e));
    perform pg_temp.teste_rpc(a_auth, a_email, format('select public.negar_recebimento_por_fora(''estorno_automatico'', %s)', v_e));
    perform pg_temp.teste_rpc(b_auth, b_email, format('select public.tentar_estorno_de_novo(''estorno_automatico'', %s)', v_e));
    perform public.registrar_resultado_estorno_server('estorno_automatico', v_e, false, true, 'conta_mp_token_revogado');
    r := r || array['servidor', '"Tentar de novo" sem a conta do locador (status)', 'recebimento_negado',
                    (select e.status from public.estorno_automatico e where e.id = v_e)];
    r := r || array['locatário A', 'Informar de novo o pagamento por fora sendo quem recebe', m_so_quem_paga,
      pg_temp.teste_rpc(a_auth, a_email, format('select public.oferecer_pagamento_por_fora(''estorno_automatico'', %s)', v_e))];
    v_res := pg_temp.teste_rpc(b_auth, b_email, format('select public.oferecer_pagamento_por_fora(''estorno_automatico'', %s)', v_e));
    r := r || array['locador B', 'Informar de novo o pagamento por fora depois do recebimento negado (resposta / status / prazo / negativa anterior)',
                    'ok / falhou / 72 h / limpa',
                    v_res
                    || ' / ' || (select e.status || ' / ' || pg_temp.teste_72h(e.prazo_em) || ' / '
                                        || case when e.recebimento_negado_em is null then 'limpa' else 'fica' end
                                 from public.estorno_automatico e where e.id = v_e)];
    r := r || array['locador B', 'Informar de novo antes da resposta', m_ja_informou,
      pg_temp.teste_rpc(b_auth, b_email, format('select public.oferecer_pagamento_por_fora(''estorno_automatico'', %s)', v_e))];
    r := r || array['servidor', 'Avisos de pagamento por fora ao locatário', '2',
                    pg_temp.teste_avisos(a_id, v_sol, 'por_fora_oferecido')];
    -- Viagem no tempo: o prazo do por fora venceu há 2 h, sem resposta.
    update public.estorno_automatico set prazo_em = now() - interval '2 hours' where id = v_e;
    perform public.marcar_descumprido_server('estorno_automatico', v_e);
    r := r || array['servidor', 'Por fora informado de novo e sem resposta (vencidos / status / conta do locador)',
                    'não listado / falhou / livre',
                    pg_temp.teste_vencidos('estorno_automatico', v_e)
                    || ' / ' || (select e.status from public.estorno_automatico e where e.id = v_e)
                    || ' / ' || pg_temp.teste_restricao(b_id)];
    v_res := pg_temp.teste_rpc(a_auth, a_email, format('select public.negar_recebimento_por_fora(''estorno_automatico'', %s)', v_e));
    r := r || array['locatário A', 'Negar de novo (resposta / status / conta do locador)', 'ok / recebimento_negado / livre',
                    v_res
                    || ' / ' || (select e.status from public.estorno_automatico e where e.id = v_e)
                    || ' / ' || pg_temp.teste_restricao(b_id)];
    perform pg_temp.teste_rpc(b_auth, b_email, format('select public.oferecer_pagamento_por_fora(''estorno_automatico'', %s)', v_e));
    v_res := pg_temp.teste_rpc(a_auth, a_email, format('select public.confirmar_recebimento_por_fora(''estorno_automatico'', %s)', v_e));
    r := r || array['locatário A', 'Confirmar o pagamento por fora informado pela terceira vez (resposta / estorno / aluguel)',
                    'ok / cumprido_por_fora / cancelado',
                    v_res
                    || ' / ' || (select e.status from public.estorno_automatico e where e.id = v_e)
                    || ' / ' || (select s.status from public.solicitacao_aluguel s where s.idsolicitacao = v_sol)];

    -- Desistência com a devolução por fora informada e sem resposta, e o
    -- reembolso sai pelo Mercado Pago (webhook): possível pagamento em dobro.
    v_sol := pg_temp.teste_aluguel(b_auth, b_id, a_id, 'aprovado');
    perform pg_temp.teste_transacao(v_sol, 'pago', pg_temp.teste_pid(v_sol, 1));
    v_j := pg_temp.teste_webhook(v_sol, pg_temp.teste_pid(v_sol, 1), 'approved', 7500, 0);
    v_e := public.registrar_falha_estorno_server(v_sol, pg_temp.teste_pid(v_sol, 1), 'desistencia', 'conta_mp_revogada');
    r := r || array['locador B', 'Informar a devolução por fora da desistência', 'ok',
      pg_temp.teste_rpc(b_auth, b_email, format('select public.oferecer_pagamento_por_fora(''estorno_automatico'', %s)', v_e))];
    v_j := pg_temp.teste_webhook(v_sol, pg_temp.teste_pid(v_sol, 1), 'refunded', 7500, 7500);
    r := r || array['servidor', 'Reembolso no MP com a devolução por fora sem resposta (estorno / aluguel / alerta / avisos às partes)',
                    'feito / cancelado / estorno_possivel_pagamento_em_dobro / locador e locatário',
                    (select e.status from public.estorno_automatico e where e.id = v_e)
                    || ' / ' || (select s.status from public.solicitacao_aluguel s where s.idsolicitacao = v_sol)
                    || ' / ' || coalesce((select string_agg(a.tipo, ', ') from public.mp_alertas a
                                          where a.idsolicitacao = v_sol and a.tipo like '%pagamento_em_dobro'), 'sem alerta')
                    || ' / ' || coalesce((select string_agg(case n.idusuario when b_id then 'locador'
                                                                             when a_id then 'locatário'
                                                                             else 'outro' end, ' e '
                                                            order by case n.idusuario when b_id then 1 else 2 end)
                                          from public.notificacoes_app n
                                          where n.idsolicitacao = v_sol and n.tipo = 'acordo_possivel_pagamento_em_dobro'),
                                         'nenhum')];

    -- Desistência paga por fora: o pedido termina cancelado e o pagamento não
    -- gera outro estorno.
    v_sol := pg_temp.teste_aluguel(b_auth, b_id, a_id, 'aguardando_entrega');
    perform pg_temp.teste_transacao(v_sol, 'pago', pg_temp.teste_pid(v_sol, 1));
    v_j := pg_temp.teste_webhook(v_sol, pg_temp.teste_pid(v_sol, 1), 'approved', 7500, 0);
    v_e := public.registrar_falha_estorno_server(v_sol, pg_temp.teste_pid(v_sol, 1), 'desistencia', 'conta_mp_revogada');
    perform pg_temp.teste_rpc(b_auth, b_email, format('select public.oferecer_pagamento_por_fora(''estorno_automatico'', %s)', v_e));
    r := r || array['locatário A', 'Confirmar o recebimento por fora da desistência', 'ok',
      pg_temp.teste_rpc(a_auth, a_email, format('select public.confirmar_recebimento_por_fora(''estorno_automatico'', %s)', v_e))];
    r := r || array['servidor', 'Desistência paga por fora (estorno / aluguel / transação)', 'cumprido_por_fora / cancelado / pago',
                    (select e.status from public.estorno_automatico e where e.id = v_e)
                    || ' / ' || (select s.status || ' / ' || t.status_pagamento
                                 from public.solicitacao_aluguel s
                                 join public.transacao_aluguel t on t.idsolicitacao = s.idsolicitacao
                                 where s.idsolicitacao = v_sol)];
    v_j := pg_temp.teste_webhook(v_sol, pg_temp.teste_pid(v_sol, 1), 'in_mediation', 7500, 0);
    v_j := pg_temp.teste_webhook(v_sol, pg_temp.teste_pid(v_sol, 1), 'approved', 7500, 0);
    v_txt := pg_temp.teste_para_executar(b_id, null, null);
    r := r || array['servidor', 'Mediação e approved depois do por fora (transação / alerta de pagamento após cancelamento / estornos do pagamento)',
                    'pago / sem alerta / 1 cumprido_por_fora',
                    (select t.status_pagamento from public.transacao_aluguel t where t.idsolicitacao = v_sol)
                    || ' / ' || case when exists (select 1 from public.mp_alertas a
                                                  where a.mp_payment_id = pg_temp.teste_pid(v_sol, 1)
                                                    and a.tipo = 'pagamento_apos_cancelamento')
                                     then 'com alerta' else 'sem alerta' end
                    || ' / ' || case when v_txt <> 'ok' then v_txt
                                     else (select count(*) || ' ' || string_agg(e.status, ', ')
                                           from public.estorno_automatico e
                                           where e.mp_payment_id = pg_temp.teste_pid(v_sol, 1)) end];

    -- ------------------------------------------ disputa no Mercado Pago
    -- O pagamento do aluguel passa antes pelo webhook (approved), como em
    -- produção: a chave pagamento:approved:0 já existe quando a mediação termina.
    v_r7 := pg_temp.teste_acordo_estorno(b_auth, b_id, b_email, a_auth, a_id, a_email, 4000, false);
    select rc.idsolicitacao into v_sol from public.reclamacao rc where rc.idreclamacao = v_r7;
    v_j := pg_temp.teste_webhook(v_sol, pg_temp.teste_pid(v_sol, 1), 'approved', 7500, 0);
    v_j := pg_temp.teste_webhook(v_sol, pg_temp.teste_pid(v_sol, 1), 'in_mediation', 7500, 0);
    r := r || array['servidor', 'Mediação aberta no MP (transação / reclamação / antes da pausa / avisos)',
                    'em_disputa / pausada_mp / aberta / 2',
                    (select t.status_pagamento from public.transacao_aluguel t where t.idsolicitacao = v_sol)
                    || ' / ' || (select rc.status || ' / ' || coalesce(rc.status_antes_pausa, 'nulo')
                                 from public.reclamacao rc where rc.idreclamacao = v_r7)
                    || ' / ' || (select count(*) from public.notificacoes_app n
                                 where n.idsolicitacao = v_sol and n.tipo = 'reclamacao_pausada')::text];
    -- Viagem no tempo: a proposta venceria em 1 h.
    v_p := pg_temp.teste_proposta_aberta(v_r7);
    update public.reclamacao_proposta set prazo_em = now() + interval '1 hour' where idproposta = v_p;
    v_j := pg_temp.teste_webhook(v_sol, pg_temp.teste_pid(v_sol, 1), 'approved', 7500, 0);
    r := r || array['servidor', 'Mediação encerrada sem reembolso, approved já visto antes (transação / reclamação / prazo da proposta / avisos)',
                    'pago / aberta / 72 h / 2',
                    (select t.status_pagamento from public.transacao_aluguel t where t.idsolicitacao = v_sol)
                    || ' / ' || (select rc.status from public.reclamacao rc where rc.idreclamacao = v_r7)
                    || ' / ' || (select pg_temp.teste_72h(p.prazo_em) from public.reclamacao_proposta p where p.idproposta = v_p)
                    || ' / ' || (select count(*) from public.notificacoes_app n
                                 where n.idsolicitacao = v_sol and n.tipo = 'reclamacao_retomada')::text];
    v_j := pg_temp.teste_webhook(v_sol, pg_temp.teste_pid(v_sol, 1), 'approved', 7500, 0);
    r := r || array['servidor', 'Mesmo approved de novo, com a transação paga (sem efeito / avisos de retomada)', 'true / 2',
                    coalesce(v_j ->> 'idempotent_noop', coalesce(v_j::text, 'nulo'))
                    || ' / ' || (select count(*) from public.notificacoes_app n
                                 where n.idsolicitacao = v_sol and n.tipo = 'reclamacao_retomada')::text];
    v_j := pg_temp.teste_webhook(v_sol, pg_temp.teste_pid(v_sol, 1), 'in_mediation', 7500, 0);
    r := r || array['servidor', 'Segunda disputa no mesmo pagamento (transação / reclamação / avisos de pausa / alertas in_mediation)',
                    'em_disputa / pausada_mp / 4 / 2',
                    (select t.status_pagamento from public.transacao_aluguel t where t.idsolicitacao = v_sol)
                    || ' / ' || (select rc.status from public.reclamacao rc where rc.idreclamacao = v_r7)
                    || ' / ' || (select count(*) from public.notificacoes_app n
                                 where n.idsolicitacao = v_sol and n.tipo = 'reclamacao_pausada')::text
                    || ' / ' || (select count(*) from public.mp_alertas a
                                 where a.idsolicitacao = v_sol and a.tipo = 'in_mediation')::text];
    v_j := pg_temp.teste_webhook(v_sol, pg_temp.teste_pid(v_sol, 1), 'in_mediation', 7500, 0);
    r := r || array['servidor', 'Mesmo in_mediation de novo, com a transação em disputa', 'true',
                    coalesce(v_j ->> 'idempotent_noop', coalesce(v_j::text, 'nulo'))];
    v_j := pg_temp.teste_webhook(v_sol, pg_temp.teste_pid(v_sol, 1), 'approved', 7500, 0);
    r := r || array['servidor', 'Segunda mediação encerrada sem reembolso (transação / reclamação / avisos de retomada)',
                    'pago / aberta / 4',
                    (select t.status_pagamento from public.transacao_aluguel t where t.idsolicitacao = v_sol)
                    || ' / ' || (select rc.status from public.reclamacao rc where rc.idreclamacao = v_r7)
                    || ' / ' || (select count(*) from public.notificacoes_app n
                                 where n.idsolicitacao = v_sol and n.tipo = 'reclamacao_retomada')::text];
    v_j := pg_temp.teste_webhook(v_sol, pg_temp.teste_pid(v_sol, 1), 'in_mediation', 7500, 0);
    v_j := pg_temp.teste_webhook(v_sol, pg_temp.teste_pid(v_sol, 1), 'refunded', 7500, 7500);
    r := r || array['servidor', 'Terceira disputa termina com reembolso, reclamação do locatário (transação / reclamação / aluguel)',
                    'reembolsado / resolvida_no_mp / concluido',
                    (select t.status_pagamento from public.transacao_aluguel t where t.idsolicitacao = v_sol)
                    || ' / ' || (select rc.status || ' / ' || s.status
                                 from public.reclamacao rc
                                 join public.solicitacao_aluguel s on s.idsolicitacao = rc.idsolicitacao
                                 where rc.idreclamacao = v_r7)];

    v_r8 := pg_temp.teste_acordo_indenizacao(b_auth, b_id, b_email, a_auth, a_id, a_email, 9000);
    select rc.idsolicitacao into v_sol from public.reclamacao rc where rc.idreclamacao = v_r8;
    v_j := pg_temp.teste_webhook(v_sol, pg_temp.teste_pid(v_sol, 1), 'approved', 7500, 0);
    v_j := pg_temp.teste_webhook(v_sol, pg_temp.teste_pid(v_sol, 1), 'in_mediation', 7500, 0);
    r := r || array['servidor', 'Acordo aguardando pagamento pausado (reclamação / antes da pausa)', 'pausada_mp / aguardando_pagamento',
                    (select rc.status || ' / ' || coalesce(rc.status_antes_pausa, 'nulo')
                     from public.reclamacao rc where rc.idreclamacao = v_r8)];
    -- Viagem no tempo: o prazo de pagamento venceria em 1 h.
    update public.reclamacao set prazo_pagamento_em = now() + interval '1 hour' where idreclamacao = v_r8;
    v_j := pg_temp.teste_webhook(v_sol, pg_temp.teste_pid(v_sol, 1), 'refunded', 7500, 7500);
    r := r || array['servidor', 'Disputa termina com reembolso, reclamação do locador (transação / reclamação / aluguel / prazo / avisos de retomada)',
                    'reembolsado / aguardando_pagamento / em_reclamacao / 72 h / 2',
                    (select t.status_pagamento from public.transacao_aluguel t where t.idsolicitacao = v_sol)
                    || ' / ' || (select rc.status || ' / ' || s.status || ' / ' || pg_temp.teste_72h(rc.prazo_pagamento_em)
                                 from public.reclamacao rc
                                 join public.solicitacao_aluguel s on s.idsolicitacao = rc.idsolicitacao
                                 where rc.idreclamacao = v_r8)
                    || ' / ' || (select count(*) from public.notificacoes_app n
                                 where n.idsolicitacao = v_sol and n.tipo = 'reclamacao_retomada')::text];

    -- ------------------------------ webhook do estorno do acordo e reembolso
    v_r9 := pg_temp.teste_acordo_estorno(b_auth, b_id, b_email, a_auth, a_id, a_email, 5000);
    select rc.idsolicitacao into v_sol from public.reclamacao rc where rc.idreclamacao = v_r9;
    perform pg_temp.teste_servidor(format(
      'insert into public.reclamacao_pagamento (idreclamacao, tipo, mp_payment_id, valor_centavos, '
      || 'reembolsado_antes_centavos, status) values (%s, ''estorno_acordo'', %L, 5000, 0, ''pendente'')',
      v_r9, pg_temp.teste_pid(v_sol, 1)));
    v_j := pg_temp.teste_webhook(v_sol, pg_temp.teste_pid(v_sol, 1), 'approved', 7500, 5000);
    r := r || array['servidor', 'Estorno parcial do acordo no webhook (transação / aluguel / reclamação / alerta de reembolso parcial)',
                    'reembolsado_parcial / concluido / acordo_cumprido / sem alerta',
                    (select t.status_pagamento || ' / ' || s.status
                     from public.transacao_aluguel t
                     join public.solicitacao_aluguel s on s.idsolicitacao = t.idsolicitacao
                     where t.idsolicitacao = v_sol)
                    || ' / ' || (select rc.status from public.reclamacao rc where rc.idreclamacao = v_r9)
                    || ' / ' || case when exists (select 1 from public.mp_alertas a
                                                  where a.idsolicitacao = v_sol and a.tipo = 'reembolso_parcial')
                                     then 'com alerta' else 'sem alerta' end];
    perform public.registrar_resultado_estorno_server('reclamacao', v_r9, true, false, null);
    r := r || array['servidor', 'Estorno do acordo feito (reclamação / registro / aluguel / avisos de acordo cumprido)',
                    'acordo_cumprido / feito / concluido / 2',
                    (select rc.status || ' / ' || p.status || ' / ' || s.status
                     from public.reclamacao rc
                     join public.reclamacao_pagamento p on p.idreclamacao = rc.idreclamacao and p.tipo = 'estorno_acordo'
                     join public.solicitacao_aluguel s on s.idsolicitacao = rc.idsolicitacao
                     where rc.idreclamacao = v_r9)
                    || ' / ' || (select count(*) from public.notificacoes_app n
                                 where n.idsolicitacao = v_sol and n.tipo = 'acordo_cumprido')::text];

    v_r10 := pg_temp.teste_acordo_estorno(b_auth, b_id, b_email, a_auth, a_id, a_email, 7500);
    select rc.idsolicitacao into v_sol from public.reclamacao rc where rc.idreclamacao = v_r10;
    v_j := pg_temp.teste_webhook(v_sol, pg_temp.teste_pid(v_sol, 1), 'refunded', 7500, 7500);
    r := r || array['servidor', 'Reembolso total com o acordo aguardando estorno (transação / aluguel / reclamação)',
                    'reembolsado / concluido / acordo_cumprido',
                    (select t.status_pagamento || ' / ' || s.status
                     from public.transacao_aluguel t
                     join public.solicitacao_aluguel s on s.idsolicitacao = t.idsolicitacao
                     where t.idsolicitacao = v_sol)
                    || ' / ' || (select rc.status from public.reclamacao rc where rc.idreclamacao = v_r10)];

    -- Reembolso feito pelo locador direto no Mercado Pago, sem registro de
    -- estorno: a base é o reembolsado quando o acordo foi fechado.
    v_r11 := pg_temp.teste_acordo_estorno(b_auth, b_id, b_email, a_auth, a_id, a_email, 5000, false);
    select rc.idsolicitacao into v_sol from public.reclamacao rc where rc.idreclamacao = v_r11;
    update public.transacao_aluguel
       set status_pagamento = 'reembolsado_parcial', valor_reembolsado_centavos = 1000
     where idsolicitacao = v_sol;
    v_txt := pg_temp.teste_rpc(b_auth, b_email, format(
      'select public.responder_proposta(%s, ''aceita'')', pg_temp.teste_proposta_aberta(v_r11)));
    r := r || array['servidor', 'Acordo fechado com 10,00 já reembolsados (reclamação / base do estorno)',
                    'aguardando_estorno / 1000',
                    coalesce((select rc.status || ' / ' || coalesce(rc.estorno_reembolsado_antes_centavos::text, 'nula')
                              from public.reclamacao rc where rc.idreclamacao = v_r11), 'nenhuma')];
    v_j := pg_temp.teste_webhook(v_sol, pg_temp.teste_pid(v_sol, 1), 'approved', 7500, 4000);
    r := r || array['servidor', 'Reembolso direto no MP abaixo da base + acordo (transação / reclamação)',
                    'reembolsado_parcial / aguardando_estorno',
                    (select t.status_pagamento from public.transacao_aluguel t where t.idsolicitacao = v_sol)
                    || ' / ' || (select rc.status from public.reclamacao rc where rc.idreclamacao = v_r11)];
    v_j := pg_temp.teste_webhook(v_sol, pg_temp.teste_pid(v_sol, 1), 'approved', 7500, 6000);
    r := r || array['servidor', 'Reembolso direto no MP que cobre a base + acordo (reclamação / aluguel)',
                    'acordo_cumprido / concluido',
                    (select rc.status || ' / ' || s.status
                     from public.reclamacao rc
                     join public.solicitacao_aluguel s on s.idsolicitacao = rc.idsolicitacao
                     where rc.idreclamacao = v_r11)];

    -- -------------- reembolso total com a reclamação ainda sem acordo (aberta)
    -- Reclamação do locatário: termina resolvida_no_mp, com o aviso desse
    -- encerramento às duas partes; a proposta não pode mais ser aceita.
    v_r16 := pg_temp.teste_acordo_estorno(b_auth, b_id, b_email, a_auth, a_id, a_email, 2500, false);
    select rc.idsolicitacao into v_sol from public.reclamacao rc where rc.idreclamacao = v_r16;
    v_p := pg_temp.teste_proposta_aberta(v_r16);
    v_j := pg_temp.teste_webhook(v_sol, pg_temp.teste_pid(v_sol, 1), 'refunded', 7500, 7500);
    r := r || array['servidor', 'Reembolso total com a reclamação do locatário aberta (transação / reclamação / aluguel / avisos)',
                    'reembolsado / resolvida_no_mp / concluido / 2',
                    (select t.status_pagamento from public.transacao_aluguel t where t.idsolicitacao = v_sol)
                    || ' / ' || (select rc.status || ' / ' || s.status
                                 from public.reclamacao rc
                                 join public.solicitacao_aluguel s on s.idsolicitacao = rc.idsolicitacao
                                 where rc.idreclamacao = v_r16)
                    || ' / ' || (select count(*) from public.notificacoes_app n
                                 where n.idsolicitacao = v_sol and n.tipo = 'reclamacao_resolvida_mp')::text];
    r := r || array['locador B', 'Aceitar a proposta depois do reembolso total', m_nao_aberta,
      pg_temp.teste_rpc(b_auth, b_email, format('select public.responder_proposta(%s, ''aceita'')', v_p))];

    -- Reclamação do locador: segue aberta e o acordo de indenização pode ser
    -- aceito (não depende do pagamento do aluguel).
    v_r18 := pg_temp.teste_acordo_indenizacao(b_auth, b_id, b_email, a_auth, a_id, a_email, 2000, false);
    select rc.idsolicitacao into v_sol from public.reclamacao rc where rc.idreclamacao = v_r18;
    v_j := pg_temp.teste_webhook(v_sol, pg_temp.teste_pid(v_sol, 1), 'refunded', 7500, 7500);
    v_txt := (select rc.status from public.reclamacao rc where rc.idreclamacao = v_r18);
    v_txt := v_txt || ' / ' || pg_temp.teste_rpc(a_auth, a_email, format(
      'select public.responder_proposta(%s, ''aceita'')', pg_temp.teste_proposta_aberta(v_r18)));
    r := r || array['locatário A', 'Reembolso total com a reclamação do locador aberta, depois aceitar a indenização (reclamação antes / resposta / reclamação)',
                    'aberta / ok / aguardando_pagamento',
                    v_txt || ' / ' || (select rc.status from public.reclamacao rc where rc.idreclamacao = v_r18)];

    -- Reclamação do locatário aberta com o pagamento já devolvido por inteiro
    -- (reembolso antes da reclamação): o acordo de estorno não pode ser aceito.
    v_sol := pg_temp.teste_aluguel(b_auth, b_id, a_id, 'aguardando_entrega');
    update public.solicitacao_aluguel
       set data_inicio_prevista = public.hoje_brasilia() - 1,
           data_fim_prevista = public.hoje_brasilia() + 2,
           entrega_registrada_em = now() - interval '1 hour'
     where idsolicitacao = v_sol;
    perform pg_temp.teste_transacao(v_sol, 'reembolsado', pg_temp.teste_pid(v_sol, 1));
    v_txt := pg_temp.teste_rpc(a_auth, a_email, format(
      'select public.abrir_reclamacao(%s, array[''nao_entregue''], ''Não recebi'', 3000, null)', v_sol));
    v_r17 := case when v_txt ~ '^[0-9]+$' then v_txt::bigint end;
    if v_r17 is null then
      v_res := 'abrir: ' || v_txt;
    else
      v_res := pg_temp.teste_rpc(b_auth, b_email, format(
                 'select public.responder_proposta(%s, ''aceita'')', pg_temp.teste_proposta_aberta(v_r17)));
      v_res := v_res || ' / ' || (select rc.status from public.reclamacao rc where rc.idreclamacao = v_r17);
    end if;
    r := r || array['locador B', 'Aceitar o estorno com o pagamento já devolvido por inteiro (resposta / reclamação)',
                    m_ja_devolvido || ' / aberta', v_res];

    -- --------------------------------- pagamento que não é o do aluguel
    v_sol := pg_temp.teste_aluguel(b_auth, b_id, a_id, 'aguardando_entrega');
    perform pg_temp.teste_transacao(v_sol, 'pago', pg_temp.teste_pid(v_sol, 1));
    v_j := pg_temp.teste_webhook(v_sol, pg_temp.teste_pid(v_sol, 2), 'approved', 7500, 0);
    r := r || array['servidor', 'Segundo pagamento aprovado (resultado / alerta)', 'duplicado / pagamento_duplicado',
                    case when (v_j ->> 'duplicado') = 'true' then 'duplicado' else coalesce(v_j::text, 'nulo') end
                    || ' / ' || coalesce((select string_agg(a.tipo, ', ') from public.mp_alertas a
                                          where a.mp_payment_id = pg_temp.teste_pid(v_sol, 2)), 'sem alerta')];
    v_j := pg_temp.teste_webhook(v_sol, pg_temp.teste_pid(v_sol, 2), 'refunded', 7500, 7500);
    r := r || array['servidor', 'Pagamento duplicado estornado (resultado / transação / aluguel / reembolsado)',
                    'outro_pagamento / pago / aguardando_entrega / 0',
                    coalesce(v_j ->> 'motivo', coalesce(v_j::text, 'nulo'))
                    || ' / ' || (select t.status_pagamento || ' / ' || s.status || ' / ' || t.valor_reembolsado_centavos
                                 from public.transacao_aluguel t
                                 join public.solicitacao_aluguel s on s.idsolicitacao = t.idsolicitacao
                                 where t.idsolicitacao = v_sol)];
    v_j := pg_temp.teste_webhook(v_sol, pg_temp.teste_pid(v_sol, 3), 'in_mediation', 7500, 0);
    r := r || array['servidor', 'Mediação em outro pagamento (resultado / transação / alerta)', 'outro_pagamento / pago / in_mediation',
                    coalesce(v_j ->> 'motivo', coalesce(v_j::text, 'nulo'))
                    || ' / ' || (select t.status_pagamento from public.transacao_aluguel t where t.idsolicitacao = v_sol)
                    || ' / ' || coalesce((select string_agg(a.tipo, ', ') from public.mp_alertas a
                                          where a.mp_payment_id = pg_temp.teste_pid(v_sol, 3)), 'sem alerta')];
    v_j := pg_temp.teste_webhook(v_sol, pg_temp.teste_pid(v_sol, 1), 'in_mediation', 7500, 0);
    v_j := pg_temp.teste_webhook(v_sol, pg_temp.teste_pid(v_sol, 4), 'approved', 7500, 0);
    r := r || array['servidor', 'Pagamento a mais com a transação em disputa (resultado / transação)', 'duplicado / em_disputa',
                    case when (v_j ->> 'duplicado') = 'true' then 'duplicado' else coalesce(v_j::text, 'nulo') end
                    || ' / ' || (select t.status_pagamento from public.transacao_aluguel t where t.idsolicitacao = v_sol)];
    v_txt := pg_temp.teste_para_executar(b_id, null, null);
    r := r || array['servidor', 'Estornos automáticos dos alertas (contrato v3; o estornado não entra)',
                    'pagamento_duplicado 7500 pendente (4º pagamento)',
                    case when v_txt <> 'ok' then v_txt
                         else coalesce((select string_agg(e.origem || ' ' || e.valor_centavos || ' ' || e.status
                                                          || case when e.mp_payment_id = pg_temp.teste_pid(v_sol, 4)
                                                                  then ' (4º pagamento)' else ' (outro)' end, ', ')
                                        from public.estorno_automatico e where e.idsolicitacao = v_sol), 'nenhum') end];

    -- Pagamento a mais com valor diferente do aluguel: só o alerta de
    -- duplicado (não é conferido com o valor do aluguel).
    v_sol := pg_temp.teste_aluguel(b_auth, b_id, a_id, 'aguardando_entrega');
    perform pg_temp.teste_transacao(v_sol, 'pago', pg_temp.teste_pid(v_sol, 1));
    v_j := pg_temp.teste_webhook(v_sol, pg_temp.teste_pid(v_sol, 2), 'approved', 9900, 0);
    r := r || array['servidor', 'Segundo pagamento aprovado com outro valor (resultado / alertas)', 'duplicado / pagamento_duplicado',
                    case when (v_j ->> 'duplicado') = 'true' then 'duplicado' else coalesce(v_j::text, 'nulo') end
                    || ' / ' || coalesce((select string_agg(a.tipo, ', ' order by a.id) from public.mp_alertas a
                                          where a.mp_payment_id = pg_temp.teste_pid(v_sol, 2)), 'sem alerta')];
    v_j := pg_temp.teste_webhook(v_sol, pg_temp.teste_pid(v_sol, 2), 'refunded', 9900, 9900);
    r := r || array['servidor', 'Esse pagamento estornado (resultado / alertas / transação)', 'outro_pagamento / pagamento_duplicado / pago',
                    coalesce(v_j ->> 'motivo', coalesce(v_j::text, 'nulo'))
                    || ' / ' || coalesce((select string_agg(a.tipo, ', ' order by a.id) from public.mp_alertas a
                                          where a.mp_payment_id = pg_temp.teste_pid(v_sol, 2)), 'sem alerta')
                    || ' / ' || (select t.status_pagamento from public.transacao_aluguel t where t.idsolicitacao = v_sol)];

    -- ------------------------------------------------------- contrato v2
    v_sol := pg_temp.teste_aluguel_v2(b_auth, b_id, a_id);
    perform pg_temp.teste_transacao(v_sol, 'pago', pg_temp.teste_pid(v_sol, 1));
    v_j := pg_temp.teste_webhook(v_sol, pg_temp.teste_pid(v_sol, 2), 'approved', 7500, 0);
    v_txt := pg_temp.teste_para_executar(b_id, null, null);
    r := r || array['servidor', 'Pagamento duplicado com contrato v2 (alerta / estorno automático)', 'pagamento_duplicado / nenhum',
                    coalesce((select string_agg(a.tipo, ', ') from public.mp_alertas a
                              where a.mp_payment_id = pg_temp.teste_pid(v_sol, 2)), 'sem alerta')
                    || ' / ' || case when v_txt <> 'ok' then v_txt
                                     else coalesce((select string_agg(e.origem, ', ') from public.estorno_automatico e
                                                    where e.idsolicitacao = v_sol), 'nenhum') end];
    r := r || array['servidor', 'Desistência que falhou com contrato v2', 'nulo',
                    coalesce(public.registrar_falha_estorno_server(v_sol, pg_temp.teste_pid(v_sol, 1), 'desistencia', 'x')::text, 'nulo')];

    -- ------------------- webhook preso em processando (o worker caiu no meio)
    -- Estorno automático vencido com o webhook do pagamento estornado em
    -- processando: segura por 2 h, depois não conta mais.
    v_sol := pg_temp.teste_aluguel(b_auth, b_id, a_id, 'aprovado');
    perform pg_temp.teste_transacao(v_sol, 'pago', pg_temp.teste_pid(v_sol, 1));
    v_e2 := public.registrar_falha_estorno_server(v_sol, pg_temp.teste_pid(v_sol, 1), 'desistencia', 'conta_mp_revogada');
    update public.estorno_automatico set prazo_em = now() - interval '2 hours' where id = v_e2;
    insert into public.mp_webhook_queue (mp_type, mp_data_id, live_mode, payload, status, proxima_tentativa_em)
    values ('payment', pg_temp.teste_pid(v_sol, 1), false, '{}'::jsonb, 'processando', now() - interval '1 hour');
    r := r || array['servidor', 'Estorno vencido com o webhook do pagamento em processando há 1 h (vencidos)',
                    'não listado', pg_temp.teste_vencidos('estorno_automatico', v_e2)];
    -- Viagem no tempo: o job ficou preso em processando.
    update public.mp_webhook_queue set proxima_tentativa_em = now() - interval '2 hours 1 minute'
     where mp_data_id = pg_temp.teste_pid(v_sol, 1) and status = 'processando';
    r := r || array['servidor', 'O mesmo webhook preso em processando há 2 h e 1 min (vencidos)',
                    'listado, valor 7500', pg_temp.teste_vencidos('estorno_automatico', v_e2)];

    -- Indenização vencida: só segura a notificação de pagamento ainda
    -- desconhecido da conta Mercado Pago do locador (a notificação não traz a
    -- referência ind-<id>). Conta de teste do locador, sem token: as
    -- notificações dela trazem o user_id da conta.
    insert into privado.contas_recebedor (idusuario, gateway, external_account_id, status)
    values (b_id, 'mercadopago', 'teste-reclamacao-' || b_id, 'ativa');
    v_r15 := pg_temp.teste_acordo_indenizacao(b_auth, b_id, b_email, a_auth, a_id, a_email, 4500);
    select rc.idsolicitacao into v_sol from public.reclamacao rc where rc.idreclamacao = v_r15;
    update public.reclamacao set prazo_pagamento_em = now() - interval '2 hours' where idreclamacao = v_r15;
    insert into public.mp_webhook_queue (mp_type, mp_data_id, live_mode, payload, status, proxima_tentativa_em)
    values ('payment', pg_temp.teste_pid(v_sol, 21), false,
            jsonb_build_object('user_id', 'teste-reclamacao-' || b_id), 'processando', now() - interval '10 minutes');
    r := r || array['servidor', 'Indenização vencida com notificação da conta do locador em processando há 10 min (vencidos)',
                    'não listado', pg_temp.teste_vencidos('reclamacao', v_r15)];
    -- Viagem no tempo: o job ficou preso em processando.
    update public.mp_webhook_queue set proxima_tentativa_em = now() - interval '3 hours'
     where mp_data_id = pg_temp.teste_pid(v_sol, 21);
    r := r || array['servidor', 'A mesma notificação presa em processando há 3 h (vencidos)',
                    'listado, valor 4500', pg_temp.teste_vencidos('reclamacao', v_r15)];
    -- Notificação pendente do pagamento de outro aluguel do mesmo locador.
    v_sol2 := pg_temp.teste_aluguel(b_auth, b_id, a_id, 'aguardando_entrega');
    perform pg_temp.teste_transacao(v_sol2, 'pago', pg_temp.teste_pid(v_sol2, 1));
    insert into public.mp_webhook_queue (mp_type, mp_data_id, live_mode, payload, status)
    values ('payment', pg_temp.teste_pid(v_sol2, 1), false,
            jsonb_build_object('user_id', 'teste-reclamacao-' || b_id), 'pendente');
    r := r || array['servidor', 'Notificação pendente do pagamento de outro aluguel do mesmo locador (vencidos)',
                    'listado, valor 4500', pg_temp.teste_vencidos('reclamacao', v_r15)];
    -- Notificação pendente de um pagamento ainda desconhecido: segura.
    insert into public.mp_webhook_queue (mp_type, mp_data_id, live_mode, payload, status)
    values ('payment', pg_temp.teste_pid(v_sol, 22), false,
            jsonb_build_object('user_id', 'teste-reclamacao-' || b_id), 'pendente');
    perform public.marcar_descumprido_server('reclamacao', v_r15);
    r := r || array['servidor', 'Notificação pendente de pagamento ainda desconhecido da conta do locador (vencidos / depois de marcar descumprido)',
                    'não listado / aguardando_pagamento',
                    pg_temp.teste_vencidos('reclamacao', v_r15)
                    || ' / ' || (select rc.status from public.reclamacao rc where rc.idreclamacao = v_r15)];
    update public.mp_webhook_queue set status = 'processado'
     where mp_data_id = pg_temp.teste_pid(v_sol, 22) and status = 'pendente';
    perform public.marcar_descumprido_server('reclamacao', v_r15);
    r := r || array['servidor', 'Marcar descumprido com só a notificação presa e a de outro aluguel na fila (reclamação)',
                    'acordo_descumprido', (select rc.status from public.reclamacao rc where rc.idreclamacao = v_r15)];

    -- ------------------------------------- estorno com resultado indefinido
    -- Não conta tentativa; 24 h seguidas indefinido geram um alerta
    -- estorno_indefinido (um só por período); resultado definido limpa.
    v_sol := pg_temp.teste_aluguel(b_auth, b_id, a_id, 'aprovado');
    perform pg_temp.teste_transacao(v_sol, 'pago', pg_temp.teste_pid(v_sol, 1));
    v_e := public.registrar_falha_estorno_server(v_sol, pg_temp.teste_pid(v_sol, 1), 'desistencia', 'conta_mp_revogada');
    perform pg_temp.teste_rpc(b_auth, b_email, format('select public.tentar_estorno_de_novo(''estorno_automatico'', %s)', v_e));
    select e.tentativas::text into v_txt from public.estorno_automatico e where e.id = v_e;
    v_res := public.registrar_estorno_indefinido_server('estorno_automatico', v_e, 'consulta_http_503')::text;
    r := r || array['servidor', 'Estorno indefinido pela primeira vez (alerta / status / tentativas / desde)',
                    'false / pendente / ' || v_txt || ' / gravado',
                    v_res
                    || ' / ' || (select e.status || ' / ' || e.tentativas || ' / '
                                        || case when e.indefinido_desde is null then 'nulo' else 'gravado' end
                                 from public.estorno_automatico e where e.id = v_e)];
    select e.indefinido_desde into v_ts from public.estorno_automatico e where e.id = v_e;
    perform public.registrar_estorno_indefinido_server('estorno_automatico', v_e, 'consulta_http_503');
    r := r || array['servidor', 'Estorno indefinido de novo (desde não muda / alertas)', 'igual / 0',
                    (select case when e.indefinido_desde = v_ts then 'igual' else 'mudou' end
                     from public.estorno_automatico e where e.id = v_e)
                    || ' / ' || (select count(*) from public.mp_alertas a
                                 where a.idsolicitacao = v_sol and a.tipo = 'estorno_indefinido')::text];
    -- Viagem no tempo: indefinido há 24 h e 1 min.
    update public.estorno_automatico set indefinido_desde = now() - interval '24 hours 1 minute' where id = v_e;
    v_res := public.registrar_estorno_indefinido_server('estorno_automatico', v_e, 'estorno_em_processamento')::text;
    r := r || array['servidor', 'Estorno indefinido há 24 h (alerta gravado / severidade / motivo)', 'true / warning / estorno_em_processamento',
                    v_res
                    || ' / ' || (select a.severidade || ' / ' || (a.detalhes ->> 'motivo') from public.mp_alertas a
                                 where a.idsolicitacao = v_sol and a.tipo = 'estorno_indefinido')];
    v_res := public.registrar_estorno_indefinido_server('estorno_automatico', v_e, 'consulta_http_0')::text;
    r := r || array['servidor', 'Estorno ainda indefinido depois do alerta (alerta gravado / alertas)', 'false / 1',
                    v_res
                    || ' / ' || (select count(*) from public.mp_alertas a
                                 where a.idsolicitacao = v_sol and a.tipo = 'estorno_indefinido')::text];
    perform public.registrar_resultado_estorno_server('estorno_automatico', v_e, false, false, 'erro');
    r := r || array['servidor', 'Resultado definido depois do indefinido (desde / alerta aberto)', 'nulo / 0',
                    (select case when e.indefinido_desde is null then 'nulo' else 'gravado' end
                     from public.estorno_automatico e where e.id = v_e)
                    || ' / ' || (select count(*) from public.mp_alertas a
                                 where a.idsolicitacao = v_sol and a.tipo = 'estorno_indefinido' and not a.resolvido)::text];
    v_res := public.registrar_estorno_indefinido_server('estorno_automatico', v_e, 'consulta_http_503')::text;
    r := r || array['servidor', 'Estorno que não está pendente (alerta gravado / desde)', 'false / nulo',
                    v_res
                    || ' / ' || (select case when e.indefinido_desde is null then 'nulo' else 'gravado' end
                                 from public.estorno_automatico e where e.id = v_e)];

    -- Estorno do acordo: reclamação do locatário aguardando o estorno.
    v_r19 := pg_temp.teste_acordo_estorno(b_auth, b_id, b_email, a_auth, a_id, a_email, 1500);
    select rc.idsolicitacao into v_sol from public.reclamacao rc where rc.idreclamacao = v_r19;
    perform public.registrar_estorno_indefinido_server('reclamacao', v_r19, 'consulta_http_429');
    update public.reclamacao set estorno_indefinido_desde = now() - interval '25 hours' where idreclamacao = v_r19;
    v_res := public.registrar_estorno_indefinido_server('reclamacao', v_r19, 'consulta_http_429')::text;
    r := r || array['servidor', 'Estorno do acordo indefinido há 25 h (alerta gravado / tentativas / dados do alerta)',
                    'true / 0 / reclamacao, ' || v_r19 || ', 1500, ' || pg_temp.teste_pid(v_sol, 1),
                    v_res
                    || ' / ' || (select rc.estorno_tentativas::text from public.reclamacao rc where rc.idreclamacao = v_r19)
                    || ' / ' || (select (a.detalhes ->> 'tipo') || ', ' || (a.detalhes ->> 'id') || ', '
                                        || (a.detalhes ->> 'valor_centavos') || ', ' || coalesce(a.mp_payment_id, 'nulo')
                                 from public.mp_alertas a
                                 where a.idsolicitacao = v_sol and a.tipo = 'estorno_indefinido')];
    perform public.registrar_resultado_estorno_server('reclamacao', v_r19, true, false, null);
    r := r || array['servidor', 'Estorno do acordo feito depois do indefinido (reclamação / desde / alerta aberto)',
                    'acordo_cumprido / nulo / 0',
                    (select rc.status || ' / ' || case when rc.estorno_indefinido_desde is null then 'nulo' else 'gravado' end
                     from public.reclamacao rc where rc.idreclamacao = v_r19)
                    || ' / ' || (select count(*) from public.mp_alertas a
                                 where a.idsolicitacao = v_sol and a.tipo = 'estorno_indefinido' and not a.resolvido)::text];
    r := r || array['servidor', 'Tipo desconhecido no estorno indefinido', m_tipo,
                    pg_temp.teste_servidor('select public.registrar_estorno_indefinido_server(''outro'', 1, null)')];
    r := r || array['locador B', 'Registrar estorno indefinido (função do servidor)',
                    'permission denied for function registrar_estorno_indefinido_server',
      pg_temp.teste_rpc(b_auth, b_email, format(
        'select public.registrar_estorno_indefinido_server(''reclamacao'', %s, null)', v_r19))];

    -- ------------------------------------------------------ permissões
    r := r || array['locador B', 'Tipo desconhecido', m_tipo,
      pg_temp.teste_rpc(b_auth, b_email, 'select public.tentar_estorno_de_novo(''outro'', 1)')];
    r := r || array['locatário A', 'Marcar descumprido (função do servidor)',
                    'permission denied for function marcar_descumprido_server',
      pg_temp.teste_rpc(a_auth, a_email, format('select public.marcar_descumprido_server(''reclamacao'', %s)', v_r10))];
    r := r || array['terceira C', 'Ler os estornos automáticos de aluguel alheio', '0',
      pg_temp.teste_rpc(c_auth, c_email, format(
        'select count(*)::text from public.estorno_automatico e where e.id = %s', v_e))];

    r := r || array['script', 'Seção 3 executada até o fim', 'ok', 'ok'];
    raise exception using errcode = 'P0001', message = 'fim';
  exception
    when sqlstate 'P0001' then
      if sqlerrm <> 'fim' then
        r := r || array['script', 'Seção 3 executada até o fim', 'ok', 'erro: ' || sqlerrm];
      end if;
    when others then
      r := r || array['script', 'Seção 3 executada até o fim', 'ok', 'erro: ' || sqlstate || ': ' || sqlerrm];
  end;

  reset role;
  perform set_config('request.jwt.claims', '', false);
  perform set_config('request.jwt.claim.sub', '', false);

  for i in 1 .. coalesce(array_length(r, 1), 0) / 4 loop
    insert into resultado_reclamacao values (
      300 + i, '3. Dinheiro do acordo',
      r[(i - 1) * 4 + 1], r[(i - 1) * 4 + 2], r[(i - 1) * 4 + 3], r[(i - 1) * 4 + 4],
      case when r[(i - 1) * 4 + 3] = r[(i - 1) * 4 + 4] then 'OK' else 'FALHOU' end
    );
  end loop;
exception when others then
  reset role;
  raise;
end $$;

-- ============================================================================
-- 4. Prazos automáticos, lembretes e guarda
-- ============================================================================
-- Os jobs são chamados pelas funções internas com a lista dos pedidos (e
-- contas) do próprio teste, para não mexer em linhas reais; public.job_* só
-- passa nulo (todos) para elas.
do $$
declare
  a_id bigint; a_auth uuid; a_email text; a_cpf text;   -- locatário
  b_id bigint; b_auth uuid; b_email text; b_cpf text;   -- locador
  x_id bigint; x_auth uuid; x_email text; x_cpf text;   -- conta anonimizada sem dívida
  y_id bigint; y_auth uuid; y_email text; y_cpf text;   -- conta anonimizada com acordo descumprido
  z_id bigint; z_auth uuid; z_email text; z_cpf text;   -- conta anonimizada com estorno de recebimento negado
  w_id bigint; w_auth uuid; w_email text; w_cpf text;   -- conta anonimizada com recebimento negado há mais de 5 anos
  v_s1 integer; v_s2 integer; v_s3 integer; v_s4 integer;
  v_sol integer; v_sol2 integer; v_sol3 integer;
  v_l1 integer; v_l2 integer; v_l3 integer; v_l5 integer; v_l6 integer;
  v_n1 integer; v_n2 integer;
  v_p1 integer; v_p2 integer; v_p3 integer;
  v_g1 integer; v_g2 integer; v_g3 integer; v_g4 integer; v_g5 integer; v_e5 bigint;
  v_q1 integer; v_q2 integer; v_rq1 bigint; v_rq2 bigint;
  v_r  bigint; v_r2 bigint; v_r3 bigint; v_r4 bigint; v_r5 bigint; v_r6 bigint;
  v_r7 bigint; v_r8 bigint; v_r9 bigint; v_rg1 bigint; v_rg2 bigint; v_rg3 bigint; v_ry bigint;
  v_p  bigint;
  v_e  bigint;
  v_ev uuid;
  v_lista integer[];
  v_n  integer;
  v_j  jsonb;
  v_txt text;
  r text[] := '{}';
begin
  begin
    -- -------------------------------------------------------------- preparação
    reset role;
    perform pg_temp.teste_jwt(null, null);

    select * into a_id, a_auth, a_email, a_cpf from pg_temp.teste_criar_usuario('Ana Teste Prazos', true);
    select * into b_id, b_auth, b_email, b_cpf from pg_temp.teste_criar_usuario('Bruno Teste Prazos', true);
    select * into x_id, x_auth, x_email, x_cpf from pg_temp.teste_criar_usuario('Carla Teste Prazos', true);
    select * into y_id, y_auth, y_email, y_cpf from pg_temp.teste_criar_usuario('Davi Teste Prazos', true);
    select * into z_id, z_auth, z_email, z_cpf from pg_temp.teste_criar_usuario('Elisa Teste Prazos', true);
    select * into w_id, w_auth, w_email, w_cpf from pg_temp.teste_criar_usuario('Fábio Teste Prazos', true);

    -- ------------------------------------ confirmação automática do recebimento
    -- s1: início há 3 dias, entrega registrada depois; s2: entrega registrada
    -- há 3 dias e início hoje; s3: contrato v2; s4: pagamento em disputa.
    v_s1 := pg_temp.teste_aluguel(b_auth, b_id, a_id, 'aguardando_entrega');
    v_s2 := pg_temp.teste_aluguel(b_auth, b_id, a_id, 'aguardando_entrega');
    v_s3 := pg_temp.teste_aluguel_v2(b_auth, b_id, a_id);
    v_s4 := pg_temp.teste_aluguel(b_auth, b_id, a_id, 'aguardando_entrega');
    perform pg_temp.teste_transacao(v_s4, 'em_disputa', pg_temp.teste_pid(v_s4, 1));
    v_lista := array[v_s1, v_s2, v_s3, v_s4];

    -- Viagem no tempo: datas e registro da entrega.
    update public.solicitacao_aluguel
       set data_inicio_prevista = public.hoje_brasilia() - 3,
           data_fim_prevista = public.hoje_brasilia() + 2,
           entrega_registrada_em = now() - interval '47 hours'
     where idsolicitacao in (v_s1, v_s3, v_s4);
    update public.solicitacao_aluguel
       set data_inicio_prevista = public.hoje_brasilia(),
           data_fim_prevista = public.hoje_brasilia() + 2,
           entrega_registrada_em = now() - interval '72 hours'
     where idsolicitacao = v_s2;

    v_n := privado.confirmar_recebimentos_vencidos(v_lista);
    r := r || array['servidor (job)', 'Recebimento sem ação há 47 h (confirmados / aluguel)', '0 / aguardando_entrega',
                    v_n || ' / ' || (select s.status from public.solicitacao_aluguel s where s.idsolicitacao = v_s1)];

    update public.solicitacao_aluguel
       set entrega_registrada_em = now() - interval '48 hours 1 minute'
     where idsolicitacao in (v_s1, v_s3, v_s4);
    v_n := privado.confirmar_recebimentos_vencidos(v_lista);
    r := r || array['servidor (job)', 'Recebimento sem ação há 48 h e 1 min (confirmados / aluguel / recebido_em)',
                    '1 / em_andamento / gravado',
                    v_n || ' / ' || (select s.status || ' / '
                                            || case when s.recebido_em is null then 'nulo' else 'gravado' end
                                     from public.solicitacao_aluguel s where s.idsolicitacao = v_s1)];
    r := r || array['servidor (job)', 'Avisos (automático ao locatário / ao locador / genérico)', '1 / 1 / 0',
                    pg_temp.teste_avisos(a_id, v_s1, 'recebimento_confirmado_automatico')
                    || ' / ' || pg_temp.teste_avisos(b_id, v_s1, 'recebimento_confirmado_automatico')
                    || ' / ' || (select count(*) from public.notificacoes_app n
                                 where n.idsolicitacao = v_s1 and n.tipo = 'entrega_confirmada')::text];
    r := r || array['servidor (job)', 'Início depois da entrega / contrato v2 / pagamento em disputa',
                    'aguardando_entrega / aguardando_entrega / aguardando_entrega',
                    (select string_agg(s.status, ' / ' order by array_position(array[v_s2, v_s3, v_s4], s.idsolicitacao))
                     from public.solicitacao_aluguel s where s.idsolicitacao in (v_s2, v_s3, v_s4))];
    r := r || array['servidor (job)', 'Confirmar recebimentos de novo', '0',
                    privado.confirmar_recebimentos_vencidos(v_lista)::text];

    -- Estorno da desistência em aberto: o recebimento não é confirmado nem
    -- lembrado.
    v_sol := pg_temp.teste_aluguel(b_auth, b_id, a_id, 'aguardando_entrega');
    perform pg_temp.teste_transacao(v_sol, 'pago', pg_temp.teste_pid(v_sol, 1));
    v_e := public.registrar_falha_estorno_server(v_sol, pg_temp.teste_pid(v_sol, 1), 'desistencia', 'conta_mp_revogada');
    update public.solicitacao_aluguel
       set data_inicio_prevista = public.hoje_brasilia() - 3,
           data_fim_prevista = public.hoje_brasilia() + 2,
           entrega_registrada_em = now() - interval '30 hours'
     where idsolicitacao = v_sol;
    v_n := privado.lembrar_prazos(array[v_sol]);
    r := r || array['servidor (job)', 'Lembrete do recebimento com o estorno da desistência em aberto (avisos ao locatário)', '0',
                    pg_temp.teste_avisos(a_id, v_sol, 'confirmacao_automatica_24h')];
    update public.solicitacao_aluguel set entrega_registrada_em = now() - interval '72 hours' where idsolicitacao = v_sol;
    v_n := privado.confirmar_recebimentos_vencidos(array[v_sol]);
    r := r || array['servidor (job)', 'Recebimento vencido com o estorno da desistência em aberto (confirmados / aluguel)',
                    '0 / aguardando_entrega',
                    v_n || ' / ' || (select s.status from public.solicitacao_aluguel s where s.idsolicitacao = v_sol)];

    -- --------------------------------- conclusão automática depois da devolução
    v_sol := pg_temp.teste_aluguel(b_auth, b_id, a_id, 'aguardando_devolucao');
    update public.solicitacao_aluguel
       set devolucao_informada_em = now() - interval '47 hours'
     where idsolicitacao = v_sol;
    v_n := privado.concluir_devolucoes_vencidas(array[v_sol]);
    r := r || array['servidor (job)', 'Devolução informada há 47 h (concluídos / aluguel)', '0 / aguardando_devolucao',
                    v_n || ' / ' || (select s.status from public.solicitacao_aluguel s where s.idsolicitacao = v_sol)];
    update public.solicitacao_aluguel
       set devolucao_informada_em = now() - interval '48 hours 1 minute'
     where idsolicitacao = v_sol;
    v_n := privado.concluir_devolucoes_vencidas(array[v_sol]);
    r := r || array['servidor (job)', 'Devolução informada há 48 h e 1 min (concluídos / aluguel / encerrado_em)',
                    '1 / concluido / gravado',
                    v_n || ' / ' || (select s.status || ' / '
                                            || case when s.encerrado_em is null then 'nulo' else 'gravado' end
                                     from public.solicitacao_aluguel s where s.idsolicitacao = v_sol)];
    r := r || array['servidor (job)', 'Avisos (automático ao locatário / ao locador / genérico)', '1 / 1 / 0',
                    pg_temp.teste_avisos(a_id, v_sol, 'aluguel_concluido_automatico')
                    || ' / ' || pg_temp.teste_avisos(b_id, v_sol, 'aluguel_concluido_automatico')
                    || ' / ' || (select count(*) from public.notificacoes_app n
                                 where n.idsolicitacao = v_sol and n.tipo = 'aluguel_concluido')::text];

    -- ------------------------------ devolução registrada na reclamação (48 h)
    v_r := pg_temp.teste_acordo_indenizacao(b_auth, b_id, b_email, a_auth, a_id, a_email, 3000, false);
    select rc.idsolicitacao into v_sol from public.reclamacao rc where rc.idreclamacao = v_r;
    v_ev := pg_temp.teste_prova(a_id, v_sol, 'devolucao_reclamacao', 'foto');
    r := r || array['locatário A', 'Registrar a devolução na reclamação', 'ok',
      pg_temp.teste_rpc(a_auth, a_email, format(
        'select public.registrar_devolucao_reclamacao(%s, array[%L]::uuid[])', v_r, v_ev))];

    -- Viagem no tempo: devolução registrada há 25 h (lembrete) e há 47 h.
    update public.reclamacao set item_devolvido_em = now() - interval '25 hours' where idreclamacao = v_r;
    v_n := privado.lembrar_prazos(array[v_sol]);
    r := r || array['servidor (job)', 'Lembrete de contestar a devolução (enviados / ao locador)', '1 / 1',
                    v_n || ' / ' || pg_temp.teste_avisos(b_id, v_sol, 'prazo_reclamacao_24h')];

    update public.reclamacao set item_devolvido_em = now() - interval '47 hours' where idreclamacao = v_r;
    v_n := privado.validar_devolucoes_reclamacao(array[v_sol]);
    r := r || array['servidor (job)', 'Devolução registrada há 47 h (validadas / reclamação)', '0 / não validada',
                    v_n || ' / ' || (select case when rc.devolucao_validada_em is null then 'não validada' else 'validada' end
                                     from public.reclamacao rc where rc.idreclamacao = v_r)];
    update public.reclamacao set item_devolvido_em = now() - interval '48 hours 1 minute' where idreclamacao = v_r;
    v_n := privado.validar_devolucoes_reclamacao(array[v_sol]);
    r := r || array['servidor (job)', 'Devolução registrada há 48 h e 1 min (validadas / reclamação / status)',
                    '1 / validada / aberta',
                    v_n || ' / ' || (select case when rc.devolucao_validada_em is null then 'não validada' else 'validada' end
                                            || ' / ' || rc.status
                                     from public.reclamacao rc where rc.idreclamacao = v_r)];

    -- Reclamação pausada por disputa no Mercado Pago.
    v_r2 := pg_temp.teste_acordo_indenizacao(b_auth, b_id, b_email, a_auth, a_id, a_email, 3000, false);
    select rc.idsolicitacao into v_sol2 from public.reclamacao rc where rc.idreclamacao = v_r2;
    v_j := pg_temp.teste_webhook(v_sol2, pg_temp.teste_pid(v_sol2, 1), 'in_mediation', 7500, 0);
    v_ev := pg_temp.teste_prova(a_id, v_sol2, 'devolucao_reclamacao', 'foto');
    r := r || array['locatário A', 'Registrar a devolução na reclamação pausada', 'ok',
      pg_temp.teste_rpc(a_auth, a_email, format(
        'select public.registrar_devolucao_reclamacao(%s, array[%L]::uuid[])', v_r2, v_ev))];
    update public.reclamacao set item_devolvido_em = now() - interval '49 hours' where idreclamacao = v_r2;
    v_n := privado.validar_devolucoes_reclamacao(array[v_sol2]);
    r := r || array['servidor (job)', 'Reclamação pausada com devolução de 49 h (validadas / reclamação)',
                    '0 / pausada_mp / não validada',
                    v_n || ' / ' || (select rc.status || ' / '
                                            || case when rc.devolucao_validada_em is null then 'não validada' else 'validada' end
                                     from public.reclamacao rc where rc.idreclamacao = v_r2)];

    -- ------------------------------------------------- propostas vencidas
    v_r3 := pg_temp.teste_acordo_estorno(b_auth, b_id, b_email, a_auth, a_id, a_email, 2000, false);
    select rc.idsolicitacao into v_sol3 from public.reclamacao rc where rc.idreclamacao = v_r3;
    v_p := pg_temp.teste_proposta_aberta(v_r3);
    v_n := privado.expirar_propostas(array[v_sol3]);
    r := r || array['servidor (job)', 'Proposta dentro do prazo (expiradas / reclamação)', '0 / aberta',
                    v_n || ' / ' || (select rc.status from public.reclamacao rc where rc.idreclamacao = v_r3)];
    -- Viagem no tempo: o prazo da proposta passou.
    update public.reclamacao_proposta set prazo_em = now() - interval '1 minute' where idproposta = v_p;
    v_n := privado.expirar_propostas(array[v_sol3]);
    r := r || array['servidor (job)', 'Proposta vencida (expiradas / proposta / reclamação / aluguel)',
                    '1 / expirada / sem_acordo / concluido',
                    v_n || ' / ' || (select p.resposta from public.reclamacao_proposta p where p.idproposta = v_p)
                    || ' / ' || (select rc.status || ' / ' || s.status
                                 from public.reclamacao rc
                                 join public.solicitacao_aluguel s on s.idsolicitacao = rc.idsolicitacao
                                 where rc.idreclamacao = v_r3)];
    r := r || array['servidor (job)', 'Aviso de reclamação sem acordo (locatário / locador)', '1 / 1',
                    pg_temp.teste_avisos(a_id, v_sol3, 'reclamacao_sem_acordo')
                    || ' / ' || pg_temp.teste_avisos(b_id, v_sol3, 'reclamacao_sem_acordo')];

    v_p := pg_temp.teste_proposta_aberta(v_r2);
    update public.reclamacao_proposta set prazo_em = now() - interval '1 minute' where idproposta = v_p;
    v_n := privado.expirar_propostas(array[v_sol2]);
    r := r || array['servidor (job)', 'Reclamação pausada com proposta vencida (expiradas / reclamação / proposta)',
                    '0 / pausada_mp / sem resposta',
                    v_n || ' / ' || (select rc.status from public.reclamacao rc where rc.idreclamacao = v_r2)
                    || ' / ' || (select coalesce(p.resposta, 'sem resposta') from public.reclamacao_proposta p
                                 where p.idproposta = v_p)];

    -- ---------------------------------------------------------- lembretes
    -- l1: confirmação automática do recebimento em 23 h; l2: conclusão
    -- automática em 23 h; l3: proposta em 30 h; l5: indenização em 23 h; l6:
    -- indenização vencida com pagamento por fora informado e sem resposta.
    v_l1 := pg_temp.teste_aluguel(b_auth, b_id, a_id, 'aguardando_entrega');
    update public.solicitacao_aluguel
       set data_inicio_prevista = public.hoje_brasilia() - 3,
           data_fim_prevista = public.hoje_brasilia() + 2,
           entrega_registrada_em = now() - interval '25 hours'
     where idsolicitacao = v_l1;
    v_l2 := pg_temp.teste_aluguel(b_auth, b_id, a_id, 'aguardando_devolucao');
    update public.solicitacao_aluguel
       set devolucao_informada_em = now() - interval '25 hours'
     where idsolicitacao = v_l2;
    v_r4 := pg_temp.teste_acordo_estorno(b_auth, b_id, b_email, a_auth, a_id, a_email, 1500, false);
    select rc.idsolicitacao into v_l3 from public.reclamacao rc where rc.idreclamacao = v_r4;
    v_p := pg_temp.teste_proposta_aberta(v_r4);
    update public.reclamacao_proposta set prazo_em = now() + interval '30 hours' where idproposta = v_p;
    v_r5 := pg_temp.teste_acordo_indenizacao(b_auth, b_id, b_email, a_auth, a_id, a_email, 4000);
    select rc.idsolicitacao into v_l5 from public.reclamacao rc where rc.idreclamacao = v_r5;
    update public.reclamacao set prazo_pagamento_em = now() + interval '23 hours' where idreclamacao = v_r5;
    v_r6 := pg_temp.teste_acordo_indenizacao(b_auth, b_id, b_email, a_auth, a_id, a_email, 3500);
    select rc.idsolicitacao into v_l6 from public.reclamacao rc where rc.idreclamacao = v_r6;
    perform public.liberar_por_fora_server(v_r6);
    r := r || array['locatário A', 'Informar pagamento por fora da indenização', 'ok',
      pg_temp.teste_rpc(a_auth, a_email, format('select public.oferecer_pagamento_por_fora(''reclamacao'', %s)', v_r6))];
    update public.reclamacao set prazo_pagamento_em = now() - interval '1 minute' where idreclamacao = v_r6;
    v_lista := array[v_l1, v_l2, v_l3, v_l5, v_l6];

    v_n := privado.lembrar_prazos(v_lista);
    r := r || array['servidor (job)', 'Lembretes enviados', '4', v_n::text];
    r := r || array['servidor (job)',
                    'Confirmação automática em 23 h (locatário) / conclusão automática em 23 h (locador)', '1 / 1',
                    pg_temp.teste_avisos(a_id, v_l1, 'confirmacao_automatica_24h')
                    || ' / ' || pg_temp.teste_avisos(b_id, v_l2, 'confirmacao_automatica_24h')];
    r := r || array['servidor (job)', 'Proposta em 30 h (locador) / indenização em 23 h (locatário)', '0 / 1',
                    pg_temp.teste_avisos(b_id, v_l3, 'prazo_reclamacao_24h')
                    || ' / ' || pg_temp.teste_avisos(a_id, v_l5, 'prazo_reclamacao_24h')];
    r := r || array['servidor (job)', 'Por fora sem resposta e prazo vencido (aviso a quem recebe / a quem pagou)', '1 / 0',
                    pg_temp.teste_avisos(b_id, v_l6, 'prazo_reclamacao_vencido')
                    || ' / ' || pg_temp.teste_avisos(a_id, v_l6, 'prazo_reclamacao_vencido')];
    r := r || array['servidor (job)', 'Lembrar prazos de novo', '0', privado.lembrar_prazos(v_lista)::text];

    update public.reclamacao_proposta set prazo_em = now() + interval '23 hours' where idproposta = v_p;
    v_n := privado.lembrar_prazos(v_lista);
    r := r || array['servidor (job)', 'Proposta em 23 h (enviados / de novo / avisos ao locador)', '1 / 0 / 1',
                    v_n || ' / ' || privado.lembrar_prazos(v_lista)
                    || ' / ' || pg_temp.teste_avisos(b_id, v_l3, 'prazo_reclamacao_24h')];
    -- Prazo renovado (outra hora): aviso novo.
    update public.reclamacao_proposta set prazo_em = now() + interval '22 hours' where idproposta = v_p;
    v_n := privado.lembrar_prazos(v_lista);
    r := r || array['servidor (job)', 'Prazo da proposta renovado (enviados / avisos ao locador)', '1 / 2',
                    v_n || ' / ' || pg_temp.teste_avisos(b_id, v_l3, 'prazo_reclamacao_24h')];

    -- ------------------------------------- nenhum job marca descumprimento
    v_r7 := pg_temp.teste_acordo_indenizacao(b_auth, b_id, b_email, a_auth, a_id, a_email, 2500);
    select rc.idsolicitacao into v_n1 from public.reclamacao rc where rc.idreclamacao = v_r7;
    update public.reclamacao set prazo_pagamento_em = now() - interval '1 hour' where idreclamacao = v_r7;
    v_n2 := pg_temp.teste_aluguel(b_auth, b_id, a_id, 'aprovado');
    perform pg_temp.teste_transacao(v_n2, 'pago', pg_temp.teste_pid(v_n2, 1));
    v_e := public.registrar_falha_estorno_server(v_n2, pg_temp.teste_pid(v_n2, 1), 'desistencia', 'conta_mp_revogada');
    update public.estorno_automatico set prazo_em = now() - interval '1 hour' where id = v_e;
    v_lista := array[v_n1, v_n2];
    perform privado.confirmar_recebimentos_vencidos(v_lista);
    perform privado.concluir_devolucoes_vencidas(v_lista);
    perform privado.validar_devolucoes_reclamacao(v_lista);
    perform privado.expirar_propostas(v_lista);
    perform privado.lembrar_prazos(v_lista);
    r := r || array['servidor (job)',
                    'Prazos de pagamento vencidos depois de todos os jobs (indenização / estorno automático / contas)',
                    'aguardando_pagamento / falhou / livre / livre',
                    (select rc.status from public.reclamacao rc where rc.idreclamacao = v_r7)
                    || ' / ' || coalesce((select e.status from public.estorno_automatico e where e.id = v_e), 'nenhum')
                    || ' / ' || pg_temp.teste_restricao(a_id)
                    || ' / ' || pg_temp.teste_restricao(b_id)];
    r := r || array['servidor', 'Jobs e funções internas deles que gravam descumprimento', '0',
                    (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                     where ((n.nspname = 'public'
                             and p.proname in ('job_confirmar_recebimentos_vencidos', 'job_concluir_devolucoes_vencidas',
                                               'job_validar_devolucoes_reclamacao', 'job_expirar_propostas',
                                               'job_lembrar_prazos', 'job_apagar_registros_vencidos'))
                            or (n.nspname = 'privado'
                                and p.proname in ('confirmar_recebimentos_vencidos', 'concluir_devolucoes_vencidas',
                                                  'validar_devolucoes_reclamacao', 'expirar_propostas',
                                                  'lembrar_prazos')))
                       -- Gravação de descumprimento: set status, descumprido_em = now(),
                       -- reclamacao_encerrar(..., 'acordo_descumprido') ou marcar_descumprido.
                       -- Leituras do status (lembrar_prazos avisa as partes) não contam.
                       and p.prosrc ~* '(set\s+(\w+\.)?status\s*=\s*''(acordo_)?descumprido''|descumprido_em\s*=\s*now|reclamacao_encerrar\s*\([^)]*descumprid|marcar_descumprido)')::text];

    -- ------------------------------------------------ guarda dos arquivos
    -- p1: sem reclamação; p2: sem acordo; p3: acordo cumprido.
    v_p1 := pg_temp.teste_aluguel(b_auth, b_id, a_id, 'aguardando_entrega');
    v_ev := pg_temp.teste_prova(b_id, v_p1, 'livre', 'foto');
    update public.solicitacao_aluguel set status = 'em_andamento' where idsolicitacao = v_p1;
    update public.solicitacao_aluguel set status = 'aguardando_devolucao' where idsolicitacao = v_p1;
    update public.solicitacao_aluguel set status = 'concluido' where idsolicitacao = v_p1;
    v_r8 := pg_temp.teste_reclamacao_sem_acordo(b_auth, b_id, b_email, a_auth, a_id, a_email);
    select rc.idsolicitacao into v_p2 from public.reclamacao rc where rc.idreclamacao = v_r8;
    v_r9 := pg_temp.teste_acordo_estorno(b_auth, b_id, b_email, a_auth, a_id, a_email, 1000);
    select rc.idsolicitacao into v_p3 from public.reclamacao rc where rc.idreclamacao = v_r9;
    perform pg_temp.teste_prova(a_id, v_p3, 'reclamacao', 'foto');
    perform public.registrar_resultado_estorno_server('reclamacao', v_r9, true, false, null);

    -- Viagem no tempo: fim do aluguel e da reclamação.
    update public.solicitacao_aluguel set encerrado_em = now() - interval '89 days' where idsolicitacao = v_p1;
    update public.solicitacao_aluguel set encerrado_em = now() - interval '91 days' where idsolicitacao in (v_p2, v_p3);
    update public.reclamacao set encerrada_em = now() - interval '91 days' where idreclamacao in (v_r8, v_r9);
    -- A regra de public.evidencias_para_apagar, só com os pedidos do teste (a
    -- fila real pode ter mais de 1000 provas antes das do teste).
    v_txt := (select string_agg(case when exists (select 1 from privado.evidencias_para_apagar(1000, array[v_p1, v_p2, v_p3]) x
                                                  join public.evidencia e on e.id = x.id
                                                  where e.idsolicitacao = t.sol)
                                     then 'sim' else 'não' end, ' / ' order by t.o)
              from (values (1, v_p1), (2, v_p2), (3, v_p3)) as t(o, sol));
    update public.solicitacao_aluguel set encerrado_em = now() - interval '91 days' where idsolicitacao = v_p1;
    update public.solicitacao_aluguel set encerrado_em = now() - interval '366 days' where idsolicitacao = v_p2;
    update public.reclamacao set encerrada_em = now() - interval '366 days' where idreclamacao = v_r8;
    v_txt := v_txt || ' | '
             || (select string_agg(case when exists (select 1 from privado.evidencias_para_apagar(1000, array[v_p1, v_p2, v_p3]) x
                                                     join public.evidencia e on e.id = x.id
                                                     where e.idsolicitacao = t.sol)
                                        then 'sim' else 'não' end, ' / ' order by t.o)
                 from (values (1, v_p1), (2, v_p2), (3, v_p3)) as t(o, sol));
    r := r || array['servidor', 'Arquivos para apagar: sem reclamação / sem acordo / acordo cumprido (89, 91 e 91 dias | 91, 366 e 91 dias)',
                    'não / não / sim | sim / sim / sim', v_txt];
    r := r || array['servidor', 'evidencias_para_apagar (service role) usa a mesma regra, para todos os pedidos', 'sim',
                    case when (select p.prosrc from pg_proc p
                               where p.oid = 'public.evidencias_para_apagar(integer)'::regprocedure)
                              ~ 'privado\.evidencias_para_apagar\(\s*p_limite\s*,\s*null\s*\)'
                         then 'sim' else 'não' end];

    -- ----------------------- aviso antes de apagar as provas (regra de 1 ano)
    -- q1: faltam 30 dias para os arquivos serem apagados; q2: faltam 31.
    v_rq1 := pg_temp.teste_reclamacao_sem_acordo(b_auth, b_id, b_email, a_auth, a_id, a_email);
    select rc.idsolicitacao into v_q1 from public.reclamacao rc where rc.idreclamacao = v_rq1;
    v_rq2 := pg_temp.teste_reclamacao_sem_acordo(b_auth, b_id, b_email, a_auth, a_id, a_email);
    select rc.idsolicitacao into v_q2 from public.reclamacao rc where rc.idreclamacao = v_rq2;
    -- Viagem no tempo: fim do aluguel e da reclamação há 335 e há 334 dias.
    update public.solicitacao_aluguel set encerrado_em = now() - interval '335 days' where idsolicitacao = v_q1;
    update public.reclamacao set encerrada_em = now() - interval '335 days' where idreclamacao = v_rq1;
    update public.solicitacao_aluguel set encerrado_em = now() - interval '334 days' where idsolicitacao = v_q2;
    update public.reclamacao set encerrada_em = now() - interval '334 days' where idreclamacao = v_rq2;
    v_n := privado.lembrar_prazos(array[v_q1, v_q2]);
    r := r || array['servidor (job)',
                    'Provas apagadas daqui a 30 dias | 31 dias (enviados | locador / locatário | locador / locatário)',
                    '2 | 1 / 1 | 0 / 0',
                    v_n || ' | ' || pg_temp.teste_avisos(b_id, v_q1, 'provas_serao_apagadas')
                    || ' / ' || pg_temp.teste_avisos(a_id, v_q1, 'provas_serao_apagadas')
                    || ' | ' || pg_temp.teste_avisos(b_id, v_q2, 'provas_serao_apagadas')
                    || ' / ' || pg_temp.teste_avisos(a_id, v_q2, 'provas_serao_apagadas')];
    v_n := privado.lembrar_prazos(array[v_q1, v_q2]);
    r := r || array['servidor (job)', 'Provas apagadas daqui a 30 dias, de novo (enviados / locador / locatário)',
                    '0 / 1 / 1',
                    v_n || ' / ' || pg_temp.teste_avisos(b_id, v_q1, 'provas_serao_apagadas')
                    || ' / ' || pg_temp.teste_avisos(a_id, v_q1, 'provas_serao_apagadas')];
    -- q2 com os arquivos já apagados, faltando 30 dias.
    update public.evidencia set arquivo_apagado_em = now() where idsolicitacao = v_q2;
    update public.solicitacao_aluguel set encerrado_em = now() - interval '335 days' where idsolicitacao = v_q2;
    update public.reclamacao set encerrada_em = now() - interval '335 days' where idreclamacao = v_rq2;
    v_n := privado.lembrar_prazos(array[v_q2]);
    r := r || array['servidor (job)', 'Faltando 30 dias com os arquivos já apagados (enviados / avisos)', '0 / 0',
                    v_n || ' / ' || (select count(*) from public.notificacoes_app n
                                     where n.idsolicitacao = v_q2 and n.tipo = 'provas_serao_apagadas')::text];

    -- ----------------------------------------------- guarda de 5 anos
    -- g1: 5 anos e 1 dia; g2: 4 anos; g3: 5 anos e 1 dia com o arquivo ainda
    -- no bucket.
    v_rg1 := pg_temp.teste_reclamacao_sem_acordo(b_auth, b_id, b_email, a_auth, a_id, a_email);
    select rc.idsolicitacao into v_g1 from public.reclamacao rc where rc.idreclamacao = v_rg1;
    v_rg2 := pg_temp.teste_reclamacao_sem_acordo(b_auth, b_id, b_email, a_auth, a_id, a_email);
    select rc.idsolicitacao into v_g2 from public.reclamacao rc where rc.idreclamacao = v_rg2;
    v_rg3 := pg_temp.teste_reclamacao_sem_acordo(b_auth, b_id, b_email, a_auth, a_id, a_email);
    select rc.idsolicitacao into v_g3 from public.reclamacao rc where rc.idreclamacao = v_rg3;
    insert into public.dossie_gerado (idreclamacao, idusuario, hash_sha256)
    select x.rec, b_id, encode(sha256(convert_to(gen_random_uuid()::text, 'UTF8')), 'hex')
    from unnest(array[v_rg1, v_rg2, v_rg3]) as x(rec);
    insert into public.reclamacao_aviso (ref_tipo, ref_id, tipo)
    select 'reclamacao', x.rec, 'teste'
    from unnest(array[v_rg1, v_rg2, v_rg3]) as x(rec);
    -- Viagem no tempo: arquivos apagados pela guarda dos arquivos (g1 e g2) e
    -- fim do aluguel.
    update public.evidencia set arquivo_apagado_em = now() where idsolicitacao in (v_g1, v_g2);
    update public.solicitacao_aluguel set encerrado_em = now() - interval '5 years 1 day' where idsolicitacao in (v_g1, v_g3);
    update public.solicitacao_aluguel set encerrado_em = now() - interval '4 years' where idsolicitacao = v_g2;

    -- Contas: x anonimizada sem dívida; y anonimizada com acordo descumprido.
    v_ry := pg_temp.teste_acordo_indenizacao(b_auth, b_id, b_email, y_auth, y_id, y_email, 1000);
    update public.reclamacao set prazo_pagamento_em = now() - interval '2 hours' where idreclamacao = v_ry;
    perform public.marcar_descumprido_server('reclamacao', v_ry);
    -- g4: desistência de z (locadora) com o recebimento do por fora negado e o
    -- aluguel cancelado há 5 anos e 1 dia: a disputa entre as partes não
    -- terminou, então o registro e o cpf_hash de z ficam.
    v_g4 := pg_temp.teste_aluguel(z_auth, z_id, a_id, 'aprovado');
    perform pg_temp.teste_transacao(v_g4, 'pago', pg_temp.teste_pid(v_g4, 1));
    v_e := public.registrar_falha_estorno_server(v_g4, pg_temp.teste_pid(v_g4, 1), 'desistencia', 'conta_mp_revogada');
    perform pg_temp.teste_rpc(z_auth, z_email, format('select public.oferecer_pagamento_por_fora(''estorno_automatico'', %s)', v_e));
    perform pg_temp.teste_rpc(a_auth, a_email, format('select public.negar_recebimento_por_fora(''estorno_automatico'', %s)', v_e));
    update public.solicitacao_aluguel set status = 'cancelado' where idsolicitacao = v_g4;
    update public.solicitacao_aluguel set encerrado_em = now() - interval '5 years 1 day' where idsolicitacao = v_g4;
    -- g5: igual a g4 (desistência de w, locador), mas com o recebimento negado
    -- há 5 anos e 1 dia: segue a guarda normal (registro apagado, cpf_hash de
    -- w limpo), como a reclamação sem_acordo.
    v_g5 := pg_temp.teste_aluguel(w_auth, w_id, a_id, 'aprovado');
    perform pg_temp.teste_transacao(v_g5, 'pago', pg_temp.teste_pid(v_g5, 1));
    v_e5 := public.registrar_falha_estorno_server(v_g5, pg_temp.teste_pid(v_g5, 1), 'desistencia', 'conta_mp_revogada');
    perform pg_temp.teste_rpc(w_auth, w_email, format('select public.oferecer_pagamento_por_fora(''estorno_automatico'', %s)', v_e5));
    perform pg_temp.teste_rpc(a_auth, a_email, format('select public.negar_recebimento_por_fora(''estorno_automatico'', %s)', v_e5));
    update public.solicitacao_aluguel set status = 'cancelado' where idsolicitacao = v_g5;
    update public.solicitacao_aluguel set encerrado_em = now() - interval '5 years 1 day' where idsolicitacao = v_g5;
    update public.estorno_automatico set recebimento_negado_em = now() - interval '5 years 1 day' where id = v_e5;
    begin
      perform privado.anonimizar_usuario(x_id);
      perform privado.anonimizar_usuario(y_id);
      perform privado.anonimizar_usuario(z_id);
      perform privado.anonimizar_usuario(w_id);
      v_txt := 'ok';
    exception when others then
      v_txt := sqlerrm;
    end;
    r := r || array['servidor (postgres)', 'Anonimizar as contas de teste x, y, z e w', 'ok', v_txt];
    r := r || array['servidor (postgres)', 'Estorno de z com o recebimento negado (status / acordo em aberto / conta de z)',
                    'recebimento_negado / sim / livre',
                    (select e.status from public.estorno_automatico e where e.id = v_e)
                    || ' / ' || case when privado.tem_acordo_em_aberto(z_id) then 'sim' else 'não' end
                    || ' / ' || pg_temp.teste_restricao(z_id)];
    r := r || array['servidor (postgres)', 'Estorno de w com o recebimento negado há 5 anos e 1 dia (status / acordo em aberto / conta de w)',
                    'recebimento_negado / não / livre',
                    (select e.status from public.estorno_automatico e where e.id = v_e5)
                    || ' / ' || case when privado.tem_acordo_em_aberto(w_id) then 'sim' else 'não' end
                    || ' / ' || pg_temp.teste_restricao(w_id)];
    update public.users set cpf_hash = null where id = x_id;
    r := r || array['servidor (postgres)', 'Limpar cpf_hash de conta anonimizada fora do job', 'fica',
                    (select case when u.cpf_hash is null then 'limpo' else 'fica' end from public.users u where u.id = x_id)];

    begin
      v_n := privado.apagar_registros_vencidos(array[v_g1, v_g2, v_g3, v_g4, v_g5], array[x_id, y_id, a_id, z_id, w_id]);
      v_txt := v_n::text;
    exception when others then
      v_txt := sqlerrm;
    end;
    -- 7 de g1 e x; 3 de g5 e w (estorno, contrato e cpf_hash).
    r := r || array['servidor (postgres)', 'Guarda de 5 anos (linhas apagadas ou limpas)', '10', v_txt];
    r := r || array['servidor (postgres)', 'Aluguel encerrado há 5 anos e 1 dia', '0 / 0 / 0 / 0 / 0 / 0 / pedido fica',
                    pg_temp.teste_registros(v_g1, v_rg1)];
    r := r || array['servidor (postgres)', 'Aluguel encerrado há 4 anos', '1 / 1 / 1 / 1 / 1 / 1 / pedido fica',
                    pg_temp.teste_registros(v_g2, v_rg2)];
    r := r || array['servidor (postgres)', 'Aluguel de 5 anos e 1 dia com arquivo ainda no bucket', '1 / 1 / 1 / 1 / 1 / 1 / pedido fica',
                    pg_temp.teste_registros(v_g3, v_rg3)];
    r := r || array['servidor (postgres)', 'Aluguel de 5 anos e 1 dia com o estorno de recebimento negado (contrato / estorno / pedido)',
                    '1 / 1 / pedido fica',
                    (select count(*) from public.contrato_aluguel c where c.idsolicitacao = v_g4)::text
                    || ' / ' || (select count(*) from public.estorno_automatico e where e.idsolicitacao = v_g4)::text
                    || ' / ' || case when exists (select 1 from public.solicitacao_aluguel s where s.idsolicitacao = v_g4)
                                     then 'pedido fica' else 'pedido apagado' end];
    r := r || array['servidor (postgres)', 'Aluguel de 5 anos e 1 dia com o recebimento negado há 5 anos e 1 dia (contrato / estorno / pedido)',
                    '0 / 0 / pedido fica',
                    (select count(*) from public.contrato_aluguel c where c.idsolicitacao = v_g5)::text
                    || ' / ' || (select count(*) from public.estorno_automatico e where e.idsolicitacao = v_g5)::text
                    || ' / ' || case when exists (select 1 from public.solicitacao_aluguel s where s.idsolicitacao = v_g5)
                                     then 'pedido fica' else 'pedido apagado' end];
    r := r || array['servidor (postgres)', 'cpf_hash: anonimizada sem dívida / anonimizada com dívida / conta normal / anonimizada com estorno de recebimento negado / negado há mais de 5 anos',
                    'limpo / fica / fica / fica / limpo',
                    (select string_agg(case when u.cpf_hash is null then 'limpo' else 'fica' end, ' / '
                                       order by array_position(array[x_id, y_id, a_id, z_id, w_id], u.id))
                     from public.users u where u.id in (x_id, y_id, a_id, z_id, w_id))];

    -- ------------------------------------------------------ permissões
    r := r || array['servidor', 'Jobs que a service role executa',
                    'true / true / true / true / true / false',
                    (select string_agg(has_function_privilege('service_role', t.f, 'execute')::text, ' / ' order by t.o)
                     from (values (1, 'public.job_confirmar_recebimentos_vencidos()'),
                                  (2, 'public.job_concluir_devolucoes_vencidas()'),
                                  (3, 'public.job_validar_devolucoes_reclamacao()'),
                                  (4, 'public.job_expirar_propostas()'),
                                  (5, 'public.job_lembrar_prazos()'),
                                  (6, 'public.job_apagar_registros_vencidos()')) as t(o, f))];
    r := r || array['servidor', 'Jobs que o app (authenticated) executa', '0',
                    (select count(*) from (values ('public.job_confirmar_recebimentos_vencidos()'),
                                                  ('public.job_concluir_devolucoes_vencidas()'),
                                                  ('public.job_validar_devolucoes_reclamacao()'),
                                                  ('public.job_expirar_propostas()'),
                                                  ('public.job_lembrar_prazos()'),
                                                  ('public.job_apagar_registros_vencidos()')) as t(f)
                     where has_function_privilege('authenticated', t.f, 'execute'))::text];
    r := r || array['servidor', 'Cada job chama a função interna para todos (nulo)', '6',
                    (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                     where n.nspname = 'public'
                       and p.proname in ('job_confirmar_recebimentos_vencidos', 'job_concluir_devolucoes_vencidas',
                                         'job_validar_devolucoes_reclamacao', 'job_expirar_propostas',
                                         'job_lembrar_prazos', 'job_apagar_registros_vencidos')
                       and p.prosrc ~ 'privado\.[a-z_]+\(null(, null)?\)')::text];
    r := r || array['servidor', 'Avisos de prazo enviados (app / service role leem)', 'false / false',
                    has_table_privilege('authenticated', 'public.reclamacao_aviso', 'select')::text
                    || ' / ' || has_table_privilege('service_role', 'public.reclamacao_aviso', 'select')::text];

    r := r || array['script', 'Seção 4 executada até o fim', 'ok', 'ok'];
    raise exception using errcode = 'P0001', message = 'fim';
  exception
    when sqlstate 'P0001' then
      if sqlerrm <> 'fim' then
        r := r || array['script', 'Seção 4 executada até o fim', 'ok', 'erro: ' || sqlerrm];
      end if;
    when others then
      r := r || array['script', 'Seção 4 executada até o fim', 'ok', 'erro: ' || sqlstate || ': ' || sqlerrm];
  end;

  reset role;
  perform set_config('request.jwt.claims', '', false);
  perform set_config('request.jwt.claim.sub', '', false);

  for i in 1 .. coalesce(array_length(r, 1), 0) / 4 loop
    insert into resultado_reclamacao values (
      400 + i, '4. Prazos e guarda',
      r[(i - 1) * 4 + 1], r[(i - 1) * 4 + 2], r[(i - 1) * 4 + 3], r[(i - 1) * 4 + 4],
      case when r[(i - 1) * 4 + 3] = r[(i - 1) * 4 + 4] then 'OK' else 'FALHOU' end
    );
  end loop;
exception when others then
  reset role;
  raise;
end $$;

-- ============================================================================
-- 5. Restrição da conta
-- ============================================================================
-- A deve uma indenização (B abriu a reclamação) e B deve o estorno de uma
-- desistência; os dois descumprem e ficam restritos. Antes disso, C pediu nos
-- dois anúncios de B, A pediu no anúncio de C, e B e A têm um aluguel
-- aprovado. C é uma terceira pessoa livre; o administrador é simulado pelo JWT
-- dela.
do $$
declare
  a_id bigint; a_auth uuid; a_email text; a_cpf text;   -- locatária restrita
  b_id bigint; b_auth uuid; b_email text; b_cpf text;   -- locador restrito
  c_id bigint; c_auth uuid; c_email text; c_cpf text;   -- terceira livre
  v_cat     integer;
  v_item_b  integer;
  v_item_b2 integer;
  v_item_c  integer;
  v_pend    integer;
  v_pend2   integer;
  v_pend_a  integer;
  v_and     integer;
  v_ra      bigint;
  v_sol_ra  integer;
  v_sol     integer;
  v_sol2    integer;
  v_e       bigint;
  v_e2      bigint;
  v_ini     date := public.hoje_brasilia() + 10;
  v_fim     date := public.hoje_brasilia() + 13;
  v_versao  text;
  v_hash_ac text;
  v_hash_cb text;
  v_prev    jsonb;
  v_j       jsonb;
  v_txt     text;
  r text[] := '{}';
  m_restrita     constant text := 'Sua conta está restrita até você quitar um acordo. Veja no Chat.';
  m_anuncio      constant text := 'Este anúncio não está recebendo pedidos no momento.';
  m_pedido       constant text := 'Este pedido não pode ser aceito no momento.';
  m_aviso_pedido constant text := 'O locador não pode aceitar pedidos no momento. Você pode cancelar o pedido e procurar outro anúncio.';
  m_admin        constant text := 'Acesso restrito a administradores';
  m_motivo       constant text := 'Informe o motivo.';
  m_motivo_longo constant text := 'O motivo pode ter até 500 caracteres.';
  m_nao_restrita constant text := 'Esta conta não está restrita.';
  m_propria      constant text := 'Você não pode tirar a restrição da própria conta.';
  m_motivo_rem   constant text := 'Teste: dívida combinada fora do app';
  m_aviso_restr  constant text := 'Sua conta está restrita até você quitar o acordo ou o estorno que está devendo. Enquanto isso, você não pode pedir aluguel, aceitar pedidos, anunciar nem renovar anúncios, e os pedidos que você já fez não podem ser aceitos. Veja no Chat como quitar.';
  m_aviso_livre  constant text := 'Sua conta voltou a funcionar normalmente, porque o que a mantinha restrita foi quitado. Você já pode pedir aluguel, aceitar pedidos e anunciar.';
begin
  begin
    -- -------------------------------------------------------------- preparação
    reset role;
    perform pg_temp.teste_jwt(null, null);

    select * into a_id, a_auth, a_email, a_cpf from pg_temp.teste_criar_usuario('Ana Teste Restrição', true);
    select * into b_id, b_auth, b_email, b_cpf from pg_temp.teste_criar_usuario('Bruno Teste Restrição', true);
    select * into c_id, c_auth, c_email, c_cpf from pg_temp.teste_criar_usuario('Carla Teste Restrição', true);

    select c.idcategoria into v_cat from public.categoria c order by c.idcategoria limit 1;
    v_item_b := pg_temp.teste_item(b_auth, false);
    v_item_b2 := pg_temp.teste_item(b_auth, false);
    v_item_c := pg_temp.teste_item(c_auth, false);
    -- Feitos antes das restrições: pedidos de C nos dois anúncios de B, pedido
    -- de A no anúncio de C e um aluguel aprovado de B com A.
    v_pend := pg_temp.teste_pedido(v_item_b, b_id, c_id);
    v_pend2 := pg_temp.teste_pedido(v_item_b2, b_id, c_id);
    v_pend_a := pg_temp.teste_pedido(v_item_c, c_id, a_id);
    v_and := pg_temp.teste_aluguel(b_auth, b_id, a_id, 'aprovado');
    -- O segundo anúncio de B venceu ontem (data de uma linha própria).
    update public.item set expira_em = now() - interval '1 day' where iditem = v_item_b2;
    -- Hash do contrato que o app mandaria (o pedido não esbarra no hash).
    select m.versao into v_versao from public.modelo_contrato m where m.vigente;
    v_hash_ac := privado.hash_texto(privado.montar_texto_contrato(v_versao, v_item_c, v_ini, v_fim, a_id));
    v_hash_cb := privado.hash_texto(privado.montar_texto_contrato(v_versao, v_item_b, v_ini, v_fim, c_id));

    -- A: indenização com o por fora liberado, sem pagamento no prazo. Vencida
    -- há menos de 1 h, ainda não é descumprida (um pagamento feito no fim do
    -- prazo pode estar chegando); vencida há 2 h, é.
    v_ra := pg_temp.teste_acordo_indenizacao(b_auth, b_id, b_email, a_auth, a_id, a_email, 5000);
    select rc.idsolicitacao into v_sol_ra from public.reclamacao rc where rc.idreclamacao = v_ra;
    perform public.liberar_por_fora_server(v_ra);
    update public.reclamacao set prazo_pagamento_em = now() - interval '30 minutes' where idreclamacao = v_ra;
    perform public.marcar_descumprido_server('reclamacao', v_ra);
    r := r || array['servidor', 'Indenização vencida há 30 min, marcar descumprido (reclamação / conta de A)',
                    'aguardando_pagamento / livre',
                    (select rc.status from public.reclamacao rc where rc.idreclamacao = v_ra)
                    || ' / ' || pg_temp.teste_restricao(a_id)];
    update public.reclamacao set prazo_pagamento_em = now() - interval '2 hours' where idreclamacao = v_ra;
    perform public.marcar_descumprido_server('reclamacao', v_ra);

    -- B: estorno da desistência que falhou, sem devolução no prazo (a mesma
    -- folga de 1 h).
    v_sol := pg_temp.teste_aluguel(b_auth, b_id, a_id, 'aprovado');
    perform pg_temp.teste_transacao(v_sol, 'pago', pg_temp.teste_pid(v_sol, 1));
    v_e := public.registrar_falha_estorno_server(v_sol, pg_temp.teste_pid(v_sol, 1), 'desistencia', 'conta_mp_revogada');
    update public.estorno_automatico set prazo_em = now() - interval '30 minutes' where id = v_e;
    perform public.marcar_descumprido_server('estorno_automatico', v_e);
    r := r || array['servidor', 'Estorno da desistência vencido há 30 min, marcar descumprido (estorno / conta de B)',
                    'falhou / livre',
                    (select e.status from public.estorno_automatico e where e.id = v_e)
                    || ' / ' || pg_temp.teste_restricao(b_id)];
    update public.estorno_automatico set prazo_em = now() - interval '2 hours' where id = v_e;
    perform public.marcar_descumprido_server('estorno_automatico', v_e);

    r := r || array['servidor', 'Contas depois dos descumprimentos (A / B / C)', 'restrita / restrita / livre',
                    pg_temp.teste_restricao(a_id) || ' / ' || pg_temp.teste_restricao(b_id)
                    || ' / ' || pg_temp.teste_restricao(c_id)];
    -- O aviso diz tudo o que a conta restrita não pode, inclusive que os
    -- pedidos já feitos (como o de A no anúncio de C) não podem ser aceitos.
    r := r || array['servidor', 'Texto do aviso de conta restrita (A, que deve um acordo / B, que deve um estorno)', 'certo / certo',
                    coalesce((select case when n.mensagem = m_aviso_restr then 'certo' else n.mensagem end
                              from public.notificacoes_app n
                              where n.idusuario = a_id and n.tipo = 'restricao_aplicada'
                              order by n.id desc limit 1), 'nenhum')
                    || ' / ' || coalesce((select case when n.mensagem = m_aviso_restr then 'certo' else n.mensagem end
                                          from public.notificacoes_app n
                                          where n.idusuario = b_id and n.tipo = 'restricao_aplicada'
                                          order by n.id desc limit 1), 'nenhum')];

    -- Quem espera resposta nos anúncios de B recebe um aviso (um por pessoa,
    -- num dos pedidos dela); os pedidos não mudam. A não tem pedido pendente
    -- nos anúncios de B, e A, que também ficou restrita, não tem anúncio.
    r := r || array['servidor', 'Aviso a quem tem pedido pendente nos anúncios de B (avisos de C / texto e pedido / avisos de A / pedidos de C)',
                    '1 / certos / 0 / pendente, pendente',
                    (select count(*) from public.notificacoes_app n
                     where n.idusuario = c_id and n.tipo = 'pedido_locador_indisponivel')::text
                    || ' / ' || coalesce((select case when n.mensagem = m_aviso_pedido and n.idsolicitacao in (v_pend, v_pend2)
                                                      then 'certos' else n.mensagem || ' (pedido ' || coalesce(n.idsolicitacao::text, 'nulo') || ')' end
                                          from public.notificacoes_app n
                                          where n.idusuario = c_id and n.tipo = 'pedido_locador_indisponivel'
                                          order by n.id
                                          limit 1), 'nenhum')
                    || ' / ' || (select count(*) from public.notificacoes_app n
                                 where n.idusuario = a_id and n.tipo = 'pedido_locador_indisponivel')::text
                    || ' / ' || (select string_agg(s.status, ', ' order by s.idsolicitacao)
                                 from public.solicitacao_aluguel s where s.idsolicitacao in (v_pend, v_pend2))];

    -- -------------------------------------------------------------- visitante
    perform set_config('request.jwt.claims', '{"role":"anon"}', false);
    perform set_config('request.jwt.claim.sub', '', false);
    set role anon;

    begin
      perform public.anuncio_aceita_pedidos(v_item_c);
      r := r || array['anon', 'Chamar anuncio_aceita_pedidos', 'permission denied for function anuncio_aceita_pedidos', 'chamou'];
    exception when others then
      r := r || array['anon', 'Chamar anuncio_aceita_pedidos', 'permission denied for function anuncio_aceita_pedidos', sqlerrm];
    end;

    begin
      perform public.pedido_pode_ser_aceito(v_pend_a);
      r := r || array['anon', 'Chamar pedido_pode_ser_aceito', 'permission denied for function pedido_pode_ser_aceito', 'chamou'];
    exception when others then
      r := r || array['anon', 'Chamar pedido_pode_ser_aceito', 'permission denied for function pedido_pode_ser_aceito', sqlerrm];
    end;

    begin
      perform public.minha_restricao();
      r := r || array['anon', 'Chamar minha_restricao', 'permission denied for function minha_restricao', 'chamou'];
    exception when others then
      r := r || array['anon', 'Chamar minha_restricao', 'permission denied for function minha_restricao', sqlerrm];
    end;

    reset role;

    -- -------------------------------------------------------------- locatária A
    perform pg_temp.teste_jwt(a_auth, a_email);
    set role authenticated;

    begin
      v_j := public.minha_restricao();
      r := r || array['locatária A', 'minha_restricao (restrito / reclamações / estornos / aluguéis / desde)',
                      'true / a reclamação descumprida / nenhum / o aluguel dela / preenchido',
                      (v_j ->> 'restrito')
                      || ' / ' || case when v_j -> 'reclamacoes' = jsonb_build_array(v_ra)
                                       then 'a reclamação descumprida' else (v_j -> 'reclamacoes')::text end
                      || ' / ' || case when v_j -> 'estornos' = '[]'::jsonb then 'nenhum' else (v_j -> 'estornos')::text end
                      || ' / ' || case when v_j -> 'alugueis' = jsonb_build_array(v_sol_ra)
                                       then 'o aluguel dela' else (v_j -> 'alugueis')::text end
                      || ' / ' || case when v_j ->> 'desde' is null then 'vazio' else 'preenchido' end];
    exception when others then
      r := r || array['locatária A', 'minha_restricao (restrito / reclamações / estornos / aluguéis / desde)',
                      'true / a reclamação descumprida / nenhum / o aluguel dela / preenchido', 'erro: ' || sqlerrm];
    end;

    begin
      v_prev := public.previa_contrato(v_item_c, v_ini, v_fim);
      r := r || array['locatária A', 'Prévia do contrato no anúncio de C', m_restrita, 'mostrou o contrato'];
    exception when others then
      r := r || array['locatária A', 'Prévia do contrato no anúncio de C', m_restrita, sqlerrm];
    end;

    begin
      insert into public.solicitacao_aluguel (iditem, idlocador, idlocatario, data_inicio_prevista,
                                              data_fim_prevista, valor_total_previsto, status, hash_contrato_visto)
      values (v_item_c, c_id, a_id, v_ini, v_fim, 75, 'pendente', v_hash_ac);
      r := r || array['locatária A', 'Pedir aluguel no anúncio de C', m_restrita, 'pediu'];
    exception when others then
      r := r || array['locatária A', 'Pedir aluguel no anúncio de C', m_restrita, sqlerrm];
    end;

    begin
      insert into public.item (nome, descricao, idcategoria, valor_aluguel_diario, idlocador, estado,
                               valor_reposicao, aviso_sem_caucao_aceito_em, disponivel, exige_video)
      values ('Anúncio teste restrição', 'teste', v_cat, 25, a_auth, 'Novo', 1500, now(), true, false);
      r := r || array['locatária A', 'Anunciar', m_restrita, 'anunciou'];
    exception when others then
      r := r || array['locatária A', 'Anunciar', m_restrita, sqlerrm];
    end;

    begin
      insert into public.mensagem (idsolicitacao, idremetente, conteudo)
      values (v_sol_ra, a_id, 'Vou pagar por fora hoje.');
      r := r || array['locatária A', 'Mandar mensagem no Chat do aluguel da dívida', 'enviou', 'enviou'];
    exception when others then
      r := r || array['locatária A', 'Mandar mensagem no Chat do aluguel da dívida', 'enviou', sqlerrm];
    end;

    begin
      update public.solicitacao_aluguel set status = 'cancelado' where idsolicitacao = v_pend_a;
      raise exception using errcode = 'P0001', message = case when found then 'cancelou' else 'nada mudou' end;
    exception when others then
      r := r || array['locatária A', 'Cancelar o próprio pedido pendente no anúncio de C (desfeito)', 'cancelou', sqlerrm];
    end;

    reset role;

    r := r || array['locatária A', 'Informar que pagou a indenização por fora, estando restrita', 'ok',
      pg_temp.teste_rpc(a_auth, a_email, format('select public.oferecer_pagamento_por_fora(''reclamacao'', %s)', v_ra))];

    -- -------------------------------------------------------------- terceira C
    perform pg_temp.teste_jwt(c_auth, c_email);
    set role authenticated;

    begin
      v_j := public.minha_restricao();
      r := r || array['terceira C', 'minha_restricao (restrito / dívidas)', 'false / nenhuma',
                      (v_j ->> 'restrito')
                      || ' / ' || case when v_j -> 'reclamacoes' = '[]'::jsonb and v_j -> 'estornos' = '[]'::jsonb
                                            and v_j -> 'alugueis' = '[]'::jsonb
                                       then 'nenhuma' else v_j::text end];
    exception when others then
      r := r || array['terceira C', 'minha_restricao (restrito / dívidas)', 'false / nenhuma', 'erro: ' || sqlerrm];
    end;

    begin
      r := r || array['terceira C', 'Anúncio recebe pedidos? (de B, restrito / de C)', 'false / true',
                      public.anuncio_aceita_pedidos(v_item_b)::text || ' / ' || public.anuncio_aceita_pedidos(v_item_c)::text];
    exception when others then
      r := r || array['terceira C', 'Anúncio recebe pedidos? (de B, restrito / de C)', 'false / true', 'erro: ' || sqlerrm];
    end;

    begin
      v_prev := public.previa_contrato(v_item_b, v_ini, v_fim);
      r := r || array['terceira C', 'Prévia do contrato no anúncio de B', m_anuncio, 'mostrou o contrato'];
    exception when others then
      r := r || array['terceira C', 'Prévia do contrato no anúncio de B', m_anuncio, sqlerrm];
    end;

    begin
      insert into public.solicitacao_aluguel (iditem, idlocador, idlocatario, data_inicio_prevista,
                                              data_fim_prevista, valor_total_previsto, status, hash_contrato_visto)
      values (v_item_b, b_id, c_id, v_ini, v_fim, 75, 'pendente', v_hash_cb);
      r := r || array['terceira C', 'Pedir aluguel no anúncio de B', m_anuncio, 'pediu'];
    exception when others then
      r := r || array['terceira C', 'Pedir aluguel no anúncio de B', m_anuncio, sqlerrm];
    end;

    -- Pedido de A, feito antes de ela ficar restrita: C (livre) não aceita, e
    -- a mensagem não diz o motivo. O ajudante só responde ao locador do pedido.
    begin
      r := r || array['terceira C', 'Pedido pode ser aceito? (de A, restrita, no anúncio de C / da própria C, no anúncio de B)',
                      'false / false',
                      public.pedido_pode_ser_aceito(v_pend_a)::text || ' / ' || public.pedido_pode_ser_aceito(v_pend)::text];
    exception when others then
      r := r || array['terceira C', 'Pedido pode ser aceito? (de A, restrita, no anúncio de C / da própria C, no anúncio de B)',
                      'false / false', 'erro: ' || sqlerrm];
    end;

    begin
      update public.solicitacao_aluguel set status = 'aguardando_pagamento' where idsolicitacao = v_pend_a;
      raise exception using errcode = 'P0001', message = case when found then 'aceitou' else 'nada mudou' end;
    exception when others then
      r := r || array['terceira C', 'Aceitar o pedido de A, feito antes da restrição (desfeito se aceitar)', m_pedido, sqlerrm];
    end;

    -- Controle: sem restrição, o gatilho deixa anunciar (desfeito).
    begin
      insert into public.item (nome, descricao, idcategoria, valor_aluguel_diario, idlocador, estado,
                               valor_reposicao, aviso_sem_caucao_aceito_em, disponivel, exige_video)
      values ('Anúncio teste restrição', 'teste', v_cat, 25, c_auth, 'Novo', 1500, now(), true, false);
      raise exception using errcode = 'P0001', message = 'passou da restrição';
    exception when others then
      r := r || array['terceira C', 'Anunciar sem restrição (desfeito)', 'passou da restrição',
                      case when sqlerrm = m_restrita then sqlerrm else 'passou da restrição' end];
    end;

    reset role;

    -- -------------------------------------------------------------- locador B
    perform pg_temp.teste_jwt(b_auth, b_email);
    set role authenticated;

    begin
      v_j := public.minha_restricao();
      r := r || array['locador B', 'minha_restricao (restrito / reclamações / estornos)', 'true / nenhuma / o estorno descumprido',
                      (v_j ->> 'restrito')
                      || ' / ' || case when v_j -> 'reclamacoes' = '[]'::jsonb then 'nenhuma' else (v_j -> 'reclamacoes')::text end
                      || ' / ' || case when v_j -> 'estornos' = jsonb_build_array(v_e)
                                       then 'o estorno descumprido' else (v_j -> 'estornos')::text end];
    exception when others then
      r := r || array['locador B', 'minha_restricao (restrito / reclamações / estornos)', 'true / nenhuma / o estorno descumprido',
                      'erro: ' || sqlerrm];
    end;

    begin
      update public.solicitacao_aluguel set status = 'aguardando_pagamento' where idsolicitacao = v_pend;
      r := r || array['locador B', 'Aceitar o pedido de C', m_restrita, case when found then 'aceitou' else 'nada mudou' end];
    exception when others then
      r := r || array['locador B', 'Aceitar o pedido de C', m_restrita, sqlerrm];
    end;

    begin
      update public.solicitacao_aluguel set status = 'rejeitado' where idsolicitacao = v_pend;
      raise exception using errcode = 'P0001', message = case when found then 'rejeitou' else 'nada mudou' end;
    exception when others then
      r := r || array['locador B', 'Rejeitar o pedido de C (desfeito)', 'rejeitou', sqlerrm];
    end;

    begin
      insert into public.item (nome, descricao, idcategoria, valor_aluguel_diario, idlocador, estado,
                               valor_reposicao, aviso_sem_caucao_aceito_em, disponivel, exige_video)
      values ('Anúncio teste restrição', 'teste', v_cat, 25, b_auth, 'Novo', 1500, now(), true, false);
      r := r || array['locador B', 'Anunciar', m_restrita, 'anunciou'];
    exception when others then
      r := r || array['locador B', 'Anunciar', m_restrita, sqlerrm];
    end;

    begin
      update public.item set expira_em = now() + interval '1 year' where iditem = v_item_b2;
      raise exception using errcode = 'P0001', message = case when found then 'renovou' else 'nada mudou' end;
    exception when others then
      r := r || array['locador B', 'Renovar o anúncio vencido (desfeito se renovar)', m_restrita, sqlerrm];
    end;

    begin
      update public.item set descricao = 'Descrição editada no teste' where iditem = v_item_b;
      raise exception using errcode = 'P0001', message = case when found then 'editou' else 'nada mudou' end;
    exception when others then
      r := r || array['locador B', 'Editar a descrição do anúncio (desfeito)', 'editou', sqlerrm];
    end;

    begin
      update public.estorno_automatico set restricao_dispensada_em = now() where id = v_e;
      r := r || array['locador B', 'Dispensar a própria dívida', 'permission denied for table estorno_automatico', 'gravou'];
    exception when others then
      r := r || array['locador B', 'Dispensar a própria dívida', 'permission denied for table estorno_automatico', sqlerrm];
    end;

    reset role;

    -- ------------------------------ aluguel já aprovado, com os dois restritos
    v_txt := null;
    begin
      perform pg_temp.teste_prova(b_id, v_and, 'entrega', 'foto');
      v_txt := pg_temp.teste_rpc(b_auth, b_email, format(
        'update public.solicitacao_aluguel set status = ''aguardando_entrega'' where idsolicitacao = %s returning status', v_and));
      perform pg_temp.teste_prova(a_id, v_and, 'recebimento', 'foto');
      v_txt := v_txt || ' / ' || pg_temp.teste_rpc(a_auth, a_email, format(
        'update public.solicitacao_aluguel set status = ''em_andamento'' where idsolicitacao = %s returning status', v_and));
      perform pg_temp.teste_prova(a_id, v_and, 'devolucao', 'foto');
      v_txt := v_txt || ' / ' || pg_temp.teste_rpc(a_auth, a_email, format(
        'update public.solicitacao_aluguel set status = ''aguardando_devolucao'' where idsolicitacao = %s returning status', v_and));
      v_txt := v_txt || ' / ' || pg_temp.teste_rpc(b_auth, b_email, format(
        'update public.solicitacao_aluguel set status = ''concluido'' where idsolicitacao = %s returning status', v_and));
      r := r || array['locador B e locatária A', 'Restritos, levam o aluguel aprovado até o fim (entregar / receber / devolver / concluir)',
                      'aguardando_entrega / em_andamento / aguardando_devolucao / concluido', v_txt];
    exception when others then
      reset role;
      perform pg_temp.teste_jwt(null, null);
      r := r || array['locador B e locatária A', 'Restritos, levam o aluguel aprovado até o fim (entregar / receber / devolver / concluir)',
                      'aguardando_entrega / em_andamento / aguardando_devolucao / concluido',
                      coalesce(v_txt || ' / ', '') || 'erro: ' || sqlerrm];
    end;

    r := r || array['locador B', 'Tentar o estorno de novo, estando restrito', 'ok',
      pg_temp.teste_rpc(b_auth, b_email, format('select public.tentar_estorno_de_novo(''estorno_automatico'', %s)', v_e))];
    r := r || array['locador B', 'Confirmar o pagamento por fora de A, estando restrito', 'ok',
      pg_temp.teste_rpc(b_auth, b_email, format('select public.confirmar_recebimento_por_fora(''reclamacao'', %s)', v_ra))];

    -- -------------------------------------------------------------- quitação
    r := r || array['servidor', 'Quitação por fora (reclamação / conta de A / aviso de restrição removida)',
                    'quitada / livre / 1',
                    (select case when rc.quitado_em is null then 'sem quitação' else 'quitada' end
                     from public.reclamacao rc where rc.idreclamacao = v_ra)
                    || ' / ' || pg_temp.teste_restricao(a_id)
                    || ' / ' || (select count(*) from public.notificacoes_app n
                                 where n.idusuario = a_id and n.tipo = 'restricao_removida')::text];
    r := r || array['servidor', 'Texto do aviso de restrição removida pela quitação', 'certo',
                    coalesce((select case when n.mensagem = m_aviso_livre then 'certo' else n.mensagem end
                              from public.notificacoes_app n
                              where n.idusuario = a_id and n.tipo = 'restricao_removida'
                              order by n.id desc limit 1), 'nenhum')];
    r := r || array['locatária A', 'Prévia do contrato no anúncio de C depois de quitar', 'mostrou o contrato',
      pg_temp.teste_rpc(a_auth, a_email, format(
        'select case when public.previa_contrato(%s, %L, %L) ? ''hash'' then ''mostrou o contrato'' else ''sem hash'' end',
        v_item_c, v_ini, v_fim))];

    perform pg_temp.teste_jwt(c_auth, c_email);
    set role authenticated;
    v_txt := null;
    begin
      v_txt := public.pedido_pode_ser_aceito(v_pend_a)::text;
      update public.solicitacao_aluguel set status = 'aguardando_pagamento' where idsolicitacao = v_pend_a;
      raise exception using errcode = 'P0001', message = 'passou da restrição';
    exception when others then
      r := r || array['terceira C', 'Pedido de A depois de ela quitar (pode ser aceito / aceitar, desfeito)',
                      'true / passou da restrição',
                      coalesce(v_txt, '(erro)') || ' / '
                      || case when sqlerrm in (m_restrita, m_pedido) then sqlerrm else 'passou da restrição' end];
    end;
    reset role;
    perform pg_temp.teste_jwt(null, null);

    r := r || array['servidor', 'Conta de B com o estorno ainda em aberto (conta / estorno)', 'restrita / pendente',
                    pg_temp.teste_restricao(b_id)
                    || ' / ' || (select e.status from public.estorno_automatico e where e.id = v_e)];

    -- ------------------------------------------- remoção pelo administrador
    r := r || array['terceira C (sem ser administradora)', 'Tirar a restrição de B', m_admin,
      pg_temp.teste_rpc(c_auth, c_email, format('select public.admin_remover_restricao(%s, %L)', b_id, m_motivo_rem))];
    r := r || array['anon', 'Pode chamar admin_remover_restricao', 'false',
                    has_function_privilege('anon', 'public.admin_remover_restricao(bigint, text)', 'execute')::text];

    perform pg_temp.teste_jwt(c_auth, c_email, true);
    set role authenticated;

    begin
      perform public.admin_remover_restricao(b_id, '   ');
      r := r || array['administrador (simulado em C)', 'Tirar a restrição sem motivo', m_motivo, 'tirou'];
    exception when others then
      r := r || array['administrador (simulado em C)', 'Tirar a restrição sem motivo', m_motivo, sqlerrm];
    end;

    begin
      perform public.admin_remover_restricao(b_id, repeat('x', 501));
      r := r || array['administrador (simulado em C)', 'Tirar a restrição com motivo de 501 caracteres', m_motivo_longo, 'tirou'];
    exception when others then
      r := r || array['administrador (simulado em C)', 'Tirar a restrição com motivo de 501 caracteres', m_motivo_longo, sqlerrm];
    end;

    begin
      perform public.admin_remover_restricao(c_id, m_motivo_rem);
      r := r || array['administrador (simulado em C)', 'Tirar a restrição da própria conta', m_propria, 'tirou'];
    exception when others then
      r := r || array['administrador (simulado em C)', 'Tirar a restrição da própria conta', m_propria, sqlerrm];
    end;

    begin
      perform public.admin_remover_restricao(a_id, m_motivo_rem);
      r := r || array['administrador (simulado em C)', 'Tirar a restrição de A, que já quitou', m_nao_restrita, 'tirou'];
    exception when others then
      r := r || array['administrador (simulado em C)', 'Tirar a restrição de A, que já quitou', m_nao_restrita, sqlerrm];
    end;

    begin
      perform public.admin_remover_restricao(b_id, '  ' || m_motivo_rem || '  ');
      r := r || array['administrador (simulado em C)', 'Tirar a restrição de B com motivo', 'ok', 'ok'];
    exception when others then
      r := r || array['administrador (simulado em C)', 'Tirar a restrição de B com motivo', 'ok', sqlerrm];
    end;

    reset role;
    perform pg_temp.teste_jwt(null, null);

    r := r || array['servidor', 'Depois da remoção (conta de B / estorno / aviso / auditoria)',
                    'livre / dispensado, pendente sem quitação / 1 / 1',
                    pg_temp.teste_restricao(b_id)
                    || ' / ' || (select case when e.restricao_dispensada_em is null then 'não dispensado' else 'dispensado' end
                                        || ', ' || e.status
                                        || case when e.quitado_em is null then ' sem quitação' else ' quitado' end
                                 from public.estorno_automatico e where e.id = v_e)
                    || ' / ' || (select count(*) from public.notificacoes_app n
                                 where n.idusuario = b_id and n.tipo = 'restricao_removida'
                                   and n.mensagem like 'Um administrador tirou a restrição%')::text
                    || ' / ' || (select count(*) from public.admin_audit_logs l
                                 where l.acao = 'remove_restricao' and l.alvo = 'Usuário #' || b_id
                                   and l.detalhes = m_motivo_rem)::text];

    perform pg_temp.teste_jwt(b_auth, b_email);
    set role authenticated;
    begin
      update public.solicitacao_aluguel set status = 'aguardando_pagamento' where idsolicitacao = v_pend;
      raise exception using errcode = 'P0001', message = 'passou da restrição';
    exception when others then
      r := r || array['locador B', 'Aceitar o pedido de C depois da remoção (desfeito)', 'passou da restrição',
                      case when sqlerrm in (m_restrita, m_pedido) then sqlerrm else 'passou da restrição' end];
    end;

    begin
      update public.item set expira_em = now() + interval '1 year' where iditem = v_item_b2;
      raise exception using errcode = 'P0001', message = case when found then 'renovou' else 'nada mudou' end;
    exception when others then
      r := r || array['locador B', 'Renovar o anúncio vencido depois da remoção (desfeito)', 'renovou', sqlerrm];
    end;
    reset role;

    r := r || array['terceira C', 'Depois da remoção: prévia no anúncio de B / anúncio recebe pedidos', 'mostrou o contrato / true',
      pg_temp.teste_rpc(c_auth, c_email, format(
        'select case when public.previa_contrato(%s, %L, %L) ? ''hash'' then ''mostrou o contrato'' else ''sem hash'' end'
        || ' || '' / '' || public.anuncio_aceita_pedidos(%s)::text',
        v_item_b, v_ini, v_fim, v_item_b))];

    -- O estorno antigo falha de novo e a restrição é reavaliada: a dívida
    -- dispensada não restringe.
    perform public.registrar_resultado_estorno_server('estorno_automatico', v_e, false, false, 'erro');
    perform privado.atualizar_restricao(b_id);
    r := r || array['servidor', 'Estorno antigo falha de novo e a restrição é reavaliada (estorno / conta de B)',
                    'descumprido / livre',
                    (select e.status from public.estorno_automatico e where e.id = v_e)
                    || ' / ' || pg_temp.teste_restricao(b_id)];
    r := r || array['locador B', 'minha_restricao depois da remoção (restrito / estornos)', 'false / nenhum',
      pg_temp.teste_rpc(b_auth, b_email,
        'select (public.minha_restricao() ->> ''restrito'') || '' / '' || case when public.minha_restricao() -> ''estornos'' = ''[]''::jsonb then ''nenhum'' else (public.minha_restricao() -> ''estornos'')::text end')];

    -- Descumprimento novo no mesmo instante da remoção (o script roda numa
    -- transação só, então descumprido_em e a dispensa têm o mesmo now()):
    -- restringe de novo, porque só as dívidas dispensadas deixam de restringir.
    -- C, que ainda espera resposta nos dois anúncios de B, é avisada de novo.
    v_sol2 := pg_temp.teste_aluguel(b_auth, b_id, a_id, 'aprovado');
    perform pg_temp.teste_transacao(v_sol2, 'pago', pg_temp.teste_pid(v_sol2, 1));
    v_e2 := public.registrar_falha_estorno_server(v_sol2, pg_temp.teste_pid(v_sol2, 1), 'desistencia', 'conta_mp_revogada');
    update public.estorno_automatico set prazo_em = now() - interval '2 hours' where id = v_e2;
    perform public.marcar_descumprido_server('estorno_automatico', v_e2);
    r := r || array['servidor', 'Descumprimento no mesmo instante da remoção (mesmo instante / conta de B / dívidas que restringem / avisos de conta restrita / avisos a C)',
                    'sim / restrita / só o estorno novo / 2 / 2',
                    coalesce((select case when e2.descumprido_em = e.restricao_dispensada_em then 'sim' else 'não' end
                              from public.estorno_automatico e
                              cross join public.estorno_automatico e2
                              where e.id = v_e and e2.id = v_e2), '(sem estorno)')
                    || ' / ' || pg_temp.teste_restricao(b_id)
                    || ' / ' || coalesce((select case when array_agg(d.id order by d.id) = array[v_e2] then 'só o estorno novo'
                                                       else array_agg(d.id order by d.id)::text end
                                          from privado.dividas_que_restringem(b_id) d), 'nenhuma')
                    || ' / ' || (select count(*) from public.notificacoes_app n
                                 where n.idusuario = b_id and n.tipo = 'restricao_aplicada')::text
                    || ' / ' || (select count(*) from public.notificacoes_app n
                                 where n.idusuario = c_id and n.tipo = 'pedido_locador_indisponivel')::text];

    r := r || array['script', 'Seção 5 executada até o fim', 'ok', 'ok'];
    raise exception using errcode = 'P0001', message = 'fim';
  exception
    when sqlstate 'P0001' then
      if sqlerrm <> 'fim' then
        r := r || array['script', 'Seção 5 executada até o fim', 'ok', 'erro: ' || sqlerrm];
      end if;
    when others then
      r := r || array['script', 'Seção 5 executada até o fim', 'ok', 'erro: ' || sqlstate || ': ' || sqlerrm];
  end;

  reset role;
  perform set_config('request.jwt.claims', '', false);
  perform set_config('request.jwt.claim.sub', '', false);

  for i in 1 .. coalesce(array_length(r, 1), 0) / 4 loop
    insert into resultado_reclamacao values (
      500 + i, '5. Restrição da conta',
      r[(i - 1) * 4 + 1], r[(i - 1) * 4 + 2], r[(i - 1) * 4 + 3], r[(i - 1) * 4 + 4],
      case when r[(i - 1) * 4 + 3] = r[(i - 1) * 4 + 4] then 'OK' else 'FALHOU' end
    );
  end loop;
exception when others then
  reset role;
  raise;
end $$;

-- ============================================================================
-- resultado
-- ============================================================================
reset role;

-- Seção que não chegou a gravar a linha final aparece como ausente.
insert into resultado_reclamacao
select s.n * 100 + 99, s.secao, 'script', 'Seção ' || s.n || ' executada até o fim', 'ok', 'ausente', 'FALHOU'
from (values (1, '1. Base da reclamação'), (2, '2. Rito da reclamação'), (3, '3. Dinheiro do acordo'), (4, '4. Prazos e guarda'),
             (5, '5. Restrição da conta')) as s(n, secao)
where not exists (
  select 1 from resultado_reclamacao x
  where x.secao = s.secao and x.teste = 'Seção ' || s.n || ' executada até o fim'
);

select secao, papel, teste, esperado, obtido, situacao
from resultado_reclamacao
order by ordem;
