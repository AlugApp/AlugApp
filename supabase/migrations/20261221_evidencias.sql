-- =============================================================================
-- Provas do aluguel (RF050, Entrega 2): foto e vídeo com hora e integridade
--
--   * Bucket privado "evidencias" (até 10 MB; image/jpeg, video/webm,
--     video/mp4). Nenhuma política de storage para clientes: o arquivo entra
--     pela URL assinada de envio que a Edge Function evidencia-iniciar emite e
--     sai pela URL assinada de leitura (300 s) de evidencia-url.
--   * public.evidencia        uma linha por arquivo, caminho
--                             <idsolicitacao>/<uuid>.<jpg|webm|mp4>, com
--                             SHA-256, hora do servidor (registrado_em) e
--                             carimbo de tempo RFC 3161. As partes do aluguel
--                             leem as provas registradas; só a service role
--                             (Edge Functions) e as funções abaixo escrevem.
--                             Prova registrada não muda: só ganham valor uma
--                             vez o carimbo, a reclamação (Entrega 3) e a data
--                             em que o arquivo foi apagado. Só o dono do banco
--                             conectado direto (SQL Editor, pg_cron) apaga
--                             prova registrada.
--   * solicitacao_aluguel.encerrado_em
--                             hora em que o aluguel entrou em concluido,
--                             cancelado ou rejeitado. Gravada por gatilho; o
--                             app não muda. Base da guarda dos arquivos.
--   * Funções do servidor (só service_role):
--       evidencia_iniciar_server(usuário, pedido, momento, tipo, extensão)
--       evidencia_registrar_server(id, sha256, tamanho, mime)
--       evidencia_tsa_server(id, token base64, url da TSA)
--       evidencia_caminho_para_leitura(id, usuário)
--       evidencias_para_apagar(limite)   (a Entrega 3 redefine)
--   * evidencias_completas(pedido, momento)
--                             resposta curta (boolean) para a máquina de
--                             estados (20261222) e para o app: só para
--                             participantes, administradores e o servidor.
--   * Modelo de contrato v2 (vigente no lugar do v1, que continua guardado).
--     Cláusulas 1 a 11 iguais às do v1; cláusula 12 nova (provas e o que elas
--     provam); a versão passa a ser a cláusula 13. O registro do item vira
--     "fotos e vídeos" quando o anúncio exige vídeo
--     (privado.montar_texto_contrato já faz isso para modelos com número 2 ou
--     maior; não muda aqui).
--   * Termos de Uso 2026-12-v2 (termos_versao_vigente). Todos aceitam de novo
--     ao entrar: publicar junto o app com VERSAO_TERMOS = '2026-12-v2'.
--
-- Quem registra cada prova (contratos v2 em diante):
--   entrega      locador,   com o aluguel em aprovado
--   recebimento  locatário, em aguardando_entrega
--   devolucao    locatário, em em_andamento
--   livre        qualquer parte, em aprovado, aguardando_entrega,
--                em_andamento ou aguardando_devolucao
--   reclamacao, devolucao_reclamacao: ainda não (a Entrega 3 libera).
-- Foto: image/jpeg até 5 MB. Vídeo: video/webm ou video/mp4 até 10 MB, com
-- código de 4 dígitos falado no início. Registro até 15 minutos depois da
-- emissão do desafio (foto e vídeo).
--
-- Publicação: aplicar junto com 20261222_evidencias_maquina_estados.sql, as
-- Edge Functions das provas e o app com a tela de provas e os Termos v2.
-- Depois desta migration os pedidos novos ganham contrato v2; com a 20261222,
-- entrega, recebimento e devolução desses aluguéis exigem as provas.
-- Pedidos com contrato v1 ou sem contrato seguem as regras de hoje.
-- Aluguéis encerrados antes desta migration ficam com encerrado_em nulo (não
-- têm provas). Nenhum dado existente é alterado, exceto o modelo vigente.
-- Depende de 20261215_termos_uso.sql e 20261217_contrato_aluguel.sql.
-- Pode rodar mais de uma vez ANTES da Entrega 3 (20261223 em diante). Depois
-- dela, rodar de novo volta evidencia_iniciar_server e evidencias_para_apagar à
-- versão daqui (a guarda de 1 ano dos arquivos de reclamação se perderia). O
-- modelo de contrato e os Termos só mudam se o vigente for anterior ao desta
-- migration.
-- Desfazer: supabase/rollback/20261221_evidencias_rollback.sql
-- =============================================================================
begin;

