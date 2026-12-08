# Entrega 2 — Provas (foto e vídeo com horário e integridade) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Em aluguéis com contrato `v2+`, entrega, recebimento e devolução exigem provas capturadas ao vivo no app (foto; + vídeo com código falado quando `exige_video`), guardadas num bucket privado com SHA-256 e horário do servidor, carimbo de tempo RFC 3161 e prazo de guarda.

**Architecture:** Tabela `evidencia` + bucket privado `evidencias`, escritos só pela service role. Três Edge Functions para as partes (iniciar, registrar, ler) e uma de manutenção (interna). Regras puras das funções num módulo sem imports, testado pelo Jest. A máquina de estados decide pela versão do contrato.

**Tech Stack:** Supabase (Postgres, Storage, Edge Functions Deno), `getUserMedia`/`MediaRecorder`/canvas, React + TypeScript, Jest. Capacitor 8 (Android).

**Spec:** `docs/superpowers/specs/2026-12-07-protecao-alugueis-design.md` (seções 5.0, 5.2, 5.5, 7)

**Depende de:** Entrega 1 aplicada (`contrato_aluguel`, `modelo_contrato`, `versao_contrato_aluguel`, `privado.montar_texto_contrato`, `termos_versao_vigente`).

## Global Constraints

- Migrations `20261219_` e `20261220_`, idempotentes, com rollback; testes SQL em `supabase/testes/teste_provas.sql` no formato de `teste_rls.sql`.
- Modelo de contrato desta entrega: `versao = 'v2'`, `numero = 2`, vira o vigente (v1 deixa de ser vigente, continua existindo).
- Termos: `'2026-12-v2'` em `termos_versao_vigente()` e `VERSAO_TERMOS`.
- Marca de rascunho jurídico como na Entrega 1: comentário HTML no topo dos Termos e da Política; comentário SQL `-- RASCUNHO: revisar com advogado antes de publicar` acima do insert do modelo v2 (nunca dentro do texto).
- Limites: vídeo até **60 s** (o app para sozinho) e até **10 MB** (`10 * 1024 * 1024`, checado no servidor); foto JPEG até **5 MB**; janela **15 min** entre `desafio_emitido_em` e o registro, para foto e vídeo; código de desafio de **4 dígitos**, só para vídeo.
- MIME aceitos: foto `image/jpeg`; vídeo `video/webm` ou `video/mp4`. O upload usa o tipo base, sem `;codecs=`.
- Bucket `evidencias` privado; caminho `<idsolicitacao>/<uuid>.<jpg|webm|mp4>`; **nenhuma** política de storage para clientes.
- URL assinada de leitura: **300 s**.
- TSA: `Deno.env.get('TSA_URL') ?? 'https://freetsa.org/tsr'`, `Content-Type: application/timestamp-query`, timeout 5 s. Falha da TSA nunca invalida a prova.
- Guarda dos arquivos (sem reclamação; a Entrega 3 acrescenta os casos com reclamação): apagar 90 dias após `encerrado_em`. As linhas de `evidencia` ficam.
- Texto "o que as provas provam" (copiar igual em Termos, tela de provas e, na Entrega 3, dossiê): **"Esta prova mostra que o arquivo, com a impressão digital indicada, foi enviado pela conta indicada entre a emissão do código e o registro no servidor, e que não foi alterado desde então. Com carimbo de tempo, uma entidade independente confirma que a impressão digital existia naquele horário. A prova não garante que o arquivo foi capturado pela câmera do app, quem segurava o celular, nem que o item mudou de mãos."**
- Edge Functions autenticam como `mp-criar-pagamento` (Bearer → `auth.getUser` → perfil por `auth_id` com service client; banido → 403). Função interna usa `isAuthorizedInternal` de `_shared/mp.ts`.
- Jest `[AUT-170]` a `[AUT-189]`, RF050 (provas). Commits na branch `feat/protecao-alugueis`, sem push, com o trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Execução

