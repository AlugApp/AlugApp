-- =============================================================================
-- Teste do dossiê da reclamação (Entrega 3, 20261228_dossie)
-- =============================================================================
-- Rodar no Supabase: SQL Editor > New query > colar tudo > Run, depois de
-- aplicar as migrations da Entrega 3 (20261223 a 20261227) e a 20261228.
-- Simula os papéis com os mesmos mecanismos da API (role + JWT): visitante
-- (anon), usuário logado (authenticated) e servidor (service_role, como a Edge
-- Function dossie-gerar).
-- O script só cria e altera linhas próprias: usuários de teste (auth.users e
-- users, e-mail @exemplo.invalid, CPF válido gerado aqui), conta Mercado Pago
-- fictícia, anúncios, pedidos com contrato, reclamações, proposta, mensagens,
-- provas (sem arquivo no bucket) e registros de dossiê. Nenhuma linha que já
-- existe é alterada. Tudo roda dentro de um sub-bloco que termina com
-- errcode 'P0001' e é desfeito, então nada fica gravado, mesmo que algo
-- falhe. Pode rodar em produção.
-- As reclamações são gravadas direto, como o servidor faria: o rito (abrir,
-- propor, recusar) é testado em teste_reclamacao.sql.
-- Resultado: tabela com uma linha por teste (OK / FALHOU). A seção termina
-- com a linha "Seção 1 executada até o fim" (esperado ok); se ela trouxer
-- erro, a seção parou no meio; se nem existir, o fim do script a grava como
-- "ausente" (FALHOU).
-- As linhas "servidor (service_role)" usam set role service_role. Se vier
-- "permission denied to set role", o papel postgres do projeto não pode
-- assumir service_role e o teste não rodou (não é falha da migration).
-- Pré-requisitos: pelo menos 1 categoria; segredo cpf_chave no Vault (para o
-- anexo de identificação).
-- =============================================================================

create temp table if not exists resultado_dossie (
  ordem int, secao text, papel text, teste text, esperado text, obtido text, situacao text
);
truncate resultado_dossie;

-- Devolve um CPF válido (só dígitos) que nenhum perfil usa. Rodar como postgres.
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