do $$
begin
  if to_regclass('public.contrato_aluguel') is null
     or to_regclass('public.modelo_contrato') is null
     or to_regprocedure('privado.chamada_do_servidor()') is null
     or to_regprocedure('public.versao_contrato_aluguel(integer)') is null then
    raise exception 'Aplique antes 20261217_contrato_aluguel.sql';
  end if;
  if not exists (select 1 from public.modelo_contrato where versao = 'v1') then
    raise exception 'Modelo de contrato v1 não encontrado. Aplique antes 20261217_contrato_aluguel.sql';
  end if;
  if to_regprocedure('public.termos_versao_vigente()') is null then
    raise exception 'Aplique antes 20261215_termos_uso.sql';
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- 1. Bucket privado
-- -----------------------------------------------------------------------------
-- Sem política em storage.objects para este bucket: anon e authenticated não
-- listam, não leem, não enviam e não apagam nada nele. A service role (Edge
-- Functions) emite as URLs assinadas.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('evidencias', 'evidencias', false, 10485760, array['image/jpeg', 'video/webm', 'video/mp4'])
on conflict (id) do update
  set public             = false,
      file_size_limit    = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- -----------------------------------------------------------------------------
-- 2. Tabela evidencia
-- -----------------------------------------------------------------------------
create table if not exists public.evidencia (
  id                 uuid primary key default gen_random_uuid(),
  idsolicitacao      integer not null
                       references public.solicitacao_aluguel (idsolicitacao) on delete restrict,
  idreclamacao       bigint,
  momento            text not null
                       check (momento in ('entrega', 'recebimento', 'devolucao', 'reclamacao',
                                          'devolucao_reclamacao', 'livre')),
  tipo               text not null check (tipo in ('foto', 'video')),
  autor              bigint not null references public.users (id),
  caminho            text not null unique,
  mime               text,
  tamanho_bytes      bigint check (tamanho_bytes > 0),
  sha256             text check (sha256 ~ '^[0-9a-f]{64}$'),
  codigo_desafio     text check (codigo_desafio ~ '^[0-9]{4}$'),
  desafio_emitido_em timestamptz not null default now(),
  registrado_em      timestamptz,
  tsa_token_base64   text,
  tsa_url            text,
  tsa_em             timestamptz,
  arquivo_apagado_em timestamptz,
  -- Código falado só no vídeo.
  constraint evidencia_codigo_so_video check ((tipo = 'video') = (codigo_desafio is not null)),
  -- Prova registrada tem impressão digital, tipo do arquivo e tamanho.
  constraint evidencia_registro_completo check (
    registrado_em is null or (sha256 is not null and mime is not null and tamanho_bytes is not null)
  ),
  -- Carimbo de tempo entra inteiro.
  constraint evidencia_tsa_junto check ((tsa_em is null) = (tsa_token_base64 is null))
);

create index if not exists evidencia_idsolicitacao_idx on public.evidencia (idsolicitacao, momento);
create index if not exists evidencia_autor_idx on public.evidencia (autor);
create index if not exists evidencia_pendente_idx on public.evidencia (desafio_emitido_em)
  where registrado_em is null;
create index if not exists evidencia_sem_carimbo_idx on public.evidencia (registrado_em)
  where registrado_em is not null and tsa_em is null;

comment on table public.evidencia is
  'RF050: provas do aluguel (foto e vídeo) no bucket privado evidencias. Só a service role e as funções *_server escrevem; as partes leem as registradas. Prova registrada não muda. Linhas guardadas por 5 anos depois do fim do aluguel; arquivos apagados pela guarda (evidencias_para_apagar).';
comment on column public.evidencia.desafio_emitido_em is
  'Hora do servidor em que a prova foi iniciada (e o código do vídeo emitido). O registro só vale até 15 minutos depois.';
comment on column public.evidencia.registrado_em is
  'Hora do servidor em que o arquivo foi conferido (tipo, tamanho e SHA-256). Nulo: prova ainda em envio.';
comment on column public.evidencia.sha256 is
  'SHA-256 (hex) do arquivo, calculado pelo servidor ao registrar.';
comment on column public.evidencia.tsa_token_base64 is
  'Resposta RFC 3161 da autoridade de carimbo de tempo (TimeStampResp em DER, base64) sobre o SHA-256.';
comment on column public.evidencia.arquivo_apagado_em is
  'Quando o arquivo saiu do bucket pela guarda. A linha fica.';

