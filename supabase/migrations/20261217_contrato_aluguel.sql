-- =============================================================================
-- Contrato de aluguel (RF049): modelo v1, prévia, criação no pedido, aceite do
-- locador e anexo de identificação
--
--   * modelo_contrato          modelos versionados com marcadores {{...}}; um
--                              único vigente (v1 nesta entrega).
--   * contrato_aluguel         1 por pedido: cópia final do texto, hash SHA-256,
--                              valores congelados em centavos, aceites (data,
--                              hora e IP) e o anexo de identificação em duas
--                              versões: a visível às partes (nome completo e
--                              CPF mascarado ***.456.789-**) e a completa
--                              (CPF inteiro), cifrada, só para o AlugApp.
--                              Clientes só leem (participantes) e nunca veem os
--                              IPs nem o anexo completo; ninguém altera o que
--                              já foi aceito; só o dono do banco apaga.
--     Três hashes SHA-256 (hex, texto em UTF-8):
--       hash_sha256                 texto do contrato aceito pelas partes;
--       anexo_hash_sha256           anexo visível (CPF mascarado);
--       anexo_completo_hash_sha256  anexo completo antes de cifrar (só servidor).
--   * solicitacao_aluguel.hash_contrato_visto
--                              hash da prévia que o locatário aceitou. O pedido
--                              do app sem ele é recusado; com hash diferente do
--                              contrato regenerado pelo servidor, também.
--   * previa_contrato(iditem, inicio, fim)    texto + hash para o app mostrar.
--   * aceitar_contrato(idsolicitacao, hash)   aceite do locador.
--   * contrato_aceito_locador(id), versao_contrato_aluguel(id)
--                              respostas curtas para gatilhos e RPCs.
--
-- Como os gatilhos se encaixam nos que já existem em solicitacao_aluguel
-- (gatilhos do mesmo momento rodam em ordem alfabética do nome):
--   BEFORE INSERT  ... trg_solicitacao_modalidade, trg_solicitacao_regras_contrato
--                  (novo: pedido do app sem hash -> erro), trg_solicitacao_validar_insert
--                  (recalcula valor_total_previsto).
--   AFTER INSERT   trg_00_solicitacao_cria_contrato (novo, primeiro: vê a linha
--                  final, já validada e com o valor do servidor; hash diferente
--                  -> erro, o pedido não é gravado), trg_atualiza_disponivel,
--                  trg_conversa_reaparece_solicitacao, trg_notificar_solicitacao_insert.
--   BEFORE UPDATE  ... trg_solicitacao_protege_colunas (participante, conta
--                  Mercado Pago, conflito), trg_solicitacao_regras_contrato (novo,
--                  último: hash imutável; aceitar o pedido exige o aceite do
--                  contrato pelo locador).
--   AFTER UPDATE OF status  trg_solicitacao_contrato_anexo (novo: anexo de
--                  identificação quando o pagamento é aprovado).
--
-- Quem é o app e quem é o servidor: dentro de uma função security definer,
-- current_user é o dono da função (postgres), nunca anon/authenticated. Por
-- isso a regra "pedido do app precisa do hash" fica no gatilho security
-- invoker trg_solicitacao_regras_contrato, onde current_user é o papel de quem
-- gravou. O gatilho definer que cria o contrato não precisa saber a origem: o
-- pedido do app sem hash já foi recusado antes; com hash nulo só chegam
-- pedidos do servidor (sem contrato, como hoje); com hash, sempre confere.
-- As funções definer que respondem só a participantes usam auth.uid() (JWT) e
-- privado.chamada_do_servidor() (JWT de service_role ou conexão direta, como
-- o SQL Editor e o pg_cron).
--
-- Pedidos antigos (sem contrato) seguem as regras de hoje. Nenhum dado
-- existente é alterado. Pode rodar mais de uma vez.
-- Ordem de publicação: aplicar depois de (ou junto com)
-- 20261217_cadastro_sem_oraculo_cpf.sql, que impede usar o CPF mascarado do
-- anexo para descobrir o CPF inteiro. Com esta migration aplicada, só o app
-- que manda hash_contrato_visto consegue pedir aluguel (o app antigo recebe
-- "Atualize o AlugApp para pedir este aluguel.").
-- Desfazer: supabase/rollback/20261217_contrato_aluguel_rollback.sql
--
-- Troca da chave cpf_chave (Vault). Ela cifra users.cpf e
-- anexo_completo_cifrado e é a chave do HMAC de users.cpf_hash. Numa
-- transação só, como postgres no SQL Editor, numa hora de pouco uso:
--   1. lock table public.users, public.contrato_aluguel in exclusive mode;
--   2. copiar para uma tabela temporária o texto decifrado com a chave antiga
--      (privado.decifrar_cpf) de cada anexo_completo_cifrado e de cada
--      users.cpf;
--   3. trocar o segredo cpf_chave no Vault (vault.update_secret);
--   4. alter table public.contrato_aluguel disable trigger trg_contrato_aluguel_imutavel;
--   5. recifrar cada anexo (privado.cifrar_texto) SÓ quando
--      privado.hash_texto(texto decifrado) = anexo_completo_hash_sha256, a
--      prova de que o texto não mudou; se algum não conferir, rollback;
--   6. alter table public.contrato_aluguel enable trigger trg_contrato_aluguel_imutavel;
--   7. regravar users.cpf com os dígitos da tabela temporária: o gatilho
--      trg_users_cpf_aceite cifra com a chave nova e recalcula cpf_hash;
--   8. conferir as contagens e dar commit.
--   Alternativa sem desligar o gatilho: segredo novo no Vault com o prefixo
--   enc:v2:, privado.decifrar_cpf escolhendo a chave pelo prefixo, e o check
--   de anexo_completo_cifrado e o gatilho de users aceitando enc:v2:. O que
--   está em enc:v1: continua legível e nada é recifrado.
-- =============================================================================
begin;

