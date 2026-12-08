-- =============================================================================
-- Teste da base legal (Entrega 1)
-- =============================================================================
-- Rodar no Supabase: SQL Editor > New query > colar tudo > Run.
-- Simula os papéis com os mesmos mecanismos da API (role + JWT):
--   * visitante (anon)
--   * usuário A (logado, não administrador, não banido)
-- Toda escrita roda dentro de um sub-bloco que é sempre desfeito (errcode
-- 'P0001'), então o teste não altera nenhum dado, mesmo que algo falhe. Pode
-- rodar em produção.
-- Resultado: tabela com uma linha por teste (OK / FALHOU), na ordem das seções.
-- Pré-requisito: pelo menos 1 perfil com auth_id que não seja admin nem banido.
--
-- Seções (cada uma é um bloco do $$ ... $$ e numera a partir de N*100):
--   1. Termos de Uso versionados com aceite obrigatório (20261215_termos_uso)
--   2. Anúncio protegido: reposição, diária de atraso, vídeo e aviso sem
--      caução (20261216_anuncio_protecao). Pré-requisito extra: 1 categoria.
--   3. Contrato do aluguel (20261217_contrato_aluguel). Cria os próprios
--      usuários de teste (em auth.users e users, com CPF válido gerado no
--      script), uma conta Mercado Pago fictícia e dois anúncios, tudo dentro
--      de um bloco desfeito no fim. Pré-requisito extra: 1 categoria.
-- =============================================================================

create temp table if not exists resultado_base_legal (
  ordem int, secao text, papel text, teste text, esperado text, obtido text, situacao text
);
truncate resultado_base_legal;

-- ============================================================================
-- 1. Termos de Uso
-- ============================================================================
do $$
declare
  a_id bigint; a_auth uuid; a_email text;
  v_versao_antes text; v_em_antes timestamptz;
  r text[] := '{}';
begin
  select u.id, u.auth_id, u.email, u.aceite_termos_versao, u.aceite_termos_em
    into a_id, a_auth, a_email, v_versao_antes, v_em_antes
  from public.users u
  where u.auth_id is not null
    and not coalesce(u.is_banned, false)
    and not exists (select 1 from public.admins ad where ad.email = lower(u.email))
  order by u.id limit 1;

  if a_id is null then
    raise exception 'É necessário 1 perfil com auth_id (não admin, não banido) para o teste';
  end if;

  -- ---------------------------------------------------------------- visitante
  perform set_config('request.jwt.claims', '{"role":"anon"}', false);
  perform set_config('request.jwt.claim.sub', '', false);
  set role anon;

  begin
    r := r || array['anon', 'Ler termos_versao_vigente()', '2026-12-v1', public.termos_versao_vigente()];
  exception when others then
    r := r || array['anon', 'Ler termos_versao_vigente()', '2026-12-v1', 'erro: ' || sqlerrm];
  end;

  begin
    begin
      perform public.aceitar_termos('2026-12-v1');
      raise exception using errcode = 'P0001', message = 'executou';
    end;
  exception
    when insufficient_privilege then
      r := r || array['anon', 'Executar aceitar_termos', 'bloqueado', 'bloqueado'];
    when sqlstate 'P0001' then
      r := r || array['anon', 'Executar aceitar_termos', 'bloqueado', sqlerrm];
  end;

  reset role;

  -- ---------------------------------------------------------------- usuário A
  perform set_config('request.jwt.claims',
    json_build_object('sub', a_auth, 'role', 'authenticated', 'email', a_email)::text, false);
  perform set_config('request.jwt.claim.sub', a_auth::text, false);
  set role authenticated;

  begin
    begin
      update public.users set aceite_termos_versao = 'x' where id = a_id;
      raise exception using errcode = 'P0001', message = coalesce(
        (select aceite_termos_versao from public.users where id = a_id), '(nulo)');
    end;
  exception when sqlstate 'P0001' then
    r := r || array['usuário A', 'Gravar aceite_termos_versao direto na tabela',
                    coalesce(v_versao_antes, '(nulo)'), sqlerrm];
  end;

  begin
    begin
      update public.users set aceite_termos_em = '2000-01-01' where id = a_id;
      raise exception using errcode = 'P0001', message = coalesce(
        (select aceite_termos_em::text from public.users where id = a_id), '(nulo)');
    end;
  exception when sqlstate 'P0001' then
    r := r || array['usuário A', 'Gravar aceite_termos_em direto na tabela',
                    coalesce(v_em_antes::text, '(nulo)'), sqlerrm];
  end;

  begin
    begin
      perform public.aceitar_termos('2026-11-v0');
      raise exception using errcode = 'P0001', message = 'aceitou';
    end;
  exception
    when invalid_parameter_value then
      r := r || array['usuário A', 'aceitar_termos com versão antiga',
                      'Versão dos Termos desatualizada. Recarregue a página.', sqlerrm];
    when sqlstate 'P0001' then
      r := r || array['usuário A', 'aceitar_termos com versão antiga',
                      'Versão dos Termos desatualizada. Recarregue a página.', sqlerrm];
  end;

  begin
    begin
      perform public.aceitar_termos('2026-12-v1');
      raise exception using errcode = 'P0001', message = (
        select coalesce(u.aceite_termos_versao, '(nulo)') || ' / '
               || case when u.aceite_termos_em is null then 'sem data' else 'com data' end
        from public.users u where u.id = a_id);
    end;
  exception
    when sqlstate 'P0001' then
      r := r || array['usuário A', 'aceitar_termos com a versão vigente', '2026-12-v1 / com data', sqlerrm];
    when others then
      r := r || array['usuário A', 'aceitar_termos com a versão vigente', '2026-12-v1 / com data', 'erro: ' || sqlerrm];
  end;

  reset role;
  perform set_config('request.jwt.claims', '', false);
  perform set_config('request.jwt.claim.sub', '', false);

  for i in 1 .. array_length(r, 1) / 4 loop
    insert into resultado_base_legal values (
      100 + i, '1. Termos de Uso',
      r[(i - 1) * 4 + 1], r[(i - 1) * 4 + 2], r[(i - 1) * 4 + 3], r[(i - 1) * 4 + 4],
      case when r[(i - 1) * 4 + 3] = r[(i - 1) * 4 + 4] then 'OK' else 'FALHOU' end
    );
  end loop;