- Só existe o banco de produção (sem ambiente de teste), e o MCP do Supabase é somente leitura. Quem implementa **não** aplica migrations nem roda SQL: escreve a migration, o rollback e o script de teste, e deixa o passo "rodar o script" para a pausa.
- **Pausa ao fim da entrega:** Lucas aplica `20261219` e `20261220` no SQL Editor, publica as Edge Functions, roda `supabase/testes/teste_provas.sql` e devolve o resultado. Falhas são corrigidas antes da Entrega 3.
- Os scripts de teste rodam em produção: só criam e alteram linhas próprias, dentro de sub-blocos desfeitos com `errcode = 'P0001'`; nunca alteram linhas que já existem.
- Edge Functions: `deno check --no-lock supabase/functions/<nome>/index.ts` antes de cada commit que mexe nelas (se `deno` não estiver no PATH, usar `"$LOCALAPPDATA/Microsoft/WinGet/Packages/DenoLand.Deno_Microsoft.Winget.Source_8wekyb3d8bbwe/deno.exe"`). Em 08/12/2026 as 10 funções existentes passam.
- Agendamentos que chamam Edge Function seguem `20261214_agendamentos_mp.sql`: URL do projeto e `x-internal-secret` lido do Vault (`mp_worker_internal_secret`), nunca escrito no comando; ficam comentados no fim da migration e são rodados depois do deploy; conferir em `cron.job` e `net._http_response`.

## Review Focus

- **Câmera ou microfone negados, ou aparelho sem câmera**: mensagem `'Permita o acesso à câmera e ao microfone para continuar.'` e nenhuma mudança de status (teste em Task 4).
- **Envio que cai no meio (internet ruim)**: o usuário pode tentar de novo com a mesma prova dentro dos 15 min; depois disso, `'O tempo para enviar esta prova acabou. Grave de novo.'` e uma prova nova é iniciada (teste em Task 4).
- **Navegador sem `video/webm`** (Safari): grava em `video/mp4`; sem nenhum dos dois, `'Este navegador não grava vídeo. Use o app AlugApp ou o Google Chrome.'` (teste em Task 4).
- **Pedido `v1` em andamento quando a v2 entra**: continua exigindo só as fotos de hoje (script SQL da Task 2).
- **Arquivo maior que o limite ou de outro tipo enviado direto para a URL assinada**: recusado no registro, arquivo apagado, status não muda (teste em Task 1 e script SQL).

---

### Task 1: Regras puras das provas e carimbo RFC 3161

**Files:**
- Create: `supabase/functions/_shared/evidencia_regras.ts` (sem nenhum `import`)
- Test: `src/lib/__tests__/evidenciaRegras.test.ts` (importa `../../../supabase/functions/_shared/evidencia_regras`)

**Interfaces:**
- Produces:
  - `export const LIMITES_PROVA = { videoMaxBytes: 10485760, fotoMaxBytes: 5242880, janelaMs: 900000 } as const`
  - `export type TipoProva = 'foto' | 'video'`
  - `export function validarArquivoProva(tipo: TipoProva, mime: string, tamanho: number): string | null`
  - `export function dentroDaJanela(desafioEmitidoEm: string, agora: Date): boolean`
  - `export function montarPedidoTsa(sha256: Uint8Array): Uint8Array`
  - `export function respostaTsaConcedida(resposta: Uint8Array): boolean`
  - `export function paraHex(bytes: Uint8Array): string`
  - `export function gerarCodigoDesafio(aleatorio: () => number): string`

- [ ] **Step 1: Write the failing tests**

- `[AUT-170] valida tipo e tamanho da prova` — `validarArquivoProva('video','video/webm',10485760)` → `null`; `(…,'video/webm',10485761)` → `'O vídeo passou de 10 MB.'`; `('foto','image/png',100)` → `'Formato de foto não aceito.'`; `('video','video/quicktime',100)` → `'Formato de vídeo não aceito.'`; `('foto','image/jpeg',5242881)` → `'A foto passou de 5 MB.'`; `mime` com parâmetros (`'video/webm;codecs=vp8'`) é aceito pelo tipo base.
- `[AUT-171] janela de 15 minutos` — emitido `2026-12-08T10:00:00Z`: agora `10:15:00Z` → `true`; `10:15:01Z` → `false`; agora antes da emissão → `false`.
- `[AUT-172] pedido RFC 3161 em DER para SHA-256` — com `hash = new Uint8Array(32).fill(0xab)`: resultado tem 59 bytes; `paraHex` dos 24 primeiros = `'30390201013031300d060960864801650304020105000420'`; bytes de índice 24 a 55 = hash; últimos 3 = `0101ff`.
- `[AUT-173] reconhece resposta concedida` — bytes que começam `30 82 01 00 30 03 02 01 00` → `true`; `... 02 01 01` (granted with mods) → `true`; `... 02 01 02` → `false`; vazio → `false`.
- `[AUT-174] código de desafio tem 4 dígitos` — `gerarCodigoDesafio(() => 0)` → `'0000'`; `(() => 0.99999)` → `'9999'`.