-- Uma versão anterior desta migration (antes do anexo completo cifrado) não é
-- atualizada por aqui: create table if not exists e o modelo v1 com
-- "on conflict do nothing" ficariam como estavam.
do $$
begin
  if to_regclass('public.contrato_aluguel') is not null
     and not exists (
       select 1 from information_schema.columns
       where table_schema = 'public'
         and table_name = 'contrato_aluguel'
         and column_name = 'anexo_completo_cifrado'
     ) then
    raise exception 'Já existe uma versão anterior desta migration (contrato_aluguel sem anexo_completo_cifrado). Rode supabase/rollback/20261217_contrato_aluguel_rollback.sql e aplique de novo.';
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- 1. Tabelas e coluna
-- -----------------------------------------------------------------------------
create table if not exists public.modelo_contrato (
  versao    text primary key,
  numero    integer not null unique check (numero > 0),
  texto     text not null,
  vigente   boolean not null default false,
  criado_em timestamptz not null default now()
);

create unique index if not exists modelo_contrato_um_vigente
  on public.modelo_contrato (vigente) where vigente;

comment on table public.modelo_contrato is
  'RF049: modelos do contrato de aluguel, com marcadores {{...}}. Só um vigente. O contrato de cada aluguel guarda uma cópia preenchida.';

create table if not exists public.contrato_aluguel (
  idsolicitacao            integer primary key
                             references public.solicitacao_aluguel (idsolicitacao) on delete restrict,
  versao_modelo            text not null references public.modelo_contrato (versao),
  versao_numero            integer not null,
  texto                    text not null,
  hash_sha256              text not null check (hash_sha256 ~ '^[0-9a-f]{64}$'),
  valor_aluguel_centavos   bigint not null check (valor_aluguel_centavos >= 0),
  valor_reposicao_centavos bigint not null check (valor_reposicao_centavos >= 0),
  diaria_atraso_centavos   bigint not null check (diaria_atraso_centavos >= 0),
  exige_video              boolean not null,
  aceite_locatario_em      timestamptz not null,
  aceite_locatario_ip      text,
  aceite_locador_em        timestamptz,
  aceite_locador_ip        text,
  anexo_identificacao      text,
  anexo_hash_sha256        text check (anexo_hash_sha256 ~ '^[0-9a-f]{64}$'),
  anexo_gerado_em          timestamptz,
  anexo_completo_cifrado   text check (anexo_completo_cifrado like 'enc:v1:%'),
  anexo_completo_hash_sha256 text check (anexo_completo_hash_sha256 ~ '^[0-9a-f]{64}$'),
  -- O IP do aceite do locador só entra junto com a data do aceite.
  constraint contrato_aluguel_aceite_locador_junto
    check (aceite_locador_em is not null or aceite_locador_ip is null),
  -- O anexo entra inteiro, de uma vez: as duas versões, os dois hashes e a data.
  constraint contrato_aluguel_anexo_junto check (
    (anexo_identificacao is null and anexo_hash_sha256 is null and anexo_gerado_em is null
      and anexo_completo_cifrado is null and anexo_completo_hash_sha256 is null)
    or (anexo_identificacao is not null and anexo_hash_sha256 is not null and anexo_gerado_em is not null
      and anexo_completo_cifrado is not null and anexo_completo_hash_sha256 is not null)
  )
);

comment on table public.contrato_aluguel is
  'RF049: contrato de cada aluguel. Valores congelados no pedido (tetos, prazos e provas leem daqui, nunca do item). Só o servidor grava; o aceito não muda; só o dono do banco (postgres) apaga.';
comment on column public.contrato_aluguel.hash_sha256 is
  'SHA-256 (hex) do texto do contrato em UTF-8: o texto que as duas partes aceitaram.';
comment on column public.contrato_aluguel.anexo_identificacao is
  'Anexo visível às duas partes: nome completo e CPF mascarado (***.456.789-**), gerado quando o pagamento é aprovado.';
comment on column public.contrato_aluguel.anexo_hash_sha256 is
  'SHA-256 (hex) de anexo_identificacao (o anexo mascarado, visível às partes).';
comment on column public.contrato_aluguel.anexo_completo_cifrado is
  'Anexo completo (nome e CPF inteiro das duas partes), cifrado como users.cpf (enc:v1:, chave cpf_chave do Vault). Só o AlugApp: abrir com privado.decifrar_cpf(). Fornecido só quando a lei exigir; não depende de users, então sobrevive à anonimização da conta.';
comment on column public.contrato_aluguel.anexo_completo_hash_sha256 is
  'SHA-256 (hex) do anexo completo antes de cifrar (o texto que privado.decifrar_cpf(anexo_completo_cifrado) devolve). Não é liberado ao app: com o nome e os 6 dígitos do meio, este hash revelaria o CPF inteiro em poucas tentativas.';

alter table public.solicitacao_aluguel
  add column if not exists hash_contrato_visto text;

comment on column public.solicitacao_aluguel.hash_contrato_visto is
  'RF049: hash SHA-256 da prévia do contrato que o locatário aceitou ao pedir. Não muda depois do pedido.';

-- -----------------------------------------------------------------------------
-- 2. Funções de apoio (schema privado, sem acesso do app)
-- -----------------------------------------------------------------------------
-- SHA-256 em hexadecimal minúsculo do texto em UTF-8.
create or replace function privado.hash_texto(p text)
returns text
language sql immutable strict
set search_path = ''
as $$
  select encode(extensions.digest(convert_to(p, 'UTF8'), 'sha256'), 'hex');
$$;

-- R$ 1.234,56. Usa "," e "." fixos do to_char (não G/D, que dependem do
-- idioma do servidor) e troca um pelo outro: igual em qualquer configuração.
create or replace function privado.formatar_brl(p numeric)
returns text
language sql immutable
set search_path = ''
as $$
  select 'R$ ' || translate(to_char(p, 'FM999,999,999,990.00'), ',.', '.,');
$$;

