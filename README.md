# AlugApp

> Plataforma web para aluguel de itens entre pessoas, desenvolvida como Projeto Integrador IV no Centro Universitário de Brasília (CEUB).

## Sobre o Projeto

O **AlugApp** conecta pessoas para que possam alugar itens entre si — como ferramentas, equipamentos esportivos, eletrônicos e outros. O objetivo é promover o compartilhamento dentro da comunidade, com **arquitetura Zero Trust** (validações críticas no servidor), pagamentos integrados ao **Mercado Pago** e comunicação em tempo real.

### Funcionalidades

- Cadastro e login de moradores (e-mail/senha, Google OAuth e MFA TOTP)
- Listagem de itens disponíveis com filtros por categoria, preço, período e proximidade por raio
- Tela de detalhes do item com calendário de indisponibilidades/reservas e cálculo automático com descontos semanal/mensal
- Publicação e edição de itens com fotos, regras recorrentes (`REC:<dia>`) e proteção contra exclusão durante aluguel ativo
- **Pagamentos e estornos via Mercado Pago:** Checkout Pro com divisão do valor entre locador e plataforma (o locador conecta a própria conta), confirmação por webhooks e estorno antes da entrega. Quem aluga paga o valor do anúncio mais a tarifa do Pix ou do cartão; a taxa do AlugApp (10%) sai do valor do locador. Num aluguel de R$ 10,00 no Pix, o locatário paga R$ 10,10 e o locador recebe R$ 9,00
- **Entrega ou retirada:** o locatário escolhe a modalidade e, após o pagamento, o chat mostra o local com rota pelo Waze, Google Maps ou Apple Maps
- Favoritos com aviso de preço menor, conversa com o anunciante antes de alugar, perfil público e anúncios válidos por 1 ano com renovação
- **Notificações persistentes na plataforma:** sino em tempo real (`NotificacoesBell`) e toasts globais para solicitações, pagamentos, estornos e entregas
- **Chat em tempo real cronológico e imutável:** ordem garantida pelo carimbo do servidor, horário explícito de envio, censura automática (`*`) e fluxo de vistorias/devolução em duas etapas
- **Perfil completo:** informações pessoais (CPF criptografado), segurança/MFA, histórico detalhado de pagamentos (com máscara PCI-DSS `•••• 1234` no cartão), histórico de aluguéis e avaliação pós-aluguel (1–5 estrelas)
- **Painel de Administração Zero Trust (RBAC):** moderação de anúncios, gestão de preços/descontos, banimento protegido no servidor, alertas operacionais do Mercado Pago, promoção/revogação de administradores via Edge Function com senha mestra server-side, auditoria imutável no banco e canal direto de moderação

---

## Tecnologias Utilizadas

| Tecnologia | Finalidade |
|------------|------------|
| React 19 + TypeScript | Interface e lógica do frontend |
| Tailwind CSS | Estilização |
| Supabase (PostgreSQL, Auth, Storage, Realtime, Edge Functions Deno) | Banco de dados, RLS, triggers, RPCs e APIs serverless |
| Mercado Pago (Checkout Pro) | Pagamento com split, OAuth do locador, webhooks HMAC SHA-256 e estornos |
| Jest + Testing Library | Testes automatizados |
| Lucide React | Ícones |
| Create React App | Configuração e build do projeto |

---

## Instalação e Execução

### Pré-requisitos