- [ ] **Step 2: Run to verify they fail**

Run: `CI=true npx react-scripts test --watchAll=false evidenciaRegras`
Expected: FAIL (módulo inexistente)

- [ ] **Step 3: Implement `evidencia_regras.ts`**

`montarPedidoTsa` = prefixo fixo de 24 bytes `30 39 02 01 01 30 31 30 0d 06 09 60 86 48 01 65 03 04 02 01 05 00 04 20` + 32 bytes do hash + `01 01 ff` (TimeStampReq v1, SHA-256, `certReq = true`). `respostaTsaConcedida` procura `30 03 02 01 0x` (x ∈ {0,1}) nos primeiros 16 bytes.

- [ ] **Step 4: Run tests and type check**

Run: `CI=true npx react-scripts test --watchAll=false evidenciaRegras && npx tsc --noEmit`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add supabase/functions/_shared/evidencia_regras.ts src/lib/__tests__/evidenciaRegras.test.ts
git commit -m "feat: regras puras das provas e pedido de carimbo de tempo

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: Banco das provas e máquina de estados por versão do contrato

**Files:**
- Create: `supabase/migrations/20261219_evidencias.sql`, `supabase/rollback/20261219_evidencias_rollback.sql`
- Create: `supabase/migrations/20261220_evidencias_maquina_estados.sql`, `supabase/rollback/20261220_evidencias_maquina_estados_rollback.sql`
- Create: `supabase/testes/teste_provas.sql`

**Interfaces:**
- Consumes: `contrato_aluguel.exige_video`, `versao_contrato_aluguel()` (Entrega 1).
- Produces (SQL):
  - Bucket `evidencias` (`public = false`, `file_size_limit = 10485760`, `allowed_mime_types = {image/jpeg,video/webm,video/mp4}`).
  - `public.evidencia (id uuid pk default gen_random_uuid(), idsolicitacao integer not null references solicitacao_aluguel on delete restrict, idreclamacao bigint, momento text not null check (momento in ('entrega','recebimento','devolucao','reclamacao','devolucao_reclamacao','livre')), tipo text not null check (tipo in ('foto','video')), autor bigint not null references users(id), caminho text not null unique, mime text, tamanho_bytes bigint, sha256 text, codigo_desafio text, desafio_emitido_em timestamptz not null default now(), registrado_em timestamptz, tsa_token_base64 text, tsa_url text, tsa_em timestamptz, arquivo_apagado_em timestamptz)`; RLS: `select` para participantes do aluguel quando `registrado_em is not null`; sem escrita para clientes.
  - `solicitacao_aluguel.encerrado_em timestamptz` (gatilho grava `now()` ao entrar em `concluido`, `cancelado` ou `rejeitado`).
  - `public.evidencia_iniciar_server(p_idusuario bigint, p_idsolicitacao integer, p_momento text, p_tipo text, p_extensao text default null) returns jsonb` → `{ "id", "caminho", "codigo" }` (service_role; `p_extensao` ∈ `jpg`, `webm`, `mp4`; padrão `jpg` para foto e `webm` para vídeo).
  - `public.evidencia_registrar_server(p_id uuid, p_sha256 text, p_tamanho bigint, p_mime text) returns jsonb` (service_role).
  - `public.evidencia_tsa_server(p_id uuid, p_token_base64 text, p_tsa_url text) returns void` (service_role).
  - `public.evidencia_caminho_para_leitura(p_id uuid, p_idusuario bigint) returns text` (null se não pode; service_role).
  - `public.evidencias_completas(p_idsolicitacao integer, p_momento text) returns boolean` (security definer; authenticated + service_role).
  - `public.evidencias_para_apagar(p_limite integer) returns table (id uuid, caminho text)` (service_role; a Entrega 3 redefine).
  - Modelo `v2` vigente; `privado.montar_texto_contrato` redefinida: para `numero >= 2`, `{{registro_item}}` = `'fotos e vídeos'` se `exige_video`, senão `'fotos'`; o texto v2 ganha a cláusula do texto "o que as provas provam".
  - `termos_versao_vigente()` → `'2026-12-v2'`.
  - `fn_solicitacao_protege_colunas` redefinida (base: `20261206_split_pagamentos_mp_v1.sql:505-687`).

