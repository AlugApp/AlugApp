-- =============================================================================
-- Teste da reputação e da denúncia de avaliação (Entrega 4)
-- =============================================================================
-- Rodar no Supabase: SQL Editor > New query > colar tudo > Run, depois de
-- aplicar, nesta ordem, as migrations da Entrega 3 (20261223 a 20261226:
-- reclamacao e solicitacao_aluguel.recebido_em), 20261230_reputacao_factual.sql
-- e 20261231_denuncia_avaliacao.sql. A seção 1 depende da Entrega 3 e da
-- 20261230; a seção 2, só da 20261231.
-- Simula os papéis com os mesmos mecanismos da API (role + JWT):
--   * visitante (anon)
--   * usuários logados (não administradores, não banidos) criados pelo próprio
--     script; o administrador é simulado pelo JWT de um deles.
-- O script só cria e altera linhas próprias: usuários de teste (auth.users e
-- users, e-mail @exemplo.invalid, CPF válido gerado aqui), anúncios, pedidos
-- (com o contrato aceito pelo locatário de teste, como no app, ou gravados
-- pelo servidor sem contrato), reclamações desses pedidos, avaliações e
-- denúncias dessas avaliações. Nenhuma linha que já existe é alterada (nem
-- avaliações reais).
-- Cada seção roda dentro de um sub-bloco que termina com errcode 'P0001' e é
-- desfeito, então nada fica gravado, mesmo que algo falhe. Pode rodar em
-- produção.
-- Resultado: tabela com uma linha por teste (OK / FALHOU), na ordem das seções.
-- Cada seção termina com a linha "Seção N executada até o fim" (esperado ok).
-- Se a seção parou no meio, essa linha traz o erro; se a linha nem existir, o
-- fim do script a grava como "ausente" (FALHOU).
-- Pré-requisito: pelo menos 1 categoria.
--
-- Seções (cada uma é um bloco do $$ ... $$ e numera a partir de N*100):
--   1. Reputação factual (20261230_reputacao_factual; precisa da Entrega 3)
--   2. Denúncia de avaliação (20261231_denuncia_avaliacao)
--
-- Fica de fora até a Entrega 3: o caso "denúncia decidida há 5 anos e 1 dia
-- some no job". O job job_apagar_registros_vencidos() é criado pela Entrega 3
-- e ainda não existe.
-- Fora da seção 1: "CPF não informado". users.cpf é obrigatório e o gatilho
-- de users sempre preenche cpf_hash, então não há como criar aqui uma conta
-- ativa sem ele; a frase é testada no Jest (AUT-234).
-- =============================================================================

create temp table if not exists resultado_reputacao (
  ordem int, secao text, papel text, teste text, esperado text, obtido text, situacao text
);
truncate resultado_reputacao;

-- Devolve um CPF válido (só dígitos) que nenhum perfil usa. Rodar como postgres
-- (lê privado.cpf_valido e privado.hash_cpf). Cópia da de teste_base_legal.sql.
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
-- CPF (só dígitos, válido e que nenhum outro perfil usa). Cópia da de
-- teste_base_legal.sql (lá ela também tem p_com_cpf, que não muda nada).
-- Em produção, users tem NOT NULL em "fullName", email, cpf, "birthDate",
-- phone, gender, created_at e is_banned. Nenhum gatilho de INSERT em
-- auth.users cria o perfil; o perfil é inserido aqui, como postgres.
-- Só é chamada, como postgres, dentro dos sub-blocos desfeitos das seções.
-- Funções temporárias: somem quando a sessão termina.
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
  o_email := 'teste.reputacao.' || replace(o_auth::text, '-', '') || '@exemplo.invalid';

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

-- Texto curto do jsonb de reputacao_factual (nulo vira 'nulo').
create or replace function pg_temp.teste_rep(p jsonb)
returns text
language sql
immutable
as $$
  select case
           when p is null then 'nulo'
           else 'realizados ' || coalesce(p ->> 'alugueis_realizados', '?')
                || ' / acordos ' || coalesce(p ->> 'acordos_descumpridos', '?')
                || ' / quitados ' || coalesce(p ->> 'acordos_quitados_depois', '?')
                || ' / cpf ' || case p ->> 'cpf_informado' when 'true' then 'sim'
                                                           when 'false' then 'não'
                                                           else '?' end
         end
$$;

-- Reputação de p_ids vista por uma pessoa logada (p_auth), como no app:
-- 'rótulo: realizados n / acordos n / quitados n / cpf sim | ...'.
-- Chamada como postgres; volta como postgres e sem JWT.
create or replace function pg_temp.teste_rep_vista(p_rotulos text[], p_ids bigint[], p_auth uuid, p_email text)
returns text
language plpgsql
as $$
declare
  v_j   jsonb[] := '{}';
  v_txt text := '';
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_auth, 'role', 'authenticated', 'email', p_email)::text, false);
  perform set_config('request.jwt.claim.sub', p_auth::text, false);
  set role authenticated;
  for k in 1 .. array_length(p_ids, 1) loop
    v_j := array_append(v_j, public.reputacao_factual(p_ids[k]));
  end loop;
  reset role;
  perform set_config('request.jwt.claims', '', false);
  perform set_config('request.jwt.claim.sub', '', false);

  for k in 1 .. array_length(p_ids, 1) loop
    v_txt := v_txt || case when k > 1 then ' | ' else '' end
             || p_rotulos[k] || ': ' || pg_temp.teste_rep(v_j[k]);
  end loop;
  return v_txt;
end;
$$;

-- O locatário pede o anúncio pelo app: vê a prévia do contrato e grava o
-- pedido com o hash dela (o contrato nasce no pedido, no modelo vigente).
-- Chamada como postgres; volta como postgres e sem JWT. Devolve o pedido.
create or replace function pg_temp.teste_pedir(
  p_item integer, p_idlocador bigint, p_idlocatario bigint, p_auth uuid, p_email text,
  p_ini date, p_fim date
)
returns integer
language plpgsql
as $$
declare
  v_prev jsonb;
  v_sol  integer;
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_auth, 'role', 'authenticated', 'email', p_email)::text, false);
  perform set_config('request.jwt.claim.sub', p_auth::text, false);
  set role authenticated;

  v_prev := public.previa_contrato(p_item, p_ini, p_fim);
  insert into public.solicitacao_aluguel (iditem, idlocador, idlocatario, data_inicio_prevista,
                                          data_fim_prevista, valor_total_previsto, status, hash_contrato_visto)
  values (p_item, p_idlocador, p_idlocatario, p_ini, p_fim, 75, 'pendente', v_prev ->> 'hash')
  returning idsolicitacao into v_sol;

  reset role;
  perform set_config('request.jwt.claims', '', false);
  perform set_config('request.jwt.claim.sub', '', false);
  return v_sol;
end;
$$;

-- O servidor (postgres) leva o aluguel pelos status, em ordem, até p_ate.
-- Na passagem por em_andamento o gatilho de marcos da Entrega 3 grava
-- recebido_em; se não gravou, grava aqui, como o servidor (o que se testa é a
-- leitura de recebido_em pela reputação).
create or replace function pg_temp.teste_avancar(p_sol integer, p_ate text)
returns void
language plpgsql
as $$
declare
  v_ordem text[] := array['aprovado', 'aguardando_entrega', 'em_andamento', 'aguardando_devolucao', 'concluido'];
  v_st    text;
