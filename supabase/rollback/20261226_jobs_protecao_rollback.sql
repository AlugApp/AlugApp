-- =============================================================================
-- Desfaz 20261226_jobs_protecao.sql.
--   * desliga os agendamentos dos jobs (se existirem em cron.job);
--   * remove os jobs, as funções internas deles e public.reclamacao_aviso
--     (só o controle dos avisos já enviados); com privado.lembrar_prazos saem
--     também os avisos provas_serao_apagadas (30 dias antes de apagar os
--     arquivos pela regra de 1 ano);
--   * evidencias_para_apagar volta à versão de 20261221_evidencias.sql (sem
--     reclamação: 90 dias depois do fim do aluguel, para todos), e sai a
--     função interna dela (privado.evidencias_para_apagar com o filtro de
--     pedidos);
--   * privado.fn_users_cpf_aceite volta à versão de 20261218_guarda_exclusao.sql
--     (cpf_hash de conta anonimizada não é limpo).
-- Nenhuma linha de aluguel, reclamação, prova ou conta é alterada. Pode rodar
-- mais de uma vez.
-- Para com erro se já houver reclamação gravada: sem estes jobs, os prazos
-- dela (propostas, confirmações automáticas, devolução registrada, lembretes)
-- param, e a guarda dos arquivos volta a apagar as provas 90 dias depois do
-- fim do aluguel, sem a guarda de 1 ano da reclamação sem acordo ou com o
-- acordo descumprido.
-- =============================================================================
begin;

do $$
declare
  v_total bigint;
begin
  if to_regclass('public.reclamacao') is not null then
    execute 'select count(*) from public.reclamacao' into v_total;
    if v_total > 0 then
      raise exception 'Existem % reclamações gravadas. Sem esta migration, os prazos delas param e as provas passam a ser apagadas 90 dias depois do fim do aluguel, sem a guarda de 1 ano. Guarde uma cópia de public.reclamacao e public.reclamacao_proposta antes de decidir.', v_total;
    end if;
  end if;
end $$;

do $$
begin
  if to_regclass('cron.job') is not null then
    perform cron.unschedule(j.jobid)
    from cron.job j
    where j.jobname in ('reclamacao-confirmar-recebimentos', 'reclamacao-concluir-devolucoes',
                        'reclamacao-validar-devolucoes', 'reclamacao-expirar-propostas',
                        'reclamacao-lembrar-prazos', 'guarda-apagar-registros');
  end if;
end $$;

drop function if exists public.job_confirmar_recebimentos_vencidos();
drop function if exists public.job_concluir_devolucoes_vencidas();
drop function if exists public.job_validar_devolucoes_reclamacao();
drop function if exists public.job_expirar_propostas();
drop function if exists public.job_lembrar_prazos();
drop function if exists public.job_apagar_registros_vencidos();

drop function if exists privado.confirmar_recebimentos_vencidos(integer[]);
drop function if exists privado.concluir_devolucoes_vencidas(integer[]);
drop function if exists privado.validar_devolucoes_reclamacao(integer[]);
drop function if exists privado.expirar_propostas(integer[]);
drop function if exists privado.lembrar_prazos(integer[]);
drop function if exists privado.apagar_registros_vencidos(integer[], bigint[]);
drop function if exists privado.tem_acordo_em_aberto(bigint);
drop function if exists privado.chave_prazo(text, timestamptz);
drop function if exists privado.formatar_prazo(timestamptz);
drop function if exists privado.transacao_em_disputa(integer);

drop table if exists public.reclamacao_aviso;

-- Guarda dos arquivos: versão de 20261221_evidencias.sql.
create or replace function public.evidencias_para_apagar(p_limite integer)
returns table (id uuid, caminho text)
language sql stable security definer
set search_path = ''
as $$
  select e.id, e.caminho
  from public.evidencia e
  join public.solicitacao_aluguel s on s.idsolicitacao = e.idsolicitacao
  where e.registrado_em is not null
    and e.arquivo_apagado_em is null
    and s.encerrado_em is not null
    and s.encerrado_em < now() - interval '90 days'
  order by s.encerrado_em, e.registrado_em
  limit greatest(least(coalesce(p_limite, 100), 1000), 0);
$$;

revoke all on function public.evidencias_para_apagar(integer) from public, anon, authenticated;
grant execute on function public.evidencias_para_apagar(integer) to service_role;

-- A versão de 20261221 não usa a função interna com o filtro de pedidos.
drop function if exists privado.evidencias_para_apagar(integer, integer[]);

-- CPF: versão de 20261218_guarda_exclusao.sql.
create or replace function privado.fn_users_cpf_aceite()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  v_digitos text;
begin
  -- Conta anonimizada, CPF vazio (users.cpf é NOT NULL): cpf_hash fica como
  -- estava, na anonimização e em qualquer gravação seguinte (sem o desvio, ''
  -- daria "CPF inválido" e nulo apagaria o hash).
  -- Quem marca a anonimização precisa ser o servidor, um administrador
  -- (admin_delete_user) ou o dono da conta (delete_user_account). security
  -- definer: current_user é o dono da função, então vale o JWT. O app nunca
  -- chega aqui com anonimizado_em (trg_users_anonimizado_protege recusa antes).
  if tg_op = 'UPDATE' and new.anonimizado_em is not null and coalesce(new.cpf, '') = '' then
    if old.anonimizado_em is null
       and not (privado.chamada_do_servidor() or public.is_admin()
                or coalesce(old.auth_id = auth.uid(), false)) then
      raise exception 'Somente o AlugApp anonimiza contas.' using errcode = '42501';
    end if;
    new.cpf_hash := old.cpf_hash;
    return new;
  end if;

  if new.cpf like 'enc:v1:%' then
    v_digitos := privado.decifrar_cpf(new.cpf);  -- falha se não foi cifrado aqui
  else
    v_digitos := regexp_replace(new.cpf, '\D', '', 'g');
    if not privado.cpf_valido(v_digitos) then
      raise exception 'CPF inválido' using errcode = '22023';
    end if;
    new.cpf := 'enc:v1:' || replace(
      encode(
        extensions.pgp_sym_encrypt(v_digitos, privado.chave_cpf(), 'cipher-algo=aes256'),
        'base64'),
      E'\n', '');
  end if;
  new.cpf_hash := privado.hash_cpf(v_digitos);

  if tg_op = 'UPDATE' and old.aceite_privacidade_em is not null then
    new.aceite_privacidade_em := old.aceite_privacidade_em;
  elsif new.aceite_privacidade_em is not null then
    new.aceite_privacidade_em := now();
  end if;

  return new;
end;
$$;
revoke all on function privado.fn_users_cpf_aceite() from public, anon, authenticated;

notify pgrst, 'reload schema';

commit;
