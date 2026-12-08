-- =============================================================================
-- Teste da base legal (Entrega 1)
-- =============================================================================
-- Rodar no Supabase: SQL Editor > New query > colar tudo > Run.
-- Simula os papéis com os mesmos mecanismos da API (role + JWT):
--   * visitante (anon)
--   * usuários logados (não administradores, não banidos) criados pelo próprio
--     script; o administrador é simulado pelo JWT de um deles.
-- O script só cria e altera linhas próprias: usuários de teste (auth.users e
-- users, e-mail @exemplo.invalid, CPF válido gerado aqui), conta Mercado Pago
-- fictícia, anúncios, pedidos, um modelo de contrato e, na seção 4,
-- transação, pagamento, mensagens, notificação e sessão de login de teste.
-- Nenhuma linha que já existe é alterada. Cada seção roda dentro de um
-- sub-bloco que termina com errcode 'P0001' e é desfeito, então nada fica
-- gravado, mesmo que algo falhe. Pode rodar em produção.
-- Resultado: tabela com uma linha por teste (OK / FALHOU), na ordem das seções.
-- Cada seção termina com a linha "Seção N executada até o fim" (esperado ok).
-- Se a seção parou no meio, essa linha traz o erro; se a linha nem existir, o
-- fim do script a grava como "ausente" (FALHOU).
-- Pré-requisito: pelo menos 1 categoria.
--
-- Seções (cada uma é um bloco do $$ ... $$ e numera a partir de N*100):
--   1. Termos de Uso versionados com aceite obrigatório (20261215_termos_uso)
--   2. Anúncio protegido: reposição, diária de atraso, vídeo e aviso sem
--      caução (20261216_anuncio_protecao)
--   3. Contrato do aluguel (20261217_contrato_aluguel)
--   4. Guarda e exclusão: conta com contrato é anonimizada, não apagada;
--      aluguel em andamento impede a exclusão
--      (20261218_guarda_exclusao)
-- =============================================================================

create temp table if not exists resultado_base_legal (
  ordem int, secao text, papel text, teste text, esperado text, obtido text, situacao text
);
truncate resultado_base_legal;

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
-- CPF (só dígitos, válido e que nenhum outro perfil usa).
-- Em produção, users tem NOT NULL em "fullName", email, cpf, "birthDate",
-- phone, gender, created_at e is_banned, então todo usuário de teste tem CPF:
-- p_com_cpf ficou só para as chamadas existentes e não muda nada (passe true).
-- Nenhum gatilho de INSERT em auth.users cria o perfil; o perfil é inserido
-- aqui, como postgres (os gatilhos de users que só valem para o app passam).
-- Só é chamada, como postgres, dentro dos sub-blocos desfeitos das seções.
-- Funções temporárias: somem quando a sessão termina.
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
  o_email := 'teste.base.legal.' || replace(o_auth::text, '-', '') || '@exemplo.invalid';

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

-- ============================================================================
-- 1. Termos de Uso
-- ============================================================================
do $$
declare
  a_id bigint; a_auth uuid; a_email text; a_cpf text;
  v_versao_antes constant text := '2026-11-v0';
  v_em_antes constant timestamptz := timestamptz '2026-11-01 12:00:00+00';
  r text[] := '{}';
begin
  begin
    -- -------------------------------------------------------------- preparação
    reset role;
    perform set_config('request.jwt.claims', '', false);
    perform set_config('request.jwt.claim.sub', '', false);

    select * into a_id, a_auth, a_email, a_cpf
    from pg_temp.teste_criar_usuario('Ana Teste Termos', true);

    -- Aceite antigo gravado pelo servidor: o app não pode trocar.
    update public.users
       set aceite_termos_versao = v_versao_antes, aceite_termos_em = v_em_antes
     where id = a_id;

    -- -------------------------------------------------------------- visitante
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

    -- -------------------------------------------------------------- usuário A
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
      r := r || array['usuário A', 'Gravar aceite_termos_versao direto na tabela', v_versao_antes, sqlerrm];
    end;

    begin
      begin
        update public.users set aceite_termos_em = '2000-01-01' where id = a_id;
        raise exception using errcode = 'P0001', message = coalesce(
          (select aceite_termos_em::text from public.users where id = a_id), '(nulo)');
      end;
    exception when sqlstate 'P0001' then
      r := r || array['usuário A', 'Gravar aceite_termos_em direto na tabela', v_em_antes::text, sqlerrm];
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
                 || case when u.aceite_termos_em is null then 'sem data'
                         when u.aceite_termos_em = v_em_antes then 'data antiga'
                         else 'com data' end
          from public.users u where u.id = a_id);
      end;
    exception
      when sqlstate 'P0001' then
        r := r || array['usuário A', 'aceitar_termos com a versão vigente', '2026-12-v1 / com data', sqlerrm];
      when others then
        r := r || array['usuário A', 'aceitar_termos com a versão vigente', '2026-12-v1 / com data', 'erro: ' || sqlerrm];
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
  a_id bigint; a_auth uuid; a_email text; a_cpf text;
  v_cat integer; v_sugere boolean;
  v_item bigint; v_txt text;
  r text[] := '{}';