begin
  if not (p_ate = any (v_ordem)) then
    raise exception 'teste_avancar: status % fora da ordem', p_ate;
  end if;
  foreach v_st in array v_ordem loop
    update public.solicitacao_aluguel set status = v_st where idsolicitacao = p_sol;
    if v_st = 'em_andamento' then
      update public.solicitacao_aluguel set recebido_em = now()
      where idsolicitacao = p_sol and recebido_em is null;
    end if;
    exit when v_st = p_ate;
  end loop;
end;
$$;

-- Reclamação gravada pelo servidor como o rito da Entrega 3 deixaria: aberta
-- (aluguel em em_reclamacao), encerrada em p_status (com o valor do acordo
-- nos status de acordo e, se p_quitada, quitado_em) e aluguel concluído.
-- Colunas de public.reclamacao conforme o plano da Entrega 3 (Task 2) e a
-- seção 5.3 do spec. Se a tabela final tiver outra coluna obrigatória, o erro
-- aparece na linha do cenário.
create or replace function pg_temp.teste_reclamar(
  p_sol integer, p_aberta_por text, p_motivos text[], p_status text, p_quitada boolean
)
returns void
language plpgsql
as $$
begin
  insert into public.reclamacao (idsolicitacao, aberta_por, motivos, descricao, teto_centavos, status)
  values (p_sol, p_aberta_por, p_motivos, 'Reclamação de teste da reputação', 7500, 'aberta');

  update public.solicitacao_aluguel set status = 'em_reclamacao' where idsolicitacao = p_sol;

  update public.reclamacao
     set status                  = p_status,
         valor_acordado_centavos = case when p_status in ('acordo_cumprido', 'acordo_descumprido') then 5000 end,
         quitado_em              = case when p_quitada then now() end,
         encerrada_em            = now()
   where idsolicitacao = p_sol
     and aberta_por = p_aberta_por;

  update public.solicitacao_aluguel set status = 'concluido' where idsolicitacao = p_sol;
end;
$$;

-- ============================================================================
-- 1. Reputação factual
-- ============================================================================
-- Usuários: A (locador, dono do anúncio), B (locatário), C (quem olha o
-- selo, logado) e X (anonimizado no fim). Cada cenário cria os pedidos e
-- reclamações dele num sub-bloco desfeito, então um não soma no outro. Quem
-- olha é sempre C, pela função com o JWT dele (como o app).
-- Esperado em cada cenário: 'A: <reputação do locador> | B: <do locatário>'.
do $$
declare
  a_id bigint; a_auth uuid; a_email text; a_cpf text;
  b_id bigint; b_auth uuid; b_email text; b_cpf text;
  c_id bigint; c_auth uuid; c_email text; c_cpf text;
  x_id bigint; x_auth uuid; x_email text; x_cpf text;
  v_cat integer;
  v_item integer; v_sol integer; v_sol2 integer;
  v_ini date; v_fim date;
  v_txt text;
  r text[] := '{}';
  v_zero   constant text := 'realizados 0 / acordos 0 / quitados 0 / cpf sim';
  v_um     constant text := 'realizados 1 / acordos 0 / quitados 0 / cpf sim';