-- -----------------------------------------------------------------------------
-- 3. Prova registrada não muda
-- -----------------------------------------------------------------------------
-- security invoker: vale para a service role e para o dono do banco. Enquanto
-- a prova está em envio (registrado_em nulo), o servidor completa a linha.
-- Depois do registro: carimbo de tempo, reclamação e arquivo_apagado_em entram
-- uma vez (o carimbo e a data de apagamento repetidos ficam com o primeiro
-- valor); o resto não muda. Prova registrada só é apagada por quem está
-- conectado como dono do banco (postgres ou supabase_admin: SQL Editor,
-- pg_cron, job de guarda de 5 anos); pela API (session_user authenticator),
-- nem uma função security definer apaga.
create or replace function privado.fn_evidencia_protege()
returns trigger
language plpgsql security invoker
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    if old.registrado_em is not null
       and not (current_user in ('postgres', 'supabase_admin')
                and session_user in ('postgres', 'supabase_admin')) then
      raise exception 'Não é permitido apagar uma prova registrada.' using errcode = '42501';
    end if;
    return old;
  end if;

  if old.registrado_em is null then
    return new;
  end if;

  if new.id                    is distinct from old.id
     or new.idsolicitacao      is distinct from old.idsolicitacao
     or new.momento            is distinct from old.momento
     or new.tipo               is distinct from old.tipo
     or new.autor              is distinct from old.autor
     or new.caminho            is distinct from old.caminho
     or new.mime               is distinct from old.mime
     or new.tamanho_bytes      is distinct from old.tamanho_bytes
     or new.sha256             is distinct from old.sha256
     or new.codigo_desafio     is distinct from old.codigo_desafio
     or new.desafio_emitido_em is distinct from old.desafio_emitido_em
     or new.registrado_em      is distinct from old.registrado_em
     or (old.idreclamacao is not null and new.idreclamacao is distinct from old.idreclamacao) then
    raise exception 'Não é permitido alterar uma prova registrada.' using errcode = '42501';
  end if;

  if old.tsa_em is not null then
    new.tsa_token_base64 := old.tsa_token_base64;
    new.tsa_url          := old.tsa_url;
    new.tsa_em           := old.tsa_em;
  end if;
  if old.arquivo_apagado_em is not null then
    new.arquivo_apagado_em := old.arquivo_apagado_em;
  end if;

  return new;
end;
$$;
revoke all on function privado.fn_evidencia_protege() from public, anon, authenticated;

drop trigger if exists trg_evidencia_protege on public.evidencia;
create trigger trg_evidencia_protege
  before update or delete on public.evidencia
  for each row execute function privado.fn_evidencia_protege();

-- -----------------------------------------------------------------------------
-- 4. Leitura pelo app (RLS) e escrita só do servidor
-- -----------------------------------------------------------------------------
alter table public.evidencia enable row level security;
revoke all on public.evidencia from public, anon, authenticated, service_role;
grant select on public.evidencia to authenticated;
grant select, insert, update, delete on public.evidencia to service_role;

-- As duas partes do aluguel veem as provas registradas (as em envio, não).
drop policy if exists evidencia_select_participante on public.evidencia;
create policy evidencia_select_participante on public.evidencia
  for select to authenticated
  using (
    registrado_em is not null
    and exists (
      select 1 from public.solicitacao_aluguel s
      where s.idsolicitacao = evidencia.idsolicitacao
        and (select public.meu_usuario_id()) in (s.idlocador, s.idlocatario)
    )
  );

-- -----------------------------------------------------------------------------
-- 5. Fim do aluguel (base da guarda dos arquivos)
-- -----------------------------------------------------------------------------
alter table public.solicitacao_aluguel
  add column if not exists encerrado_em timestamptz;

comment on column public.solicitacao_aluguel.encerrado_em is
  'RF050: hora em que o aluguel entrou em concluido, cancelado ou rejeitado (gatilho trg_zz_solicitacao_encerrado_em). O app não grava. Nulo nos encerrados antes de 20261221.';

-- Último BEFORE de solicitacao_aluguel (gatilhos do mesmo momento rodam em
-- ordem alfabética): vê o status final da linha.
--   * app (anon/authenticated): nunca escolhe o valor (no INSERT fica nulo; no
--     UPDATE fica o de antes). Sem isso, uma parte adiantaria a guarda e
--     apagaria as provas antes do prazo.
--   * ao entrar em concluido, cancelado ou rejeitado: now(), se ainda não tem
--     valor (o servidor pode gravar outro, como o SQL Editor numa correção);
--   * fora desses status: nulo.
create or replace function privado.fn_solicitacao_encerrado_em()
returns trigger
language plpgsql security invoker
set search_path = ''
as $$
begin
  if current_user in ('anon', 'authenticated') then
    if tg_op = 'INSERT' then
      new.encerrado_em := null;
    else
      new.encerrado_em := old.encerrado_em;
    end if;
  end if;

  if coalesce(new.status in ('concluido', 'cancelado', 'rejeitado'), false) then
    if new.encerrado_em is null then
      if tg_op = 'INSERT' then
        new.encerrado_em := now();
      elsif old.status is distinct from new.status then
        new.encerrado_em := now();
      end if;
    end if;
  else
    new.encerrado_em := null;
  end if;

  return new;
end;
$$;
revoke all on function privado.fn_solicitacao_encerrado_em() from public, anon, authenticated;