-- CPF de 11 dígitos. Completo: 123.456.789-09. Mascarado: ***.456.789-**
-- (padrão do governo federal: ficam ocultos os 3 primeiros dígitos e os 2
-- verificadores). Outra entrada: nulo.
create or replace function privado.formatar_cpf(p_digitos text)
returns text
language sql immutable
set search_path = ''
as $$
  select case when p_digitos ~ '^[0-9]{11}$' then
    substr(p_digitos, 1, 3) || '.' || substr(p_digitos, 4, 3) || '.'
    || substr(p_digitos, 7, 3) || '-' || substr(p_digitos, 10, 2)
  end;
$$;

create or replace function privado.mascarar_cpf(p_digitos text)
returns text
language sql immutable
set search_path = ''
as $$
  select case when p_digitos ~ '^[0-9]{11}$' then
    '***.' || substr(p_digitos, 4, 3) || '.' || substr(p_digitos, 7, 3) || '-**'
  end;
$$;

-- Mesmo formato e mesma chave de users.cpf (20261130_cpf_criptografado_aceite):
-- 'enc:v1:' + base64 do pgp_sym_encrypt com a chave cpf_chave do Vault.
-- privado.decifrar_cpf() abre. Sem a chave, devolve nulo.
create or replace function privado.cifrar_texto(p text)
returns text
language sql volatile strict
set search_path = ''
as $$
  select 'enc:v1:' || replace(
    encode(extensions.pgp_sym_encrypt(p, privado.chave_cpf(), 'cipher-algo=aes256'), 'base64'),
    E'\n', '');
$$;

-- IP de quem fez a requisição, só como dado auxiliar: cf-connecting-ip (posto
-- pela infraestrutura); senão o ÚLTIMO valor de x-forwarded-for (o primeiro
-- o próprio cliente pode inventar); senão nulo. Só devolve IP válido.
create or replace function privado.ip_requisicao()
returns text
language plpgsql stable
set search_path = ''
as $$
declare
  v_cabecalhos jsonb;
  v_ip text;
  v_partes text[];
begin
  begin
    v_cabecalhos := nullif(current_setting('request.headers', true), '')::jsonb;
  exception when others then
    return null;
  end;
  if v_cabecalhos is null then
    return null;
  end if;

  v_ip := btrim(v_cabecalhos ->> 'cf-connecting-ip');
  if coalesce(v_ip, '') = '' then
    v_partes := string_to_array(coalesce(v_cabecalhos ->> 'x-forwarded-for', ''), ',');
    v_ip := btrim(v_partes[cardinality(v_partes)]);
  end if;
  if coalesce(v_ip, '') = '' then
    return null;
  end if;

  begin
    return host(v_ip::inet);
  exception when others then
    return null;
  end;
end;
$$;

-- Chamada do servidor: JWT de service_role (Edge Functions) ou conexão direta
-- sem JWT (SQL Editor, pg_cron). Serve dentro de funções security definer,
-- onde current_user é sempre o dono da função.
create or replace function privado.chamada_do_servidor()
returns boolean
language sql stable
set search_path = ''
as $$
  select case
    when nullif(current_setting('request.jwt.claims', true), '') is null then true
    else coalesce(current_setting('request.jwt.claims', true)::jsonb ->> 'role' = 'service_role', false)
  end;
$$;

-- Texto do contrato preenchido. Determinístico: depende só da versão, do item,
-- das datas, do locatário e dos valores calculados pelo servidor (sem now()),
-- então a prévia e o pedido dão o mesmo hash. Sem CPF: as partes aparecem
-- pelo nome e pelo id AlugApp. Os marcadores são trocados numa passada só,
-- então um nome que contenha "{{...}}" não vira outro dado.
create or replace function privado.montar_texto_contrato(
  p_versao      text,
  p_iditem      integer,
  p_inicio      date,
  p_fim         date,
  p_idlocatario bigint
)
returns text
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_modelo    record;
  v_item      record;
  v_locador   record;
  v_locatario record;
  v_valor     numeric;
  v_valores   jsonb;
  v_resto     text;
  v_saida     text := '';
  v_ini       integer;
  v_fim       integer;
  v_chave     text;