begin
  select c.idcategoria into v_cat
  from public.categoria c
  order by c.idcategoria limit 1;

  if v_cat is null then
    raise exception 'É necessária 1 categoria para o teste';
  end if;

  v_ini := public.hoje_brasilia() + 10;
  v_fim := v_ini + 3;

  begin
    -- -------------------------------------------------------------- preparação
    reset role;
    perform set_config('request.jwt.claims', '', false);
    perform set_config('request.jwt.claim.sub', '', false);

    select * into a_id, a_auth, a_email, a_cpf from pg_temp.teste_criar_usuario('Ana Teste Reputação');
    select * into b_id, b_auth, b_email, b_cpf from pg_temp.teste_criar_usuario('Bruno Teste Reputação');
    select * into c_id, c_auth, c_email, c_cpf from pg_temp.teste_criar_usuario('Carla Teste Reputação');
    select * into x_id, x_auth, x_email, x_cpf from pg_temp.teste_criar_usuario('Xavier Teste Reputação');

    -- Conta Mercado Pago ativa do locador, como num anúncio de verdade.
    insert into privado.contas_recebedor (idusuario, gateway, external_account_id, status)
    values (a_id, 'mercadopago', 'teste-reputacao-' || a_id, 'ativa');

    insert into public.item (nome, descricao, idcategoria, valor_aluguel_diario, idlocador, estado,
                             valor_reposicao, aviso_sem_caucao_aceito_em, disponivel)
    values ('Furadeira teste reputação', 'teste', v_cat, 25, a_auth, 'Novo', 1500, now(), true)
    returning iditem into v_item;

    -- -------------------------------------------------------------- visitante
    perform set_config('request.jwt.claims', '{"role":"anon"}', false);
    perform set_config('request.jwt.claim.sub', '', false);
    set role anon;

    begin
      begin
        perform public.reputacao_factual(a_id);
        raise exception using errcode = 'P0001', message = 'executou';
      end;
    exception
      when insufficient_privilege then
        r := r || array['anon', 'Executar reputacao_factual', 'bloqueado',
                        case when sqlerrm like 'permission denied%' then 'bloqueado' else sqlerrm end];
      when others then
        r := r || array['anon', 'Executar reputacao_factual', 'bloqueado', sqlerrm];
    end;

    reset role;
    perform set_config('request.jwt.claims', '', false);

    -- ------------------------------------------------------ contas sem aluguel
    begin
      v_txt := pg_temp.teste_rep_vista(array['A', 'B'], array[a_id, b_id], c_auth, c_email);
      r := r || array['usuário C', 'Contas novas, sem aluguel',
                      'A: ' || v_zero || ' | B: ' || v_zero, v_txt];
    exception when others then
      r := r || array['usuário C', 'Contas novas, sem aluguel',
                      'A: ' || v_zero || ' | B: ' || v_zero, 'erro: ' || sqlerrm];
    end;

    -- -------------------------- aluguel concluído que passou por em_andamento
    begin
      begin
        v_sol := pg_temp.teste_pedir(v_item, a_id, b_id, b_auth, b_email, v_ini, v_fim);
        perform pg_temp.teste_avancar(v_sol, 'concluido');
        select case when s.recebido_em is not null then 'com recebido_em' else 'sem recebido_em' end
          into v_txt
        from public.solicitacao_aluguel s where s.idsolicitacao = v_sol;
        v_txt := v_txt || ' / ' || pg_temp.teste_rep_vista(array['A', 'B'], array[a_id, b_id], c_auth, c_email);
        raise exception using errcode = 'P0001', message = v_txt;
      end;
    exception when others then
      r := r || array['usuário C', 'Aluguel concluído que passou por em_andamento (conta para os dois)',
                      'com recebido_em / A: ' || v_um || ' | B: ' || v_um, sqlerrm];
    end;

    -- ------------------- aluguel antigo: concluído sem recebido_em e sem reclamação
    begin
      begin
        insert into public.solicitacao_aluguel (iditem, idlocador, idlocatario, data_inicio_prevista,
                                                data_fim_prevista, valor_total_previsto, status)
        values (v_item, a_id, b_id, v_ini, v_fim, 75, 'pendente')
        returning idsolicitacao into v_sol;
        update public.solicitacao_aluguel set status = 'concluido' where idsolicitacao = v_sol;
        select case when s.recebido_em is not null then 'com recebido_em' else 'sem recebido_em' end
          into v_txt
        from public.solicitacao_aluguel s where s.idsolicitacao = v_sol;
        v_txt := v_txt || ' / ' || pg_temp.teste_rep_vista(array['A', 'B'], array[a_id, b_id], c_auth, c_email);
        raise exception using errcode = 'P0001', message = v_txt;
      end;
    exception when others then
      r := r || array['usuário C', 'Aluguel antigo concluído, sem recebido_em e sem reclamação (conta)',
                      'sem recebido_em / A: ' || v_um || ' | B: ' || v_um, sqlerrm];
    end;

    -- ------------------------------------------- dois aluguéis do mesmo par
    begin
      begin
        v_sol := pg_temp.teste_pedir(v_item, a_id, b_id, b_auth, b_email, v_ini, v_fim);
        perform pg_temp.teste_avancar(v_sol, 'concluido');
        insert into public.solicitacao_aluguel (iditem, idlocador, idlocatario, data_inicio_prevista,
                                                data_fim_prevista, valor_total_previsto, status)
        values (v_item, a_id, b_id, v_ini + 20, v_fim + 20, 75, 'pendente')
        returning idsolicitacao into v_sol2;
        update public.solicitacao_aluguel set status = 'concluido' where idsolicitacao = v_sol2;
        raise exception using errcode = 'P0001',
          message = pg_temp.teste_rep_vista(array['A', 'B'], array[a_id, b_id], c_auth, c_email);
      end;
    exception when others then
      r := r || array['usuário C', 'Dois aluguéis concluídos',
                      'A: realizados 2 / acordos 0 / quitados 0 / cpf sim | B: realizados 2 / acordos 0 / quitados 0 / cpf sim',
                      sqlerrm];
    end;

    -- ---------- encerrado por reclamação do locatário antes de receber o item
    begin
      begin
        v_sol := pg_temp.teste_pedir(v_item, a_id, b_id, b_auth, b_email, v_ini, v_fim);
        perform pg_temp.teste_avancar(v_sol, 'aguardando_entrega');
        perform pg_temp.teste_reclamar(v_sol, 'locatario', array['nao_entregue'], 'sem_acordo', false);
        select s.status || ' / '
               || case when s.recebido_em is not null then 'com recebido_em' else 'sem recebido_em' end
          into v_txt
        from public.solicitacao_aluguel s where s.idsolicitacao = v_sol;
        v_txt := v_txt || ' / ' || pg_temp.teste_rep_vista(array['A', 'B'], array[a_id, b_id], c_auth, c_email);
        raise exception using errcode = 'P0001', message = v_txt;
      end;
    exception when others then
      r := r || array['usuário C', 'Concluído por reclamação nao_entregue, sem recebido_em (não conta)',
                      'concluido / sem recebido_em / A: ' || v_zero || ' | B: ' || v_zero, sqlerrm];
    end;

    -- ------------------------------------------- canal de moderação concluído
    -- Uma linha nova com eh_moderacao não entra no banco: o gatilho
    -- fn_solicitacao_validar_insert grava o status 'moderacao', que a lista de
    -- status recusa. Para conferir o filtro, um aluguel concluído (com
    -- recebido_em, que contaria) é marcado como de moderação, como postgres.
    begin
      begin
        v_sol := pg_temp.teste_pedir(v_item, a_id, b_id, b_auth, b_email, v_ini, v_fim);
        perform pg_temp.teste_avancar(v_sol, 'concluido');
        update public.solicitacao_aluguel set eh_moderacao = true where idsolicitacao = v_sol;
        raise exception using errcode = 'P0001',
          message = pg_temp.teste_rep_vista(array['A', 'B'], array[a_id, b_id], c_auth, c_email);
      end;
    exception when others then
      r := r || array['usuário C', 'Canal de moderação (eh_moderacao) concluído (não conta)',
                      'A: ' || v_zero || ' | B: ' || v_zero, sqlerrm];
    end;

    -- ------------------------------------------------------- pedido cancelado
    begin
      begin
        v_sol := pg_temp.teste_pedir(v_item, a_id, b_id, b_auth, b_email, v_ini, v_fim);
        update public.solicitacao_aluguel set status = 'cancelado' where idsolicitacao = v_sol;
        raise exception using errcode = 'P0001',
          message = pg_temp.teste_rep_vista(array['A', 'B'], array[a_id, b_id], c_auth, c_email);
      end;
    exception when others then
      r := r || array['usuário C', 'Pedido cancelado (não conta)',
                      'A: ' || v_zero || ' | B: ' || v_zero, sqlerrm];
    end;

    -- ------------- acordo descumprido em reclamação aberta pelo locador (dano)
    -- Quem paga é o locatário: conta para B, não para A.
    begin
      begin
        v_sol := pg_temp.teste_pedir(v_item, a_id, b_id, b_auth, b_email, v_ini, v_fim);
        perform pg_temp.teste_avancar(v_sol, 'aguardando_devolucao');
        perform pg_temp.teste_reclamar(v_sol, 'locador', array['dano'], 'acordo_descumprido', false);
        raise exception using errcode = 'P0001',
          message = pg_temp.teste_rep_vista(array['A', 'B'], array[a_id, b_id], c_auth, c_email);
      end;
    exception when others then
      r := r || array['usuário C', 'Acordo descumprido, reclamação aberta pelo locador (conta para o locatário)',
                      'A: ' || v_um || ' | B: realizados 1 / acordos 1 / quitados 0 / cpf sim', sqlerrm];
    end;

    -- ------------------------------------------- o mesmo, quitado depois
    begin
      begin
        v_sol := pg_temp.teste_pedir(v_item, a_id, b_id, b_auth, b_email, v_ini, v_fim);
        perform pg_temp.teste_avancar(v_sol, 'aguardando_devolucao');
        perform pg_temp.teste_reclamar(v_sol, 'locador', array['dano'], 'acordo_descumprido', true);
        raise exception using errcode = 'P0001',
          message = pg_temp.teste_rep_vista(array['A', 'B'], array[a_id, b_id], c_auth, c_email);
      end;
    exception when others then
      r := r || array['usuário C', 'Acordo descumprido e quitado depois (continua contando, com a quitação)',
                      'A: ' || v_um || ' | B: realizados 1 / acordos 1 / quitados 1 / cpf sim', sqlerrm];
    end;

    -- ---------- acordo descumprido em reclamação aberta pelo locatário (nao_funciona)
    -- Quem paga é o locador: conta para A. O aluguel não conta (não recebeu).
    begin
      begin
        v_sol := pg_temp.teste_pedir(v_item, a_id, b_id, b_auth, b_email, v_ini, v_fim);
        perform pg_temp.teste_avancar(v_sol, 'aguardando_entrega');
        perform pg_temp.teste_reclamar(v_sol, 'locatario', array['nao_funciona'], 'acordo_descumprido', false);
        raise exception using errcode = 'P0001',
          message = pg_temp.teste_rep_vista(array['A', 'B'], array[a_id, b_id], c_auth, c_email);
      end;
    exception when others then
      r := r || array['usuário C', 'Acordo descumprido, reclamação aberta pelo locatário (conta para o locador)',
                      'A: realizados 0 / acordos 1 / quitados 0 / cpf sim | B: ' || v_zero, sqlerrm];
    end;

    -- ----------------------------------------------------- acordo cumprido
    begin
      begin
        v_sol := pg_temp.teste_pedir(v_item, a_id, b_id, b_auth, b_email, v_ini, v_fim);
        perform pg_temp.teste_avancar(v_sol, 'aguardando_devolucao');
        perform pg_temp.teste_reclamar(v_sol, 'locador', array['dano'], 'acordo_cumprido', false);
        raise exception using errcode = 'P0001',
          message = pg_temp.teste_rep_vista(array['A', 'B'], array[a_id, b_id], c_auth, c_email);
      end;
    exception when others then
      r := r || array['usuário C', 'Acordo cumprido (não conta como descumprido)',
                      'A: ' || v_um || ' | B: ' || v_um, sqlerrm];
    end;

    -- ------------------------------------------------- conta anonimizada
    begin
      begin
        perform privado.anonimizar_usuario(x_id);
        raise exception using errcode = 'P0001',
          message = pg_temp.teste_rep_vista(array['X'], array[x_id], c_auth, c_email);
      end;
    exception when others then
      r := r || array['usuário C', 'Conta anonimizada (o selo não aparece)', 'X: nulo', sqlerrm];
    end;

    -- ------------------------------------------------- conta que não existe
    begin
      v_txt := pg_temp.teste_rep_vista(array['inexistente'], array[-1::bigint], c_auth, c_email);
      r := r || array['usuário C', 'Conta que não existe', 'inexistente: nulo', v_txt];
    exception when others then
      r := r || array['usuário C', 'Conta que não existe', 'inexistente: nulo', 'erro: ' || sqlerrm];
    end;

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
    insert into resultado_reputacao values (
      100 + i, '1. Reputação factual',
      r[(i - 1) * 4 + 1], r[(i - 1) * 4 + 2], r[(i - 1) * 4 + 3], r[(i - 1) * 4 + 4],
      case when r[(i - 1) * 4 + 3] = r[(i - 1) * 4 + 4] then 'OK' else 'FALHOU' end
    );
  end loop;