-- Cria um usuário de teste (auth.users + users) com todas as colunas
-- obrigatórias de produção e devolve id, auth_id, e-mail e CPF (só dígitos).
create or replace function pg_temp.teste_criar_usuario(
  p_nome    text,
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
  o_email := 'teste.dossie.' || replace(o_auth::text, '-', '') || '@exemplo.invalid';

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

-- Anúncio de teste gravado como servidor (dono = auth_id), completo para
-- receber pedidos. Diária R$ 25,00, reposição R$ 1.500,00.
create or replace function pg_temp.teste_item(p_dono uuid)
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
  values ('Furadeira teste dossiê', 'teste', v_cat, 25, p_dono, 'Novo', 1500, now(), true, false)
  returning iditem into v_item;
  return v_item;
end;
$$;

-- Pedido pendente com contrato do modelo vigente, gravado como servidor pelo
-- mesmo caminho do app (o gatilho regenera o texto e confere o hash).
create or replace function pg_temp.teste_pedido(p_item integer, p_locador bigint, p_locatario bigint)
returns integer
language plpgsql
as $$
declare
  v_ini    date := public.hoje_brasilia() + 10;
  v_fim    date := public.hoje_brasilia() + 13;
  v_versao text;
  v_sol    integer;
begin
  select m.versao into v_versao from public.modelo_contrato m where m.vigente;
  insert into public.solicitacao_aluguel (iditem, idlocador, idlocatario, data_inicio_prevista,
                                          data_fim_prevista, valor_total_previsto, status, hash_contrato_visto)
  values (p_item, p_locador, p_locatario, v_ini, v_fim, 75, 'pendente',
          privado.hash_texto(privado.montar_texto_contrato(v_versao, p_item, v_ini, v_fim, p_locatario)))
  returning idsolicitacao into v_sol;
  return v_sol;
end;
$$;

-- ============================================================================
-- 1. Dossiê da reclamação
-- ============================================================================
-- A (locador), B (locatário) e C (não é parte). Pedido 1 de B no anúncio de A,
-- aprovado (o anexo de identificação nasce aí), com a reclamação de B sem
-- acordo (encerrada há 1 hora), a de A ainda aberta, uma proposta recusada,
-- uma mensagem antes e outra depois do fim da reclamação de B, uma prova
-- registrada e outra só iniciada. Pedido 2 de B, pendente (sem anexo), com
-- uma reclamação sem acordo: o dossiê gera o anexo que faltou.
-- As mensagens esperadas são cópias das da migration 20261228.
do $$
declare
  a_id bigint; a_auth uuid; a_email text; a_cpf text;
  b_id bigint; b_auth uuid; b_email text; b_cpf text;
  c_id bigint; c_auth uuid; c_email text; c_cpf text;
  v_item integer; v_item2 integer;
  v_sol integer; v_sol2 integer;
  v_rec bigint; v_rec_aberta bigint; v_rec2 bigint;
  v_dados jsonb; v_dados_a jsonb; v_dados2 jsonb;
  v_anexo text;
  v_txt text;
  v_n bigint;
  v_hash constant text := repeat('ab', 32);
  r text[] := '{}';
  m_parte      constant text := 'Apenas as partes do aluguel podem gerar o dossiê.';
  m_status     constant text := 'O dossiê só pode ser gerado quando a reclamação termina sem acordo ou com o acordo não cumprido.';
  m_nao_existe constant text := 'Reclamação não encontrada.';
  m_limite     constant text := 'Você gerou muitos dossiês desta reclamação na última hora. Tente de novo mais tarde.';
  m_hash       constant text := 'Impressão digital do dossiê inválida.';
begin
  begin
    -- -------------------------------------------------------------- preparação
    reset role;
    perform set_config('request.jwt.claims', '', false);
    perform set_config('request.jwt.claim.sub', '', false);

    select * into a_id, a_auth, a_email, a_cpf from pg_temp.teste_criar_usuario('Ana Teste Dossiê');
    select * into b_id, b_auth, b_email, b_cpf from pg_temp.teste_criar_usuario('Bruno Teste Dossiê');
    select * into c_id, c_auth, c_email, c_cpf from pg_temp.teste_criar_usuario('Carla Teste Dossiê');

    insert into privado.contas_recebedor (idusuario, gateway, external_account_id, status)
    values (a_id, 'mercadopago', 'teste-dossie-' || a_id, 'ativa');

    v_item := pg_temp.teste_item(a_auth);
    v_item2 := pg_temp.teste_item(a_auth);
    v_sol := pg_temp.teste_pedido(v_item, a_id, b_id);
    v_sol2 := pg_temp.teste_pedido(v_item2, a_id, b_id);
    update public.solicitacao_aluguel set status = 'aprovado' where idsolicitacao = v_sol;

    insert into public.reclamacao (idsolicitacao, aberta_por, motivos, descricao, teto_centavos, status,
                                   aberta_em, encerrada_em)
    values (v_sol, 'locatario', array['nao_entregue'], 'Teste do dossiê: o item não foi entregue.', 7500,
            'sem_acordo', now() - interval '3 days', now() - interval '1 hour')
    returning idreclamacao into v_rec;

    insert into public.reclamacao (idsolicitacao, aberta_por, motivos, descricao, teto_centavos, status, aberta_em)
    values (v_sol, 'locador', array['nao_devolvido'], 'Teste do dossiê: o item não foi devolvido.', 150000,
            'aberta', now() - interval '2 hours')
    returning idreclamacao into v_rec_aberta;

    insert into public.reclamacao (idsolicitacao, aberta_por, motivos, descricao, teto_centavos, status,
                                   aberta_em, encerrada_em)
    values (v_sol2, 'locatario', array['nao_entregue'], 'Teste do dossiê: pedido sem anexo.', 7500,
            'sem_acordo', now() - interval '2 days', now() - interval '1 day')
    returning idreclamacao into v_rec2;

    insert into public.reclamacao_proposta (idreclamacao, rodada, autor, valor_centavos, mensagem,
                                            criada_em, prazo_em, resposta, respondida_em)
    values (v_rec, 1, 'locatario', 5000, 'Proposta de teste do dossiê',
            now() - interval '3 days', now() - interval '3 days' + interval '72 hours',
            'recusada', now() - interval '1 hour');

    insert into public.mensagem (idsolicitacao, idremetente, conteudo, criado_em)
    values (v_sol, b_id, 'Mensagem de teste antes do fim da reclamação', now() - interval '2 hours'),
           (v_sol, a_id, 'Mensagem de teste depois do fim da reclamação', now());

    insert into public.evidencia (idsolicitacao, momento, tipo, autor, caminho, mime, tamanho_bytes, sha256,
                                  desafio_emitido_em, registrado_em)
    values (v_sol, 'entrega', 'foto', a_id, v_sol || '/' || gen_random_uuid() || '.jpg', 'image/jpeg', 1000,
            repeat('cd', 32), now() - interval '4 days', now() - interval '4 days' + interval '1 minute');
    insert into public.evidencia (idsolicitacao, momento, tipo, autor, caminho, desafio_emitido_em)
    values (v_sol, 'livre', 'foto', b_id, v_sol || '/' || gen_random_uuid() || '.jpg', now());

    -- -------------------------------------------------------------- visitante
    perform set_config('request.jwt.claims', '{"role":"anon"}', false);
    perform set_config('request.jwt.claim.sub', '', false);
    set role anon;

    begin
      begin
        perform public.dados_dossie_server(v_rec, b_id);
        raise exception using errcode = 'P0001', message = 'executou';
      end;
    exception
      when insufficient_privilege then
        r := r || array['anon', 'Executar dados_dossie_server', 'bloqueado', 'bloqueado'];
      when others then
        r := r || array['anon', 'Executar dados_dossie_server', 'bloqueado', sqlerrm];
    end;

    reset role;

    -- -------------------------------------------------------------- usuário B
    -- Parte do aluguel, mas só o servidor chama as funções do dossiê.
    perform set_config('request.jwt.claims',
      json_build_object('sub', b_auth, 'role', 'authenticated', 'email', b_email)::text, false);
    perform set_config('request.jwt.claim.sub', b_auth::text, false);
    set role authenticated;

    begin
      begin
        perform public.dados_dossie_server(v_rec, b_id);
        raise exception using errcode = 'P0001', message = 'executou';
      end;
    exception
      when insufficient_privilege then
        r := r || array['usuário B (locatário)', 'Executar dados_dossie_server', 'bloqueado', 'bloqueado'];
      when others then
        r := r || array['usuário B (locatário)', 'Executar dados_dossie_server', 'bloqueado', sqlerrm];
    end;

    begin
      begin
        perform public.registrar_dossie_server(v_rec, b_id, v_hash);
        raise exception using errcode = 'P0001', message = 'executou';
      end;
    exception
      when insufficient_privilege then
        r := r || array['usuário B (locatário)', 'Executar registrar_dossie_server', 'bloqueado', 'bloqueado'];
      when others then
        r := r || array['usuário B (locatário)', 'Executar registrar_dossie_server', 'bloqueado', sqlerrm];
    end;

    reset role;

    -- -------------------------------------------------------------- servidor
    perform set_config('request.jwt.claims', '{"role":"service_role"}', false);
    perform set_config('request.jwt.claim.sub', '', false);

    begin
      set role service_role;
      perform public.dados_dossie_server(v_rec, c_id);
      reset role;
      r := r || array['servidor (service_role)', 'dados_dossie_server pedido por quem não é parte', m_parte, 'gerou'];
    exception when others then
      r := r || array['servidor (service_role)', 'dados_dossie_server pedido por quem não é parte', m_parte, sqlerrm];
    end;
    reset role;

    begin
      set role service_role;
      perform public.dados_dossie_server(v_rec_aberta, a_id);
      reset role;
      r := r || array['servidor (service_role)', 'dados_dossie_server de reclamação ainda aberta', m_status, 'gerou'];
    exception when others then
      r := r || array['servidor (service_role)', 'dados_dossie_server de reclamação ainda aberta', m_status, sqlerrm];
    end;
    reset role;

    begin
      set role service_role;
      perform public.dados_dossie_server(-1, b_id);
      reset role;
      r := r || array['servidor (service_role)', 'dados_dossie_server de reclamação que não existe', m_nao_existe, 'gerou'];
    exception when others then
      r := r || array['servidor (service_role)', 'dados_dossie_server de reclamação que não existe', m_nao_existe, sqlerrm];
    end;
    reset role;

    begin
      set role service_role;
      v_dados := public.dados_dossie_server(v_rec, b_id);
      v_dados_a := public.dados_dossie_server(v_rec, a_id);
      v_dados2 := public.dados_dossie_server(v_rec2, b_id);
      reset role;
      r := r || array['servidor (service_role)', 'dados_dossie_server da reclamação sem acordo (locatário, locador e pedido sem anexo)', 'gerou', 'gerou'];
    exception when others then
      r := r || array['servidor (service_role)', 'dados_dossie_server da reclamação sem acordo (locatário, locador e pedido sem anexo)', 'gerou', sqlerrm];
    end;
    reset role;

    -- Conferências do resultado, como postgres.
    select coalesce(string_agg(k, ', ' order by k collate "C"), '(nulo)') into v_txt
    from jsonb_object_keys(coalesce(v_dados, '{}'::jsonb)) k;
    r := r || array['servidor (service_role)', 'Chaves do resultado',
                    'contrato, gerado_para, idreclamacao, idsolicitacao, item, linha_do_tempo, mensagens, mensagens_ate, partes, propostas, provas, reclamacoes',
                    v_txt];

    r := r || array['servidor (service_role)', 'Quem pediu (papel / id)',
                    'locatario / ' || b_id || ' e locador / ' || a_id,
                    coalesce(v_dados -> 'gerado_para' ->> 'papel', '(nulo)') || ' / '
                      || coalesce(v_dados -> 'gerado_para' ->> 'id', '(nulo)') || ' e '
                      || coalesce(v_dados_a -> 'gerado_para' ->> 'papel', '(nulo)') || ' / '
                      || coalesce(v_dados_a -> 'gerado_para' ->> 'id', '(nulo)')];

    v_anexo := v_dados -> 'partes' ->> 'anexo_identificacao';
    r := r || array['servidor (service_role)', 'Partes: anexo com o CPF mascarado das duas partes',
                    'mascarado',
                    case
                      when v_anexo is null then '(sem anexo)'
                      when v_anexo like '%' || privado.mascarar_cpf(a_cpf) || '%'
                       and v_anexo like '%' || privado.mascarar_cpf(b_cpf) || '%' then 'mascarado'
                      else v_anexo
                    end];

    r := r || array['servidor (service_role)', 'Nenhum CPF completo nem anexo completo no resultado',
                    'nenhum',
                    case
                      when v_dados is null then '(nulo)'
                      when v_dados::text like '%' || a_cpf || '%' or v_dados::text like '%' || b_cpf || '%'
                        or v_dados::text like '%' || privado.formatar_cpf(a_cpf) || '%'
                        or v_dados::text like '%' || privado.formatar_cpf(b_cpf) || '%' then 'CPF completo'
                      when v_dados::text like '%anexo_completo%'
                        or v_dados::text like '%enc:v1:%' then 'anexo completo'
                      else 'nenhum'
                    end];

    select coalesce(string_agg(k, ', ' order by k collate "C"), '(nulo)') into v_txt
    from jsonb_object_keys(coalesce(v_dados -> 'contrato' -> 'aceites', '{}'::jsonb)) k;
    r := r || array['servidor (service_role)', 'Contrato: hash gravado e aceites sem IP',
                    'igual / locador_em, locador_ip_registrado, locatario_em, locatario_ip_registrado',
                    case when (v_dados -> 'contrato' ->> 'hash')
                              = (select c.hash_sha256 from public.contrato_aluguel c where c.idsolicitacao = v_sol)
                         then 'igual' else coalesce(v_dados -> 'contrato' ->> 'hash', '(nulo)') end
                      || ' / ' || v_txt];

    r := r || array['servidor (service_role)', 'Mensagens só até o fim da reclamação',
                    '1 / Mensagem de teste antes do fim da reclamação',
                    coalesce(jsonb_array_length(v_dados -> 'mensagens')::text, '(nulo)') || ' / '
                      || coalesce(v_dados -> 'mensagens' -> 0 ->> 'texto', '(nenhuma)')];

    r := r || array['servidor (service_role)', 'Só provas registradas (quantas / autor / momento / sha256)',
                    '1 / locador / entrega / ' || repeat('cd', 32),
                    coalesce(jsonb_array_length(v_dados -> 'provas')::text, '(nulo)') || ' / '
                      || coalesce(v_dados -> 'provas' -> 0 ->> 'autor', '(nenhuma)') || ' / '
                      || coalesce(v_dados -> 'provas' -> 0 ->> 'momento', '(nenhuma)') || ' / '
                      || coalesce(v_dados -> 'provas' -> 0 ->> 'sha256', '(nenhuma)')];

    r := r || array['servidor (service_role)', 'Propostas e reclamações do aluguel (as duas reclamações)',
                    '1 proposta(s) / 2 reclamação(ões)',
                    coalesce(jsonb_array_length(v_dados -> 'propostas')::text, '(nulo)') || ' proposta(s) / '
                      || coalesce(jsonb_array_length(v_dados -> 'reclamacoes')::text, '(nulo)') || ' reclamação(ões)'];

    select 'pedido ' || count(*) filter (where e ->> 'evento' = 'pedido')
           || ', reclamacao_aberta ' || count(*) filter (where e ->> 'evento' = 'reclamacao_aberta')
           || ', reclamacao_encerrada ' || count(*) filter (where e ->> 'evento' = 'reclamacao_encerrada')
      into v_txt
    from jsonb_array_elements(coalesce(v_dados -> 'linha_do_tempo', '[]'::jsonb)) e;
    r := r || array['servidor (service_role)', 'Linha do tempo com o pedido e as duas reclamações',
                    'pedido 1, reclamacao_aberta 2, reclamacao_encerrada 1', v_txt];

    r := r || array['servidor (service_role)', 'Pedido sem anexo: o dossiê gera o anexo (mascarado) antes',
                    'gerado e mascarado',
                    case
                      when (v_dados2 -> 'partes' ->> 'anexo_identificacao') like '%' || privado.mascarar_cpf(b_cpf) || '%'
                       and exists (select 1 from public.contrato_aluguel c
                                   where c.idsolicitacao = v_sol2 and c.anexo_identificacao is not null)
                        then 'gerado e mascarado'
                      when v_dados2 is null then '(nulo)'
                      else 'não gerado (veja o aviso no log do Postgres; cpf_chave no Vault?)'
                    end];

    -- registrar_dossie_server
    begin
      set role service_role;
      perform public.registrar_dossie_server(v_rec, b_id, 'abc');
      reset role;
      r := r || array['servidor (service_role)', 'registrar_dossie_server com hash inválido', m_hash, 'registrou'];
    exception when others then
      r := r || array['servidor (service_role)', 'registrar_dossie_server com hash inválido', m_hash, sqlerrm];
    end;
    reset role;

    begin
      set role service_role;
      perform public.registrar_dossie_server(v_rec, c_id, v_hash);
      reset role;
      r := r || array['servidor (service_role)', 'registrar_dossie_server por quem não é parte', m_parte, 'registrou'];
    exception when others then
      r := r || array['servidor (service_role)', 'registrar_dossie_server por quem não é parte', m_parte, sqlerrm];
    end;
    reset role;

    begin
      set role service_role;
      perform public.registrar_dossie_server(v_rec_aberta, a_id, v_hash);
      reset role;
      r := r || array['servidor (service_role)', 'registrar_dossie_server de reclamação ainda aberta', m_status, 'registrou'];
    exception when others then
      r := r || array['servidor (service_role)', 'registrar_dossie_server de reclamação ainda aberta', m_status, sqlerrm];
    end;
    reset role;

    begin
      set role service_role;
      perform public.registrar_dossie_server(v_rec, b_id, v_hash);
      reset role;
      select count(*) into v_n
      from public.dossie_gerado d
      where d.idreclamacao = v_rec and d.idusuario = b_id and d.hash_sha256 = v_hash;
      r := r || array['servidor (service_role)', 'registrar_dossie_server grava o hash do PDF', '1', v_n::text];
    exception when others then
      r := r || array['servidor (service_role)', 'registrar_dossie_server grava o hash do PDF', '1', 'erro: ' || sqlerrm];
    end;
    reset role;

    -- Limite: 10 dossiês da mesma reclamação pela mesma pessoa na última hora.
    insert into public.dossie_gerado (idreclamacao, idusuario, hash_sha256)
    select v_rec, b_id, v_hash from generate_series(1, 9);

    begin
      set role service_role;
      perform public.dados_dossie_server(v_rec, b_id);
      reset role;
      r := r || array['servidor (service_role)', 'dados_dossie_server depois de 10 dossiês na última hora', m_limite, 'gerou'];
    exception when others then
      r := r || array['servidor (service_role)', 'dados_dossie_server depois de 10 dossiês na última hora', m_limite, sqlerrm];
    end;
    reset role;

    begin
      set role service_role;
      perform public.dados_dossie_server(v_rec, a_id);
      reset role;
      r := r || array['servidor (service_role)', 'Limite é por pessoa: a outra parte ainda gera', 'gerou', 'gerou'];
    exception when others then
      r := r || array['servidor (service_role)', 'Limite é por pessoa: a outra parte ainda gera', 'gerou', sqlerrm];
    end;
    reset role;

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

  for i in 1 .. coalesce(array_length(r, 1), 0) / 4 loop
    insert into resultado_dossie values (
      100 + i, '1. Dossiê da reclamação',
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
insert into resultado_dossie
select s.n * 100 + 99, s.secao, 'script', 'Seção ' || s.n || ' executada até o fim', 'ok', 'ausente', 'FALHOU'
from (values (1, '1. Dossiê da reclamação')) as s(n, secao)
where not exists (
  select 1 from resultado_dossie x
  where x.secao = s.secao and x.teste = 'Seção ' || s.n || ' executada até o fim'
);

select secao, papel, teste, esperado, obtido, situacao
from resultado_dossie
order by ordem;