drop trigger if exists trg_zz_solicitacao_encerrado_em on public.solicitacao_aluguel;
create trigger trg_zz_solicitacao_encerrado_em
  before insert or update on public.solicitacao_aluguel
  for each row execute function privado.fn_solicitacao_encerrado_em();

-- -----------------------------------------------------------------------------
-- 6. Funções do servidor (Edge Functions, só service_role)
-- -----------------------------------------------------------------------------
-- Inicia uma prova: confere participante, conta, versão do contrato, momento,
-- status e papel; cria a linha com a hora do desafio e, no vídeo, o código de
-- 4 dígitos. Devolve { id, caminho, codigo } (codigo nulo na foto). A Edge
-- Function emite a URL assinada de envio para o caminho.
-- p_extensao: jpg (foto); webm ou mp4 (vídeo), conforme o formato que o
-- navegador vai gravar. Padrão: jpg na foto e webm no vídeo.
create or replace function public.evidencia_iniciar_server(
  p_idusuario     bigint,
  p_idsolicitacao integer,
  p_momento       text,
  p_tipo          text,
  p_extensao      text default null
)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_sol      record;
  v_versao   integer;
  v_status   text[];
  v_autor    bigint;
  v_extensao text;
  v_id       uuid := gen_random_uuid();
  v_caminho  text;
  v_codigo   text;
  v_bytes    bytea;
begin
  select s.idsolicitacao, s.idlocador, s.idlocatario, s.status, s.eh_moderacao
    into v_sol
  from public.solicitacao_aluguel s
  where s.idsolicitacao = p_idsolicitacao
  for no key update;

  if not found
     or coalesce(v_sol.eh_moderacao, false)
     or p_idusuario is null
     or (p_idusuario is distinct from v_sol.idlocador and p_idusuario is distinct from v_sol.idlocatario) then
    raise exception 'Apenas participantes do aluguel podem enviar provas.' using errcode = '42501';
  end if;

  if exists (select 1 from public.users u where u.id = p_idusuario and u.is_banned) then
    raise exception 'Sua conta está bloqueada. Fale com o suporte do AlugApp.' using errcode = '42501';
  end if;

  select c.versao_numero into v_versao
  from public.contrato_aluguel c
  where c.idsolicitacao = p_idsolicitacao;
  if coalesce(v_versao, 0) < 2 then
    raise exception 'Este aluguel usa o registro por fotos antigo.' using errcode = '22023';
  end if;

  if p_tipo is null or p_tipo not in ('foto', 'video') then
    raise exception 'Tipo de prova inválido.' using errcode = '22023';
  end if;

  -- Status em que cada momento cabe e quem registra (nulo: qualquer parte).
  case p_momento
    when 'entrega' then
      v_status := array['aprovado'];
      v_autor  := v_sol.idlocador;
    when 'recebimento' then
      v_status := array['aguardando_entrega'];
      v_autor  := v_sol.idlocatario;
    when 'devolucao' then
      v_status := array['em_andamento'];
      v_autor  := v_sol.idlocatario;
    when 'livre' then
      v_status := array['aprovado', 'aguardando_entrega', 'em_andamento', 'aguardando_devolucao'];
      v_autor  := null;
    else
      -- reclamacao e devolucao_reclamacao: a Entrega 3 libera.
      v_status := array[]::text[];
  end case;

  if not coalesce(v_sol.status = any (v_status), false) then
    raise exception 'Esta prova não cabe nesta etapa do aluguel.' using errcode = '22023';
  end if;

  if v_autor is not null and p_idusuario is distinct from v_autor then
    if v_autor = v_sol.idlocador then
      raise exception 'Esta prova é do locador.' using errcode = '42501';
    end if;
    raise exception 'Esta prova é do locatário.' using errcode = '42501';
  end if;

  v_extensao := lower(coalesce(nullif(btrim(p_extensao), ''),
                               case when p_tipo = 'foto' then 'jpg' else 'webm' end));
  if not ((p_tipo = 'foto' and v_extensao = 'jpg')
          or (p_tipo = 'video' and v_extensao in ('webm', 'mp4'))) then
    raise exception 'Formato de arquivo não aceito.' using errcode = '22023';
  end if;

  -- Cada URL de envio aceita até 10 MB: limite de provas em envio por pessoa
  -- e aluguel (a trava do pedido acima deixa a contagem exata).
  if (select count(*)
      from public.evidencia e
      where e.idsolicitacao = p_idsolicitacao
        and e.autor = p_idusuario
        and e.registrado_em is null
        and e.desafio_emitido_em > now() - interval '15 minutes') >= 10 then
    raise exception 'Há muitas provas sem envio neste aluguel. Envie as que faltam ou espere 15 minutos.'
      using errcode = '22023';
  end if;

  if p_tipo = 'video' then
    v_bytes  := extensions.gen_random_bytes(3);
    v_codigo := lpad(((get_byte(v_bytes, 0) * 65536 + get_byte(v_bytes, 1) * 256
                       + get_byte(v_bytes, 2)) % 10000)::text, 4, '0');
  end if;

  v_caminho := p_idsolicitacao::text || '/' || v_id::text || '.' || v_extensao;

  insert into public.evidencia (id, idsolicitacao, momento, tipo, autor, caminho, codigo_desafio,
                                desafio_emitido_em)
  values (v_id, p_idsolicitacao, p_momento, p_tipo, p_idusuario, v_caminho, v_codigo, now());

  return jsonb_build_object('id', v_id, 'caminho', v_caminho, 'codigo', v_codigo);