begin
  select m.versao, m.numero, m.texto into v_modelo
  from public.modelo_contrato m
  where m.versao = p_versao;
  if not found then
    raise exception 'Modelo de contrato % não encontrado.', p_versao using errcode = 'P0002';
  end if;

  select i.iditem, i.nome, i.idlocador, i.valor_reposicao,
         coalesce(i.diaria_atraso, i.valor_aluguel_diario) as diaria_atraso,
         i.exige_video, i.aviso_sem_caucao_aceito_em
    into v_item
  from public.item i
  where i.iditem = p_iditem;
  if not found then
    raise exception 'Item não encontrado' using errcode = '22023';
  end if;

  if v_item.valor_reposicao is null then
    raise exception 'Este anúncio ainda não tem valor de reposição. O locador precisa completar o anúncio.'
      using errcode = '22023';
  end if;
  if v_item.valor_reposicao < 1 or v_item.valor_reposicao > 1000000 then
    raise exception 'O valor de reposição deste anúncio precisa ser de R$ 1,00 a R$ 1.000.000,00. O locador precisa corrigir o anúncio.'
      using errcode = '22023';
  end if;
  if v_item.aviso_sem_caucao_aceito_em is null then
    raise exception 'Este anúncio ainda não tem o aviso de que o AlugApp não cobra caução. O locador precisa completar o anúncio.'
      using errcode = '22023';
  end if;

  select u.id, u."fullName" as nome into v_locador
  from public.users u
  where u.auth_id = v_item.idlocador;
  select u.id, u."fullName" as nome into v_locatario
  from public.users u
  where u.id = p_idlocatario;
  if v_locador.id is null or v_locatario.id is null then
    raise exception 'Locador ou locatário não encontrado.' using errcode = '22023';
  end if;

  -- Mesmo cálculo do pedido (fn_solicitacao_validar_insert).
  v_valor := public.calcular_valor_aluguel(p_iditem, p_inicio, p_fim);

  -- Nomes numa linha só: quebras de linha e espaços repetidos viram um espaço.
  v_valores := jsonb_build_object(
    'versao',         v_modelo.versao,
    'item_id',        v_item.iditem::text,
    'item_nome',      coalesce(nullif(btrim(regexp_replace(v_item.nome, '[[:space:][:cntrl:]]+', ' ', 'g')), ''), '(sem título)'),
    'locador_nome',   coalesce(nullif(btrim(regexp_replace(v_locador.nome, '[[:space:][:cntrl:]]+', ' ', 'g')), ''), '(nome não informado)'),
    'locador_id',     v_locador.id::text,
    'locatario_nome', coalesce(nullif(btrim(regexp_replace(v_locatario.nome, '[[:space:][:cntrl:]]+', ' ', 'g')), ''), '(nome não informado)'),
    'locatario_id',   v_locatario.id::text,
    'data_inicio',    to_char(p_inicio, 'DD/MM/YYYY'),
    'data_fim',       to_char(p_fim, 'DD/MM/YYYY'),
    'valor_aluguel',  privado.formatar_brl(v_valor),
    'valor_reposicao', privado.formatar_brl(v_item.valor_reposicao),
    'diaria_atraso',  privado.formatar_brl(v_item.diaria_atraso),
    -- Vídeo só existe a partir do modelo v2 (Entrega 2).
    'registro_item',  case when v_modelo.numero >= 2 and v_item.exige_video then 'fotos e vídeos' else 'fotos' end
  );

  v_resto := v_modelo.texto;
  loop
    v_ini := strpos(v_resto, '{{');
    exit when v_ini = 0;
    v_fim := strpos(substr(v_resto, v_ini + 2), '}}');
    if v_fim = 0 then
      raise exception 'Modelo de contrato %: marcador sem fechamento.', p_versao using errcode = '55000';
    end if;
    v_chave := substr(v_resto, v_ini + 2, v_fim - 1);
    if (v_valores ->> v_chave) is null then
      raise exception 'Modelo de contrato %: marcador {{%}} sem valor.', p_versao, v_chave using errcode = '55000';
    end if;
    v_saida := v_saida || substr(v_resto, 1, v_ini - 1) || (v_valores ->> v_chave);
    v_resto := substr(v_resto, v_ini + v_fim + 3);
  end loop;

  return v_saida || v_resto;
end;
$$;

revoke all on function privado.hash_texto(text) from public, anon, authenticated;
revoke all on function privado.formatar_brl(numeric) from public, anon, authenticated;
revoke all on function privado.formatar_cpf(text) from public, anon, authenticated;
revoke all on function privado.mascarar_cpf(text) from public, anon, authenticated;
revoke all on function privado.cifrar_texto(text) from public, anon, authenticated;
revoke all on function privado.ip_requisicao() from public, anon, authenticated;
revoke all on function privado.chamada_do_servidor() from public, anon, authenticated;
revoke all on function privado.montar_texto_contrato(text, integer, date, date, bigint) from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 3. Modelo v1
-- -----------------------------------------------------------------------------
-- Texto simples, para as duas partes entenderem sem advogado. Só promete o que
-- o app já faz na v1 (fotos na entrega e no recebimento; desistência com
-- estorno total antes da entrega). O replace tira o \r de arquivos salvos com
-- CRLF. Depois de aplicado, o texto da v1 não muda: um texto novo é uma versão
-- nova (v2...), para os contratos já aceitos continuarem iguais ao seu hash.
-- RASCUNHO: revisar com advogado antes de publicar
insert into public.modelo_contrato (versao, numero, texto, vigente)
values ('v1', 1, replace($modelo$CONTRATO DE ALUGUEL DE ITEM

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
O estado do item fica registrado no app com {{registro_item}}: na entrega, pelo LOCADOR, e no recebimento, pelo LOCATÁRIO. Na devolução, o LOCATÁRIO também pode registrar o estado do item.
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

12. VERSÃO
Modelo de contrato {{versao}} do AlugApp.$modelo$, E'\r', ''), true)
on conflict (versao) do nothing;

-- -----------------------------------------------------------------------------
-- 4. Leitura pelo app (RLS)
-- -----------------------------------------------------------------------------
alter table public.modelo_contrato enable row level security;
revoke all on public.modelo_contrato from anon, authenticated;
grant select on public.modelo_contrato to authenticated;

-- service_role (Edge Functions) só lê contrato e modelo: quem grava são as
-- funções e gatilhos security definer do dono.
revoke insert, update, delete, truncate on public.contrato_aluguel, public.modelo_contrato from service_role;

drop policy if exists modelo_contrato_select on public.modelo_contrato;
create policy modelo_contrato_select on public.modelo_contrato
  for select to authenticated using (true);

-- Só as duas partes leem, e sem os IPs dos aceites (dado auxiliar, usado só
-- pelo servidor no dossiê) nem o anexo completo (cifrado e o hash dele).
-- Nenhuma escrita pelo app. Por isso o app pede as colunas pelo nome
-- (select '*' é recusado).
alter table public.contrato_aluguel enable row level security;
revoke all on public.contrato_aluguel from anon, authenticated;
grant select (
  idsolicitacao, versao_modelo, versao_numero, texto, hash_sha256,
  valor_aluguel_centavos, valor_reposicao_centavos, diaria_atraso_centavos, exige_video,
  aceite_locatario_em, aceite_locador_em,
  anexo_identificacao, anexo_hash_sha256, anexo_gerado_em
) on public.contrato_aluguel to authenticated;

drop policy if exists contrato_aluguel_select_participante on public.contrato_aluguel;
create policy contrato_aluguel_select_participante on public.contrato_aluguel
  for select to authenticated
  using (
    exists (
      select 1 from public.solicitacao_aluguel s
      where s.idsolicitacao = contrato_aluguel.idsolicitacao
        and (select public.meu_usuario_id()) in (s.idlocador, s.idlocatario)
    )
  );