exception when others then
  reset role;
  raise;
end $$;

-- ============================================================================
-- 2. Anúncio protegido
-- ============================================================================
do $$
declare
  a_id bigint; a_auth uuid; a_email text;
  v_cat integer; v_sugere boolean;
  v_item bigint; v_txt text;
  r text[] := '{}';
begin
  select u.id, u.auth_id, u.email
    into a_id, a_auth, a_email
  from public.users u
  where u.auth_id is not null
    and not coalesce(u.is_banned, false)
    and not exists (select 1 from public.admins ad where ad.email = lower(u.email))
  order by u.id limit 1;

  if a_id is null then
    raise exception 'É necessário 1 perfil com auth_id (não admin, não banido) para o teste';
  end if;

  select c.idcategoria, c.sugere_video into v_cat, v_sugere
  from public.categoria c
  order by c.idcategoria limit 1;

  if v_cat is null then
    raise exception 'É necessária 1 categoria para o teste';
  end if;

  -- ---------------------------------------------------------------- visitante
  perform set_config('request.jwt.claims', '{"role":"anon"}', false);
  perform set_config('request.jwt.claim.sub', '', false);
  set role anon;

  begin
    begin
      perform public.admin_definir_sugere_video(v_cat, not v_sugere);
      raise exception using errcode = 'P0001', message = 'executou';
    end;
  exception
    when insufficient_privilege then
      r := r || array['anon', 'Executar admin_definir_sugere_video', 'bloqueado', 'bloqueado'];
    when others then
      r := r || array['anon', 'Executar admin_definir_sugere_video', 'bloqueado', sqlerrm];
  end;

  reset role;

  -- ---------------------------------------------------------------- usuário A
  perform set_config('request.jwt.claims',
    json_build_object('sub', a_auth, 'role', 'authenticated', 'email', a_email)::text, false);
  perform set_config('request.jwt.claim.sub', a_auth::text, false);
  set role authenticated;

  begin
    begin
      insert into public.item (nome, descricao, idcategoria, valor_aluguel_diario, idlocador, estado,
                               aviso_sem_caucao_aceito_em)
      values ('teste base legal', 'teste', v_cat, 25, a_auth, 'Novo', now());
      raise exception using errcode = 'P0001', message = 'inseriu';
    end;
  exception when others then
    r := r || array['usuário A', 'Criar anúncio sem valor_reposicao',
                    'Informe o valor de reposição do item.', sqlerrm];
  end;

  begin
    begin
      insert into public.item (nome, descricao, idcategoria, valor_aluguel_diario, idlocador, estado,
                               valor_reposicao)
      values ('teste base legal', 'teste', v_cat, 25, a_auth, 'Novo', 1500);
      raise exception using errcode = 'P0001', message = 'inseriu';
    end;
  exception when others then
    r := r || array['usuário A', 'Criar anúncio sem o aviso sem caução',
                    'Confirme que entendeu que o AlugApp não cobra caução nem garante o item.', sqlerrm];
  end;

  begin
    begin
      insert into public.item (nome, descricao, idcategoria, valor_aluguel_diario, idlocador, estado,
                               valor_reposicao, aviso_sem_caucao_aceito_em)
      values ('teste base legal', 'teste', v_cat, 25, a_auth, 'Novo', 1000000.01, now());
      raise exception using errcode = 'P0001', message = 'inseriu';
    end;
  exception when others then
    r := r || array['usuário A', 'Criar anúncio com valor_reposicao acima de R$ 1.000.000,00',
                    'O valor de reposição deve ser de R$ 1,00 a R$ 1.000.000,00.', sqlerrm];
  end;

  begin
    begin
      insert into public.item (nome, descricao, idcategoria, valor_aluguel_diario, idlocador, estado,
                               valor_reposicao, aviso_sem_caucao_aceito_em)
      values ('teste base legal', 'teste', v_cat, 25, a_auth, 'Novo', 0.99, now());
      raise exception using errcode = 'P0001', message = 'inseriu';
    end;
  exception when others then
    r := r || array['usuário A', 'Criar anúncio com valor_reposicao abaixo de R$ 1,00',
                    'O valor de reposição deve ser de R$ 1,00 a R$ 1.000.000,00.', sqlerrm];
  end;

  -- Os dois extremos da faixa valem.
  begin
    begin
      insert into public.item (nome, descricao, idcategoria, valor_aluguel_diario, idlocador, estado,
                               valor_reposicao, aviso_sem_caucao_aceito_em)
      values ('teste base legal', 'teste', v_cat, 25, a_auth, 'Novo', 1, now()),
             ('teste base legal', 'teste', v_cat, 25, a_auth, 'Novo', 1000000, now());
      raise exception using errcode = 'P0001', message = 'inseriu';
    end;
  exception when others then
    r := r || array['usuário A', 'Criar anúncios com valor_reposicao de R$ 1,00 e de R$ 1.000.000,00',
                    'inseriu', sqlerrm];
  end;

  -- Aviso com data antiga vira a hora do servidor; diária de atraso e vídeo
  -- vêm da diária e da categoria.
  begin
    begin
      insert into public.item (nome, descricao, idcategoria, valor_aluguel_diario, idlocador, estado,
                               valor_reposicao, aviso_sem_caucao_aceito_em)
      values ('teste base legal', 'teste', v_cat, 25, a_auth, 'Novo', 1500, '2000-01-01')
      returning iditem into v_item;
      select case when i.aviso_sem_caucao_aceito_em = now() then 'agora'
                  else coalesce(i.aviso_sem_caucao_aceito_em::text, '(nulo)') end
             || ' / ' || coalesce(i.diaria_atraso::text, '(nulo)')
             || ' / ' || coalesce(i.exige_video::text, '(nulo)')
        into v_txt
      from public.item i where i.iditem = v_item;
      raise exception using errcode = 'P0001', message = v_txt;
    end;
  exception when others then
    r := r || array['usuário A', 'Criar anúncio completo (aviso / diária de atraso / vídeo)',
                    'agora / 25.00 / ' || v_sugere::text, sqlerrm];
  end;

  begin
    begin
      insert into public.item (nome, descricao, idcategoria, valor_aluguel_diario, idlocador, estado,
                               valor_reposicao, aviso_sem_caucao_aceito_em)
      values ('teste base legal', 'teste', v_cat, 25, a_auth, 'Novo', 1500, now())
      returning iditem into v_item;
      update public.item set valor_reposicao = null where iditem = v_item;
      raise exception using errcode = 'P0001', message = 'atualizou';
    end;
  exception when others then
    r := r || array['usuário A', 'Limpar valor_reposicao do próprio anúncio',
                    'Informe o valor de reposição do item.', sqlerrm];
  end;

  begin
    begin
      insert into public.item (nome, descricao, idcategoria, valor_aluguel_diario, idlocador, estado,
                               valor_reposicao, aviso_sem_caucao_aceito_em)
      values ('teste base legal', 'teste', v_cat, 25, a_auth, 'Novo', 1500, now())
      returning iditem into v_item;
      update public.item set aviso_sem_caucao_aceito_em = '2000-01-01' where iditem = v_item;
      select case when i.aviso_sem_caucao_aceito_em = now() then 'agora'
                  else coalesce(i.aviso_sem_caucao_aceito_em::text, '(nulo)') end
        into v_txt
      from public.item i where i.iditem = v_item;
      raise exception using errcode = 'P0001', message = v_txt;
    end;
  exception when others then
    r := r || array['usuário A', 'Trocar a data do aviso sem caução', 'agora', sqlerrm];
  end;

  begin
    begin
      perform public.admin_definir_sugere_video(v_cat, not v_sugere);
      raise exception using errcode = 'P0001', message = 'executou';
    end;
  exception
    when insufficient_privilege then
      r := r || array['usuário A', 'admin_definir_sugere_video sem ser admin', '42501', sqlstate];
    when others then
      r := r || array['usuário A', 'admin_definir_sugere_video sem ser admin', '42501', sqlstate || ': ' || sqlerrm];
  end;

  reset role;
  perform set_config('request.jwt.claims', '', false);
  perform set_config('request.jwt.claim.sub', '', false);

  for i in 1 .. array_length(r, 1) / 4 loop
    insert into resultado_base_legal values (
      200 + i, '2. Anúncio protegido',
      r[(i - 1) * 4 + 1], r[(i - 1) * 4 + 2], r[(i - 1) * 4 + 3], r[(i - 1) * 4 + 4],
      case when r[(i - 1) * 4 + 3] = r[(i - 1) * 4 + 4] then 'OK' else 'FALHOU' end
    );
  end loop;