exception when others then
  reset role;
  raise;
end $$;

-- ============================================================================
-- 2. Denúncia de avaliação
-- ============================================================================
-- Usuários (todos com CPF, como em produção): A (locador) e B (locatário) de
-- um aluguel concluído sem contrato, com a avaliação av1 (de B sobre A) e av2
-- (de A sobre B); C e D denunciam; E é o administrador (simulado pelo JWT);
-- F, G e H denunciam e depois são excluídos pelo Admin, excluem a própria
-- conta ou são anonimizados; I está bloqueado (is_banned). Tudo criado aqui e
-- desfeito no fim. A denúncia de C sobre av1 fica do começo ao fim; os
-- cenários que mudam o estado (decisões do Admin, exclusões, limite diário)
-- rodam em sub-blocos desfeitos, então um não interfere no outro. As
-- mensagens esperadas são cópias das da migration 20261231 (e de 20261213,
-- para a conta bloqueada).
do $$
declare
  a_id bigint; a_auth uuid; a_email text; a_cpf text;
  b_id bigint; b_auth uuid; b_email text; b_cpf text;
  c_id bigint; c_auth uuid; c_email text; c_cpf text;
  d_id bigint; d_auth uuid; d_email text; d_cpf text;
  e_id bigint; e_auth uuid; e_email text; e_cpf text;
  f_id bigint; f_auth uuid; f_email text; f_cpf text;
  g_id bigint; g_auth uuid; g_email text; g_cpf text;
  h_id bigint; h_auth uuid; h_email text; h_cpf text;
  i_id bigint; i_auth uuid; i_email text; i_cpf text;
  v_cat integer;
  v_item integer; v_sol integer;
  v_ini date; v_fim date;
  v_av1 integer; v_av2 integer;
  v_nota1 numeric; v_coment1 text;
  v_den_c bigint; v_den_d bigint; v_den bigint;
  v_n bigint; v_total bigint;
  v_ret text; v_txt text;
  r text[] := '{}';
  m_acesso      constant text := 'Acesso restrito a administradores';
  m_bloqueada   constant text := 'Sua conta está bloqueada. Fale com o suporte do AlugApp.';
  m_repetida    constant text := 'Você já denunciou esta avaliação.';
  m_propria     constant text := 'Você não pode denunciar a própria avaliação.';
  m_limite      constant text := 'Você atingiu o limite de denúncias por hoje.';
  m_descreva    constant text := 'Descreva o motivo da denúncia.';
  m_detalhe     constant text := 'O detalhe pode ter até 500 caracteres.';
  m_inexistente constant text := 'Avaliação não encontrada.';
  m_escolha     constant text := 'Escolha o motivo da denúncia.';
  m_informe     constant text := 'Informe o motivo.';
  m_decisao     constant text := 'Decisão inválida.';
  m_analisada   constant text := 'Esta denúncia já foi analisada.';
  m_motivo_rem  constant text := 'Ofensiva: viola os Termos';
  m_motivo_man  constant text := 'Crítica ao aluguel, não viola os Termos';