- [ ] **Step 1: Write `teste_provas.sql` (falha antes das migrations)**

Linhas esperadas:
1. `evidencia_iniciar_server` pelo locador, momento `entrega`, aluguel `aprovado` v2 → linha criada, `codigo` nulo para foto e 4 dígitos para vídeo; pelo locatário no mesmo momento → `'Esta prova é do locador.'`; momento `recebimento` com status `aprovado` → `'Esta prova não cabe nesta etapa do aluguel.'`; terceiro → `'Apenas participantes do aluguel podem enviar provas.'`.
2. `evidencia_registrar_server` com `desafio_emitido_em` 16 min atrás → `'O tempo para enviar esta prova acabou. Grave de novo.'`.
3. `evidencias_completas(id,'entrega')`: só foto registrada e `exige_video = false` → `true`; `exige_video = true` sem vídeo → `false`; com vídeo registrado → `true`; prova só iniciada (sem `registrado_em`) não conta.
4. Locador (cliente) muda `aprovado → aguardando_entrega` sem provas num aluguel v2 → `'Registre as provas da entrega antes de continuar.'`; com provas → passa sem `foto_antes_url`.
5. Aluguel v1 (contrato `versao_numero = 1`) e aluguel sem contrato → regra antiga (`foto_antes_url` obrigatória).
6. Cliente não lê linhas de `evidencia` de aluguel alheio; não consegue `insert`/`update`/`delete` em `evidencia`; `storage.objects` do bucket `evidencias` → 0 linhas visíveis.
7. Entrar em `concluido` grava `encerrado_em`.
8. `evidencias_para_apagar(10)` devolve prova de aluguel encerrado há 91 dias e não devolve a de 89 dias.

- [ ] **Step 2: Write `20261219_evidencias.sql` + rollback**

Bucket (`insert into storage.buckets ... on conflict (id) do update`), tabela, RLS, coluna `encerrado_em` + gatilho, funções `_server` e auxiliares de Interfaces. Regras de `evidencia_iniciar_server`: participante; status por momento — `entrega`: `aprovado` + locador; `recebimento`: `aguardando_entrega` + locatário; `devolucao`: `em_andamento` + locatário; `livre`: `aprovado`, `aguardando_entrega`, `em_andamento`, `aguardando_devolucao` + qualquer parte; `reclamacao`/`devolucao_reclamacao`: `'Esta prova não cabe nesta etapa do aluguel.'` (a Entrega 3 libera); contrato `v2+` obrigatório (`'Este aluguel usa o registro por fotos antigo.'`). Caminho: `idsolicitacao || '/' || id || '.' || extensão` (extensão de `p_extensao`, que o cliente escolhe pelo MIME que o navegador vai gravar). Modelo v2 e Termos v2 também aqui.

- [ ] **Step 3: Write `20261220_evidencias_maquina_estados.sql` + rollback**

Copiar a versão vigente de `fn_solicitacao_protege_colunas` (mantendo `security invoker`, `#187` e a checagem da conta MP) e trocar, nos três ramos `aprovado→aguardando_entrega`, `aguardando_entrega→em_andamento`, `em_andamento→aguardando_devolucao`: `if coalesce(public.versao_contrato_aluguel(old.idsolicitacao), 0) >= 2 then` exigir `public.evidencias_completas(old.idsolicitacao, '<momento>')` com as mensagens `'Registre as provas da entrega antes de continuar.'`, `'Registre as provas do recebimento antes de continuar.'`, `'Registre as provas da devolução antes de continuar.'`; `else` a checagem de foto atual. Rollback: a função exatamente como em `20261206_split_pagamentos_mp_v1.sql`.