-- O que foi aceito não muda, nem pelo servidor. Só entram, cada um uma vez e
-- com todos os seus campos juntos: o aceite do locador (data e IP) e o anexo
-- de identificação (as duas versões, os dois hashes e a data).
create or replace function privado.fn_contrato_aluguel_imutavel()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.idsolicitacao             is distinct from old.idsolicitacao
     or new.versao_modelo            is distinct from old.versao_modelo
     or new.versao_numero            is distinct from old.versao_numero
     or new.texto                    is distinct from old.texto
     or new.hash_sha256              is distinct from old.hash_sha256
     or new.valor_aluguel_centavos   is distinct from old.valor_aluguel_centavos
     or new.valor_reposicao_centavos is distinct from old.valor_reposicao_centavos
     or new.diaria_atraso_centavos   is distinct from old.diaria_atraso_centavos
     or new.exige_video              is distinct from old.exige_video
     or new.aceite_locatario_em      is distinct from old.aceite_locatario_em
     or new.aceite_locatario_ip      is distinct from old.aceite_locatario_ip then
    raise exception 'Não é permitido alterar o contrato aceito.' using errcode = '42501';
  end if;

  -- Aceite do locador: só pode mudar no UPDATE que grava a data pela primeira
  -- vez (o IP entra nesse mesmo UPDATE).
  if old.aceite_locador_em is not null or new.aceite_locador_em is null then
    if new.aceite_locador_em is distinct from old.aceite_locador_em
       or new.aceite_locador_ip is distinct from old.aceite_locador_ip then
      raise exception 'Não é permitido alterar o contrato aceito.' using errcode = '42501';
    end if;
  end if;

  -- Anexo: só pode mudar no UPDATE que o grava pela primeira vez, e inteiro.
  if old.anexo_identificacao is not null or new.anexo_identificacao is null then
    if new.anexo_identificacao          is distinct from old.anexo_identificacao
       or new.anexo_hash_sha256          is distinct from old.anexo_hash_sha256
       or new.anexo_gerado_em            is distinct from old.anexo_gerado_em
       or new.anexo_completo_cifrado     is distinct from old.anexo_completo_cifrado
       or new.anexo_completo_hash_sha256 is distinct from old.anexo_completo_hash_sha256 then
      raise exception 'Não é permitido alterar o contrato aceito.' using errcode = '42501';
    end if;
  elsif new.anexo_hash_sha256 is null or new.anexo_gerado_em is null
        or new.anexo_completo_cifrado is null or new.anexo_completo_hash_sha256 is null then
    raise exception 'O anexo de identificação é gravado inteiro, de uma vez.' using errcode = '23514';
  end if;

  return new;
end;
$$;
revoke all on function privado.fn_contrato_aluguel_imutavel() from public, anon, authenticated;

drop trigger if exists trg_contrato_aluguel_imutavel on public.contrato_aluguel;
create trigger trg_contrato_aluguel_imutavel
  before update on public.contrato_aluguel
  for each row execute function privado.fn_contrato_aluguel_imutavel();

-- Contrato é registro legal (guarda de 5 anos): só o dono do banco apaga,
-- conectado como ele (SQL Editor, pg_cron), como na limpeza manual descrita
-- no rollback ou no job de guarda da Task 5. security invoker: current_user é
-- quem apagou; session_user = 'postgres' barra também uma função security
-- definer do dono chamada pela API (lá a sessão é a do PostgREST). O app e
-- service_role nem têm DELETE (grants abaixo). Vale para TRUNCATE.
create or replace function privado.fn_contrato_aluguel_sem_apagar()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if not (current_user = 'postgres' and session_user = 'postgres') then
    raise exception 'Não é permitido apagar o contrato de um aluguel.' using errcode = '42501';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return null;
end;
$$;
revoke all on function privado.fn_contrato_aluguel_sem_apagar() from public, anon, authenticated;

drop trigger if exists trg_contrato_aluguel_sem_apagar on public.contrato_aluguel;
create trigger trg_contrato_aluguel_sem_apagar
  before delete on public.contrato_aluguel
  for each row execute function privado.fn_contrato_aluguel_sem_apagar();

drop trigger if exists trg_contrato_aluguel_sem_truncate on public.contrato_aluguel;
create trigger trg_contrato_aluguel_sem_truncate
  before truncate on public.contrato_aluguel
  for each statement execute function privado.fn_contrato_aluguel_sem_apagar();

-- Modelo publicado não muda: só "vigente" (trocar o modelo em uso). Texto
-- novo é uma versão nova (v2...), para os contratos aceitos continuarem
-- iguais ao modelo de que saíram.
create or replace function privado.fn_modelo_contrato_imutavel()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.versao       is distinct from old.versao
     or new.numero    is distinct from old.numero
     or new.texto     is distinct from old.texto
     or new.criado_em is distinct from old.criado_em then
    raise exception 'O modelo de contrato publicado não muda. Crie uma versão nova.' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function privado.fn_modelo_contrato_imutavel() from public, anon, authenticated;

drop trigger if exists trg_modelo_contrato_imutavel on public.modelo_contrato;
create trigger trg_modelo_contrato_imutavel
  before update on public.modelo_contrato
  for each row execute function privado.fn_modelo_contrato_imutavel();

-- -----------------------------------------------------------------------------
-- 5. Respostas curtas para gatilhos e RPCs (padrão de
--    locador_tem_conta_recebedor_ativa): só participante, admin ou servidor.
-- -----------------------------------------------------------------------------
create or replace function public.versao_contrato_aluguel(p_idsolicitacao integer)
returns integer
language sql stable security definer
set search_path = ''
as $$
  select c.versao_numero
  from public.contrato_aluguel c
  join public.solicitacao_aluguel s on s.idsolicitacao = c.idsolicitacao
  where c.idsolicitacao = p_idsolicitacao
    and (
      privado.chamada_do_servidor()
      or public.is_admin()
      or public.meu_usuario_id() in (s.idlocador, s.idlocatario)
    );