end;
$$;

-- Registra o arquivo enviado: a Edge Function baixou o objeto e calculou o
-- SHA-256. Confere a janela de 15 minutos desde o desafio, o tipo e o tamanho
-- (mesmas regras de _shared/evidencia_regras.ts) e grava a hora do servidor.
-- Prova já registrada é recusada (a Edge Function relê a linha e responde
-- com o registro que existe).
-- Devolve { id, sha256, registrado_em }.
create or replace function public.evidencia_registrar_server(
  p_id      uuid,
  p_sha256  text,
  p_tamanho bigint,
  p_mime    text
)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_ev    record;
  v_sha   text := lower(btrim(coalesce(p_sha256, '')));
  v_mime  text := lower(btrim(split_part(coalesce(p_mime, ''), ';', 1)));
  v_agora timestamptz := now();
begin
  select e.id, e.tipo, e.registrado_em, e.desafio_emitido_em
    into v_ev
  from public.evidencia e
  where e.id = p_id
  for update;

  if not found then
    raise exception 'Prova não encontrada.' using errcode = 'P0002';
  end if;

  if v_ev.registrado_em is not null then
    raise exception 'Esta prova já foi registrada.' using errcode = '22023';
  end if;

  if v_agora < v_ev.desafio_emitido_em
     or v_agora > v_ev.desafio_emitido_em + interval '15 minutes' then
    raise exception 'O tempo para enviar esta prova acabou. Grave de novo.' using errcode = '22023';
  end if;

  if v_sha !~ '^[0-9a-f]{64}$' then
    raise exception 'Impressão digital inválida.' using errcode = '22023';
  end if;

  if v_ev.tipo = 'foto' then
    if v_mime <> 'image/jpeg' then
      raise exception 'Formato de foto não aceito.' using errcode = '22023';
    end if;
    if coalesce(p_tamanho, 0) > 5242880 then
      raise exception 'A foto passou de 5 MB.' using errcode = '22023';
    end if;
  else
    if v_mime not in ('video/webm', 'video/mp4') then
      raise exception 'Formato de vídeo não aceito.' using errcode = '22023';
    end if;
    if coalesce(p_tamanho, 0) > 10485760 then
      raise exception 'O vídeo passou de 10 MB.' using errcode = '22023';
    end if;
  end if;

  if coalesce(p_tamanho, 0) <= 0 then
    raise exception 'O arquivo da prova está vazio.' using errcode = '22023';
  end if;

  update public.evidencia
     set sha256        = v_sha,
         tamanho_bytes = p_tamanho,
         mime          = v_mime,
         registrado_em = v_agora
   where id = p_id;

  return jsonb_build_object('id', p_id, 'sha256', v_sha, 'registrado_em', v_agora);
end;
$$;

-- Grava o carimbo de tempo RFC 3161 (resposta da TSA em base64) de uma prova
-- registrada. Se ela já tem carimbo, não faz nada (o primeiro vale).
create or replace function public.evidencia_tsa_server(
  p_id           uuid,
  p_token_base64 text,
  p_tsa_url      text
)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_tsa_em timestamptz;
begin
  select e.tsa_em into v_tsa_em
  from public.evidencia e
  where e.id = p_id
    and e.registrado_em is not null
  for update;

  if not found then
    raise exception 'Prova não encontrada.' using errcode = 'P0002';
  end if;

  if v_tsa_em is not null then
    return;
  end if;

  if coalesce(btrim(p_token_base64), '') = '' or coalesce(btrim(p_tsa_url), '') = '' then
    raise exception 'Carimbo de tempo inválido.' using errcode = '22023';
  end if;

  begin
    perform decode(btrim(p_token_base64), 'base64');
  exception when others then
    raise exception 'Carimbo de tempo inválido.' using errcode = '22023';
  end;

  update public.evidencia
     set tsa_token_base64 = btrim(p_token_base64),
         tsa_url          = btrim(p_tsa_url),
         tsa_em           = now()
   where id = p_id;
end;
$$;