begin
  select c.idcategoria, c.sugere_video into v_cat, v_sugere
  from public.categoria c
  order by c.idcategoria limit 1;

  if v_cat is null then
    raise exception 'É necessária 1 categoria para o teste';
  end if;

  begin
    -- -------------------------------------------------------------- preparação
    reset role;
    perform set_config('request.jwt.claims', '', false);
    perform set_config('request.jwt.claim.sub', '', false);

    select * into a_id, a_auth, a_email, a_cpf
    from pg_temp.teste_criar_usuario('Ana Teste Anúncio', true);

    -- -------------------------------------------------------------- visitante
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

    -- -------------------------------------------------------------- usuário A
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
-- Usuários A (locatário), B (locador) e C (terceiro), conta Mercado Pago
-- fictícia de B, dois anúncios de B (um completo e um sem valor de
-- reposição), um modelo de contrato de teste e os pedidos: tudo criado aqui e
-- desfeito no fim. Para o CPF sem oráculo, também D (conta logada sem perfil,
-- só em auth.users). As mensagens esperadas são cópias das das migrations
-- 20261217_contrato_aluguel e 20261217_cadastro_sem_oraculo_cpf.
-- A mensagem "Não é permitido apagar o contrato de um aluguel." não aparece
-- aqui: só postgres tem DELETE, e no SQL Editor a sessão é dele.
do $$
declare
  a_id bigint; a_auth uuid; a_email text; a_cpf text;
  b_id bigint; b_auth uuid; b_email text; b_cpf text;
  c_id bigint; c_auth uuid; c_email text; c_cpf text;
  d_auth uuid; d_email text;
  v_cpf_livre text; v_restricao text;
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
  m_proprio       constant text := 'Você não pode alugar o próprio anúncio.';
  m_removido      constant text := 'Este anúncio foi removido pelo anunciante';
  m_aceite_antes  constant text := 'Leia e aceite o contrato antes de aceitar o pedido.';
  m_hash_errado   constant text := 'O contrato mudou. Abra de novo e aceite.';
  m_fora_pendente constant text := 'O contrato só pode ser aceito enquanto o pedido está pendente.';
  m_imutavel      constant text := 'Não é permitido alterar o contrato aceito.';
  m_anexo_inteiro constant text := 'O anexo de identificação é gravado inteiro, de uma vez.';
  m_cpf_fixo      constant text := 'O CPF não pode ser alterado pelo app. Fale com o suporte do AlugApp.';
  m_modelo        constant text := 'O modelo de contrato publicado não muda. Crie uma versão nova.';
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

    select * into a_id, a_auth, a_email, a_cpf
    from pg_temp.teste_criar_usuario('Ana Teste Contrato', true);
    select * into b_id, b_auth, b_email, b_cpf
    from pg_temp.teste_criar_usuario('Bruno Teste Contrato', true);
    select * into c_id, c_auth, c_email, c_cpf
    from pg_temp.teste_criar_usuario('Carla Teste Contrato', true);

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
                              or strpos(v_prev ->> 'texto', a_cpf) > 0
                              or strpos(v_prev ->> 'texto', b_cpf) > 0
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
      'até o limite de R$ 1.500,00',
      'CPF com parte dos números oculta',
      'por 5 anos depois do fim do aluguel',
      'pelo prazo informado nos Termos de Uso'
    ];
    v_esperado := array_to_string(v_toks, ' / ');
    select string_agg(case when strpos(v_prev ->> 'texto', t) > 0 then t else 'faltou: ' || t end, ' / ' order by n)
      into v_txt
    from unnest(v_toks) with ordinality as x(t, n);
    r := r || array['usuário A', 'Texto da prévia: resumo, valores, período e cláusulas', v_esperado, coalesce(v_txt, '(sem texto)')];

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

    -- --------------------------------------------------------- prévias recusadas
    perform set_config('request.jwt.claims',
      json_build_object('sub', b_auth, 'role', 'authenticated', 'email', b_email)::text, false);
    perform set_config('request.jwt.claim.sub', b_auth::text, false);
    set role authenticated;

    begin
      perform public.previa_contrato(v_item, v_ini, v_fim);
      r := r || array['usuário B (locador)', 'previa_contrato do próprio anúncio', m_proprio, 'gerou a prévia'];
    exception when others then
      r := r || array['usuário B (locador)', 'previa_contrato do próprio anúncio', m_proprio, sqlerrm];
    end;

    perform set_config('request.jwt.claims',
      json_build_object('sub', a_auth, 'role', 'authenticated', 'email', a_email)::text, false);
    perform set_config('request.jwt.claim.sub', a_auth::text, false);
    set role authenticated;

    begin
      begin
        reset role;
        update public.item set excluido_em = now() where iditem = v_item;
        set role authenticated;
        perform public.previa_contrato(v_item, v_ini, v_fim);
        raise exception using errcode = 'P0001', message = 'gerou a prévia';
      end;
    exception when others then
      r := r || array['usuário A', 'previa_contrato de anúncio removido', m_removido, sqlerrm];
    end;

    -- ------------------------------------------------------------ pedidos recusados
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

    -- ----------------------------- contrato criado, valores congelados e imutável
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

        -- Nem o dono do banco muda o que foi aceito.
        begin
          update public.contrato_aluguel set texto = texto || ' ' where idsolicitacao = v_sol;
          r := r || array['servidor', 'Alterar o texto de um contrato aceito', m_imutavel, 'alterou'];
        exception when others then
          r := r || array['servidor', 'Alterar o texto de um contrato aceito', m_imutavel, sqlerrm];
        end;

        begin
          update public.contrato_aluguel set aceite_locador_ip = '127.0.0.1' where idsolicitacao = v_sol;
          r := r || array['servidor', 'Gravar o IP do aceite do locador sem a data do aceite', m_imutavel, 'alterou'];
        exception when others then
          r := r || array['servidor', 'Gravar o IP do aceite do locador sem a data do aceite', m_imutavel, sqlerrm];
        end;

        begin
          update public.contrato_aluguel set anexo_identificacao = 'x' where idsolicitacao = v_sol;
          r := r || array['servidor', 'Gravar só parte do anexo de identificação', m_anexo_inteiro, 'alterou'];
        exception when others then
          r := r || array['servidor', 'Gravar só parte do anexo de identificação', m_anexo_inteiro, sqlerrm];
        end;

        -- service_role (Edge Functions) só lê contrato e modelo: sem DELETE, o
        -- apagar para no privilégio da tabela (42501), antes do gatilho.
        begin
          begin
            set role service_role;
            delete from public.contrato_aluguel where idsolicitacao = v_sol;
            get diagnostics v_n = row_count;
            raise exception using errcode = 'P0001', message = 'apagou ' || v_n || ' linha(s)';
          end;
        exception when others then
          r := r || array['servidor (service_role)', 'Apagar o contrato de um aluguel (código do erro)', '42501',
                          case when sqlstate = '42501' then '42501' else sqlstate || ': ' || sqlerrm end];
        end;

        select coalesce(string_agg(t || ' ' || p, ', ' order by t, p), 'nenhuma')
               || ' / leitura: '
               || case when has_table_privilege('service_role', 'public.contrato_aluguel', 'SELECT')
                            and has_table_privilege('service_role', 'public.modelo_contrato', 'SELECT')
                       then 'sim' else 'não' end
          into v_txt
        from unnest(array['public.contrato_aluguel', 'public.modelo_contrato']) as t,
             unnest(array['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) as p
        where has_table_privilege('service_role', t, p);
        r := r || array['servidor (service_role)', 'Gravar em contrato_aluguel e modelo_contrato (permissões)',
                        'nenhuma / leitura: sim', v_txt];

        -- O dono do banco, conectado como ele (SQL Editor), apaga: é o caminho
        -- da limpeza manual e do job de guarda. Desfeito no fim deste bloco.
        begin
          begin
            delete from public.contrato_aluguel where idsolicitacao = v_sol;
            get diagnostics v_n = row_count;
            raise exception using errcode = 'P0001', message = 'apagou ' || v_n || ' linha(s)';
          end;
        exception when others then
          r := r || array['postgres (SQL Editor)', 'Apagar o contrato de teste', 'apagou 1 linha(s)',
                          case when sqlstate = 'P0001' then sqlerrm
                               else sqlerrm || ' (current_user ' || current_user || ', session_user ' || session_user || ')' end];
        end;

        raise exception using errcode = 'P0001', message = 'fim';
      end;
    exception
      when sqlstate 'P0001' then
        if sqlerrm <> 'fim' then
          r := r || array['usuário A', 'Pedido cria o contrato: versão, valores congelados (centavos) e aceites',
                          'fim', 'erro: ' || sqlerrm];
        end if;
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

        -- Servidor com papel e JWT de service_role (Edge Functions), sem ser
        -- parte do pedido: privado.chamada_do_servidor() libera a resposta.
        reset role;
        perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
        perform set_config('request.jwt.claim.sub', '', true);
        begin
          set role service_role;
          v_txt := coalesce(public.versao_contrato_aluguel(v_sol)::text, '(nulo)');
          reset role;
          r := r || array['servidor (service_role)', 'versao_contrato_aluguel sem ser parte do pedido', '1', v_txt];
        exception when others then
          -- o papel volta sozinho quando o sub-bloco é desfeito
          r := r || array['servidor (service_role)', 'versao_contrato_aluguel sem ser parte do pedido', '1',
                          'erro: ' || sqlerrm];
        end;
        reset role;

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

        -- O pedido sai de pendente (aqui, recusado pelo servidor) antes do aceite.
        begin
          begin
            reset role;
            update public.solicitacao_aluguel set status = 'rejeitado' where idsolicitacao = v_sol;
            set role authenticated;
            perform public.aceitar_contrato(v_sol, v_hash);
            raise exception using errcode = 'P0001', message = 'aceitou';
          end;
        exception when others then
          r := r || array['usuário B (locador)', 'aceitar_contrato com o pedido fora de pendente (rejeitado)',
                          m_fora_pendente, sqlerrm];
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
      when sqlstate 'P0001' then
        if sqlerrm <> 'fim' then
          r := r || array['usuário A', 'Pedido para os testes de leitura e aceite', 'fim', 'erro: ' || sqlerrm];
        end if;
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
    -- Hoje o check de status de solicitacao_aluguel não aceita 'moderacao'.
    -- Valem só dois resultados: o pedido entra sem contrato ("não pediu hash")
    -- ou para nesse check (23514), que roda depois de todos os gatilhos BEFORE.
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
                      case when sqlstate = '23514' then 'não pediu hash'
                           when sqlstate = 'P0001' then sqlerrm
                           else sqlstate || ': ' || sqlerrm end];
    end;

    -- ------------------------------------------- pagamento aprovado gera o anexo
    v_esperado := 'CPFs mascarados (***.ddd.ddd-**) / sem CPF completo / cópia cifrada com os CPFs completos'
                  || ' / hash do anexo confere / hash do anexo completo confere / hash do contrato igual / com data';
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

        -- O hash do contrato sai do texto antes de procurar CPF: 64 dígitos
        -- hexadecimais podem ter 11 algarismos seguidos.
        select case when (select count(*) from regexp_matches(c.anexo_identificacao,
                                                              'CPF \*\*\*\.[0-9]{3}\.[0-9]{3}-\*\*', 'g')) = 2
                         and strpos(c.anexo_identificacao,
                                    '***.' || substr(a_cpf, 4, 3) || '.' || substr(a_cpf, 7, 3) || '-**') > 0
                         and strpos(c.anexo_identificacao,
                                    '***.' || substr(b_cpf, 4, 3) || '.' || substr(b_cpf, 7, 3) || '-**') > 0
                    then 'CPFs mascarados (***.ddd.ddd-**)' else 'CPFs fora do formato mascarado' end
               || ' / ' || case when replace(c.anexo_identificacao, c.hash_sha256, '')
                                       ~ '[0-9]{3}\.?[0-9]{3}\.?[0-9]{3}-?[0-9]{2}'
                                     or strpos(c.anexo_identificacao, a_cpf) > 0
                                     or strpos(c.anexo_identificacao, b_cpf) > 0
                                then 'com CPF completo' else 'sem CPF completo' end
               || ' / ' || case when c.anexo_completo_cifrado like 'enc:v1:%'
                                     and strpos(privado.decifrar_cpf(c.anexo_completo_cifrado),
                                                regexp_replace(a_cpf, '^(\d{3})(\d{3})(\d{3})(\d{2})$', '\1.\2.\3-\4')) > 0
                                     and strpos(privado.decifrar_cpf(c.anexo_completo_cifrado),
                                                regexp_replace(b_cpf, '^(\d{3})(\d{3})(\d{3})(\d{2})$', '\1.\2.\3-\4')) > 0
                                then 'cópia cifrada com os CPFs completos' else 'cópia cifrada sem os CPFs completos' end
               || ' / ' || case when c.anexo_hash_sha256
                                     = encode(extensions.digest(convert_to(c.anexo_identificacao, 'UTF8'), 'sha256'), 'hex')
                                then 'hash do anexo confere' else 'hash do anexo não confere' end
               || ' / ' || case when c.anexo_completo_hash_sha256
                                     = encode(extensions.digest(convert_to(privado.decifrar_cpf(c.anexo_completo_cifrado), 'UTF8'), 'sha256'), 'hex')
                                then 'hash do anexo completo confere' else 'hash do anexo completo não confere' end
               || ' / ' || case when c.hash_sha256 = v_hash then 'hash do contrato igual' else 'hash do contrato mudou' end
               || ' / ' || case when c.anexo_gerado_em is null then 'sem data' else 'com data' end
          into v_txt
        from public.contrato_aluguel c
        where c.idsolicitacao = v_sol;
        r := r || array['servidor', 'Pagamento aprovado gera o anexo (CPF mascarado) e a cópia completa cifrada',
                        v_esperado, coalesce(v_txt, '(sem contrato)')];

        begin
          update public.contrato_aluguel set anexo_identificacao = anexo_identificacao || ' '
          where idsolicitacao = v_sol;
          r := r || array['servidor', 'Alterar o anexo já gravado', m_imutavel, 'alterou'];
        exception when others then
          r := r || array['servidor', 'Alterar o anexo já gravado', m_imutavel, sqlerrm];
        end;

        -- A consulta de conferência do PROGRESSO (aluguel pago sem anexo), só
        -- neste pedido, e a geração à mão, que não refaz anexo já gravado.
        -- gerar_anexos_pendentes() não roda aqui: ela passaria por contratos
        -- reais.
        begin
          select count(*) into v_n
          from public.contrato_aluguel c
          join public.solicitacao_aluguel s on s.idsolicitacao = c.idsolicitacao
          where c.idsolicitacao = v_sol
            and c.anexo_identificacao is null
            and not s.eh_moderacao
            and s.status in ('aprovado', 'aguardando_entrega', 'em_andamento', 'aguardando_devolucao', 'concluido');
          r := r || array['servidor', 'Anexo pendente / gerar de novo o anexo já gravado', '0 / não gerou',
                          v_n || ' / ' || case when privado.gerar_anexo_contrato(v_sol) then 'gerou' else 'não gerou' end];
        exception when others then
          r := r || array['servidor', 'Anexo pendente / gerar de novo o anexo já gravado', '0 / não gerou',
                          'erro: ' || sqlerrm];
        end;

        select coalesce(string_agg(p || ' ' || f, ', ' order by p, f), 'ninguém')
          into v_txt
        from unnest(array['anon', 'authenticated', 'service_role']) as p,
             unnest(array['privado.gerar_anexos_pendentes()', 'privado.gerar_anexo_contrato(integer)']) as f
        where has_function_privilege(p, f, 'EXECUTE');
        r := r || array['servidor', 'Quem executa gerar_anexos_pendentes e gerar_anexo_contrato (além do postgres)',
                        'ninguém', v_txt];

        -- A (parte) vê o anexo mascarado, mas não a cópia completa nem o hash dela.
        perform set_config('request.jwt.claims',
          json_build_object('sub', a_auth, 'role', 'authenticated', 'email', a_email)::text, false);
        perform set_config('request.jwt.claim.sub', a_auth::text, false);
        set role authenticated;

        begin
          select count(c.idsolicitacao) into v_n from public.contrato_aluguel c
          where c.idsolicitacao = v_sol and c.anexo_identificacao is not null;
          r := r || array['usuário A', 'Ler o anexo mascarado do próprio contrato', '1', v_n::text];
        exception when others then
          r := r || array['usuário A', 'Ler o anexo mascarado do próprio contrato', '1', 'erro: ' || sqlerrm];
        end;

        begin
          select c.anexo_completo_cifrado into v_txt from public.contrato_aluguel c where c.idsolicitacao = v_sol;
          r := r || array['usuário A', 'Ler a cópia completa cifrada do anexo', 'bloqueado', 'leu'];
        exception
          when insufficient_privilege then
            r := r || array['usuário A', 'Ler a cópia completa cifrada do anexo', 'bloqueado', 'bloqueado'];
          when others then
            r := r || array['usuário A', 'Ler a cópia completa cifrada do anexo', 'bloqueado', 'erro: ' || sqlerrm];
        end;

        begin
          select c.anexo_completo_hash_sha256 into v_txt from public.contrato_aluguel c where c.idsolicitacao = v_sol;
          r := r || array['usuário A', 'Ler o hash do anexo completo', 'bloqueado', 'leu'];
        exception
          when insufficient_privilege then
            r := r || array['usuário A', 'Ler o hash do anexo completo', 'bloqueado', 'bloqueado'];
          when others then
            r := r || array['usuário A', 'Ler o hash do anexo completo', 'bloqueado', 'erro: ' || sqlerrm];
        end;

        raise exception using errcode = 'P0001', message = 'fim';
      end;
    exception
      when sqlstate 'P0001' then
        if sqlerrm <> 'fim' then
          r := r || array['servidor', 'Pagamento aprovado gera o anexo (CPF mascarado) e a cópia completa cifrada',
                          'fim', 'erro: ' || sqlerrm];
        end if;
      when others then
        r := r || array['servidor', 'Pagamento aprovado gera o anexo (CPF mascarado) e a cópia completa cifrada',
                        v_esperado, 'erro: ' || sqlerrm];
    end;

    -- ------------------------- CPF sem oráculo (20261217_cadastro_sem_oraculo_cpf)
    -- O anexo mostra à outra parte o CPF mascarado. Ninguém pode perguntar ao
    -- banco, sem limite, se um CPF existe: nem por cadastro_existe, nem
    -- trocando o próprio CPF e vendo se o índice único recusa (23505).
    begin
      begin
        reset role;
        perform set_config('request.jwt.claims', '', false);
        perform set_config('request.jwt.claim.sub', '', false);

        -- D: conta logada sem perfil (quem está na tela Completar perfil).
        d_auth := gen_random_uuid();
        d_email := 'teste.base.legal.' || replace(d_auth::text, '-', '') || '@exemplo.invalid';
        insert into auth.users (id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data,
                                created_at, updated_at)
        values (d_auth, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
                d_email, '{}'::jsonb, '{}'::jsonb, now(), now());

        -- CPF válido que nenhum perfil usa (gerado aqui, como postgres).
        v_cpf_livre := pg_temp.teste_cpf_livre();

        perform set_config('request.jwt.claims',
          json_build_object('sub', d_auth, 'role', 'authenticated', 'email', d_email)::text, false);
        perform set_config('request.jwt.claim.sub', d_auth::text, false);
        set role authenticated;

        begin
          r := r || array['conta logada sem perfil', 'cadastro_existe com o CPF de B (só dígitos / formatado)',
                          'não existe / não existe',
                          case when public.cadastro_existe(null, null, b_cpf) then 'existe' else 'não existe' end
                          || ' / ' ||
                          case when public.cadastro_existe(null, null,
                                      regexp_replace(b_cpf, '^(\d{3})(\d{3})(\d{3})(\d{2})$', '\1.\2.\3-\4'))
                               then 'existe' else 'não existe' end];
        exception when others then
          r := r || array['conta logada sem perfil', 'cadastro_existe com o CPF de B (só dígitos / formatado)',
                          'não existe / não existe', 'erro: ' || sqlerrm];
        end;

        perform set_config('request.jwt.claims',
          json_build_object('sub', a_auth, 'role', 'authenticated', 'email', a_email)::text, false);
        perform set_config('request.jwt.claim.sub', a_auth::text, false);
        set role authenticated;

        begin
          r := r || array['usuário A', 'cadastro_existe com o CPF de B', 'não existe',
                          case when public.cadastro_existe(null, null, b_cpf) then 'existe' else 'não existe' end];
        exception when others then
          r := r || array['usuário A', 'cadastro_existe com o CPF de B', 'não existe', 'erro: ' || sqlerrm];
        end;

        -- Recusado antes do índice único: a resposta é a mesma, exista ou não.
        begin
          begin
            update public.users set cpf = b_cpf where auth_id = a_auth;
            get diagnostics v_n = row_count;
            raise exception using errcode = 'P0001', message = 'alterou ' || v_n || ' linha(s)';
          end;
        exception when others then
          r := r || array['usuário A', 'Trocar o próprio CPF pelo CPF de outra pessoa', m_cpf_fixo, sqlerrm];
        end;

        begin
          begin
            update public.users set cpf = v_cpf_livre where auth_id = a_auth;
            get diagnostics v_n = row_count;
            raise exception using errcode = 'P0001', message = 'alterou ' || v_n || ' linha(s)';
          end;
        exception when others then
          r := r || array['usuário A', 'Trocar o próprio CPF por um CPF livre', m_cpf_fixo, sqlerrm];
        end;

        -- Editar o perfil sem mexer no CPF continua valendo (Editar perfil).
        begin
          begin
            update public.users set "fullName" = 'Ana Teste Contrato', phone = '(00) 91111-1111' where auth_id = a_auth;
            get diagnostics v_n = row_count;
            raise exception using errcode = 'P0001', message = 'alterou ' || v_n || ' linha(s)';
          end;
        exception when others then
          r := r || array['usuário A', 'Editar o próprio perfil sem mexer no CPF', 'alterou 1 linha(s)', sqlerrm];
        end;

        -- D cria o próprio perfil como o CompletarPerfil (INSERT pela API).
        -- Com o CPF de outra pessoa, o índice único recusa (23505) e o app
        -- mostra "CPF já cadastrado": o que sobra do oráculo é um palpite
        -- errado por conta nova. Confere também o nome do índice que o app
        -- procura na mensagem.
        perform set_config('request.jwt.claims',
          json_build_object('sub', d_auth, 'role', 'authenticated', 'email', d_email)::text, false);
        perform set_config('request.jwt.claim.sub', d_auth::text, false);
        set role authenticated;

        begin
          begin
            insert into public.users (auth_id, "fullName", email, cpf, "birthDate", phone, gender,
                                      cep, rua, numero, bairro, cidade, estado)
            values (d_auth, 'Davi Teste Contrato', d_email, b_cpf, date '1990-01-01', '(00) 90000-0000', 'other',
                    '00000-000', 'Rua de Teste', '1', 'Centro', 'Brasília', 'DF');
            raise exception using errcode = 'P0001', message = 'gravou';
          end;
        exception when others then
          get stacked diagnostics v_restricao = constraint_name;
          r := r || array['conta logada sem perfil', 'Criar o perfil com o CPF de outra pessoa (código e índice do erro)',
                          '23505 users_cpf_hash_key',
                          sqlstate || ' ' || coalesce(nullif(v_restricao, ''), sqlerrm)];
        end;

        begin
          begin
            insert into public.users (auth_id, "fullName", email, cpf, "birthDate", phone, gender,
                                      cep, rua, numero, bairro, cidade, estado)
            values (d_auth, 'Davi Teste Contrato', d_email, v_cpf_livre, date '1990-01-01', '(00) 90000-0000', 'other',
                    '00000-000', 'Rua de Teste', '1', 'Centro', 'Brasília', 'DF');
            get diagnostics v_n = row_count;
            raise exception using errcode = 'P0001', message = 'gravou ' || v_n || ' linha(s)';
          end;
        exception when others then
          r := r || array['conta logada sem perfil', 'Criar o próprio perfil com um CPF livre (Completar perfil)',
                          'gravou 1 linha(s)', sqlerrm];
        end;

        reset role;
        raise exception using errcode = 'P0001', message = 'fim';
      end;
    exception
      when sqlstate 'P0001' then
        if sqlerrm <> 'fim' then
          r := r || array['script', 'CPF sem oráculo: preparação', 'fim', 'erro: ' || sqlerrm];
        end if;
      when others then
        r := r || array['script', 'CPF sem oráculo: preparação', 'fim', 'erro: ' || sqlstate || ': ' || sqlerrm];
    end;

    -- ------------------------------------------------ modelo publicado não muda
    -- Num modelo de teste criado aqui (não vigente), para não tocar no v1.
    begin
      begin
        reset role;
        perform set_config('request.jwt.claims', '', false);
        perform set_config('request.jwt.claim.sub', '', false);
        insert into public.modelo_contrato (versao, numero, texto, vigente)
        select 'teste-' || replace(gen_random_uuid()::text, '-', ''), coalesce(max(m.numero), 0) + 1000,
               'Modelo de teste {{versao}}', false
        from public.modelo_contrato m
        returning versao into v_txt;
        update public.modelo_contrato set texto = texto || ' alterado' where versao = v_txt;
        raise exception using errcode = 'P0001', message = 'alterou';
      end;
    exception when others then
      r := r || array['servidor', 'Alterar o texto de um modelo de contrato (modelo de teste)', m_modelo, sqlerrm];
    end;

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
-- 4. Guarda e exclusão
-- ============================================================================
-- Usuários (todos com CPF, como em produção): A (locador), B (locatário), C
-- (administrador simulado pelo JWT), D e E (sem contrato), F (locador) e G
-- (locatário) de um pedido pendente sem contrato, e H, perfil sem conta de
-- login (auth_id nulo). Conta Mercado Pago fictícia de A, anúncios de A, D e
-- F, um pedido de B com contrato, pago (com o anexo) e concluído, com mensagem
-- do chat, mensagem do chat antigo, transação, pagamento, notificação e
-- sessão de login de teste: tudo criado aqui e desfeito no fim. Cada exclusão
-- roda num sub-bloco desfeito, então uma não interfere na outra. As mensagens
-- esperadas são cópias das da migration 20261218 (e de 20261213, para a conta
-- bloqueada).
do $$
declare
  a_id bigint; a_auth uuid; a_email text; a_cpf text;
  b_id bigint; b_auth uuid; b_email text; b_cpf text;
  c_id bigint; c_auth uuid; c_email text; c_cpf text;
  d_id bigint; d_auth uuid; d_email text; d_cpf text;
  e_id bigint; e_auth uuid; e_email text; e_cpf text;
  f_id bigint; f_auth uuid; f_email text; f_cpf text;
  g_id bigint; g_auth uuid; g_email text; g_cpf text;
  h_id bigint;
  v_cat integer;
  v_item integer; v_item_d integer; v_item_f integer;
  v_ini date; v_fim date;
  v_prev jsonb;
  v_sol integer; v_trans integer;
  v_hash_a text; v_hash_b text;
  v_n_chat bigint; v_n_pag bigint; v_n_trans bigint;
  v_cols text; v_vals text;
  v_ret text;
  v_esperado text;
  v_txt text;
  r text[] := '{}';
  m_acesso      constant text := 'Acesso restrito a administradores';
  m_campo       constant text := 'Não é permitido alterar anonimizado_em do perfil';
  m_bloqueada   constant text := 'Sua conta está bloqueada. Fale com o suporte do AlugApp.';
  m_desbloqueio constant text := 'Esta conta foi removida e não pode ser desbloqueada.';
  m_ativo       constant text := 'Você tem um aluguel em andamento. Conclua ou cancele antes de excluir a conta.';
  m_ativo_admin constant text := 'Esta conta tem aluguel em andamento. Conclua ou cancele antes de excluir.';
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

    select * into a_id, a_auth, a_email, a_cpf from pg_temp.teste_criar_usuario('Ana Teste Guarda', true);
    select * into b_id, b_auth, b_email, b_cpf from pg_temp.teste_criar_usuario('Bruno Teste Guarda', true);
    select * into c_id, c_auth, c_email, c_cpf from pg_temp.teste_criar_usuario('Carla Teste Guarda', true);
    select * into d_id, d_auth, d_email, d_cpf from pg_temp.teste_criar_usuario('Davi Teste Guarda', true);
    select * into e_id, e_auth, e_email, e_cpf from pg_temp.teste_criar_usuario('Elisa Teste Guarda', true);
    select * into f_id, f_auth, f_email, f_cpf from pg_temp.teste_criar_usuario('Fábio Teste Guarda', true);
    select * into g_id, g_auth, g_email, g_cpf from pg_temp.teste_criar_usuario('Gabi Teste Guarda', true);

    -- H: perfil sem conta de login.
    insert into public.users (auth_id, "fullName", email, cpf, "birthDate", phone, gender,
                              created_at, is_banned)
    values (null, 'Hugo Teste Guarda',
            'teste.base.legal.h' || replace(gen_random_uuid()::text, '-', '') || '@exemplo.invalid',
            pg_temp.teste_cpf_livre(), date '1990-01-01',
            '(00) 9' || lpad((floor(random() * 10000))::int::text, 4, '0')
              || '-' || lpad((floor(random() * 10000))::int::text, 4, '0'),
            'other', now(), false)
    returning id into h_id;

    insert into privado.contas_recebedor (idusuario, gateway, external_account_id, status)
    values (a_id, 'mercadopago', 'teste-guarda-' || a_id, 'ativa');

    insert into public.item (nome, descricao, idcategoria, valor_aluguel_diario, idlocador, estado,
                             valor_reposicao, aviso_sem_caucao_aceito_em, disponivel)
    values ('Furadeira teste guarda', 'teste', v_cat, 25, a_auth, 'Novo', 1500, now(), true)
    returning iditem into v_item;

    insert into public.item (nome, descricao, idcategoria, valor_aluguel_diario, idlocador, estado, disponivel)
    values ('Item sem contrato teste guarda', 'teste', v_cat, 25, d_auth, 'Novo', true)
    returning iditem into v_item_d;

    insert into public.item (nome, descricao, idcategoria, valor_aluguel_diario, idlocador, estado, disponivel)
    values ('Item com pedido pendente teste guarda', 'teste', v_cat, 25, f_auth, 'Novo', true)
    returning iditem into v_item_f;

    -- Pedido pendente de G no anúncio de F, gravado pelo servidor (sem contrato).
    insert into public.solicitacao_aluguel (iditem, idlocador, idlocatario, data_inicio_prevista,
                                            data_fim_prevista, valor_total_previsto, status)
    values (v_item_f, f_id, g_id, v_ini, v_fim, 75, 'pendente');

    -- B pede o aluguel de A (o contrato nasce no pedido).
    perform set_config('request.jwt.claims',
      json_build_object('sub', b_auth, 'role', 'authenticated', 'email', b_email)::text, false);
    perform set_config('request.jwt.claim.sub', b_auth::text, false);
    set role authenticated;

    v_prev := public.previa_contrato(v_item, v_ini, v_fim);
    insert into public.solicitacao_aluguel (iditem, idlocador, idlocatario, data_inicio_prevista,
                                            data_fim_prevista, valor_total_previsto, status, hash_contrato_visto)
    values (v_item, a_id, b_id, v_ini, v_fim, 75, 'pendente', v_prev ->> 'hash')
    returning idsolicitacao into v_sol;

    -- Servidor: pagamento aprovado (gera o anexo), aluguel concluído (conta sem
    -- aluguel em andamento) e mensagem do chat.
    reset role;
    perform set_config('request.jwt.claims', '', false);
    perform set_config('request.jwt.claim.sub', '', false);
    update public.solicitacao_aluguel set status = 'aprovado' where idsolicitacao = v_sol;
    update public.solicitacao_aluguel set status = 'concluido' where idsolicitacao = v_sol;
    insert into public.mensagem (idsolicitacao, idremetente, conteudo)
    values (v_sol, b_id, 'Mensagem de teste da guarda');

    -- Registros que a anonimização não pode apagar e dados que ela apaga. Cada
    -- um num sub-bloco: se a tabela tiver outras colunas obrigatórias, só a
    -- linha "Criar ..." falha e o resto roda.
    begin
      insert into public.transacao_aluguel (idsolicitacao, iditem, idlocador, idlocatario,
                                            external_reference, valor_esperado_centavos, valor_locador_centavos,
                                            moeda, status_pagamento, data_inicio_real, data_fim_real, valor_final)
      values (v_sol, v_item, a_id, b_id, 'teste-guarda-' || v_sol, 7500, 7500,
              'BRL', 'pendente', v_ini, v_fim, 75)
      returning idtransacao into v_trans;
      insert into public.pagamento (idtransacao, idsolicitacao, idlocatario, mp_payment_id, gateway,
                                    valor_locador_centavos, taxa_alugapp_centavos, taxa_gateway_estimada_centavos,
                                    status_mp, valor_centavos, valor_reembolsado_centavos, moeda, live_mode,
                                    duplicidade_detectada, divergencia_detectada, pago_em, atualizado_em)
      values (v_trans, v_sol, b_id, 'teste-guarda-' || v_sol, 'mercadopago',
              7500, 0, 0, 'approved', 7500, 0, 'BRL', false, false, false, now(), now());
      r := r || array['servidor', 'Criar transação e pagamento de teste do aluguel', 'criados', 'criados'];
    exception when others then
      r := r || array['servidor', 'Criar transação e pagamento de teste do aluguel', 'criados', 'erro: ' || sqlerrm];
    end;

    -- mensagem_chat é a tabela antiga, sem migration que a crie: grava só as
    -- colunas que existirem entre as conhecidas.
    begin
      select string_agg(quote_ident(c.column_name), ', ' order by c.column_name),
             string_agg(case c.column_name
                          when 'idsolicitacao'  then '$1'
                          when 'idremetente'    then '$2'
                          when 'iddestinatario' then '$3'
                          else '$4' end, ', ' order by c.column_name)
        into v_cols, v_vals
      from information_schema.columns c
      where c.table_schema = 'public'
        and c.table_name = 'mensagem_chat'
        and c.column_name in ('idsolicitacao', 'idremetente', 'iddestinatario', 'conteudo', 'mensagem', 'texto');
      execute format('insert into public.mensagem_chat (%s) values (%s)', v_cols, v_vals)
        using v_sol, b_id, a_id, 'Mensagem de teste da guarda (chat antigo)';
      r := r || array['servidor', 'Criar mensagem de teste no chat antigo (mensagem_chat)', 'criada', 'criada'];
    exception when others then
      r := r || array['servidor', 'Criar mensagem de teste no chat antigo (mensagem_chat)', 'criada', 'erro: ' || sqlerrm];
    end;

    begin
      insert into public.notificacoes_app (idusuario, idsolicitacao, tipo, titulo, mensagem)
      values (a_id, v_sol, 'teste', 'Teste da guarda', 'Notificação de teste da guarda');
      insert into auth.sessions (id, user_id, created_at, updated_at)
      values (gen_random_uuid(), a_auth, now(), now());
      r := r || array['servidor', 'Criar notificação e sessão de login de teste de A', 'criadas', 'criadas'];
    exception when others then
      r := r || array['servidor', 'Criar notificação e sessão de login de teste de A', 'criadas', 'erro: ' || sqlerrm];
    end;

    select count(*) into v_n_chat
    from public.mensagem_chat x
    where (x.idremetente = b_id and x.iddestinatario = a_id)
       or (x.idremetente = a_id and x.iddestinatario = b_id);
    select count(*) into v_n_pag   from public.pagamento         where idsolicitacao = v_sol;
    select count(*) into v_n_trans from public.transacao_aluguel where idsolicitacao = v_sol;

    select u.cpf_hash into v_hash_a from public.users u where u.id = a_id;
    select u.cpf_hash into v_hash_b from public.users u where u.id = b_id;

    -- -------------------------------------------------------------- visitante
    perform set_config('request.jwt.claims', '{"role":"anon"}', false);
    perform set_config('request.jwt.claim.sub', '', false);
    set role anon;

    begin
      perform public.usuario_tem_contrato(a_id);
      r := r || array['anon', 'Executar usuario_tem_contrato', 'bloqueado', 'executou'];
    exception
      when insufficient_privilege then
        r := r || array['anon', 'Executar usuario_tem_contrato', 'bloqueado', 'bloqueado'];
      when others then
        r := r || array['anon', 'Executar usuario_tem_contrato', 'bloqueado', 'erro: ' || sqlerrm];
    end;

    reset role;

    -- -------------------------------------------------- usuário D (não admin)
    perform set_config('request.jwt.claims',
      json_build_object('sub', d_auth, 'role', 'authenticated', 'email', d_email)::text, false);
    perform set_config('request.jwt.claim.sub', d_auth::text, false);
    set role authenticated;

    begin
      r := r || array['usuário D', 'usuario_tem_contrato de outra pessoa', m_acesso,
                      'respondeu ' || coalesce(public.usuario_tem_contrato(a_id)::text, '(nulo)')];
    exception when others then
      r := r || array['usuário D', 'usuario_tem_contrato de outra pessoa', m_acesso, sqlerrm];
    end;

    begin
      begin
        perform public.admin_delete_user(a_id);
        raise exception using errcode = 'P0001', message = 'executou';
      end;
    exception when others then
      r := r || array['usuário D', 'admin_delete_user sem ser admin', m_acesso, sqlerrm];
    end;

    -- ----------------------------------------------------------- usuário B
    perform set_config('request.jwt.claims',
      json_build_object('sub', b_auth, 'role', 'authenticated', 'email', b_email)::text, false);
    perform set_config('request.jwt.claim.sub', b_auth::text, false);
    set role authenticated;

    begin
      begin
        update public.users set anonimizado_em = now() where id = b_id;
        raise exception using errcode = 'P0001', message = 'alterou';
      end;
    exception when others then
      r := r || array['usuário B', 'Marcar a própria conta como anonimizada (UPDATE)', m_campo, sqlerrm];
    end;

    begin
      r := r || array['usuário B', 'usuario_tem_contrato da própria conta', 'true',
                      coalesce(public.usuario_tem_contrato(b_id)::text, '(nulo)')];
    exception when others then
      r := r || array['usuário B', 'usuario_tem_contrato da própria conta', 'true', 'erro: ' || sqlerrm];
    end;

    -- -------------------------------------------------- administrador (em C)
    perform set_config('request.jwt.claims',
      json_build_object('sub', c_auth, 'role', 'authenticated', 'email', c_email,
                        'app_metadata', json_build_object('role', 'admin'))::text, false);
    perform set_config('request.jwt.claim.sub', c_auth::text, false);
    set role authenticated;

    begin
      r := r || array['admin (simulado em C)', 'usuario_tem_contrato: A (com contrato) / D (sem)', 'true / false',
                      coalesce(public.usuario_tem_contrato(a_id)::text, '(nulo)') || ' / '
                      || coalesce(public.usuario_tem_contrato(d_id)::text, '(nulo)')];
    exception when others then
      r := r || array['admin (simulado em C)', 'usuario_tem_contrato: A (com contrato) / D (sem)', 'true / false',
                      'erro: ' || sqlerrm];
    end;

    -- ------------------------------------- Admin exclui A (com contrato): anonimiza
    v_esperado := 'anonimizado / Usuário removido / e-mail marcador / telefone marcador / gênero vazio'
                  || ' / nascimento 1900-01-01 / CPF vazio / cpf_hash mantido / endereço limpo / banido / com data';
    begin
      begin
        v_ret := public.admin_delete_user(a_id);

        reset role;
        select coalesce(v_ret, '(nulo)')
               || ' / ' || coalesce(u."fullName", '(nulo)')
               || ' / ' || case when u.email = 'removido.' || replace(a_auth::text, '-', '') || '@anonimizado.invalid'
                                then 'e-mail marcador' else 'e-mail: ' || coalesce(u.email, '(nulo)') end
               || ' / ' || case when u.phone = 'removido-' || a_id then 'telefone marcador'
                                else 'telefone: ' || coalesce(u.phone, '(nulo)') end
               || ' / ' || case when u.gender = '' then 'gênero vazio' else 'gênero: ' || coalesce(u.gender, '(nulo)') end
               || ' / ' || case when u."birthDate" = date '1900-01-01' then 'nascimento 1900-01-01'
                                else 'nascimento mantido' end
               || ' / ' || case when u.cpf = '' then 'CPF vazio' else 'CPF mantido' end
               || ' / ' || case when u.cpf_hash is not distinct from v_hash_a and v_hash_a is not null
                                then 'cpf_hash mantido' else 'cpf_hash mudou' end
               || ' / ' || case when num_nonnulls(u.avatar_url, u.cep, u.rua, u.numero, u.complemento,
                                                  u.bairro, u.cidade, u.estado) = 0
                                then 'endereço limpo' else 'endereço mantido' end
               || ' / ' || case when u.is_banned then 'banido' else 'não banido' end
               || ' / ' || case when u.anonimizado_em is null then 'sem data' else 'com data' end
          into v_txt
        from public.users u where u.id = a_id;
        r := r || array['admin (simulado em C)', 'Excluir A (com contrato): perfil anonimizado',
                        v_esperado, coalesce(v_txt, '(perfil apagado)')];

        select case when au.banned_until > now() + interval '50 years' then 'login bloqueado' else 'login liberado' end
               || ' / ' || case when au.email = 'removido.' || replace(a_auth::text, '-', '') || '@anonimizado.invalid'
                                then 'e-mail do login trocado' else 'e-mail do login mantido' end
               || ' / ' || case when au.phone is null and coalesce(au.raw_user_meta_data, '{}'::jsonb) = '{}'::jsonb
                                then 'telefone e metadados limpos' else 'telefone ou metadados mantidos' end
               || ' / ' || case when coalesce(au.encrypted_password, '') = '' and coalesce(au.confirmation_token, '') = ''
                                     and coalesce(au.recovery_token, '') = ''
                                then 'senha e tokens vazios' else 'senha ou tokens mantidos' end
               || ' / ' || case when exists (select 1 from auth.identities i where i.user_id = a_auth)
                                then 'com identidades' else 'sem identidades' end
               || ' / ' || case when exists (select 1 from auth.sessions s where s.user_id = a_auth)
                                then 'com sessões' else 'sem sessões' end
          into v_txt
        from auth.users au where au.id = a_auth;
        r := r || array['admin (simulado em C)', 'Excluir A (com contrato): conta de login',
                        'login bloqueado / e-mail do login trocado / telefone e metadados limpos'
                        || ' / senha e tokens vazios / sem identidades / sem sessões',
                        coalesce(v_txt, '(conta de login apagada)')];

        select case when exists (select 1 from public.solicitacao_aluguel s where s.idsolicitacao = v_sol)
                    then 'pedido mantido' else 'pedido apagado' end
               || ' / ' || case when exists (select 1 from public.contrato_aluguel c where c.idsolicitacao = v_sol)
                                then 'contrato mantido' else 'contrato apagado' end
               || ' / ' || case when exists (
                                  select 1 from public.contrato_aluguel c
                                  where c.idsolicitacao = v_sol
                                    and strpos(privado.decifrar_cpf(c.anexo_completo_cifrado),
                                               regexp_replace(a_cpf, '^(\d{3})(\d{3})(\d{3})(\d{2})$', '\1.\2.\3-\4')) > 0)
                                then 'anexo completo com o CPF de A' else 'anexo completo sem o CPF de A' end
               || ' / ' || case when exists (select 1 from public.mensagem m where m.idsolicitacao = v_sol)
                                then 'mensagem mantida' else 'mensagem apagada' end
               || ' / ' || case
                             when (select count(*) from public.mensagem_chat x
                                    where (x.idremetente = b_id and x.iddestinatario = a_id)
                                       or (x.idremetente = a_id and x.iddestinatario = b_id)) = v_n_chat
                              and (select count(*) from public.pagamento x where x.idsolicitacao = v_sol) = v_n_pag
                              and (select count(*) from public.transacao_aluguel x where x.idsolicitacao = v_sol) = v_n_trans
                              and least(v_n_chat, v_n_pag, v_n_trans) > 0
                               then 'mensagem_chat, pagamento e transação mantidos'
                             when (select count(*) from public.mensagem_chat x
                                    where (x.idremetente = b_id and x.iddestinatario = a_id)
                                       or (x.idremetente = a_id and x.iddestinatario = b_id)) = v_n_chat
                              and (select count(*) from public.pagamento x where x.idsolicitacao = v_sol) = v_n_pag
                              and (select count(*) from public.transacao_aluguel x where x.idsolicitacao = v_sol) = v_n_trans
                               then 'mesmas contagens, mas faltou linha de teste'
                             else 'mensagem_chat, pagamento ou transação apagados' end
               || ' / ' || case when exists (select 1 from public.item i where i.iditem = v_item and i.excluido_em is not null)
                                then 'anúncio fora do ar' else 'anúncio no ar ou apagado' end
               || ' / ' || case when exists (select 1 from public.notificacoes_app n where n.idusuario = a_id)
                                     or exists (select 1 from public.notificacao n where n.idusuario = a_id)
                                then 'com notificações' else 'notificações apagadas' end
               || ' / ' || case when exists (select 1 from public.admin_audit_logs l
                                             where l.acao = 'anonymize_user' and l.alvo = 'Usuário #' || a_id)
                                then 'auditoria só com o id' else 'sem auditoria' end
          into v_txt;
        r := r || array['admin (simulado em C)', 'Excluir A (com contrato): registros do aluguel guardados',
                        'pedido mantido / contrato mantido / anexo completo com o CPF de A / mensagem mantida'
                        || ' / mensagem_chat, pagamento e transação mantidos / anúncio fora do ar'
                        || ' / notificações apagadas / auditoria só com o id', v_txt];

        -- O Admin tenta desbanir a conta anonimizada pelo painel.
        perform set_config('request.jwt.claims',
          json_build_object('sub', c_auth, 'role', 'authenticated', 'email', c_email,
                            'app_metadata', json_build_object('role', 'admin'))::text, false);
        perform set_config('request.jwt.claim.sub', c_auth::text, false);
        set role authenticated;
        begin
          perform public.admin_definir_banimento(a_id, false);
          r := r || array['admin (simulado em C)', 'Desbanir a conta anonimizada', m_desbloqueio, 'desbaniu'];
        exception when others then
          r := r || array['admin (simulado em C)', 'Desbanir a conta anonimizada', m_desbloqueio, sqlerrm];
        end;

        -- A, ainda com o JWT antigo, tenta preencher o perfil de novo (a conta
        -- banida para no gatilho de banimento, antes do da anonimização).
        perform set_config('request.jwt.claims',
          json_build_object('sub', a_auth, 'role', 'authenticated', 'email', a_email)::text, false);
        perform set_config('request.jwt.claim.sub', a_auth::text, false);
        set role authenticated;
        begin
          update public.users set "fullName" = 'Ana de volta' where id = a_id;
          r := r || array['usuário A (anonimizado)', 'Alterar o perfil anonimizado', m_bloqueada, 'alterou'];
        exception when others then
          r := r || array['usuário A (anonimizado)', 'Alterar o perfil anonimizado', m_bloqueada, sqlerrm];
        end;

        raise exception using errcode = 'P0001', message = 'fim';
      end;
    exception
      when sqlstate 'P0001' then
        if sqlerrm <> 'fim' then
          r := r || array['admin (simulado em C)', 'Excluir A (com contrato): perfil anonimizado',
                          'fim', 'erro: ' || sqlerrm];
        end if;
      when others then
        r := r || array['admin (simulado em C)', 'Excluir A (com contrato): perfil anonimizado',
                        v_esperado, 'erro: ' || sqlerrm];
    end;

    -- ------------------------------------- pedido com contrato não se apaga
    begin
      begin
        reset role;
        perform set_config('request.jwt.claims', '', false);
        perform set_config('request.jwt.claim.sub', '', false);
        delete from public.solicitacao_aluguel where idsolicitacao = v_sol;
        raise exception using errcode = 'P0001', message = 'apagou';
      end;
    exception when others then
      r := r || array['servidor', 'Apagar (DELETE) o pedido que tem contrato', 'erro de chave estrangeira (23503)',
                      case when sqlstate = '23503' then 'erro de chave estrangeira (23503)'
                           when sqlstate = 'P0001' then sqlerrm
                           else sqlstate || ': ' || sqlerrm end];
    end;

    -- --------------------------------- Admin exclui o anúncio de A (com contrato)
    begin
      begin
        perform set_config('request.jwt.claims',
          json_build_object('sub', c_auth, 'role', 'authenticated', 'email', c_email,
                            'app_metadata', json_build_object('role', 'admin'))::text, false);
        perform set_config('request.jwt.claim.sub', c_auth::text, false);
        set role authenticated;

        v_ret := public.admin_delete_item(v_item);

        reset role;
        select coalesce(v_ret, '(nulo)')
               || ' / ' || case when exists (select 1 from public.item i where i.iditem = v_item and i.excluido_em is not null)
                                then 'anúncio fora do ar' else 'anúncio no ar ou apagado' end
               || ' / ' || case when exists (select 1 from public.contrato_aluguel c where c.idsolicitacao = v_sol)
                                then 'contrato mantido' else 'contrato apagado' end
               || ' / ' || case when exists (select 1 from public.mensagem m where m.idsolicitacao = v_sol)
                                then 'mensagem mantida' else 'mensagem apagada' end
          into v_txt;
        raise exception using errcode = 'P0001', message = v_txt;
      end;
    exception when others then
      r := r || array['admin (simulado em C)', 'Excluir o anúncio de A (com contrato)',
                      'excluido_logico / anúncio fora do ar / contrato mantido / mensagem mantida', sqlerrm];
    end;

    -- --------------------------------- Admin exclui o anúncio de D (sem contrato)
    begin
      begin
        perform set_config('request.jwt.claims',
          json_build_object('sub', c_auth, 'role', 'authenticated', 'email', c_email,
                            'app_metadata', json_build_object('role', 'admin'))::text, false);
        perform set_config('request.jwt.claim.sub', c_auth::text, false);
        set role authenticated;

        v_ret := public.admin_delete_item(v_item_d);

        reset role;
        select coalesce(v_ret, '(nulo)')
               || ' / ' || case when exists (select 1 from public.item i where i.iditem = v_item_d)
                                then 'anúncio mantido' else 'anúncio apagado' end
          into v_txt;
        raise exception using errcode = 'P0001', message = v_txt;
      end;
    exception when others then
      r := r || array['admin (simulado em C)', 'Excluir o anúncio de D (sem contrato)',
                      'excluido / anúncio apagado', sqlerrm];
    end;

    -- ------------------------------------- Admin exclui D (sem contrato): apaga
    begin
      begin
        perform set_config('request.jwt.claims',
          json_build_object('sub', c_auth, 'role', 'authenticated', 'email', c_email,
                            'app_metadata', json_build_object('role', 'admin'))::text, false);
        perform set_config('request.jwt.claim.sub', c_auth::text, false);
        set role authenticated;

        v_ret := public.admin_delete_user(d_id);

        reset role;
        select coalesce(v_ret, '(nulo)')
               || ' / ' || case when exists (select 1 from public.users u where u.id = d_id)
                                then 'perfil mantido' else 'perfil apagado' end
               || ' / ' || case when exists (select 1 from public.item i where i.iditem = v_item_d)
                                then 'anúncio mantido' else 'anúncio apagado' end
          into v_txt;
        raise exception using errcode = 'P0001', message = v_txt;
      end;
    exception when others then
      r := r || array['admin (simulado em C)', 'Excluir D (sem contrato), como antes',
                      'excluido / perfil apagado / anúncio apagado', sqlerrm];
    end;

    -- ------------------------- aluguel em andamento: a exclusão é recusada
    begin
      begin
        perform set_config('request.jwt.claims',
          json_build_object('sub', c_auth, 'role', 'authenticated', 'email', c_email,
                            'app_metadata', json_build_object('role', 'admin'))::text, false);
        perform set_config('request.jwt.claim.sub', c_auth::text, false);
        set role authenticated;

        v_ret := public.admin_delete_user(g_id);
        raise exception using errcode = 'P0001', message = 'excluiu: ' || coalesce(v_ret, '(nulo)');
      end;
    exception when others then
      r := r || array['admin (simulado em C)', 'Excluir G (locatário de pedido pendente)', m_ativo_admin, sqlerrm];
    end;

    begin
      begin
        perform set_config('request.jwt.claims',
          json_build_object('sub', f_auth, 'role', 'authenticated', 'email', f_email)::text, false);
        perform set_config('request.jwt.claim.sub', f_auth::text, false);
        set role authenticated;

        perform public.delete_user_account('');
        raise exception using errcode = 'P0001', message = 'excluiu';
      end;
    exception when others then
      r := r || array['usuário F', 'Excluir a própria conta (dono do anúncio com pedido pendente)', m_ativo, sqlerrm];
    end;

    -- --------------------------- B exclui a própria conta (com contrato): anonimiza
    v_esperado := 'Usuário removido / e-mail marcador / CPF vazio / cpf_hash mantido / banido / com data'
                  || ' / login bloqueado / e-mail do login trocado'
                  || ' / pedido mantido / contrato mantido / anexo completo com o CPF de B / mensagem mantida'
                  || ' / auditoria do próprio usuário';
    begin
      begin
        perform set_config('request.jwt.claims',
          json_build_object('sub', b_auth, 'role', 'authenticated', 'email', b_email)::text, false);
        perform set_config('request.jwt.claim.sub', b_auth::text, false);
        set role authenticated;

        perform public.delete_user_account('');

        reset role;
        select coalesce((select u."fullName" from public.users u where u.id = b_id), '(perfil apagado)')
               || ' / ' || case when (select u.email from public.users u where u.id = b_id)
                                     = 'removido.' || replace(b_auth::text, '-', '') || '@anonimizado.invalid'
                                then 'e-mail marcador' else 'e-mail mantido ou apagado' end
               || ' / ' || case when (select u.cpf from public.users u where u.id = b_id) = ''
                                then 'CPF vazio' else 'CPF mantido ou apagado' end
               || ' / ' || case when (select u.cpf_hash from public.users u where u.id = b_id) is not distinct from v_hash_b
                                     and v_hash_b is not null
                                then 'cpf_hash mantido' else 'cpf_hash mudou' end
               || ' / ' || case when (select u.is_banned from public.users u where u.id = b_id)
                                then 'banido' else 'não banido' end
               || ' / ' || case when (select u.anonimizado_em from public.users u where u.id = b_id) is null
                                then 'sem data' else 'com data' end
               || ' / ' || case when exists (select 1 from auth.users au
                                             where au.id = b_auth and au.banned_until > now() + interval '50 years')
                                then 'login bloqueado' else 'login liberado ou apagado' end
               || ' / ' || case when exists (select 1 from auth.users au
                                             where au.id = b_auth
                                               and au.email = 'removido.' || replace(b_auth::text, '-', '') || '@anonimizado.invalid')
                                then 'e-mail do login trocado' else 'e-mail do login mantido ou apagado' end
               || ' / ' || case when exists (select 1 from public.solicitacao_aluguel s where s.idsolicitacao = v_sol)
                                then 'pedido mantido' else 'pedido apagado' end
               || ' / ' || case when exists (select 1 from public.contrato_aluguel c where c.idsolicitacao = v_sol)
                                then 'contrato mantido' else 'contrato apagado' end
               || ' / ' || case when exists (
                                  select 1 from public.contrato_aluguel c
                                  where c.idsolicitacao = v_sol
                                    and strpos(privado.decifrar_cpf(c.anexo_completo_cifrado),
                                               regexp_replace(b_cpf, '^(\d{3})(\d{3})(\d{3})(\d{2})$', '\1.\2.\3-\4')) > 0)
                                then 'anexo completo com o CPF de B' else 'anexo completo sem o CPF de B' end
               || ' / ' || case when exists (select 1 from public.mensagem m where m.idsolicitacao = v_sol)
                                then 'mensagem mantida' else 'mensagem apagada' end
               || ' / ' || case when exists (select 1 from public.admin_audit_logs l
                                             where l.acao = 'anonymize_user' and l.alvo = 'Usuário #' || b_id
                                               and l.admin_email = 'próprio usuário')
                                then 'auditoria do próprio usuário' else 'sem auditoria' end
          into v_txt;
        raise exception using errcode = 'P0001', message = v_txt;
      end;
    exception when others then
      r := r || array['usuário B', 'Excluir a própria conta (com contrato): anonimiza e guarda o aluguel',
                      v_esperado, sqlerrm];
    end;

    -- ---------------------------- E exclui a própria conta (sem contrato): apaga
    begin
      begin
        perform set_config('request.jwt.claims',
          json_build_object('sub', e_auth, 'role', 'authenticated', 'email', e_email)::text, false);
        perform set_config('request.jwt.claim.sub', e_auth::text, false);
        set role authenticated;

        perform public.delete_user_account('');

        reset role;
        select case when exists (select 1 from public.users u where u.id = e_id)
                    then 'perfil mantido' else 'perfil apagado' end
               || ' / ' || case when exists (select 1 from auth.users au where au.id = e_auth)
                                then 'conta de login mantida' else 'conta de login apagada' end
          into v_txt;
        raise exception using errcode = 'P0001', message = v_txt;
      end;
    exception when others then
      r := r || array['usuário E', 'Excluir a própria conta (sem contrato), como antes',
                      'perfil apagado / conta de login apagada', sqlerrm];
    end;

    -- --------------------------- perfil sem conta de login (auth_id nulo)
    begin
      begin
        reset role;
        perform set_config('request.jwt.claims', '', false);
        perform set_config('request.jwt.claim.sub', '', false);

        perform privado.anonimizar_usuario(h_id);

        select coalesce(u."fullName", '(nulo)')
               || ' / ' || coalesce(u.email, '(nulo)')
               || ' / ' || case when u.anonimizado_em is null then 'sem data' else 'com data' end
          into v_txt
        from public.users u where u.id = h_id;
        raise exception using errcode = 'P0001', message = coalesce(v_txt, '(perfil apagado)');
      end;
    exception when others then
      r := r || array['servidor', 'Anonimizar perfil sem conta de login (auth_id nulo)',
                      'Usuário removido / removido.id' || h_id || '@anonimizado.invalid / com data', sqlerrm];
    end;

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
    insert into resultado_base_legal values (
      400 + i, '4. Guarda e exclusão',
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
insert into resultado_base_legal
select s.n * 100 + 99, s.secao, 'script', 'Seção ' || s.n || ' executada até o fim', 'ok', 'ausente', 'FALHOU'
from (values (1, '1. Termos de Uso'), (2, '2. Anúncio protegido'), (3, '3. Contrato'),
             (4, '4. Guarda e exclusão')) as s(n, secao)
where not exists (
  select 1 from resultado_base_legal x
  where x.secao = s.secao and x.teste = 'Seção ' || s.n || ' executada até o fim'
);

select secao, papel, teste, esperado, obtido, situacao
from resultado_base_legal
order by ordem;