$$;

create or replace function public.contrato_aceito_locador(p_idsolicitacao integer)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.contrato_aluguel c
    join public.solicitacao_aluguel s on s.idsolicitacao = c.idsolicitacao
    where c.idsolicitacao = p_idsolicitacao
      and c.aceite_locador_em is not null
      and (
        privado.chamada_do_servidor()
        or public.is_admin()
        or public.meu_usuario_id() in (s.idlocador, s.idlocatario)
      )
  );
$$;

revoke all on function public.versao_contrato_aluguel(integer) from public, anon;
grant execute on function public.versao_contrato_aluguel(integer) to authenticated, service_role;
revoke all on function public.contrato_aceito_locador(integer) from public, anon;
grant execute on function public.contrato_aceito_locador(integer) to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 6. Prévia (o app mostra antes do pedido)
-- -----------------------------------------------------------------------------
create or replace function public.previa_contrato(p_iditem integer, p_inicio date, p_fim date)
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_eu     bigint := public.meu_usuario_id();
  v_versao text;
  v_texto  text;
begin
  if v_eu is null then
    raise exception 'Entre na sua conta para ver o contrato.' using errcode = '42501';
  end if;

  if not exists (select 1 from public.item i where i.iditem = p_iditem) then
    raise exception 'Item não encontrado' using errcode = '22023';
  end if;
  if exists (select 1 from public.item i where i.iditem = p_iditem and i.excluido_em is not null) then
    raise exception 'Este anúncio foi removido pelo anunciante' using errcode = '22023';
  end if;
  if public.dono_do_item(p_iditem) = v_eu then
    raise exception 'Você não pode alugar o próprio anúncio.' using errcode = '22023';
  end if;

  select m.versao into v_versao from public.modelo_contrato m where m.vigente;
  if v_versao is null then
    raise exception 'O contrato está indisponível no momento. Tente de novo mais tarde.' using errcode = '55000';
  end if;

  -- Recusa anúncio sem valor de reposição, com valor fora da faixa ou sem o
  -- aviso sem caução (mensagens em montar_texto_contrato).
  v_texto := privado.montar_texto_contrato(v_versao, p_iditem, p_inicio, p_fim, v_eu);

  return jsonb_build_object('texto', v_texto, 'hash', privado.hash_texto(v_texto), 'versao', v_versao);
end;
$$;

revoke all on function public.previa_contrato(integer, date, date) from public, anon;
grant execute on function public.previa_contrato(integer, date, date) to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 7. Regras do app no pedido (security invoker: current_user é quem gravou)
-- -----------------------------------------------------------------------------
-- INSERT: pedido do app (fora do canal de moderação) precisa do hash da
--         prévia; quem não manda é o app antigo.
-- UPDATE: o hash não muda; aceitar o pedido (pendente -> aguardando_pagamento)
--         exige o aceite do contrato pelo locador, quando o pedido tem
--         contrato. Roda depois de trg_solicitacao_protege_colunas, então
--         participante, papel e conta Mercado Pago são conferidos antes.
-- Só chama funções public.* executáveis por authenticated (o app não tem
-- acesso ao schema privado).
create or replace function privado.fn_solicitacao_contrato_regras()
returns trigger
language plpgsql security invoker
set search_path = ''
as $$
begin
  if current_user not in ('anon', 'authenticated') then
    return new;
  end if;

  if tg_op = 'INSERT' then
    if not coalesce(new.eh_moderacao, false) and new.hash_contrato_visto is null then
      raise exception 'Atualize o AlugApp para pedir este aluguel.' using errcode = '22023';
    end if;
    return new;
  end if;

  if new.hash_contrato_visto is distinct from old.hash_contrato_visto then
    raise exception 'Não é permitido alterar o contrato aceito.' using errcode = '42501';
  end if;

  if old.status = 'pendente' and new.status = 'aguardando_pagamento'
     and public.versao_contrato_aluguel(old.idsolicitacao) is not null
     and not public.contrato_aceito_locador(old.idsolicitacao) then
    raise exception 'Leia e aceite o contrato antes de aceitar o pedido.' using errcode = '42501';
  end if;

  return new;
end;
$$;
revoke all on function privado.fn_solicitacao_contrato_regras() from public, anon, authenticated;

drop trigger if exists trg_solicitacao_regras_contrato on public.solicitacao_aluguel;
create trigger trg_solicitacao_regras_contrato
  before insert or update on public.solicitacao_aluguel
  for each row execute function privado.fn_solicitacao_contrato_regras();

-- -----------------------------------------------------------------------------
-- 8. Contrato criado no pedido (ponto único de assinatura do locatário)
-- -----------------------------------------------------------------------------
-- AFTER INSERT, depois de todos os BEFORE: a linha já foi validada e tem o
-- valor recalculado pelo servidor. Regenera o texto com o modelo vigente e os
-- dados do pedido, compara com o hash que o locatário viu e grava o contrato
-- com o aceite dele. Qualquer erro aqui desfaz o pedido inteiro.
create or replace function privado.fn_solicitacao_cria_contrato()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  v_modelo record;
  v_item   record;
  v_texto  text;