- [Node.js](https://nodejs.org/) versão 18 ou superior
- npm (incluso com o Node.js)
- Projeto no [Supabase](https://supabase.com/) com migrations e Edge Functions publicadas

### Passo a passo

1. **Clone o repositório:**
   ```bash
   git clone https://github.com/AlugApp/AlugApp.git
   cd AlugApp
   ```

2. **Instale as dependências:**
   ```bash
   npm install
   ```

3. **Configure as variáveis de ambiente públicas do front-end (`.env`):**

   ```env
   REACT_APP_SUPABASE_URL=sua_url_do_supabase
   REACT_APP_SUPABASE_TOKEN=sua_chave_anon_do_supabase
   ```

   > **Importante:** Nunca coloque tokens do Mercado Pago (`MP_*`) ou senhas administrativas (`ADMIN_PROMOTION_SECRET*`) com prefixo `REACT_APP_`. Todos os segredos operam exclusivamente nos **Supabase Secrets** e Edge Functions.

4. **Inicie o projeto:**
   ```bash
   npm start
   ```

   O app abrirá em `http://localhost:3000`.

---

## Como Usar

### 1. Login e Cadastro
Acesse com e-mail e senha ou **Continuar com Google**. Novos usuários completam seus dados com validação automática de CPF, telefone e CEP (ViaCEP).

### 2. Home e Notificações
Visualize os itens disponíveis com filtros avançados. Acompanhe atualizações de pedidos, pagamentos aprovados e estornos pelo **sino de notificações** no topo da tela.

### 3. Detalhes do Item
Confira fotos, descontos semanal/mensal, calendário de disponibilidade e solicite o aluguel informando as datas desejadas. O valor final é recalculado e validado no servidor.

### 4. Chat, Pagamento e Vistorias
Após o locador aceitar a solicitação, o locatário paga com segurança no **Checkout Pro do Mercado Pago** diretamente pelo Chat. Antes da entrega, o locador fotografa o item; no recebimento e na devolução em duas etapas, as fotos e confirmações ficam registradas na conversa. As mensagens seguem ordem cronológica do servidor com data e hora explícitas de envio.

Ao pedir o aluguel, escolha **Retirada** ou **Entrega** (quando o anúncio oferece). Depois do pagamento, o chat mostra o endereço do cadastro de quem recebe a visita, que pode ser trocado por outro endereço ou pela localização atual até o recebimento.

### 5. Perfil e Pagamentos
Consulte e edite seus dados, ative MFA (2FA), visualize o **Histórico de Aluguéis** e acompanhe na aba **Pagamentos** cada tentativa/transação com nome do item, locador, data, status e forma de pagamento (exibindo apenas os 4 últimos dígitos do cartão).

### 6. Painel de Administração (Acesso Restrito)
Disponível exclusivamente para administradores validados no banco de dados (`public.admins`):
- **Moderação de Anúncios e Avaliações:** exclusão em cascata no servidor e ajuste de preços/descontos.
- **Moderação de Usuários:** banimento/desbanimento e exclusão protegidos no servidor (impedem ações contra administradores).
- **Promoção e Revogação de Administradores:** validação da senha de segurança exclusivamente na Edge Function `admin-promover-usuario` (compatível com contas e-mail/senha e Google OAuth).
- **Monitoramento e Auditoria Imutável:** acompanhamento de aluguéis, resolução de alertas do Mercado Pago e registro imutável em `public.admin_audit_logs`.

---

## Estrutura do Projeto

```
src/
├── components/
│   ├── BottomNav.tsx
│   └── NotificacoesBell.tsx
├── contexts/
│   └── AuthContext.tsx
├── lib/
│   ├── admin.ts
│   ├── aluguel.ts
│   ├── censura.ts
│   ├── chatMensagens.ts
│   ├── dashboard.ts
│   ├── historico.ts
│   ├── notificacoes.ts
│   ├── pagamentos.ts
│   └── __tests__/
└── pages/
    ├── Admin.tsx
    ├── CadastrarItem.tsx
    ├── Chat.tsx
    ├── Dashboard.tsx
    ├── DetalhesItem.tsx
    ├── EditarItem.tsx
    ├── EditarPerfil.tsx
    ├── Historico.tsx
    ├── Home.tsx
    ├── Login.tsx
    ├── MeusAnuncios.tsx
    ├── ModeracaoChat.tsx
    └── Perfil.tsx

supabase/
├── functions/        # Edge Functions (Mercado Pago, Webhooks, Estorno e Admin)
└── migrations/       # Migrations SQL (RLS, Fluxo M1-M12, Notificações, Chat e Admin)
```

---

## Autores

Desenvolvido por estudantes do curso de Ciência da Computação do CEUB:

- **Cauã Paniagua**
- **Lucas Carmona**
- **Mateus Joaquim**
- **Pedro Emílio**

---

## Licença

Este projeto está sob a licença MIT. Isso significa que você pode usar, copiar e modificar o código, desde que mantenha os créditos aos autores originais.

---

## Links

- [Aplicação publicada](https://alugapp.vercel.app)
- [Documentação Técnica Completa](DOCUMENTACAO.md)
- [Diagrama do Projeto (Miro)](https://miro.com/app/board/uXjVJE_hl-c=/?share_link_id=668612464362)
- [Repositório no GitHub](https://github.com/AlugApp/AlugApp)