begin
  select c.idcategoria into v_cat
  from public.categoria c
  order by c.idcategoria limit 1;

  if v_cat is null then
    raise exception 'É necessária 1 categoria para o teste';
  end if;

  v_ini := public.hoje_brasilia() + 10;
  v_fim := v_ini + 3;

  begin
    -- -------------------------------------------------------------- preparação
    reset role;
    perform set_config('request.jwt.claims', '', false);
    perform set_config('request.jwt.claim.sub', '', false);

    select * into a_id, a_auth, a_email, a_cpf from pg_temp.teste_criar_usuario('Ana Teste Denúncia');
    select * into b_id, b_auth, b_email, b_cpf from pg_temp.teste_criar_usuario('Bruno Teste Denúncia');
    select * into c_id, c_auth, c_email, c_cpf from pg_temp.teste_criar_usuario('Carla Teste Denúncia');
    select * into d_id, d_auth, d_email, d_cpf from pg_temp.teste_criar_usuario('Davi Teste Denúncia');
    select * into e_id, e_auth, e_email, e_cpf from pg_temp.teste_criar_usuario('Elisa Teste Denúncia');
    select * into f_id, f_auth, f_email, f_cpf from pg_temp.teste_criar_usuario('Fábio Teste Denúncia');
    select * into g_id, g_auth, g_email, g_cpf from pg_temp.teste_criar_usuario('Gabi Teste Denúncia');
    select * into h_id, h_auth, h_email, h_cpf from pg_temp.teste_criar_usuario('Hugo Teste Denúncia');
    select * into i_id, i_auth, i_email, i_cpf from pg_temp.teste_criar_usuario('Iara Teste Denúncia');

    -- I: conta bloqueada.
    update public.users set is_banned = true where id = i_id;

    -- Aluguel de B no anúncio de A, gravado e concluído pelo servidor (sem
    -- contrato), e as duas avaliações dele, gravadas pelo servidor.
    insert into public.item (nome, descricao, idcategoria, valor_aluguel_diario, idlocador, estado,
                             valor_reposicao, aviso_sem_caucao_aceito_em, disponivel)
    values ('Furadeira teste denúncia', 'teste', v_cat, 25, a_auth, 'Novo', 1500, now(), true)
    returning iditem into v_item;

    insert into public.solicitacao_aluguel (iditem, idlocador, idlocatario, data_inicio_prevista,
                                            data_fim_prevista, valor_total_previsto, status)
    values (v_item, a_id, b_id, v_ini, v_fim, 75, 'pendente')
    returning idsolicitacao into v_sol;
    update public.solicitacao_aluguel set status = 'concluido' where idsolicitacao = v_sol;

    insert into public.avaliacao (idsolicitacao, idavaliador, idavaliado, nota, comentario)
    values (v_sol, b_id, a_id, 1, 'Comentário de teste da denúncia')
    returning idavaliacao into v_av1;
    insert into public.avaliacao (idsolicitacao, idavaliador, idavaliado, nota, comentario)
    values (v_sol, a_id, b_id, 5, 'Tudo certo no aluguel de teste')
    returning idavaliacao into v_av2;

    -- Como a avaliação ficou gravada (a censura do servidor pode mudar o texto).
    select a.nota, a.comentario into v_nota1, v_coment1
    from public.avaliacao a where a.idavaliacao = v_av1;

    -- -------------------------------------------------------------- visitante
    perform set_config('request.jwt.claims', '{"role":"anon"}', false);
    perform set_config('request.jwt.claim.sub', '', false);
    set role anon;

    -- Função sem permissão: "permission denied". A própria função também
    -- recusa com 42501, então a mensagem separa os dois casos.
    begin
      begin
        perform public.denunciar_avaliacao(v_av1, 'ofensiva', null);
        raise exception using errcode = 'P0001', message = 'executou';
      end;
    exception
      when insufficient_privilege then
        r := r || array['anon', 'Executar denunciar_avaliacao', 'bloqueado',
                        case when sqlerrm like 'permission denied%' then 'bloqueado' else sqlerrm end];
      when others then
        r := r || array['anon', 'Executar denunciar_avaliacao', 'bloqueado', sqlerrm];
    end;

    begin
      begin
        perform public.admin_decidir_denuncia_avaliacao(1, 'manter', 'x');
        raise exception using errcode = 'P0001', message = 'executou';
      end;
    exception
      when insufficient_privilege then
        r := r || array['anon', 'Executar admin_decidir_denuncia_avaliacao', 'bloqueado',
                        case when sqlerrm like 'permission denied%' then 'bloqueado' else sqlerrm end];
      when others then
        r := r || array['anon', 'Executar admin_decidir_denuncia_avaliacao', 'bloqueado', sqlerrm];
    end;

    begin
      select count(*) into v_n from public.avaliacao_denuncia;
      r := r || array['anon', 'Ler avaliacao_denuncia', 'bloqueado', 'leu ' || v_n || ' linha(s)'];
    exception
      when insufficient_privilege then
        r := r || array['anon', 'Ler avaliacao_denuncia', 'bloqueado', 'bloqueado'];
      when others then
        r := r || array['anon', 'Ler avaliacao_denuncia', 'bloqueado', 'erro: ' || sqlerrm];
    end;

    reset role;

    -- -------------------------------------------------------------- usuário C
    perform set_config('request.jwt.claims',
      json_build_object('sub', c_auth, 'role', 'authenticated', 'email', c_email)::text, false);
    perform set_config('request.jwt.claim.sub', c_auth::text, false);
    set role authenticated;

    -- Denúncia válida: cria a linha com a cópia da avaliação. Fica até o fim
    -- da seção (os testes seguintes contam com ela). Detalhe só com espaços
    -- é gravado como nulo.
    begin
      v_den_c := public.denunciar_avaliacao(v_av1, 'ofensiva', '   ');

      reset role;
      select d.status
             || ' / ' || case when d.iddenunciante = c_id then 'denunciante C'
                             else 'denunciante: ' || coalesce(d.iddenunciante::text, '(nulo)') end
             || ' / ' || d.motivo
             || ' / ' || case when d.detalhe is null then 'sem detalhe' else 'detalhe: ' || d.detalhe end
             || ' / ' || case when d.nota_copia = v_nota1 and d.comentario_copia is not distinct from v_coment1
                                   and v_coment1 is not null and d.idsolicitacao = v_sol
                              then 'cópia igual à avaliação' else 'cópia diferente' end
             || ' / ' || case when d.idavaliador = b_id then 'autor B' else 'autor errado' end
             || ' / ' || case when d.idavaliado = a_id then 'avaliado A' else 'avaliado errado' end
             || ' / ' || case when d.idavaliacao = v_av1 then 'aponta para a avaliação' else 'sem avaliação' end
             || ' / ' || case when d.decidida_em is null and d.decisao_motivo is null then 'sem decisão' else 'com decisão' end
        into v_txt
      from public.avaliacao_denuncia d
      where d.id = v_den_c;
      r := r || array['usuário C', 'Denunciar a avaliação de B sobre A (ofensiva)',
                      'aberta / denunciante C / ofensiva / sem detalhe / cópia igual à avaliação / autor B'
                      || ' / avaliado A / aponta para a avaliação / sem decisão',
                      coalesce(v_txt, '(denúncia não gravada)')];
    exception when others then
      r := r || array['usuário C', 'Denunciar a avaliação de B sobre A (ofensiva)',
                      'aberta / denunciante C / ofensiva / sem detalhe / cópia igual à avaliação / autor B'
                      || ' / avaliado A / aponta para a avaliação / sem decisão',
                      'erro: ' || sqlerrm];
    end;

    perform set_config('request.jwt.claims',
      json_build_object('sub', c_auth, 'role', 'authenticated', 'email', c_email)::text, false);
    perform set_config('request.jwt.claim.sub', c_auth::text, false);
    set role authenticated;

    begin
      begin
        perform public.denunciar_avaliacao(v_av1, 'falsa', null);
        raise exception using errcode = 'P0001', message = 'denunciou';
      end;
    exception when others then
      r := r || array['usuário C', 'Denunciar de novo a mesma avaliação', m_repetida, sqlerrm];
    end;

    begin
      begin
        perform public.denunciar_avaliacao(v_av2, 'outro', '   ');
        raise exception using errcode = 'P0001', message = 'denunciou';
      end;
    exception when others then
      r := r || array['usuário C', '"Outro motivo" sem detalhe (só espaços)', m_descreva, sqlerrm];
    end;

    begin
      begin
        perform public.denunciar_avaliacao(v_av2, 'outro', null);
        raise exception using errcode = 'P0001', message = 'denunciou';
      end;
    exception when others then
      r := r || array['usuário C', '"Outro motivo" sem detalhe (nulo)', m_descreva, sqlerrm];
    end;

    begin
      begin
        perform public.denunciar_avaliacao(v_av2, 'falsa', repeat('a', 501));
        raise exception using errcode = 'P0001', message = 'denunciou';
      end;
    exception when others then
      r := r || array['usuário C', 'Detalhe com 501 caracteres', m_detalhe, sqlerrm];
    end;

    -- 500 caracteres vale (desfeito no fim do sub-bloco).
    begin
      begin
        v_den := public.denunciar_avaliacao(v_av2, 'outro', repeat('a', 500));
        reset role;
        select 'criada com ' || char_length(d.detalhe) || ' caracteres' into v_txt
        from public.avaliacao_denuncia d where d.id = v_den;
        raise exception using errcode = 'P0001', message = coalesce(v_txt, '(denúncia não gravada)');
      end;
    exception when others then
      r := r || array['usuário C', '"Outro motivo" com detalhe de 500 caracteres', 'criada com 500 caracteres', sqlerrm];
    end;

    begin
      begin
        perform public.denunciar_avaliacao(v_av2, 'spam', null);
        raise exception using errcode = 'P0001', message = 'denunciou';
      end;
    exception when others then
      r := r || array['usuário C', 'Motivo fora da lista', m_escolha, sqlerrm];
    end;

    begin
      begin
        perform public.denunciar_avaliacao(-1, 'ofensiva', null);
        raise exception using errcode = 'P0001', message = 'denunciou';
      end;
    exception when others then
      r := r || array['usuário C', 'Avaliação que não existe', m_inexistente, sqlerrm];
    end;

    -- Leitura direta: a RLS esconde até a própria denúncia (só o Admin lê).
    reset role;
    select count(*) into v_total
    from public.avaliacao_denuncia d
    where d.iddenunciante in (a_id, b_id, c_id, d_id, e_id, f_id, g_id, h_id, i_id);
    set role authenticated;
    begin
      select count(*) into v_n
      from public.avaliacao_denuncia d
      where d.iddenunciante in (a_id, b_id, c_id, d_id, e_id, f_id, g_id, h_id, i_id);
      r := r || array['usuário C', 'Ler avaliacao_denuncia direto (linhas vistas / existentes)', 'vê 0 de 1',
                      'vê ' || v_n || ' de ' || v_total];
    exception when others then
      r := r || array['usuário C', 'Ler avaliacao_denuncia direto (linhas vistas / existentes)', 'vê 0 de 1',
                      'erro: ' || sqlerrm];
    end;

    begin
      begin
        insert into public.avaliacao_denuncia (idavaliacao, iddenunciante, motivo, nota_copia)
        values (v_av2, c_id, 'ofensiva', 5);
        raise exception using errcode = 'P0001', message = 'inseriu';
      end;
    exception
      when insufficient_privilege then
        r := r || array['usuário C', 'Gravar denúncia direto (INSERT)', 'bloqueado', 'bloqueado'];
      when others then
        r := r || array['usuário C', 'Gravar denúncia direto (INSERT)', 'bloqueado', sqlerrm];
    end;

    begin
      begin
        update public.avaliacao_denuncia set status = 'mantida' where id = v_den_c;
        get diagnostics v_n = row_count;
        raise exception using errcode = 'P0001', message = 'alterou ' || v_n || ' linha(s)';
      end;
    exception
      when insufficient_privilege then
        r := r || array['usuário C', 'Alterar denúncia direto (UPDATE)', 'bloqueado', 'bloqueado'];
      when others then
        r := r || array['usuário C', 'Alterar denúncia direto (UPDATE)', 'bloqueado', sqlerrm];
    end;

    begin
      begin
        delete from public.avaliacao_denuncia where id = v_den_c;
        get diagnostics v_n = row_count;
        raise exception using errcode = 'P0001', message = 'apagou ' || v_n || ' linha(s)';
      end;
    exception
      when insufficient_privilege then
        r := r || array['usuário C', 'Apagar denúncia direto (DELETE)', 'bloqueado', 'bloqueado'];
      when others then
        r := r || array['usuário C', 'Apagar denúncia direto (DELETE)', 'bloqueado', sqlerrm];
    end;

    begin
      begin
        perform public.admin_decidir_denuncia_avaliacao(v_den_c, 'remover', 'tentativa');
        raise exception using errcode = 'P0001', message = 'decidiu';
      end;
    exception when others then
      r := r || array['usuário C', 'admin_decidir_denuncia_avaliacao sem ser admin', m_acesso, sqlerrm];
    end;

    reset role;

    -- -------------------------------------------------------------- usuário B
    perform set_config('request.jwt.claims',
      json_build_object('sub', b_auth, 'role', 'authenticated', 'email', b_email)::text, false);
    perform set_config('request.jwt.claim.sub', b_auth::text, false);
    set role authenticated;

    begin
      begin
        perform public.denunciar_avaliacao(v_av1, 'falsa', null);
        raise exception using errcode = 'P0001', message = 'denunciou';
      end;
    exception when others then
      r := r || array['usuário B', 'Denunciar a própria avaliação', m_propria, sqlerrm];
    end;

    reset role;

    -- -------------------------------------------------------------- usuário A
    -- Quem recebeu a avaliação pode denunciá-la (desfeito no fim do sub-bloco).
    perform set_config('request.jwt.claims',
      json_build_object('sub', a_auth, 'role', 'authenticated', 'email', a_email)::text, false);
    perform set_config('request.jwt.claim.sub', a_auth::text, false);
    set role authenticated;

    begin
      begin
        v_den := public.denunciar_avaliacao(v_av1, 'falsa', 'O aluguel correu bem');
        raise exception using errcode = 'P0001', message = case when v_den is null then 'sem id' else 'criada' end;
      end;
    exception when others then
      r := r || array['usuário A', 'Denunciar a avaliação recebida', 'criada', sqlerrm];
    end;

    reset role;

    -- -------------------------------------------------------------- usuário I
    perform set_config('request.jwt.claims',
      json_build_object('sub', i_auth, 'role', 'authenticated', 'email', i_email)::text, false);
    perform set_config('request.jwt.claim.sub', i_auth::text, false);
    set role authenticated;

    begin
      begin
        perform public.denunciar_avaliacao(v_av1, 'ofensiva', null);
        raise exception using errcode = 'P0001', message = 'denunciou';
      end;
    exception when others then
      r := r || array['usuário I (bloqueado)', 'Denunciar com a conta bloqueada', m_bloqueada, sqlerrm];
    end;

    reset role;

    -- ------------------------------------------------- usuário D: limite diário
    -- 10 denúncias de D gravadas pelo servidor (sem avaliação, para não
    -- precisar de 10 avaliações) há 1 hora: a 11ª é recusada.
    begin
      begin
        reset role;
        perform set_config('request.jwt.claims', '', false);
        perform set_config('request.jwt.claim.sub', '', false);
        insert into public.avaliacao_denuncia (idavaliacao, iddenunciante, motivo, nota_copia, criada_em)
        select null::integer, d_id, 'ofensiva', 5, now() - interval '1 hour'
        from generate_series(1, 10);

        perform set_config('request.jwt.claims',
          json_build_object('sub', d_auth, 'role', 'authenticated', 'email', d_email)::text, false);
        perform set_config('request.jwt.claim.sub', d_auth::text, false);
        set role authenticated;

        perform public.denunciar_avaliacao(v_av1, 'ofensiva', null);
        raise exception using errcode = 'P0001', message = 'denunciou';
      end;
    exception when others then
      r := r || array['usuário D', '11ª denúncia em 24 horas', m_limite, sqlerrm];
    end;

    -- As mesmas 10, de 25 horas atrás, não contam mais.
    begin
      begin
        reset role;
        perform set_config('request.jwt.claims', '', false);
        perform set_config('request.jwt.claim.sub', '', false);
        insert into public.avaliacao_denuncia (idavaliacao, iddenunciante, motivo, nota_copia, criada_em)
        select null::integer, d_id, 'ofensiva', 5, now() - interval '25 hours'
        from generate_series(1, 10);

        perform set_config('request.jwt.claims',
          json_build_object('sub', d_auth, 'role', 'authenticated', 'email', d_email)::text, false);
        perform set_config('request.jwt.claim.sub', d_auth::text, false);
        set role authenticated;

        v_den := public.denunciar_avaliacao(v_av1, 'ofensiva', null);
        raise exception using errcode = 'P0001', message = case when v_den is null then 'sem id' else 'criada' end;
      end;
    exception when others then
      r := r || array['usuário D', 'Denúncia depois de 10 com mais de 24 horas', 'criada', sqlerrm];
    end;

    reset role;

    -- -------------------------------------------------- administrador (em E)
    perform set_config('request.jwt.claims',
      json_build_object('sub', e_auth, 'role', 'authenticated', 'email', e_email,
                        'app_metadata', json_build_object('role', 'admin'))::text, false);
    perform set_config('request.jwt.claim.sub', e_auth::text, false);
    set role authenticated;

    begin
      select count(*) into v_n from public.avaliacao_denuncia d where d.id = v_den_c;
      r := r || array['admin (simulado em E)', 'Ler a denúncia de C', '1', v_n::text];
    exception when others then
      r := r || array['admin (simulado em E)', 'Ler a denúncia de C', '1', 'erro: ' || sqlerrm];
    end;

    begin
      begin
        perform public.admin_decidir_denuncia_avaliacao(v_den_c, 'remover', '   ');
        raise exception using errcode = 'P0001', message = 'decidiu';
      end;
    exception when others then
      r := r || array['admin (simulado em E)', 'Decidir sem motivo', m_informe, sqlerrm];
    end;

    begin
      begin
        perform public.admin_decidir_denuncia_avaliacao(v_den_c, 'apagar', 'motivo');
        raise exception using errcode = 'P0001', message = 'decidiu';
      end;
    exception when others then
      r := r || array['admin (simulado em E)', 'Decisão fora da lista', m_decisao, sqlerrm];
    end;

    -- --------------------- Admin remove a avaliação com duas denúncias abertas
    begin
      begin
        -- D também denuncia av1.
        perform set_config('request.jwt.claims',
          json_build_object('sub', d_auth, 'role', 'authenticated', 'email', d_email)::text, false);
        perform set_config('request.jwt.claim.sub', d_auth::text, false);
        set role authenticated;
        v_den_d := public.denunciar_avaliacao(v_av1, 'falsa', 'Não aconteceu nada disso');

        perform set_config('request.jwt.claims',
          json_build_object('sub', e_auth, 'role', 'authenticated', 'email', e_email,
                            'app_metadata', json_build_object('role', 'admin'))::text, false);
        perform set_config('request.jwt.claim.sub', e_auth::text, false);
        set role authenticated;
        perform public.admin_decidir_denuncia_avaliacao(v_den_c, 'remover', m_motivo_rem);

        reset role;
        select coalesce(string_agg(d.status, ' / ' order by d.id), '(nenhuma)')
          into v_txt
        from public.avaliacao_denuncia d
        where d.id in (v_den_c, v_den_d);
        select v_txt
               || ' / ' || case when exists (select 1 from public.avaliacao_denuncia d
                                             where d.id in (v_den_c, v_den_d) and d.idavaliacao is not null)
                                then 'com avaliação' else 'sem avaliação' end
               || ' / ' || case when (select count(*) from public.avaliacao_denuncia d
                                      where d.id in (v_den_c, v_den_d)
                                        and d.decidida_em is not null and d.decisao_motivo = m_motivo_rem) = 2
                                then 'decisão registrada nas duas' else 'decisão faltando' end
               || ' / ' || case when (select count(*) from public.avaliacao_denuncia d
                                      where d.id in (v_den_c, v_den_d)
                                        and d.nota_copia = v_nota1 and d.comentario_copia is not distinct from v_coment1
                                        and d.idavaliador = b_id and d.idavaliado = a_id) = 2
                                then 'cópia guardada' else 'cópia perdida' end
               || ' / ' || case when exists (select 1 from public.avaliacao a where a.idavaliacao = v_av1)
                                then 'avaliação mantida' else 'avaliação apagada' end
               || ' / ' || (select count(*) from public.admin_audit_logs l
                            where l.acao = 'delete_review'
                              and l.alvo = 'Avaliação #' || v_av1
                              and l.detalhes = 'Denúncia #' || v_den_c || ': ' || m_motivo_rem)::text
               || ' registro de auditoria'
          into v_txt;
        r := r || array['admin (simulado em E)', 'Remover avaliação com duas denúncias abertas',
                        'removida / removida / sem avaliação / decisão registrada nas duas / cópia guardada'
                        || ' / avaliação apagada / 1 registro de auditoria', v_txt];

        -- A denúncia de D foi encerrada junto: decidir de novo é recusado.
        perform set_config('request.jwt.claims',
          json_build_object('sub', e_auth, 'role', 'authenticated', 'email', e_email,
                            'app_metadata', json_build_object('role', 'admin'))::text, false);
        perform set_config('request.jwt.claim.sub', e_auth::text, false);
        set role authenticated;
        begin
          perform public.admin_decidir_denuncia_avaliacao(v_den_d, 'manter', m_motivo_man);
          r := r || array['admin (simulado em E)', 'Decidir a denúncia de D depois da remoção', m_analisada, 'decidiu'];
        exception when others then
          r := r || array['admin (simulado em E)', 'Decidir a denúncia de D depois da remoção', m_analisada, sqlerrm];
        end;

        raise exception using errcode = 'P0001', message = 'fim';
      end;
    exception
      when sqlstate 'P0001' then
        if sqlerrm <> 'fim' then
          r := r || array['admin (simulado em E)', 'Remover avaliação com duas denúncias abertas', 'fim', 'erro: ' || sqlerrm];
        end if;
      when others then
        r := r || array['admin (simulado em E)', 'Remover avaliação com duas denúncias abertas',
                        'removida / removida / sem avaliação / decisão registrada nas duas / cópia guardada'
                        || ' / avaliação apagada / 1 registro de auditoria', 'erro: ' || sqlerrm];
    end;

    -- ------------------------------------------ Admin mantém a avaliação
    begin
      begin
        perform set_config('request.jwt.claims',
          json_build_object('sub', e_auth, 'role', 'authenticated', 'email', e_email,
                            'app_metadata', json_build_object('role', 'admin'))::text, false);
        perform set_config('request.jwt.claim.sub', e_auth::text, false);
        set role authenticated;
        perform public.admin_decidir_denuncia_avaliacao(v_den_c, 'manter', m_motivo_man);

        reset role;
        select d.status
               || ' / ' || case when d.idavaliacao = v_av1 then 'com avaliação' else 'sem avaliação' end
               || ' / ' || case when d.decidida_em is not null and d.decisao_motivo = m_motivo_man
                                then 'decisão registrada' else 'decisão faltando' end
               || ' / ' || case when exists (select 1 from public.avaliacao a where a.idavaliacao = v_av1)
                                then 'avaliação mantida' else 'avaliação apagada' end
               || ' / ' || (select count(*) from public.admin_audit_logs l
                            where l.acao = 'keep_review'
                              and l.alvo = 'Avaliação #' || v_av1
                              and l.detalhes = 'Denúncia #' || v_den_c || ': ' || m_motivo_man)::text
               || ' registro de auditoria'
          into v_txt
        from public.avaliacao_denuncia d
        where d.id = v_den_c;
        raise exception using errcode = 'P0001', message = coalesce(v_txt, '(denúncia sumiu)');
      end;
    exception when others then
      r := r || array['admin (simulado em E)', 'Manter avaliação denunciada',
                      'mantida / com avaliação / decisão registrada / avaliação mantida / 1 registro de auditoria',
                      sqlerrm];
    end;

    -- ------------------- avaliação apagada por fora encerra as denúncias dela
    -- "Remover" do painel numa avaliação (admin_delete_avaliacao), sem passar
    -- pela decisão da denúncia.
    begin
      begin
        perform set_config('request.jwt.claims',
          json_build_object('sub', e_auth, 'role', 'authenticated', 'email', e_email,
                            'app_metadata', json_build_object('role', 'admin'))::text, false);
        perform set_config('request.jwt.claim.sub', e_auth::text, false);
        set role authenticated;
        perform public.admin_delete_avaliacao(v_av1);

        reset role;
        select d.status
               || ' / ' || case when d.idavaliacao is null then 'sem avaliação' else 'com avaliação' end
               || ' / ' || case when d.decidida_em is not null and nullif(btrim(d.decisao_motivo), '') is not null
                                then 'motivo registrado' else 'sem motivo' end
               || ' / ' || case when d.nota_copia = v_nota1 and d.comentario_copia is not distinct from v_coment1
                                then 'cópia guardada' else 'cópia perdida' end
          into v_txt
        from public.avaliacao_denuncia d
        where d.id = v_den_c;
        raise exception using errcode = 'P0001', message = coalesce(v_txt, '(denúncia sumiu)');
      end;
    exception when others then
      r := r || array['admin (simulado em E)', 'Avaliação denunciada apagada por admin_delete_avaliacao',
                      'removida / sem avaliação / motivo registrado / cópia guardada', sqlerrm];
    end;

    -- ---------------------- Admin exclui F (sem contrato), que fez denúncia
    begin
      begin
        perform set_config('request.jwt.claims',
          json_build_object('sub', f_auth, 'role', 'authenticated', 'email', f_email)::text, false);
        perform set_config('request.jwt.claim.sub', f_auth::text, false);
        set role authenticated;
        v_den := public.denunciar_avaliacao(v_av1, 'dados_pessoais', null);

        perform set_config('request.jwt.claims',
          json_build_object('sub', e_auth, 'role', 'authenticated', 'email', e_email,
                            'app_metadata', json_build_object('role', 'admin'))::text, false);
        perform set_config('request.jwt.claim.sub', e_auth::text, false);
        set role authenticated;
        v_ret := public.admin_delete_user(f_id);

        reset role;
        select coalesce(v_ret, '(nulo)')
               || ' / ' || case when exists (select 1 from public.users u where u.id = f_id)
                                then 'perfil mantido' else 'perfil apagado' end
               || ' / ' || coalesce((
                             select case when d.iddenunciante is null then 'denúncia guardada sem o denunciante'
                                         else 'denúncia com o denunciante' end
                                    || ' / ' || d.status
                                    || ' / ' || case when d.idavaliacao = v_av1 then 'com avaliação' else 'sem avaliação' end
                             from public.avaliacao_denuncia d where d.id = v_den), 'denúncia apagada')
          into v_txt;
        raise exception using errcode = 'P0001', message = v_txt;
      end;
    exception when others then
      r := r || array['admin (simulado em E)', 'Excluir F (sem contrato), que fez denúncia',
                      'excluido / perfil apagado / denúncia guardada sem o denunciante / aberta / com avaliação', sqlerrm];
    end;

    -- ----------------- G exclui a própria conta (sem contrato) depois de denunciar
    begin
      begin
        perform set_config('request.jwt.claims',
          json_build_object('sub', g_auth, 'role', 'authenticated', 'email', g_email)::text, false);
        perform set_config('request.jwt.claim.sub', g_auth::text, false);
        set role authenticated;
        v_den := public.denunciar_avaliacao(v_av1, 'ofensiva', null);
        perform public.delete_user_account('');

        reset role;
        select case when exists (select 1 from public.users u where u.id = g_id)
                    then 'perfil mantido' else 'perfil apagado' end
               || ' / ' || case when exists (select 1 from auth.users au where au.id = g_auth)
                                then 'conta de login mantida' else 'conta de login apagada' end
               || ' / ' || coalesce((
                             select case when d.iddenunciante is null then 'denúncia guardada sem o denunciante'
                                         else 'denúncia com o denunciante' end
                                    || ' / ' || d.status
                             from public.avaliacao_denuncia d where d.id = v_den), 'denúncia apagada')
          into v_txt;
        raise exception using errcode = 'P0001', message = v_txt;
      end;
    exception when others then
      r := r || array['usuário G', 'Excluir a própria conta (sem contrato) depois de denunciar',
                      'perfil apagado / conta de login apagada / denúncia guardada sem o denunciante / aberta', sqlerrm];
    end;

    -- ------------------------------------- H é anonimizado depois de denunciar
    begin
      begin
        perform set_config('request.jwt.claims',
          json_build_object('sub', h_auth, 'role', 'authenticated', 'email', h_email)::text, false);
        perform set_config('request.jwt.claim.sub', h_auth::text, false);
        set role authenticated;
        v_den := public.denunciar_avaliacao(v_av1, 'falsa', null);

        reset role;
        perform set_config('request.jwt.claims', '', false);
        perform set_config('request.jwt.claim.sub', '', false);
        perform privado.anonimizar_usuario(h_id);

        select coalesce((select u."fullName" from public.users u where u.id = h_id), '(perfil apagado)')
               || ' / ' || coalesce((
                             select case when d.iddenunciante = h_id then 'denúncia guardada com o denunciante'
                                         when d.iddenunciante is null then 'denúncia sem o denunciante'
                                         else 'denunciante errado' end
                                    || ' / ' || d.status
                             from public.avaliacao_denuncia d where d.id = v_den), 'denúncia apagada')
          into v_txt;
        raise exception using errcode = 'P0001', message = v_txt;
      end;
    exception when others then
      r := r || array['servidor', 'Anonimizar H (privado.anonimizar_usuario) depois de denunciar',
                      'Usuário removido / denúncia guardada com o denunciante / aberta', sqlerrm];
    end;

    -- ---------- Admin exclui B (sem contrato), autor da avaliação denunciada
    -- admin_delete_user apaga as avaliações de B: a denúncia de C é encerrada
    -- (removida) e a cópia fica.
    begin
      begin
        perform set_config('request.jwt.claims',
          json_build_object('sub', e_auth, 'role', 'authenticated', 'email', e_email,
                            'app_metadata', json_build_object('role', 'admin'))::text, false);
        perform set_config('request.jwt.claim.sub', e_auth::text, false);
        set role authenticated;
        v_ret := public.admin_delete_user(b_id);

        reset role;
        select coalesce(v_ret, '(nulo)')
               || ' / ' || case when exists (select 1 from public.users u where u.id = b_id)
                                then 'perfil mantido' else 'perfil apagado' end
               || ' / ' || case when exists (select 1 from public.avaliacao a where a.idavaliacao = v_av1)
                                then 'avaliação mantida' else 'avaliação apagada' end
               || ' / ' || coalesce((
                             select d.status
                                    || ' / ' || case when d.idavaliacao is null then 'sem avaliação' else 'com avaliação' end
                                    || ' / ' || case when d.nota_copia = v_nota1
                                                          and d.comentario_copia is not distinct from v_coment1
                                                          and d.idavaliador = b_id
                                                     then 'cópia guardada' else 'cópia perdida' end
                             from public.avaliacao_denuncia d where d.id = v_den_c), 'denúncia apagada')
          into v_txt;
        raise exception using errcode = 'P0001', message = v_txt;
      end;
    exception when others then
      r := r || array['admin (simulado em E)', 'Excluir B (sem contrato), autor da avaliação denunciada',
                      'excluido / perfil apagado / avaliação apagada / removida / sem avaliação / cópia guardada', sqlerrm];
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
    insert into resultado_reputacao values (
      200 + i, '2. Denúncia de avaliação',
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
insert into resultado_reputacao
select s.n * 100 + 99, s.secao, 'script', 'Seção ' || s.n || ' executada até o fim', 'ok', 'ausente', 'FALHOU'
from (values (1, '1. Reputação factual'), (2, '2. Denúncia de avaliação')) as s(n, secao)
where not exists (
  select 1 from resultado_reputacao x
  where x.secao = s.secao and x.teste = 'Seção ' || s.n || ' executada até o fim'
);

select secao, papel, teste, esperado, obtido, situacao
from resultado_reputacao
order by ordem;