begin
  -- Canal de moderação e pedidos do servidor sem prévia: sem contrato.
  -- (O pedido do app sem hash já foi recusado por trg_solicitacao_regras_contrato.)
  if new.eh_moderacao or new.iditem is null or new.hash_contrato_visto is null then
    return null;
  end if;

  select m.versao, m.numero into v_modelo
  from public.modelo_contrato m
  where m.vigente;
  if not found then
    raise exception 'O contrato está indisponível no momento. Tente de novo mais tarde.' using errcode = '55000';
  end if;

  -- Trava o anúncio até o fim do pedido: o texto e os valores congelados saem
  -- da mesma versão dele. Mesmo modo de trava do UPDATE que
  -- trg_atualiza_disponivel faz logo depois, então não cria espera circular.
  select i.valor_reposicao,
         coalesce(i.diaria_atraso, i.valor_aluguel_diario) as diaria_atraso,
         coalesce(i.exige_video, false) as exige_video
    into v_item
  from public.item i
  where i.iditem = new.iditem
  for no key update;

  -- O anúncio mudou de preço entre a validação do pedido e este ponto.
  if public.calcular_valor_aluguel(new.iditem, new.data_inicio_prevista, new.data_fim_prevista)
     is distinct from new.valor_total_previsto then
    raise exception 'O contrato foi atualizado. Revise e aceite de novo.' using errcode = '22023';
  end if;

  v_texto := privado.montar_texto_contrato(
    v_modelo.versao, new.iditem, new.data_inicio_prevista, new.data_fim_prevista, new.idlocatario);

  if privado.hash_texto(v_texto) is distinct from new.hash_contrato_visto then
    raise exception 'O contrato foi atualizado. Revise e aceite de novo.' using errcode = '22023';
  end if;

  insert into public.contrato_aluguel (
    idsolicitacao, versao_modelo, versao_numero, texto, hash_sha256,
    valor_aluguel_centavos, valor_reposicao_centavos, diaria_atraso_centavos, exige_video,
    aceite_locatario_em, aceite_locatario_ip
  ) values (
    new.idsolicitacao, v_modelo.versao, v_modelo.numero, v_texto, new.hash_contrato_visto,
    round(new.valor_total_previsto * 100)::bigint,
    round(v_item.valor_reposicao * 100)::bigint,
    round(v_item.diaria_atraso * 100)::bigint,
    v_item.exige_video,
    now(), privado.ip_requisicao()
  );

  return null;
end;
$$;
revoke all on function privado.fn_solicitacao_cria_contrato() from public, anon, authenticated;

drop trigger if exists trg_00_solicitacao_cria_contrato on public.solicitacao_aluguel;
create trigger trg_00_solicitacao_cria_contrato
  after insert on public.solicitacao_aluguel
  for each row execute function privado.fn_solicitacao_cria_contrato();

-- -----------------------------------------------------------------------------
-- 9. Aceite do locador (ponto único de assinatura do locador)
-- -----------------------------------------------------------------------------
create or replace function public.aceitar_contrato(p_idsolicitacao integer, p_hash text)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_eu       bigint := public.meu_usuario_id();
  v_sol      record;
  v_contrato record;
begin
  if v_eu is null then
    raise exception 'Entre na sua conta para aceitar o contrato.' using errcode = '42501';
  end if;
  if not public.usuario_ativo() then
    raise exception 'Sua conta está bloqueada. Fale com o suporte do AlugApp.' using errcode = '42501';
  end if;

  select s.idsolicitacao, s.idlocador, s.status into v_sol
  from public.solicitacao_aluguel s
  where s.idsolicitacao = p_idsolicitacao
    and not s.eh_moderacao
  for update;

  if not found or v_sol.idlocador is distinct from v_eu then
    raise exception 'Apenas o locador do pedido pode aceitar este contrato.' using errcode = '42501';
  end if;

  select c.hash_sha256, c.aceite_locador_em into v_contrato
  from public.contrato_aluguel c
  where c.idsolicitacao = p_idsolicitacao
  for update;

  if not found then
    raise exception 'Este pedido não tem contrato para aceitar.' using errcode = '22023';
  end if;

  if p_hash is distinct from v_contrato.hash_sha256 then
    raise exception 'O contrato mudou. Abra de novo e aceite.' using errcode = '22023';
  end if;

  -- Já aceito: repetir não muda a data nem o IP.
  if v_contrato.aceite_locador_em is not null then
    return;
  end if;

  if v_sol.status <> 'pendente' then
    raise exception 'O contrato só pode ser aceito enquanto o pedido está pendente.' using errcode = '22023';
  end if;

  update public.contrato_aluguel
     set aceite_locador_em = now(),
         aceite_locador_ip = privado.ip_requisicao()
   where idsolicitacao = p_idsolicitacao;
end;
$$;

revoke all on function public.aceitar_contrato(integer, text) from public, anon;
grant execute on function public.aceitar_contrato(integer, text) to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 10. Anexo de identificação, gerado quando o pagamento é aprovado
-- -----------------------------------------------------------------------------
-- Só depois do pagamento, em duas versões gravadas juntas:
--   * anexo_identificacao (visível às duas partes): nome completo e CPF
--     mascarado, ***.456.789-**;
--   * anexo_completo_cifrado (só o AlugApp): nome completo e CPF inteiro,
--     cifrado como users.cpf. Fica no contrato, não em users, então continua
--     guardado depois que a conta é anonimizada (Task 5 limpa users.cpf).
-- Uma falha aqui nunca impede a confirmação do pagamento: o anexo fica para a
-- próxima mudança de status do aluguel pago ou para
-- privado.gerar_anexos_pendentes(), rodada à mão no SQL Editor.

-- Status de aluguel pago (o anexo só existe a partir daqui).
create or replace function privado.status_pago(p_status text)
returns boolean
language sql immutable
set search_path = ''
as $$
  select coalesce(p_status in ('aprovado', 'aguardando_entrega', 'em_andamento', 'aguardando_devolucao', 'concluido'), false);
$$;

-- Gera e grava o anexo de um contrato que ainda não tem. Devolve true se
-- gravou, false se não há contrato ou ele já tem anexo. Erros sobem para quem
-- chamou. Sem security definer: só é chamada pelo gatilho abaixo (definer, do
-- dono) e por gerar_anexos_pendentes (postgres).
create or replace function privado.gerar_anexo_contrato(p_idsolicitacao integer)
returns boolean
language plpgsql
set search_path = ''
as $$
declare
  v_sol       record;
  v_hash      text;
  v_locador   record;
  v_locatario record;
  v_visivel   text;
  v_completo  text;
  v_cifrado   text;