-- Caminho do arquivo para a URL assinada de leitura: só prova registrada, com
-- o arquivo ainda guardado, para uma parte do aluguel. Nulo: não pode.
create or replace function public.evidencia_caminho_para_leitura(p_id uuid, p_idusuario bigint)
returns text
language sql stable security definer
set search_path = ''
as $$
  select e.caminho
  from public.evidencia e
  join public.solicitacao_aluguel s on s.idsolicitacao = e.idsolicitacao
  where e.id = p_id
    and e.registrado_em is not null
    and e.arquivo_apagado_em is null
    and p_idusuario is not null
    and p_idusuario in (s.idlocador, s.idlocatario);
$$;

-- Guarda dos arquivos (sem reclamação): 90 dias depois do fim do aluguel. A
-- Edge Function evidencias-manutencao apaga os objetos e marca
-- arquivo_apagado_em; as linhas ficam. Os mais antigos primeiro; até 1000 por
-- chamada. A Entrega 3 redefine (casos com reclamação).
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

revoke all on function public.evidencia_iniciar_server(bigint, integer, text, text, text) from public, anon, authenticated;
revoke all on function public.evidencia_registrar_server(uuid, text, bigint, text) from public, anon, authenticated;
revoke all on function public.evidencia_tsa_server(uuid, text, text) from public, anon, authenticated;
revoke all on function public.evidencia_caminho_para_leitura(uuid, bigint) from public, anon, authenticated;
revoke all on function public.evidencias_para_apagar(integer) from public, anon, authenticated;
grant execute on function public.evidencia_iniciar_server(bigint, integer, text, text, text) to service_role;
grant execute on function public.evidencia_registrar_server(uuid, text, bigint, text) to service_role;
grant execute on function public.evidencia_tsa_server(uuid, text, text) to service_role;
grant execute on function public.evidencia_caminho_para_leitura(uuid, bigint) to service_role;
grant execute on function public.evidencias_para_apagar(integer) to service_role;

-- -----------------------------------------------------------------------------
-- 7. Provas completas de um momento (máquina de estados e app)
-- -----------------------------------------------------------------------------
-- true quando o autor do momento (entrega: locador; recebimento e devolução:
-- locatário) tem foto registrada e, se o contrato exige vídeo, vídeo
-- registrado nesse momento. Provas só iniciadas e de outros momentos não
-- contam. Outros momentos, pedido sem contrato e quem não é parte do aluguel
-- (nem administrador nem servidor): false. Padrão de
-- locador_tem_conta_recebedor_ativa: o gatilho security invoker lê
-- contrato_aluguel e evidencia por aqui.
create or replace function public.evidencias_completas(p_idsolicitacao integer, p_momento text)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select coalesce((
    select exists (
             select 1 from public.evidencia e
             where e.idsolicitacao = s.idsolicitacao
               and e.momento = p_momento
               and e.tipo = 'foto'
               and e.autor = x.autor
               and e.registrado_em is not null
           )
           and (
             not c.exige_video
             or exists (
               select 1 from public.evidencia e
               where e.idsolicitacao = s.idsolicitacao
                 and e.momento = p_momento
                 and e.tipo = 'video'
                 and e.autor = x.autor
                 and e.registrado_em is not null
             )
           )
    from public.solicitacao_aluguel s
    join public.contrato_aluguel c on c.idsolicitacao = s.idsolicitacao
    cross join lateral (
      select case p_momento
               when 'entrega'     then s.idlocador
               when 'recebimento' then s.idlocatario
               when 'devolucao'   then s.idlocatario
             end as autor
    ) x
    where s.idsolicitacao = p_idsolicitacao
      and x.autor is not null
      and (
        privado.chamada_do_servidor()
        or public.is_admin()
        or public.meu_usuario_id() in (s.idlocador, s.idlocatario)
      )
  ), false);
$$;

