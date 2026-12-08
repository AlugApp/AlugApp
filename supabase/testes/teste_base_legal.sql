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
-- resultado
-- ============================================================================
reset role;

select secao, papel, teste, esperado, obtido, situacao
from resultado_base_legal
order by ordem;