begin
  select c.hash_sha256 into v_hash
  from public.contrato_aluguel c
  where c.idsolicitacao = p_idsolicitacao
    and c.anexo_identificacao is null
  for update;
  if not found then
    return false;
  end if;

  select s.idlocador, s.idlocatario into v_sol
  from public.solicitacao_aluguel s
  where s.idsolicitacao = p_idsolicitacao;

  select u.id,
         coalesce(nullif(btrim(regexp_replace(u."fullName", '[[:space:][:cntrl:]]+', ' ', 'g')), ''), '(nome não informado)') as nome,
         case when u.cpf like 'enc:v1:%' then privado.decifrar_cpf(u.cpf) end as cpf
    into v_locador
  from public.users u where u.id = v_sol.idlocador;

  select u.id,
         coalesce(nullif(btrim(regexp_replace(u."fullName", '[[:space:][:cntrl:]]+', ' ', 'g')), ''), '(nome não informado)') as nome,
         case when u.cpf like 'enc:v1:%' then privado.decifrar_cpf(u.cpf) end as cpf
    into v_locatario
  from public.users u where u.id = v_sol.idlocatario;

  v_visivel :=
    'Anexo de identificação do contrato ' || v_hash || E'\n\n'
    || 'LOCADOR: ' || coalesce(v_locador.nome, '(conta removida)')
    || ', id AlugApp ' || coalesce(v_locador.id::text, v_sol.idlocador::text)
    || ', CPF ' || coalesce(privado.mascarar_cpf(v_locador.cpf), 'não informado')
    || E'\n'
    || 'LOCATÁRIO: ' || coalesce(v_locatario.nome, '(conta removida)')
    || ', id AlugApp ' || coalesce(v_locatario.id::text, v_sol.idlocatario::text)
    || ', CPF ' || coalesce(privado.mascarar_cpf(v_locatario.cpf), 'não informado')
    || E'\n\n'
    || 'Gerado pelo AlugApp depois da confirmação do pagamento. No app, só as duas partes veem este anexo. '
    || 'A identificação completa fica guardada pelo AlugApp e só é fornecida quando a lei exigir.';

  v_completo :=
    'Anexo de identificação completo do contrato ' || v_hash || E'\n\n'
    || 'LOCADOR: ' || coalesce(v_locador.nome, '(conta removida)')
    || ', id AlugApp ' || coalesce(v_locador.id::text, v_sol.idlocador::text)
    || ', CPF ' || coalesce(privado.formatar_cpf(v_locador.cpf), 'não informado')
    || E'\n'
    || 'LOCATÁRIO: ' || coalesce(v_locatario.nome, '(conta removida)')
    || ', id AlugApp ' || coalesce(v_locatario.id::text, v_sol.idlocatario::text)
    || ', CPF ' || coalesce(privado.formatar_cpf(v_locatario.cpf), 'não informado')
    || E'\n\n'
    || 'Gerado pelo AlugApp depois da confirmação do pagamento. Guardado cifrado pelo AlugApp; '
    || 'só é fornecido quando a lei exigir.';

  v_cifrado := privado.cifrar_texto(v_completo);
  if v_cifrado is null then
    raise exception 'Chave de cifra indisponível (cpf_chave no Vault).';
  end if;

  update public.contrato_aluguel
     set anexo_identificacao        = v_visivel,
         anexo_hash_sha256          = privado.hash_texto(v_visivel),
         anexo_completo_cifrado     = v_cifrado,
         anexo_completo_hash_sha256 = privado.hash_texto(v_completo),
         anexo_gerado_em            = now()
   where idsolicitacao = p_idsolicitacao
     and anexo_identificacao is null;

  return found;
end;
$$;

create or replace function privado.fn_contrato_gera_anexo()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if new.eh_moderacao
     or new.status is not distinct from old.status
     or not privado.status_pago(new.status) then
    return null;
  end if;

  begin
    perform privado.gerar_anexo_contrato(new.idsolicitacao);
  exception when others then
    raise warning 'Anexo de identificação do aluguel % não gerado: %', new.idsolicitacao, sqlerrm;
  end;

  return null;
end;
$$;

-- Gera os anexos que faltaram: contrato de aluguel pago ainda sem anexo
-- (a geração falhou na última mudança de status). Só o postgres, no SQL
-- Editor: select privado.gerar_anexos_pendentes();  -- devolve quantos gerou
-- Um contrato que falhar de novo só gera um aviso e não impede os outros.
create or replace function privado.gerar_anexos_pendentes()
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_id    integer;
  v_total integer := 0;
begin
  for v_id in
    select c.idsolicitacao
    from public.contrato_aluguel c
    join public.solicitacao_aluguel s on s.idsolicitacao = c.idsolicitacao
    where c.anexo_identificacao is null
      and not s.eh_moderacao
      and privado.status_pago(s.status)
    order by c.idsolicitacao
  loop
    begin
      if privado.gerar_anexo_contrato(v_id) then
        v_total := v_total + 1;
      end if;
    exception when others then
      raise warning 'Anexo de identificação do aluguel % não gerado: %', v_id, sqlerrm;
    end;
  end loop;
  return v_total;
end;
$$;

revoke all on function privado.status_pago(text) from public, anon, authenticated, service_role;
revoke all on function privado.gerar_anexo_contrato(integer) from public, anon, authenticated, service_role;
revoke all on function privado.fn_contrato_gera_anexo() from public, anon, authenticated, service_role;
revoke all on function privado.gerar_anexos_pendentes() from public, anon, authenticated, service_role;

drop trigger if exists trg_solicitacao_contrato_anexo on public.solicitacao_aluguel;
create trigger trg_solicitacao_contrato_anexo
  after update of status on public.solicitacao_aluguel
  for each row execute function privado.fn_contrato_gera_anexo();

notify pgrst, 'reload schema';

commit;