revoke all on function public.evidencias_completas(integer, text) from public, anon;
grant execute on function public.evidencias_completas(integer, text) to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 8. Modelo de contrato v2 (vigente)
-- -----------------------------------------------------------------------------
-- Cópia do v1 com a cláusula 12 (provas e o que elas provam) e a versão como
-- cláusula 13. O texto de "o que as provas provam" é o mesmo dos Termos e da
-- tela de provas. O replace tira o \r de arquivos salvos com CRLF. Depois de
-- aplicado, o texto da v2 não muda (trg_modelo_contrato_imutavel).
insert into public.modelo_contrato (versao, numero, texto, vigente)
values ('v2', 2, replace($modelo$CONTRATO DE ALUGUEL DE ITEM

RESUMO
Item: {{item_nome}} (anúncio nº {{item_id}} no AlugApp)
Período: de {{data_inicio}} a {{data_fim}}
Valor do aluguel: {{valor_aluguel}} (sem a tarifa do meio de pagamento)
Valor de reposição: {{valor_reposicao}}
Diária de atraso: {{diaria_atraso}} por dia

1. QUEM SÃO AS PARTES
LOCADOR: {{locador_nome}}, id AlugApp {{locador_id}}. É quem oferece o item.
LOCATÁRIO: {{locatario_nome}}, id AlugApp {{locatario_id}}. É quem aluga e recebe o item.
A identificação das duas partes (nome completo e CPF com parte dos números oculta) fica num anexo, que o AlugApp gera depois que o pagamento é confirmado. No app, só as duas partes veem o anexo. A identificação completa fica guardada pelo AlugApp e só é fornecida quando a lei exigir.

2. O QUE ESTÁ SENDO ALUGADO
O LOCADOR aluga ao LOCATÁRIO o item "{{item_nome}}", do anúncio nº {{item_id}} no AlugApp.
O aluguel vai de {{data_inicio}} a {{data_fim}}. O LOCATÁRIO devolve o item até {{data_fim}}.

3. VALOR DO ALUGUEL
O LOCATÁRIO paga {{valor_aluguel}} pelo período, pelo app, mais a tarifa do meio de pagamento (Pix ou cartão), que aparece antes de pagar.
O pagamento vai para a conta do LOCADOR no meio de pagamento.
A taxa do AlugApp é de 10% do valor do aluguel e é descontada do valor que o LOCADOR recebe; o meio de pagamento repassa essa taxa diretamente ao AlugApp. Num aluguel de R$ 10,00, por exemplo, o LOCADOR recebe R$ 9,00.

4. O PAPEL DO AlugApp
O AlugApp é só um intermediário: aproximou as partes e guarda os registros deste aluguel.
- O AlugApp não é parte deste contrato. Não é dono nem guardião do item e não fica com ele em nenhum momento.
- O AlugApp não cobra caução, não garante o item e não garante que as partes vão cumprir este contrato.
- O AlugApp não guarda o dinheiro do aluguel nem valores em disputa, e não responde por perda, dano ou atraso do item, nem pela conduta do LOCADOR ou do LOCATÁRIO.
- O AlugApp não decide disputas entre as partes (veja a cláusula 9).
Ao anunciar, o LOCADOR declarou: "Entendo que o AlugApp não cobra caução nem garante o item. A proteção vem do contrato e das provas."
O uso do app segue os Termos de Uso do AlugApp.

5. ESTADO E CUIDADOS COM O ITEM
O estado do item fica registrado no app com {{registro_item}}: na entrega, pelo LOCADOR, e no recebimento e na devolução, pelo LOCATÁRIO.
O LOCATÁRIO usa o item com cuidado e só para o uso normal dele.

6. VALOR DE REPOSIÇÃO: ITEM PERDIDO OU QUEBRADO
O valor de reposição deste item é {{valor_reposicao}}. Foi o LOCADOR quem informou esse valor no anúncio.
- Se o item se perder, não for devolvido ou quebrar sem conserto, o LOCATÁRIO paga ao LOCADOR o valor de reposição: {{valor_reposicao}}.
- Se o item quebrar e tiver conserto, o LOCATÁRIO paga o conserto, até o limite de {{valor_reposicao}}.
Esse valor não é cobrado antes do aluguel e não fica guardado com o AlugApp: o AlugApp não cobra caução. É uma obrigação direta do LOCATÁRIO com o LOCADOR, combinada neste contrato.

7. ATRASO NA DEVOLUÇÃO
Se o item for devolvido depois de {{data_fim}}, o LOCATÁRIO paga ao LOCADOR {{diaria_atraso}} por dia de atraso.

8. DESISTÊNCIA ANTES DA ENTREGA
Enquanto o LOCADOR não registrar no app a entrega do item, o LOCATÁRIO pode desistir do aluguel pelo app e receber de volta todo o valor pago.

9. PROBLEMAS: AS PARTES RESOLVEM ENTRE SI
Atraso, dano, perda ou qualquer desacordo sobre este aluguel são resolvidos entre o LOCADOR e o LOCATÁRIO.
O AlugApp não decide quem tem razão e não define valores.
Se não houver acordo, cada parte pode levar o caso à Justiça e usar os registros do app como prova.

10. REGISTROS GUARDADOS PELO AlugApp
O AlugApp guarda os registros deste aluguel por 5 anos depois do fim do aluguel: este contrato e o anexo de identificação, os aceites (com data, hora e endereço IP), os pagamentos e as mensagens do chat.
As fotos e os vídeos do estado do item ficam guardados pelo prazo informado nos Termos de Uso.
O AlugApp pode fornecer esses registros às partes, ou às autoridades quando a lei exigir.

11. ACEITE ELETRÔNICO
Este contrato é aceito dentro do app: pelo LOCATÁRIO ao pedir o aluguel e pelo LOCADOR antes de aceitar o pedido.
Em cada aceite, o servidor do AlugApp registra a data, a hora e o endereço IP. Também guarda a impressão digital deste texto (código SHA-256), que permite conferir depois que ele não mudou.
Cada parte declara que leu este contrato, entendeu e concorda com ele.

12. PROVAS DO ESTADO DO ITEM E O QUE ELAS PROVAM
Os registros da cláusula 5 são feitos com a câmera, ao vivo, dentro do app. Na entrega, no recebimento e na devolução, o aluguel só avança no app depois desses registros. Durante o aluguel, cada parte também pode registrar outras fotos e vídeos.
Quando o registro tem vídeo, quem grava diz em voz alta, no início, o código de 4 números que o app mostra na hora.
Para cada arquivo, o servidor do AlugApp registra a hora e a impressão digital (código SHA-256) e pede um carimbo de tempo a uma entidade independente.
Esta prova mostra que o arquivo, com a impressão digital indicada, foi enviado pela conta indicada entre a emissão do código e o registro no servidor, e que não foi alterado desde então. Com carimbo de tempo, uma entidade independente confirma que a impressão digital existia naquele horário. A prova não garante que o arquivo foi capturado pela câmera do app, quem segurava o celular, nem que o item mudou de mãos.

13. VERSÃO
Modelo de contrato {{versao}} do AlugApp.$modelo$, E'\r', ''), false)
on conflict (versao) do nothing;

