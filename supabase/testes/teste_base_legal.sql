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
-- resultado
-- ============================================================================
reset role;

select secao, papel, teste, esperado, obtido, situacao
from resultado_base_legal
order by ordem;