exception when others then
  reset role;
  raise;
end $$;

-- ============================================================================
-- 3. Contrato do aluguel
-- ============================================================================
-- Tudo roda dentro de um bloco que termina com errcode 'P0001' e é desfeito:
-- usuários A (locatário), B (locador) e C (terceiro) criados aqui, conta
-- Mercado Pago fictícia de B, dois anúncios de B (um completo e um sem valor
-- de reposição) e os pedidos. Nenhuma linha que já existe é alterada.
-- As mensagens esperadas são cópias das da migration 20261217.
do $$
declare
  a_id bigint; a_auth uuid; a_email text;
  b_id bigint; b_auth uuid; b_email text;
  c_id bigint; c_auth uuid; c_email text;
  v_ids    bigint[] := '{}';
  v_auths  uuid[]   := '{}';
  v_emails text[]   := '{}';
  v_cpfs   text[]   := '{}';
  v_nomes  text[]   := array['Ana Teste Contrato', 'Bruno Teste Contrato', 'Carla Teste Contrato'];
  v_cpf text; v_soma integer; v_id bigint;
  v_cat integer; v_sugere boolean;
  v_item integer; v_item_sem integer;
  v_ini date; v_fim date;
  v_prev jsonb; v_prev2 jsonb; v_hash text;
  v_sol integer;
  v_toks text[];
  v_esperado text;
  v_txt text; v_n bigint;
  r text[] := '{}';
  m_atualizado    constant text := 'O contrato foi atualizado. Revise e aceite de novo.';
  m_app_antigo    constant text := 'Atualize o AlugApp para pedir este aluguel.';
  m_sem_reposicao constant text := 'Este anúncio ainda não tem valor de reposição. O locador precisa completar o anúncio.';
  m_aceite_antes  constant text := 'Leia e aceite o contrato antes de aceitar o pedido.';
  m_hash_errado   constant text := 'O contrato mudou. Abra de novo e aceite.';
  m_imutavel      constant text := 'Não é permitido alterar o contrato aceito.';
  m_so_locador    constant text := 'Apenas o locador do pedido pode aceitar este contrato.';