-- v2 vira o vigente só se o vigente de hoje é anterior a ela (rodar de novo
-- depois de um v3 não volta para a v2). Primeiro sai o antigo: só um vigente
-- (modelo_contrato_um_vigente).
do $$
begin
  if not exists (select 1 from public.modelo_contrato m where m.vigente and m.numero >= 2) then
    update public.modelo_contrato set vigente = false where vigente and versao <> 'v2';
    update public.modelo_contrato set vigente = true where versao = 'v2' and not vigente;
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- 9. Termos de Uso 2026-12-v2 (seção "Provas do aluguel")
-- -----------------------------------------------------------------------------
-- Só troca se a vigente é anterior a 2026-12-v2: rodar de novo depois dos
-- Termos v3/v4 não volta para a v2.
do $do$
begin
  if public.termos_versao_vigente() in ('2026-12-v1', '2026-12-v2') then
    execute $f$
      create or replace function public.termos_versao_vigente()
      returns text
      language sql immutable
      set search_path = ''
      as $body$
        select '2026-12-v2'::text;
      $body$
    $f$;
  end if;
end
$do$;
revoke all on function public.termos_versao_vigente() from public, anon, authenticated;
grant execute on function public.termos_versao_vigente() to anon, authenticated;

notify pgrst, 'reload schema';

commit;

-- -----------------------------------------------------------------------------
-- Agendamentos (rodar depois de publicar a Edge Function evidencias-manutencao;
-- mesmo padrão de 20261214_agendamentos_mp.sql: segredo lido do Vault, nunca
-- escrito no comando). O pg_cron usa UTC: 06:00 e 06:30 UTC = 03:00 e 03:30
-- em Brasília.
--
-- select cron.unschedule(jobid) from cron.job
-- where jobname in ('evidencias-tsa', 'evidencias-apagar', 'evidencias-limpar-pendentes');
--
-- select cron.schedule('evidencias-tsa', '15 * * * *', $$
--   select net.http_post(
--     url := 'https://qpoecvsparsmarnraskz.supabase.co/functions/v1/evidencias-manutencao',
--     headers := jsonb_build_object(
--       'Content-Type', 'application/json',
--       'x-internal-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'mp_worker_internal_secret')
--     ),
--     body := '{"acao":"tsa"}'::jsonb
--   );
-- $$);
--
-- select cron.schedule('evidencias-apagar', '0 6 * * *', $$
--   select net.http_post(
--     url := 'https://qpoecvsparsmarnraskz.supabase.co/functions/v1/evidencias-manutencao',
--     headers := jsonb_build_object(
--       'Content-Type', 'application/json',
--       'x-internal-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'mp_worker_internal_secret')
--     ),
--     body := '{"acao":"apagar"}'::jsonb
--   );
-- $$);
--
-- select cron.schedule('evidencias-limpar-pendentes', '30 6 * * *', $$
--   select net.http_post(
--     url := 'https://qpoecvsparsmarnraskz.supabase.co/functions/v1/evidencias-manutencao',
--     headers := jsonb_build_object(
--       'Content-Type', 'application/json',
--       'x-internal-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'mp_worker_internal_secret')
--     ),
--     body := '{"acao":"limpar_pendentes"}'::jsonb
--   );
-- $$);
--
-- Conferência (rodar depois):
--   select jobname, schedule, active from cron.job where jobname like 'evidencias-%' order by jobname;
--   select status_code, created, left(coalesce(content::text, error_msg, ''), 120)
--   from net._http_response order by created desc limit 5;
-- -----------------------------------------------------------------------------