- [ ] **Step 4: Conferir mensagens entre script e migrations e commitar**

```bash
git add supabase/migrations/20261219_evidencias.sql supabase/rollback/20261219_evidencias_rollback.sql supabase/migrations/20261220_evidencias_maquina_estados.sql supabase/rollback/20261220_evidencias_maquina_estados_rollback.sql supabase/testes/teste_provas.sql
git commit -m "feat: tabela e bucket privado de provas, máquina de estados por versão do contrato

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3: Edge Functions das provas

**Files:**
- Create: `supabase/functions/evidencia-iniciar/index.ts`, `supabase/functions/evidencia-registrar/index.ts`, `supabase/functions/evidencia-url/index.ts`, `supabase/functions/evidencias-manutencao/index.ts`, `supabase/functions/_shared/auth.ts`
- Modify: `supabase/functions/README.md`

**Interfaces:**
- Consumes: Task 1 (`validarArquivoProva`, `dentroDaJanela`, `montarPedidoTsa`, `respostaTsaConcedida`, `paraHex`, `gerarCodigoDesafio` — o código é gerado no SQL; a função TS serve à manutenção/testes), Task 2 (RPCs `_server`).
- Produces (HTTP, todas `POST` com `Authorization: Bearer <jwt>` salvo a interna):
  - `evidencia-iniciar` body `{ idsolicitacao: number, momento: string, tipo: 'foto'|'video', extensao?: 'jpg'|'webm'|'mp4' }` → `200 { id, codigo, path, token }` (de `createSignedUploadUrl(caminho)`); erros do SQL → `409 { error }`.
  - `evidencia-registrar` body `{ id }` → `200 { sha256, registrado_em, carimbo: boolean }`; arquivo ausente → `404`; inválido → apaga o objeto, `422 { error }`.
  - `evidencia-url` body `{ id }` → `200 { url }` (assinada, 300 s) ou `403`.
  - `evidencias-manutencao` (header `x-internal-secret`) body `{ acao: 'tsa' | 'apagar' | 'limpar_pendentes' }` → `200 { processados: number }`.
  - `_shared/auth.ts`: `export async function usuarioDaRequisicao(req: Request, service: SupabaseClient): Promise<{ ok: true; id: number; authId: string; userClient: SupabaseClient } | { ok: false; resposta: Response }>` (extraído do padrão de `mp-criar-pagamento:23-81`, incluindo o 403 de banido).

- [ ] **Step 1: Implement `_shared/auth.ts` e as três funções das partes**

`evidencia-registrar`: lê a linha (autor = usuário, `registrado_em` nulo), `download` do objeto, `validarArquivoProva(tipo, blob.type, blob.size)`; SHA-256 com `crypto.subtle.digest`; chama `evidencia_registrar_server`; depois tenta a TSA (`montarPedidoTsa`, `fetchWithTimeout` 5 s, `respostaTsaConcedida`) e, se ok, `evidencia_tsa_server` com o corpo em base64. Erro da TSA não muda a resposta (`carimbo: false`).

- [ ] **Step 2: Implement `evidencias-manutencao`**

`tsa`: até 50 provas registradas sem `tsa_em`; `apagar`: `evidencias_para_apagar(100)` → `storage.remove` em lote → `update evidencia set arquivo_apagado_em = now()`; `limpar_pendentes`: provas sem `registrado_em` com `desafio_emitido_em < now() - interval '1 day'` → remove objeto (se existir) e a linha.

- [ ] **Step 3: README das funções**

Tabela com as quatro funções, quem chama, segredos (`TSA_URL` opcional; `MP_WORKER_INTERNAL_SECRET` reaproveitado na manutenção) e os três `cron.schedule` (comentados) chamando `evidencias-manutencao`: `tsa` a cada hora, `apagar` 1x/dia às 03:00, `limpar_pendentes` 1x/dia às 03:30 — no formato do exemplo de `20261125_mercadopago_pagamentos.sql:671-686`.

- [ ] **Step 4: Type check do front (as funções Deno não entram no tsc do CRA)**

Run: `npx tsc --noEmit && CI=true npx react-scripts test --watchAll=false evidenciaRegras`
Expected: PASS. Revisar manualmente que nenhuma função importa algo além de `esm.sh/@supabase/supabase-js@2.57.4` e `../_shared/*`.

- [ ] **Step 5: Commit**

```bash
git add supabase/functions/evidencia-iniciar supabase/functions/evidencia-registrar supabase/functions/evidencia-url supabase/functions/evidencias-manutencao supabase/functions/_shared/auth.ts supabase/functions/README.md
git commit -m "feat: Edge Functions para iniciar, registrar, ler e manter provas

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 4: Captura no app (câmera ao vivo, código falado, envio e registro)

**Files:**
- Create: `src/lib/gravacao.ts`, `src/lib/evidencias.ts`, `src/components/CameraCaptura.tsx`, `src/components/RegistroProvas.tsx`
- Test: `src/lib/__tests__/gravacao.test.ts`, `src/lib/__tests__/evidencias.test.ts`, `src/components/__tests__/CameraCaptura.test.tsx`, `src/components/__tests__/RegistroProvas.test.tsx`

**Interfaces:**
- Consumes: Edge Functions da Task 3 via `supabase.functions.invoke`; `buscarContrato` (Entrega 1) para `exige_video`.
- Produces (TS):
  - `gravacao.ts`: `LIMITE_VIDEO_SEGUNDOS = 60`; `BITRATE_VIDEO = 1_000_000`; `RESTRICOES_CAMERA: MediaStreamConstraints` (`facingMode: 'environment'`, `width: { ideal: 1280 }`, `height: { ideal: 720 }`, `audio` só para vídeo); `escolherMimeVideo(suporta: (m: string) => boolean): string | null` na ordem `'video/webm;codecs=vp8,opus'`, `'video/webm'`, `'video/mp4'`; `tipoBase(mime: string): string`; `extensaoDoMime(mime: string): 'jpg' | 'webm' | 'mp4'`.
  - `evidencias.ts`: `type MomentoProva = 'entrega' | 'recebimento' | 'devolucao' | 'reclamacao' | 'devolucao_reclamacao' | 'livre'`; `interface ProvaRegistrada { id: string; momento: MomentoProva; tipo: 'foto' | 'video'; autor: number; sha256: string; registrado_em: string; tsa_em: string | null; arquivo_apagado_em: string | null }`; `enviarProva(p: { idsolicitacao: number; momento: MomentoProva; tipo: 'foto' | 'video'; arquivo: Blob; mime: string; idExistente?: string }): Promise<{ ok: true; prova: { id: string; sha256: string; carimbo: boolean } } | { ok: false; erro: string; podeRepetir: boolean; id?: string }>`; `listarProvas(idsolicitacao: number): Promise<ProvaRegistrada[]>`; `urlProva(id: string): Promise<string | null>`; `provasPendentes(lista: ProvaRegistrada[], momento: MomentoProva, autor: number, exigeVideo: boolean): Array<'foto' | 'video'>`.
  - `<CameraCaptura tipo codigo? onCapturado={(arquivo: Blob, mime: string) => void} onCancelar />`
  - `<RegistroProvas idsolicitacao momento autor exigeVideo onConcluido={() => void} onFechar />`

- [ ] **Step 1: Write the failing tests**

- `gravacao.test.ts` — `[AUT-175] escolhe webm, depois mp4, senão nenhum` (função `suporta` falsa para webm → `'video/mp4'`; tudo falso → `null`); `[AUT-176] tipo base e extensão` (`'video/webm;codecs=vp8,opus'` → `'video/webm'`/`'webm'`, `'image/jpeg'` → `'jpg'`).
- `evidencias.test.ts` (mock de `supabase.functions.invoke` e `supabase.storage.from().uploadToSignedUrl`):
  - `[AUT-177] enviarProva inicia, envia ao bucket evidencias com o tipo base e registra` — `invoke('evidencia-iniciar', { body: { idsolicitacao: 9, momento: 'entrega', tipo: 'video', extensao: 'webm' } })`; `uploadToSignedUrl(path, token, arquivo, { contentType: 'video/webm' })`; `invoke('evidencia-registrar', { body: { id } })`.
  - `[AUT-178] envio que falhou pode ser repetido com o mesmo id` — upload falha → `{ ok:false, podeRepetir:true, id }`; nova chamada com `idExistente` não chama `evidencia-iniciar` de novo.
  - `[AUT-179] prazo de 15 minutos vencido pede gravação nova` — registrar responde erro com `'O tempo para enviar esta prova acabou'` → `{ ok:false, podeRepetir:false, erro:'O tempo para enviar esta prova acabou. Grave de novo.' }`.
  - `[AUT-180] provasPendentes` — momento `entrega`, autor 2, `exigeVideo=true`, lista com só foto do autor 2 → `['video']`; foto de outro autor não conta.
- `CameraCaptura.test.tsx` (mock de `navigator.mediaDevices.getUserMedia` e de `MediaRecorder` global):
  - `[AUT-181] permissão negada mostra a mensagem e não captura` — `getUserMedia` rejeita `NotAllowedError` → texto `'Permita o acesso à câmera e ao microfone para continuar.'`.
  - `[AUT-182] vídeo mostra o código e para sozinho em 60 s` — `jest.useFakeTimers()`; código `'4729'` aparece como `'Diga em voz alta: 4 7 2 9'`; após `advanceTimersByTime(60_000)`, `recorder.stop` foi chamado.
  - `[AUT-183] navegador sem gravação de vídeo` — `MediaRecorder.isTypeSupported` sempre falso → `'Este navegador não grava vídeo. Use o app AlugApp ou o Google Chrome.'`.
- `RegistroProvas.test.tsx` — `[AUT-184] só chama onConcluido quando todas as provas do momento estão registradas` (com `exigeVideo=true`: depois da foto, ainda pede vídeo; depois do vídeo, `onConcluido` uma vez).

- [ ] **Step 2: Run to verify they fail**

Run: `CI=true npx react-scripts test --watchAll=false gravacao evidencias CameraCaptura RegistroProvas`
Expected: FAIL (módulos inexistentes)

- [ ] **Step 3: Implement `gravacao.ts`, `evidencias.ts`, `CameraCaptura.tsx`, `RegistroProvas.tsx`**

`CameraCaptura`: vídeo ao vivo em `<video playsInline muted>`; foto = quadro do vídeo num canvas → `toBlob('image/jpeg', 0.85)`; vídeo = `MediaRecorder(stream, { mimeType, videoBitsPerSecond: BITRATE_VIDEO })`, contador regressivo, código em fonte grande sobre o vídeo, botão "Parar"; libera as faixas da câmera ao desmontar. Não existe seletor de arquivo. `RegistroProvas`: lista o que falta (`provasPendentes`), abre `CameraCaptura` para cada item, mostra "Enviando…", "Tentar de novo" (quando `podeRepetir`) ou "Gravar de novo", e o texto curto "A hora e a impressão digital de cada arquivo ficam registradas no servidor."

- [ ] **Step 4: Run tests**

Run: `CI=true npx react-scripts test --watchAll=false gravacao evidencias CameraCaptura RegistroProvas`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/lib/gravacao.ts src/lib/evidencias.ts src/components/CameraCaptura.tsx src/components/RegistroProvas.tsx src/lib/__tests__/gravacao.test.ts src/lib/__tests__/evidencias.test.ts src/components/__tests__/CameraCaptura.test.tsx src/components/__tests__/RegistroProvas.test.tsx
git commit -m "feat: captura de foto e vídeo ao vivo com código falado e envio verificado

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 5: Provas no Chat, tela de verificação, Android e textos

**Files:**
- Create: `src/components/ListaProvas.tsx`, `src/components/__tests__/ListaProvas.test.tsx`
- Modify: `src/pages/Chat.tsx:219`, `:873-960` (modal de foto), cartões de pedido (`:1527-1662`); `mobile/android/app/src/main/AndroidManifest.xml:52-57`; `public/termos-de-uso.html`; `public/politica-privacidade.html`; `src/lib/termos.ts`; `DOCUMENTACAO.md`; `qase/casos.json`

**Interfaces:**
- Consumes: Task 4 (`RegistroProvas`, `listarProvas`, `urlProva`); `buscarContrato` (Entrega 1: `versao_numero`, `exige_video` — acrescentar `exige_video: boolean` ao tipo `ContratoAluguel` se ainda não estiver).
- Produces: `<ListaProvas idsolicitacao />`; `TEXTO_O_QUE_AS_PROVAS_PROVAM` exportado de `src/lib/evidencias.ts` (texto das Global Constraints).

- [ ] **Step 1: Write the failing test**

`ListaProvas.test.tsx` — `[AUT-185] lista provas com momento, impressão digital curta, horário do servidor e carimbo` (mock `listarProvas` com duas provas, uma com `tsa_em` e outra sem): textos `'Entrega · Vídeo'`, primeiros 12 caracteres do `sha256`, `'Carimbo de tempo: sim'` / `'Carimbo de tempo: pendente'`, `'Arquivo apagado (prazo de guarda)'` quando `arquivo_apagado_em`; mostra `TEXTO_O_QUE_AS_PROVAS_PROVAM`; botão "Abrir" chama `urlProva` e `window.open`.
Também `[AUT-186] VERSAO_TERMOS é '2026-12-v2'` em `termos.test.ts` (atualizar o AUT-150).

- [ ] **Step 2: Run to verify it fails**

Run: `CI=true npx react-scripts test --watchAll=false ListaProvas termos`
Expected: FAIL

- [ ] **Step 3: Implement**

- `ListaProvas.tsx` conforme o teste.
- `Chat.tsx`: ao abrir o registro de entrega/recebimento/devolução, carregar o contrato; se `versao_numero >= 2`, abrir `RegistroProvas` e, em `onConcluido`, fazer o mesmo UPDATE de status de hoje **sem** `foto_*_url`; senão, o modal de foto atual. Nos cartões, para v2+, trocar as miniaturas `foto_*_url` por um botão "Ver provas" (abre `ListaProvas`); "Registrar prova extra" (momento `livre`) nos status ativos.
- `AndroidManifest.xml`: `CAMERA`, `RECORD_AUDIO`, `MODIFY_AUDIO_SETTINGS`; `<uses-feature android:name="android.hardware.camera" android:required="false" />`.
- `termos.ts`: `VERSAO_TERMOS = '2026-12-v2'`. `termos-de-uso.html`: versão `2026-12-v2` e seção "Provas do aluguel" (quando é foto ou vídeo, captura só pelo app, código falado, registro de hora e impressão digital, carimbo, `TEXTO_O_QUE_AS_PROVAS_PROVAM`, guarda de 90 dias / 1 ano dos arquivos).
- `politica-privacidade.html`: imagem, voz e ambiente gravados; finalidade (prova do estado do item); quem acessa (as duas partes; Admin em denúncia de fraude); guarda dos arquivos; bucket privado.
- `DOCUMENTACAO.md`: seção "Entrega 2 — Provas" com ordem de aplicação (`20261219`, `20261220`), deploy das quatro funções, crons (`pg_cron`, `pg_net` e Vault já estão instalados no projeto) e checklist antes de publicar: gravação em aparelho Android real (`getUserMedia` no WebView do Capacitor 8); cota de Storage do plano do Supabase comparada ao volume esperado (vídeo até 10 MB e foto até 5 MB por prova, guardados 90 dias a 1 ano); a TSA gratuita respondendo (sem ela a prova fica "Carimbo de tempo: pendente" e o job tenta de novo); revisão do advogado nos Termos v2, no modelo v2 e na Política.
- `qase/casos.json`: AUT-170 a AUT-186 + manuais "Gravar vídeo da entrega no Android" e "Negar câmera e ver a mensagem".

- [ ] **Step 4: Full check**

Run: `CI=true npx react-scripts test --watchAll=false && npx tsc --noEmit`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/components/ListaProvas.tsx src/components/__tests__/ListaProvas.test.tsx src/pages/Chat.tsx src/lib/evidencias.ts src/lib/termos.ts src/lib/__tests__/termos.test.ts mobile/android/app/src/main/AndroidManifest.xml public/termos-de-uso.html public/politica-privacidade.html DOCUMENTACAO.md qase/casos.json
git commit -m "feat: provas no Chat, tela de verificação, permissões do Android e Termos v2

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```