begin
  select c.idcategoria, c.sugere_video into v_cat, v_sugere
  from public.categoria c
  order by c.idcategoria limit 1;

  if v_cat is null then
    raise exception 'É necessária 1 categoria para o teste';
  end if;

  v_ini := public.hoje_brasilia() + 10;
  v_fim := v_ini + 3;  -- 3 diárias de R$ 25,00 = R$ 75,00

  begin
    -- -------------------------------------------------------------- preparação
    reset role;
    perform set_config('request.jwt.claims', '', false);
    perform set_config('request.jwt.claim.sub', '', false);

    -- Dois CPFs válidos (mesma conta de privado.cpf_valido) que ninguém usa.
    while cardinality(v_cpfs) < 2 loop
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
      if privado.cpf_valido(v_cpf)
         and not (v_cpf = any(v_cpfs))
         and not exists (select 1 from public.users u where u.cpf_hash = privado.hash_cpf(v_cpf)) then
        v_cpfs := v_cpfs || v_cpf;
      end if;
    end loop;

    -- A e B com CPF; C sem CPF.
    for k in 1 .. 3 loop
      v_auths := v_auths || gen_random_uuid();
      v_emails := v_emails || ('teste.contrato.' || k || '.' || replace(v_auths[k]::text, '-', '') || '@exemplo.invalid');

      insert into auth.users (id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data,
                              created_at, updated_at)
      values (v_auths[k], '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
              v_emails[k], '{}'::jsonb, '{}'::jsonb, now(), now());

      -- Se algum gatilho do Auth já criou o perfil, completa esse perfil.
      v_id := null;
      select u.id into v_id from public.users u where u.auth_id = v_auths[k];
      if v_id is null then
        insert into public.users (auth_id, "fullName", email, cpf, "birthDate", phone, gender,
                                  cep, rua, numero, bairro, cidade, estado)
        values (v_auths[k], v_nomes[k], v_emails[k], v_cpfs[k], date '1990-01-01',
                '(00) 9' || lpad((floor(random() * 100000000))::bigint::text, 8, '0'), 'other',
                '00000-000', 'Rua de Teste', '1', 'Centro', 'Brasília', 'DF')
        returning id into v_id;
      else
        update public.users set "fullName" = v_nomes[k], cpf = v_cpfs[k] where id = v_id;
      end if;
      v_ids := v_ids || v_id;
    end loop;

    a_id := v_ids[1]; a_auth := v_auths[1]; a_email := v_emails[1];
    b_id := v_ids[2]; b_auth := v_auths[2]; b_email := v_emails[2];
    c_id := v_ids[3]; c_auth := v_auths[3]; c_email := v_emails[3];

    -- Aceitar pedido exige conta Mercado Pago ativa do locador.
    insert into privado.contas_recebedor (idusuario, gateway, external_account_id, status)
    values (b_id, 'mercadopago', 'teste-contrato-' || b_id, 'ativa');

    -- Gravados como servidor: diaria_atraso fica nula (o contrato usa a diária).
    insert into public.item (nome, descricao, idcategoria, valor_aluguel_diario, idlocador, estado,
                             valor_reposicao, aviso_sem_caucao_aceito_em, disponivel)
    values ('Furadeira teste contrato', 'teste', v_cat, 25, b_auth, 'Novo', 1500, now(), true)
    returning iditem into v_item;

    insert into public.item (nome, descricao, idcategoria, valor_aluguel_diario, idlocador, estado, disponivel)
    values ('Item sem reposição teste', 'teste', v_cat, 25, b_auth, 'Novo', true)
    returning iditem into v_item_sem;

    -- -------------------------------------------------------------- visitante
    perform set_config('request.jwt.claims', '{"role":"anon"}', false);
    perform set_config('request.jwt.claim.sub', '', false);
    set role anon;

    begin
      perform public.previa_contrato(v_item, v_ini, v_fim);
      r := r || array['anon', 'Executar previa_contrato', 'bloqueado', 'executou'];
    exception
      when insufficient_privilege then
        r := r || array['anon', 'Executar previa_contrato', 'bloqueado', 'bloqueado'];
      when others then
        r := r || array['anon', 'Executar previa_contrato', 'bloqueado', 'erro: ' || sqlerrm];
    end;

    reset role;

    -- -------------------------------------------------------------- prévia (A)
    perform set_config('request.jwt.claims',
      json_build_object('sub', a_auth, 'role', 'authenticated', 'email', a_email)::text, false);
    perform set_config('request.jwt.claim.sub', a_auth::text, false);
    set role authenticated;

    v_esperado := 'mesmo hash / com o nome de B / com o id AlugApp de B / sem CPF / v1';
    begin
      v_prev := public.previa_contrato(v_item, v_ini, v_fim);
      v_prev2 := public.previa_contrato(v_item, v_ini, v_fim);
      v_txt := case when v_prev ->> 'hash' = v_prev2 ->> 'hash' then 'mesmo hash' else 'hash diferente' end
        || ' / ' || case when strpos(v_prev ->> 'texto', 'Bruno Teste Contrato') > 0
                         then 'com o nome de B' else 'sem o nome de B' end
        || ' / ' || case when strpos(v_prev ->> 'texto', 'id AlugApp ' || b_id) > 0
                         then 'com o id AlugApp de B' else 'sem o id AlugApp de B' end
        || ' / ' || case when (v_prev ->> 'texto') ~ '\d{3}\.?\d{3}\.?\d{3}-?\d{2}'
                         then 'com CPF' else 'sem CPF' end
        || ' / ' || coalesce(v_prev ->> 'versao', '(nulo)');
      r := r || array['usuário A', 'previa_contrato duas vezes', v_esperado, v_txt];
    exception when others then
      r := r || array['usuário A', 'previa_contrato duas vezes', v_esperado, 'erro: ' || sqlerrm];
    end;

    -- Resumo e cláusulas com os valores do servidor (diária de atraso = diária,
    -- porque o anúncio não tem diaria_atraso).
    v_toks := array[
      'RESUMO',
      'Período: de ' || to_char(v_ini, 'DD/MM/YYYY') || ' a ' || to_char(v_fim, 'DD/MM/YYYY'),
      'Valor do aluguel: R$ 75,00',
      'Valor de reposição: R$ 1.500,00',
      'Diária de atraso: R$ 25,00 por dia',
      'Ana Teste Contrato',
      'registrado no app com fotos',
      'até o limite de R$ 1.500,00'
    ];
    v_esperado := array_to_string(v_toks, ' / ');
    select string_agg(case when strpos(v_prev ->> 'texto', t) > 0 then t else 'faltou: ' || t end, ' / ' order by n)
      into v_txt
    from unnest(v_toks) with ordinality as x(t, n);
    r := r || array['usuário A', 'Texto da prévia: resumo, valores e período', v_esperado, coalesce(v_txt, '(sem texto)')];

    -- ------------------------------------------- nome com acento, aspas e apóstrofo
    begin
      begin
        reset role;
        update public.users set "fullName" = 'João D''Ávila "Jó"' where id = a_id;
        set role authenticated;

        v_prev := public.previa_contrato(v_item, v_ini, v_fim);
        v_prev2 := public.previa_contrato(v_item, v_ini, v_fim);
        insert into public.solicitacao_aluguel (iditem, idlocador, idlocatario, data_inicio_prevista,
                                                data_fim_prevista, valor_total_previsto, status, hash_contrato_visto)
        values (v_item, b_id, a_id, v_ini, v_fim, 75, 'pendente', v_prev ->> 'hash')
        returning idsolicitacao into v_sol;

        reset role;
        select case when v_prev ->> 'hash' = v_prev2 ->> 'hash' then 'mesmo hash' else 'hash diferente' end
               || ' / ' || case when c.idsolicitacao is null then 'sem contrato' else 'contrato criado' end
               || ' / ' || case when strpos(c.texto, 'João D''Ávila "Jó"') > 0 then 'nome no texto' else 'nome fora do texto' end
          into v_txt
        from (select 1) x
        left join public.contrato_aluguel c on c.idsolicitacao = v_sol;
        raise exception using errcode = 'P0001', message = v_txt;
      end;
    exception when others then
      r := r || array['usuário A', 'Nome com acento, aspas e apóstrofo: prévia e pedido',
                      'mesmo hash / contrato criado / nome no texto', sqlerrm];
    end;

    -- ------------------------------------------------------------ pedidos recusados
    perform set_config('request.jwt.claims',
      json_build_object('sub', a_auth, 'role', 'authenticated', 'email', a_email)::text, false);
    perform set_config('request.jwt.claim.sub', a_auth::text, false);
    set role authenticated;

    begin
      begin
        insert into public.solicitacao_aluguel (iditem, idlocador, idlocatario, data_inicio_prevista,
                                                data_fim_prevista, valor_total_previsto, status, hash_contrato_visto)
        values (v_item, b_id, a_id, v_ini, v_fim, 75, 'pendente', repeat('0', 64));
        raise exception using errcode = 'P0001', message = 'pediu';
      end;
    exception when others then
      r := r || array['usuário A', 'Pedir com hash diferente do contrato', m_atualizado, sqlerrm];
    end;

    -- O anúncio muda de preço entre a prévia e o pedido (mesma regra de quando
    -- o modelo vigente muda; trocar o modelo alteraria a linha v1, que já existe).
    begin
      begin
        v_prev := public.previa_contrato(v_item, v_ini, v_fim);
        reset role;
        update public.item set valor_aluguel_diario = 30 where iditem = v_item;
        set role authenticated;
        insert into public.solicitacao_aluguel (iditem, idlocador, idlocatario, data_inicio_prevista,
                                                data_fim_prevista, valor_total_previsto, status, hash_contrato_visto)
        values (v_item, b_id, a_id, v_ini, v_fim, 75, 'pendente', v_prev ->> 'hash');
        raise exception using errcode = 'P0001', message = 'pediu';
      end;
    exception when others then
      r := r || array['usuário A', 'Pedir depois de o anúncio mudar (prévia antiga)', m_atualizado, sqlerrm];
    end;

    set role authenticated;

    begin
      begin
        insert into public.solicitacao_aluguel (iditem, idlocador, idlocatario, data_inicio_prevista,
                                                data_fim_prevista, valor_total_previsto, status)
        values (v_item, b_id, a_id, v_ini, v_fim, 75, 'pendente');
        raise exception using errcode = 'P0001', message = 'pediu';
      end;
    exception when others then
      r := r || array['usuário A', 'Pedir sem hash_contrato_visto (app antigo)', m_app_antigo, sqlerrm];
    end;

    begin
      perform public.previa_contrato(v_item_sem, v_ini, v_fim);
      r := r || array['usuário A', 'previa_contrato de anúncio sem valor de reposição', m_sem_reposicao, 'gerou a prévia'];
    exception when others then
      r := r || array['usuário A', 'previa_contrato de anúncio sem valor de reposição', m_sem_reposicao, sqlerrm];
    end;

    begin
      begin
        insert into public.solicitacao_aluguel (iditem, idlocador, idlocatario, data_inicio_prevista,
                                                data_fim_prevista, valor_total_previsto, status, hash_contrato_visto)
        values (v_item_sem, b_id, a_id, v_ini, v_fim, 75, 'pendente', repeat('0', 64));
        raise exception using errcode = 'P0001', message = 'pediu';
      end;
    exception when others then
      r := r || array['usuário A', 'Pedir anúncio sem valor de reposição', m_sem_reposicao, sqlerrm];
    end;

    -- -------------------------------------- contrato criado e valores congelados
    v_esperado := 'v1 / 1 / 7500 / 150000 / 2500 / ' || v_sugere::text
                  || ' / aceite do locatário com data / sem aceite do locador / sem anexo / hash igual ao da prévia';
    begin
      begin
        v_prev := public.previa_contrato(v_item, v_ini, v_fim);
        insert into public.solicitacao_aluguel (iditem, idlocador, idlocatario, data_inicio_prevista,
                                                data_fim_prevista, valor_total_previsto, status, hash_contrato_visto)
        values (v_item, b_id, a_id, v_ini, v_fim, 1, 'pendente', v_prev ->> 'hash')
        returning idsolicitacao into v_sol;

        reset role;
        select c.versao_modelo || ' / ' || c.versao_numero || ' / ' || c.valor_aluguel_centavos
               || ' / ' || c.valor_reposicao_centavos || ' / ' || c.diaria_atraso_centavos
               || ' / ' || c.exige_video::text
               || ' / ' || case when c.aceite_locatario_em is null then 'aceite do locatário sem data' else 'aceite do locatário com data' end
               || ' / ' || case when c.aceite_locador_em is null then 'sem aceite do locador' else 'com aceite do locador' end
               || ' / ' || case when c.anexo_identificacao is null then 'sem anexo' else 'com anexo' end
               || ' / ' || case when c.hash_sha256 = v_prev ->> 'hash' then 'hash igual ao da prévia' else 'hash diferente da prévia' end
          into v_txt
        from public.contrato_aluguel c
        where c.idsolicitacao = v_sol;
        r := r || array['usuário A', 'Pedido cria o contrato: versão, valores congelados (centavos) e aceites',
                        v_esperado, coalesce(v_txt, '(sem contrato)')];

        begin
          update public.contrato_aluguel set texto = texto || ' ' where idsolicitacao = v_sol;
          r := r || array['servidor', 'Alterar o texto de um contrato aceito', m_imutavel, 'alterou'];
        exception when others then
          r := r || array['servidor', 'Alterar o texto de um contrato aceito', m_imutavel, sqlerrm];
        end;

        raise exception using errcode = 'P0001', message = 'fim';
      end;
    exception
      when sqlstate 'P0001' then null;
      when others then
        r := r || array['usuário A', 'Pedido cria o contrato: versão, valores congelados (centavos) e aceites',
                        v_esperado, 'erro: ' || sqlerrm];
    end;

    -- ------------------------------------------- leitura e aceite do locador (B)
    begin
      begin
        perform set_config('request.jwt.claims',
          json_build_object('sub', a_auth, 'role', 'authenticated', 'email', a_email)::text, false);
        perform set_config('request.jwt.claim.sub', a_auth::text, false);
        set role authenticated;

        v_prev := public.previa_contrato(v_item, v_ini, v_fim);
        v_hash := v_prev ->> 'hash';
        insert into public.solicitacao_aluguel (iditem, idlocador, idlocatario, data_inicio_prevista,
                                                data_fim_prevista, valor_total_previsto, status, hash_contrato_visto)
        values (v_item, b_id, a_id, v_ini, v_fim, 75, 'pendente', v_hash)
        returning idsolicitacao into v_sol;

        -- A (locatário): lê o contrato, mas não o IP nem altera nada.
        begin
          select count(c.idsolicitacao) into v_n from public.contrato_aluguel c where c.idsolicitacao = v_sol;
          r := r || array['usuário A', 'Ler o contrato do próprio pedido', '1', v_n::text];
        exception when others then
          r := r || array['usuário A', 'Ler o contrato do próprio pedido', '1', 'erro: ' || sqlerrm];
        end;

        begin
          select c.aceite_locatario_ip into v_txt from public.contrato_aluguel c where c.idsolicitacao = v_sol;
          r := r || array['usuário A', 'Ler o IP gravado no aceite', 'bloqueado', 'leu'];
        exception
          when insufficient_privilege then
            r := r || array['usuário A', 'Ler o IP gravado no aceite', 'bloqueado', 'bloqueado'];
          when others then
            r := r || array['usuário A', 'Ler o IP gravado no aceite', 'bloqueado', 'erro: ' || sqlerrm];
        end;

        begin
          begin
            update public.contrato_aluguel set texto = 'x' where idsolicitacao = v_sol;
            get diagnostics v_n = row_count;
            raise exception using errcode = 'P0001', message = 'alterou ' || v_n || ' linha(s)';
          end;
        exception
          when insufficient_privilege then
            r := r || array['usuário A', 'Alterar o contrato (UPDATE)', 'bloqueado', 'bloqueado'];
          when others then
            r := r || array['usuário A', 'Alterar o contrato (UPDATE)', 'bloqueado', sqlerrm];
        end;

        begin
          begin
            delete from public.contrato_aluguel where idsolicitacao = v_sol;
            get diagnostics v_n = row_count;
            raise exception using errcode = 'P0001', message = 'apagou ' || v_n || ' linha(s)';
          end;
        exception
          when insufficient_privilege then
            r := r || array['usuário A', 'Apagar o contrato (DELETE)', 'bloqueado', 'bloqueado'];
          when others then
            r := r || array['usuário A', 'Apagar o contrato (DELETE)', 'bloqueado', sqlerrm];
        end;

        begin
          r := r || array['usuário A', 'versao_contrato_aluguel do próprio pedido', '1',
                          coalesce(public.versao_contrato_aluguel(v_sol)::text, '(nulo)')];
        exception when others then
          r := r || array['usuário A', 'versao_contrato_aluguel do próprio pedido', '1', 'erro: ' || sqlerrm];
        end;

        begin
          begin
            perform public.aceitar_contrato(v_sol, v_hash);
            raise exception using errcode = 'P0001', message = 'aceitou';
          end;
        exception when others then
          r := r || array['usuário A', 'Locatário chama aceitar_contrato', m_so_locador, sqlerrm];
        end;

        -- C (terceiro): não vê nada do contrato dos outros.
        perform set_config('request.jwt.claims',
          json_build_object('sub', c_auth, 'role', 'authenticated', 'email', c_email)::text, false);
        perform set_config('request.jwt.claim.sub', c_auth::text, false);
        set role authenticated;

        begin
          select count(c.idsolicitacao) into v_n from public.contrato_aluguel c where c.idsolicitacao = v_sol;
          r := r || array['usuário C (terceiro)', 'Ler o contrato de outras pessoas', '0', v_n::text];
        exception when others then
          r := r || array['usuário C (terceiro)', 'Ler o contrato de outras pessoas', '0', 'erro: ' || sqlerrm];
        end;

        begin
          r := r || array['usuário C (terceiro)', 'versao_contrato_aluguel de outras pessoas', '(nulo)',
                          coalesce(public.versao_contrato_aluguel(v_sol)::text, '(nulo)')];
        exception when others then
          r := r || array['usuário C (terceiro)', 'versao_contrato_aluguel de outras pessoas', '(nulo)', 'erro: ' || sqlerrm];
        end;

        -- B (locador)
        perform set_config('request.jwt.claims',
          json_build_object('sub', b_auth, 'role', 'authenticated', 'email', b_email)::text, false);
        perform set_config('request.jwt.claim.sub', b_auth::text, false);
        set role authenticated;

        begin
          select count(c.idsolicitacao) into v_n from public.contrato_aluguel c where c.idsolicitacao = v_sol;
          r := r || array['usuário B (locador)', 'Ler o contrato do próprio pedido', '1', v_n::text];
        exception when others then
          r := r || array['usuário B (locador)', 'Ler o contrato do próprio pedido', '1', 'erro: ' || sqlerrm];
        end;

        begin
          begin
            update public.solicitacao_aluguel set status = 'aguardando_pagamento' where idsolicitacao = v_sol;
            get diagnostics v_n = row_count;
            raise exception using errcode = 'P0001', message = 'atualizou ' || v_n || ' linha(s)';
          end;
        exception when others then
          r := r || array['usuário B (locador)', 'Aceitar o pedido sem aceitar o contrato', m_aceite_antes, sqlerrm];
        end;

        begin
          begin
            update public.solicitacao_aluguel set hash_contrato_visto = repeat('1', 64) where idsolicitacao = v_sol;
            get diagnostics v_n = row_count;
            raise exception using errcode = 'P0001', message = 'atualizou ' || v_n || ' linha(s)';
          end;
        exception when others then
          r := r || array['usuário B (locador)', 'Trocar hash_contrato_visto do pedido', m_imutavel, sqlerrm];
        end;

        begin
          begin
            perform public.aceitar_contrato(v_sol, repeat('0', 64));
            raise exception using errcode = 'P0001', message = 'aceitou';
          end;
        exception when others then
          r := r || array['usuário B (locador)', 'aceitar_contrato com hash errado', m_hash_errado, sqlerrm];
        end;

        begin
          begin
            perform public.aceitar_contrato(v_sol, v_hash);
            perform public.aceitar_contrato(v_sol, v_hash);  -- repetir não dá erro
            v_txt := coalesce(public.contrato_aceito_locador(v_sol)::text, '(nulo)');
            update public.solicitacao_aluguel set status = 'aguardando_pagamento' where idsolicitacao = v_sol;
            select v_txt || ' / ' || s.status into v_txt
            from public.solicitacao_aluguel s where s.idsolicitacao = v_sol;
            raise exception using errcode = 'P0001', message = v_txt;
          end;
        exception when others then
          r := r || array['usuário B (locador)', 'aceitar_contrato com o hash certo (2 vezes) e aceitar o pedido',
                          'true / aguardando_pagamento', sqlerrm];
        end;

        raise exception using errcode = 'P0001', message = 'fim';
      end;
    exception
      when sqlstate 'P0001' then null;
      when others then
        r := r || array['usuário A', 'Pedido para os testes de leitura e aceite', 'criado', 'erro: ' || sqlerrm];
    end;

    -- ----------------------------------------------- pedido antigo, sem contrato
    begin
      begin
        reset role;
        perform set_config('request.jwt.claims', '', false);
        perform set_config('request.jwt.claim.sub', '', false);
        insert into public.solicitacao_aluguel (iditem, idlocador, idlocatario, data_inicio_prevista,
                                                data_fim_prevista, valor_total_previsto, status)
        values (v_item, b_id, a_id, v_ini, v_fim, 75, 'pendente')
        returning idsolicitacao into v_sol;

        perform set_config('request.jwt.claims',
          json_build_object('sub', b_auth, 'role', 'authenticated', 'email', b_email)::text, false);
        perform set_config('request.jwt.claim.sub', b_auth::text, false);
        set role authenticated;

        update public.solicitacao_aluguel set status = 'aguardando_pagamento' where idsolicitacao = v_sol;
        select s.status || ' / ' || case when public.versao_contrato_aluguel(v_sol) is null
                                         then 'sem contrato' else 'com contrato' end
          into v_txt
        from public.solicitacao_aluguel s where s.idsolicitacao = v_sol;
        raise exception using errcode = 'P0001', message = v_txt;
      end;
    exception when others then
      r := r || array['usuário B (locador)', 'Aceitar pedido antigo, sem contrato (regras de hoje)',
                      'aguardando_pagamento / sem contrato', sqlerrm];
    end;

    -- ------------------------------------------------- canal de moderação (admin)
    -- Hoje o CHECK de status de solicitacao_aluguel não aceita 'moderacao',
    -- então o INSERT pode falhar por isso; o que se confere é que o erro não é
    -- o do hash do contrato.
    begin
      begin
        perform set_config('request.jwt.claims',
          json_build_object('sub', c_auth, 'role', 'authenticated', 'email', c_email,
                            'app_metadata', json_build_object('role', 'admin'))::text, false);
        perform set_config('request.jwt.claim.sub', c_auth::text, false);
        set role authenticated;

        insert into public.solicitacao_aluguel (iditem, idlocador, idlocatario, data_inicio_prevista,
                                                data_fim_prevista, valor_total_previsto, status, eh_moderacao)
        values (null, c_id, a_id, v_ini, v_fim, 0, 'moderacao', true)
        returning idsolicitacao into v_sol;

        reset role;
        raise exception using errcode = 'P0001', message = case
          when exists (select 1 from public.contrato_aluguel c where c.idsolicitacao = v_sol) then 'criou contrato'
          else 'não pediu hash' end;
      end;
    exception when others then
      r := r || array['admin (simulado em C)', 'Canal de moderação (eh_moderacao) não pede o hash do contrato',
                      'não pediu hash',
                      case when sqlerrm in (m_app_antigo, 'criou contrato') then sqlerrm else 'não pediu hash' end];
    end;

    -- ------------------------------------------- pagamento aprovado gera o anexo
    begin
      begin
        perform set_config('request.jwt.claims',
          json_build_object('sub', a_auth, 'role', 'authenticated', 'email', a_email)::text, false);
        perform set_config('request.jwt.claim.sub', a_auth::text, false);
        set role authenticated;

        v_prev := public.previa_contrato(v_item, v_ini, v_fim);
        v_hash := v_prev ->> 'hash';
        insert into public.solicitacao_aluguel (iditem, idlocador, idlocatario, data_inicio_prevista,
                                                data_fim_prevista, valor_total_previsto, status, hash_contrato_visto)
        values (v_item, b_id, a_id, v_ini, v_fim, 75, 'pendente', v_hash)
        returning idsolicitacao into v_sol;

        -- Servidor confirma o pagamento (mp_processar_pagamento_server roda
        -- como dono, sem passar pela máquina de estados do app).
        reset role;
        perform set_config('request.jwt.claims', '', false);
        perform set_config('request.jwt.claim.sub', '', false);
        update public.solicitacao_aluguel set status = 'aprovado' where idsolicitacao = v_sol;

        select case when strpos(c.anexo_identificacao,
                                regexp_replace(v_cpfs[1], '^(\d{3})(\d{3})(\d{3})(\d{2})$', '\1.\2.\3-\4')) > 0
                     and strpos(c.anexo_identificacao,
                                regexp_replace(v_cpfs[2], '^(\d{3})(\d{3})(\d{3})(\d{2})$', '\1.\2.\3-\4')) > 0
                    then 'com os dois CPFs' else 'sem os CPFs' end
               || ' / ' || case when c.anexo_hash_sha256
                                     = encode(extensions.digest(convert_to(c.anexo_identificacao, 'UTF8'), 'sha256'), 'hex')
                                then 'hash do anexo confere' else 'hash do anexo não confere' end
               || ' / ' || case when c.hash_sha256 = v_hash then 'hash do contrato igual' else 'hash do contrato mudou' end
               || ' / ' || case when c.anexo_gerado_em is null then 'sem data' else 'com data' end
          into v_txt
        from public.contrato_aluguel c
        where c.idsolicitacao = v_sol;
        raise exception using errcode = 'P0001', message = coalesce(v_txt, '(sem contrato)');
      end;
    exception when others then
      r := r || array['servidor', 'Pagamento aprovado gera o anexo com os CPFs completos',
                      'com os dois CPFs / hash do anexo confere / hash do contrato igual / com data', sqlerrm];
    end;

    raise exception using errcode = 'P0001', message = 'fim';
  exception
    when sqlstate 'P0001' then null;
    when others then
      r := r || array['preparação', 'Criar usuários, conta e anúncios de teste', 'ok', 'erro: ' || sqlerrm];
  end;

  reset role;
  perform set_config('request.jwt.claims', '', false);
  perform set_config('request.jwt.claim.sub', '', false);

  for i in 1 .. coalesce(array_length(r, 1), 0) / 4 loop
    insert into resultado_base_legal values (
      300 + i, '3. Contrato',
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

select secao, papel, teste, esperado, obtido, situacao
from resultado_base_legal
order by ordem;
