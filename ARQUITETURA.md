# ARQUITETURA — Connect Financeiro

Documento de referência do sistema **Connect Financeiro** (SaaS multi-empresa de chamados, ordens de serviço, comissões e entradas/saídas), escrito para servir de base a um sistema novo para outro cliente.

- Estado documentado: branch `claude/elegant-lovelace-aygwq6`, migrations até a **v46** (29/11/2026).
- Nenhum valor de segredo aparece aqui, só os nomes das variáveis.
- Convenção: caminhos relativos à raiz do repositório.

## Índice

1. [Stack, versões, como rodar e deploy](#1-stack-versões-como-rodar-e-deploy)
2. [Estrutura de pastas](#2-estrutura-de-pastas)
3. [Banco de dados](#3-banco-de-dados)
4. [Autenticação e perfis](#4-autenticação-e-perfis)
5. [Fluxo do chamado (ponta a ponta)](#5-fluxo-do-chamado-ponta-a-ponta)
6. [Módulo financeiro](#6-módulo-financeiro)
7. [Componentes reutilizáveis](#7-componentes-reutilizáveis)
8. [Específico do cliente x genérico](#8-específico-do-cliente-x-genérico)
9. [Pontos de atenção para o sistema novo](#9-pontos-de-atenção-para-o-sistema-novo)

---

## 1. Stack, versões, como rodar e deploy

### 1.1 Stack

| Camada | Tecnologia | Versão (instalada) |
|---|---|---|
| Framework | Next.js (App Router, React Server/Client Components) | 16.2.6 |
| UI | React / React DOM | 19.2.4 |
| Linguagem | TypeScript (`strict`) | 5.9 |
| Estilo | Tailwind CSS v4 (`@tailwindcss/postcss`) + `src/app/globals.css` (variáveis `--primary`, `--primary-rgb`, `--bottom-nav-height`…) | 4.x |
| Banco / Auth / Storage | Supabase (Postgres + RLS, Supabase Auth, Storage) via `@supabase/supabase-js` e `@supabase/ssr` | 2.106 / 0.10 |
| Gráficos | Recharts | 3.8 |
| Datas | date-fns | 4.x |
| Ícones | lucide-react | 1.x |
| Animação | framer-motion | 12.x |
| Imagem / PDF dos documentos | html2canvas-pro (captura), jsPDF | 2.6 / 4.2 |
| IA (chat que cria chamado) | `@google/generative-ai` (Gemini) — `groq-sdk` está no package.json mas não é usado no código | — |
| Runtime | Node.js | 20+ (testado em 22) |
| Hospedagem | Vercel (front + rotas `/api`) e Supabase Cloud (banco) | — |

> Atenção (AGENTS.md): **"This is NOT the Next.js you know"** — a versão 16 tem mudanças de API. Ex.: o middleware se chama `src/proxy.ts`. Antes de usar uma API do Next que você não conhece, leia `node_modules/next/dist/docs/`.

Nome do pacote: `lider-financeiro` (o projeto nasceu para a desentupidora LÍDER e virou multi-empresa).

### 1.2 Variáveis de ambiente (só os nomes)

| Variável | Onde é usada | Para quê |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | navegador e servidor (`src/lib/supabase/*`, rotas `/api`) | URL do projeto Supabase |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | navegador e servidor | chave pública (anon) — tudo passa pela RLS |
| `SUPABASE_SERVICE_ROLE_KEY` | só servidor: `src/app/api/admin/*`, `src/app/api/master/*` | operações administrativas que ignoram a RLS (criar usuário/empresa, painel master) |
| `ADMIN_SECRET` | `src/app/api/admin/users`, `src/app/api/admin/tenants` | senha simples exigida nas rotas de administração |
| `MASTER_EMAILS` | `src/app/api/master/*` | lista (separada por vírgula) de e-mails com acesso ao painel master (`/dashboard/master`). Hoje o código tem um e-mail padrão fixo como fallback — no projeto novo, tire o fallback e use só a variável |
| `GEMINI_API_KEY` | `src/app/api/chat/route.ts` | chat com IA que monta o chamado a partir de texto |

Nenhum `.env` é versionado. Local: crie `.env.local` com essas variáveis.

### 1.3 Rodar local

```bash
npm install
# .env.local com as variáveis acima (Supabase de desenvolvimento)
npm run dev          # http://localhost:3000
npm run build        # build de produção (também checa tipos)
npm run start        # serve o build
npm run lint         # ESLint (há avisos antigos de "any"; o build não roda o lint)
```

Banco: **não há Supabase CLI/migrations automáticas**. O esquema é montado rodando os `.sql` de `supabase/` no **SQL Editor** do Supabase, nesta ordem: `schema.sql` → `migration_v2.sql` … `migration_v46.sql` (ordem numérica). Os outros `.sql` (ex.: `add_tenant_*.sql`, `set_*.sql`, `*_zerar_*.sql`) são scripts pontuais de cliente/dados — não fazem parte do esquema base. Todas as migrations são idempotentes (`if not exists`, `create or replace`, `drop policy if exists`) e terminam com `notify pgrst, 'reload schema'`.

Teste visual local sem banco (técnica usada no projeto): criar uma página temporária `src/app/teste-*/page.tsx` que renderiza o componente dentro de `TenantContext.Provider` (exportado por `src/lib/tenant-context.tsx`), rodar o build com `NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:9 NEXT_PUBLIC_SUPABASE_ANON_KEY=x` e simular as respostas do Supabase com `page.route` do Playwright. Apagar a página antes de commitar.

### 1.4 Deploy

- **Front + API**: Vercel, projeto ligado ao repositório GitHub. Cada push na branch configurada gera um deploy; a promoção para produção é feita no painel da Vercel. Variáveis de ambiente cadastradas no projeto da Vercel (mesmos nomes da tabela acima).
- **Banco**: Supabase Cloud. Mudanças de esquema = rodar o `.sql` novo no SQL Editor **antes** de publicar o front que depende dele (o front costuma ter fallback para coluna que ainda não existe, mas nem sempre).
- **Storage**: buckets públicos do Supabase (ver seção 3.7); `next.config.ts` libera imagens de `*.supabase.co/storage/v1/object/public/**`.
- PWA/celular: o app é usado no navegador do celular (layout mobile-first com barra inferior). Depois de um deploy, o usuário às vezes precisa fechar e abrir o app para pegar a versão nova.
- Plano do Supabase atual é Free (**sem backup automático**) — para um cliente novo em produção, considere o plano Pro ou rotina de backup.

---

## 2. Estrutura de pastas

Stack: Next.js 16.2.6 (App Router, React 19), Supabase (`@supabase/ssr` + `@supabase/supabase-js`), Tailwind 4, `recharts`, `html2canvas-pro`/`jspdf`, `date-fns`, `lucide-react`, `@google/generative-ai` (assistente). O `package.json` ainda se chama `lider-financeiro` (o sistema nasceu para a desentupidora LÍDER). `groq-sdk` e `framer-motion` estão instalados, mas nenhum arquivo em `src/` os importa.

> Next 16: o antigo `middleware.ts` virou **`src/proxy.ts`** (função exportada `proxy` + `config.matcher`), conforme `node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/proxy.md`.

```
Connect_financeiro/
├── src/
│   ├── proxy.ts                     # "middleware" do Next 16: renova a sessão Supabase e redireciona / ↔ /dashboard
│   ├── app/
│   │   ├── layout.tsx               # Layout raiz (pt-BR, metadata PWA, manifest.json, viewport)
│   │   ├── globals.css              # Tokens CSS (--primary, --surface…, tema claro/escuro via data-theme)
│   │   ├── page.tsx                 # Tela de LOGIN (/) + "esqueci a senha"
│   │   ├── redefinir-senha/page.tsx # Definir/trocar senha (link de convite/recuperação do Supabase)
│   │   ├── resumo-dia/page.tsx      # Folha "Resumo do Dia" (chamados de 1 dia), aberta em nova aba a partir de Chamados; exporta imagem/PDF
│   │   ├── relatorio-chamados/page.tsx # Relatório de chamados em planilha (filtros via sessionStorage, vindos do CallsReportBuilder)
│   │   ├── api/
│   │   │   ├── admin/tenants/route.ts   # GET/POST empresas (service role; header x-admin-secret = ADMIN_SECRET)
│   │   │   ├── admin/users/route.ts     # GET/POST/DELETE usuários de um tenant (service role + ADMIN_SECRET)
│   │   │   ├── master/summary/route.ts  # Resumo do mês de TODOS os tenants (só e-mails em MASTER_EMAILS)
│   │   │   ├── master/tenant/[slug]/route.ts # Detalhe de um tenant p/ o painel master (MASTER_EMAILS)
│   │   │   └── chat/route.ts            # "Connect IA" (Gemini, GEMINI_API_KEY): cria/busca/deleta chamados por conversa
│   │   ├── dashboard/               # Área logada (ver tabela abaixo)
│   │   └── demo/                    # Demo pública com dados mockados (sem Supabase)
│   │       ├── page.tsx             # Portão com senha fixa (DEMO_TOKEN) → sessionStorage 'demo_access'
│   │       ├── layout.tsx / DemoLayoutClient.tsx # Layout próprio da demo (nav, tema, manifest demo-manifest.json)
│   │       ├── data.ts              # MOCK_CALLS, MOCK_EXPENSES, MOCK_ENTRADAS…
│   │       └── dashboard, chamados (lista, [id], novo, [id]/imprimir, [id]/romaneio), clientes, fornecedores,
│   │           financeiro, orcamentos, relatorios, auxiliares, configuracoes  # cópias estáticas das telas
│   ├── components/                  # Componentes React (ver seção 7)
│   └── lib/
│       ├── supabase/client.ts       # createBrowserClient (anon key) – usado em praticamente tudo
│       ├── supabase/server.ts       # createServerClient com cookies() – usado por /api/chat
│       ├── tenant-context.tsx       # TenantProvider/useTenant: tenant + papel do usuário logado
│       ├── db/                      # Camada de acesso a dados (funções finas sobre supabase-js, client-side, RLS faz o filtro)
│       │   ├── tenant.ts            # getMyTenantId() com cache
│       │   ├── calls.ts, clients.ts, suppliers.ts, expenses.ts, teams.ts, auxiliaries.ts, service-types.ts
│       │   ├── service-orders.ts    # OS + auxiliares da OS + syncOsAutoExpenses (RPC)
│       │   ├── service-visits.ts    # Iniciar/encerrar atendimento (técnico)
│       │   ├── stock.ts             # Estoque e peças da OS
│       │   ├── schedule-blocks.ts   # Bloqueios de agenda do técnico
│       │   ├── signatures.ts        # Assinatura do cliente na OS e assinatura fixa do técnico
│       │   ├── fuel.ts              # Abastecimentos (Eletromark)
│       │   ├── loja.ts, shop-orders.ts # Conta Loja: itens, mídias, vendas/pedidos
│       │   ├── dashboard.ts         # KPIs do Início, notificações, recebíveis
│       │   └── reports.ts           # Dados de Relatórios
│       └── *.ts                     # Utilitários (payments, period, business-hours, cep, address, maps, channels,
│                                    #  sheet-capture, use-sheet-share, tecnico-queue, rodrigues-doc…) – ver seção 7
├── supabase/                        # SQL rodado à mão no SQL Editor (não há supabase CLI/migrations automáticas)
│   ├── schema.sql                   # Schema base (tenants, profiles, calls, service_orders, expenses… + RLS tenant_isolation + trigger handle_new_user)
│   ├── migration_v2 … migration_v46.sql # Evolução incremental (v19 = papel 'tecnico' e RLS por técnico; v21 estoque; v40+ Eletromark…)
│   ├── add_tenant_*.sql             # Criação de cada cliente (rodrigues_refrigeracao, rodrigues_loja, eletromark, eletromark_loja, hs_hidraulica, desentupidora_hs, desentupidora_especial_bh)
│   ├── add_tecnico_*.sql            # Cria login de técnico (profile role='tecnico' + auxiliaries.profile_id)
│   ├── enable_*.sql, set_*.sql, novo_ambiental_canais.sql, eletromark_*.sql # Ligam flags em tenants.call_form_config
│   └── reset_user_password.sql, confirm_user_email.sql, *_zerar_testes.sql, emergency_rollback_v19.sql… # Scripts operacionais pontuais
└── public/
    ├── manifest.json / demo-manifest.json # PWA (app e demo)
    ├── logo-connect.jpeg            # Logo "Connect Digital" (ConnectDigitalLogo)
    ├── logo-lider.png               # Logo LÍDER (legado)
    └── *.svg                        # Ícones padrão do create-next-app
```

### Rotas de `src/app/dashboard`

Legenda de "quem vê": **Dono** = profile `admin`/`user` de tenant comum; **Gestor Rod.** = dono de tenant com `rodrigues_custom` (Rodrigues/Eletromark); **Técnico** = profile `tecnico`; **Loja** = tenant com `loja_mode`; **Master** = e-mail em `MASTER_EMAILS`.

| Rota | Tela | Quem vê |
|---|---|---|
| `layout.tsx` | Casca do app: `TenantProvider` + `ToastProvider`, sidebar (desktop), bottom nav + drawer "Mais" (mobile), tema, cor do tenant, onboarding, botão Connect IA, redirects por papel | todos |
| `/dashboard` (`page.tsx`) | Início. Despacha: `LojaHome` (Loja) · `TecnicoHome` (Técnico) · `OwnerDashboard` (KPIs, DateRangePicker, notificações; extras Rodrigues: cartões aguardando líquido, visitas cobradas, peças) | todos (conteúdo varia) |
| `/dashboard/chamados` | Lista de chamados. Gestor Rod. vê `RodriguesDayBoard` (linha do tempo por técnico) + DayPicker, bloqueios, Retorno; Técnico vê a fila com cadeados (`useTecnicoQueue`); botão "Resumo do dia" → `/resumo-dia` | Dono, Gestor Rod., Técnico |
| `/dashboard/chamados/novo` | Cadastro de chamado (+ OS quando aprovado). Variações: `simplified`, `millenium_custom_os`, `rodrigues_custom` (aparelho, CEP, agenda, pagamento dividido) | Dono, Gestor Rod. (técnico é redirecionado) |
| `/dashboard/chamados/[id]` | Detalhe do chamado. Técnico vê `TecnicoCallView` | Dono, Gestor Rod., Técnico |
| `/dashboard/chamados/[id]/editar` | Editar chamado/OS | Dono, Gestor Rod. (técnico redirecionado ao detalhe) |
| `/dashboard/chamados/[id]/finalizar` | Técnico completa a OS do chamado que aprovou (valor, peças, pagamento, garantia, fotos, Uber) | só Técnico (dono vai para `/editar`) |
| `/dashboard/chamados/[id]/nova-os` | Adicionar outra OS a um chamado (fluxo desentupidora/Millenium) | Dono (técnico redirecionado) |
| `/dashboard/chamados/[id]/imprimir` | OS para imprimir/compartilhar. Rodrigues: `RodriguesDocument` (OS/Orçamento/Laudo) e `RodriguesCertificado`, assinatura do cliente; demais: OS padrão (Millenium com M/L) | Dono, Gestor Rod., Técnico |
| `/dashboard/chamados/[id]/romaneio` | Romaneio (comprovante do agendamento, modelo desentupidora) com imagem/PDF | Dono (técnico redirecionado) |
| `/dashboard/chamados/[id]/relatorio` | Relatório do atendimento que não virou serviço (não aprovou, só visita, orçamento) | Rodrigues (gestor/técnico) |
| `/dashboard/financeiro` | Abas Saídas / Entradas / Boletos / Saldo. Rodrigues usa `RodriguesSaidas`; Loja usa `LOJA_CATEGORIES` | Dono, Gestor Rod., Loja |
| `/dashboard/saidas` (+ `novo`, `[id]/editar`) | Tela legada de saídas (fora da nav; ainda linkada pelo Início) | Dono |
| `/dashboard/orcamentos` (+ `novo`, `[id]`, `[id]/editar`) | Orçamentos; Rodrigues com `RodriguesQuoteFields` e documento próprio | Dono, Gestor Rod. |
| `/dashboard/clientes` (+ `novo`, `[id]`, `[id]/editar`) | Cadastro de clientes (Rodrigues: CEP + número/complemento/referência) | Dono, Gestor Rod. |
| `/dashboard/fornecedores` (+ `novo`, `[id]`, `[id]/editar`) | Cadastro de fornecedores | Dono, Gestor Rod. |
| `/dashboard/auxiliares` | "Comissões": painel de comissões dos auxiliares/técnicos (`enable_commissions`); Rodrigues → `RodriguesComissoesBoard` | Dono, Gestor Rod. |
| `/dashboard/comissao` | "Minha Comissão" do técnico (acerto semana/dia, `CommissionBreakdown`) | Técnico |
| `/dashboard/estoque` | Loja → `LojaEstoque`; Gestor Rod. → estoque da loja + de cada técnico + `PartsUsedReport`; Técnico → "Meu Estoque"; outros → "não disponível" | Gestor Rod., Técnico, Loja |
| `/dashboard/tempo-servico` | Relatório de tempo de serviço (visitas iniciar/encerrar, editável) | só Gestor Rod. |
| `/dashboard/pedidos` (+ `novo`, `[id]`, `[id]/editar`) | Pedidos da Loja (serviço, venda, revenda) com `ShopOrderEditor`/`ShopOrderDocument` | só Loja |
| `/dashboard/relatorios` | Relatórios (abas Chamados/Saídas/Entradas, gráfico recharts). Nova Ambiental: aba Chamados vira `CallsReportBuilder` | Dono, Gestor Rod. |
| `/dashboard/relatorios/imprimir` | Versão para impressão/PDF dos relatórios (`?mode=`) | Dono |
| `/dashboard/chat` | Assistente "Connect IA" (chama `/api/chat`) | Dono |
| `/dashboard/configuracoes` | Empresa, identidade visual, origens, canais, equipes, tipos de serviço, donos/técnicos/auxiliares; Rodrigues: `RodriguesCommissionSettings`, `DocumentSignatureSettings`, `AccountAccessCard`; Loja vê versão reduzida | Dono, Gestor Rod., Loja |
| `/dashboard/conta` | "Ajustes" do técnico: assinatura fixa, trocar senha, sair | Técnico |
| `/dashboard/master` | Painel Master: todos os tenants e números do mês (`/api/master/summary`) | só Master |
| `/dashboard/master/view/[slug]` | Visão somente-leitura de um tenant (`/api/master/tenant/[slug]`) | só Master |
| `*/loading.tsx` | Skeletons de carregamento (chamados, clientes, financeiro, fornecedores, orçamentos, relatórios) | — |

---

---

## 3. Banco de dados

> Fonte: `supabase/schema.sql` (base) + `supabase/migration_v2.sql` … `migration_v46.sql` aplicadas em ordem **numérica**. Este documento descreve o **estado final** depois da v46. Os demais `.sql` da pasta `supabase/` são scripts avulsos (seed de clientes, correções, utilitários) e aparecem só em 3.8.
>
> **Atenção, colunas sem migration:** o código usa três colunas que **não são criadas em nenhum `.sql` versionado**. Elas foram criadas direto no painel do Supabase: `tenants.call_form_config` (jsonb), `calls.call_time` (time) e `calls.call_channel` (text). Os tipos foram deduzidos pelo uso no código. O bucket `chamados-anexos` também não tem script (ver 3.7).

### 3.1 Visão geral

- **Multi-tenant por coluna.** Cada empresa cliente é uma linha em `tenants`. Quase todas as tabelas de negócio têm `tenant_id uuid not null references tenants(id) on delete cascade`. As exceções são as tabelas-filhas da OS (`service_order_items`, `service_order_auxiliaries`, `service_order_parts`), que herdam o tenant pela OS.
- **Usuário → tenant.** `profiles.id = auth.users.id`. O perfil guarda `tenant_id` e `role` (`admin`, `user`, `tecnico`). Ele é criado pelo trigger `on_auth_user_created` quando o signup traz `tenant_id` em `raw_user_meta_data`, ou pelos scripts/admin API.
- **Isolamento.** RLS está ligado em todas as tabelas. As policies comparam `tenant_id = my_tenant_id()`. Para o papel `tecnico` há restrições extras (ver 3.5).
- **Regras de negócio no banco.** Comissões, saídas automáticas, estornos, combustível e taxas de Google Ads são calculados por funções `security definer` (RPC ou trigger). Assim o técnico não escreve valores no financeiro.
- **Configuração por empresa.** Recursos específicos de cada cliente (Rodrigues, Eletromark, Millenium, Nova Ambiental, contas Loja) são ligados por chaves em `tenants.call_form_config` (jsonb, ver 3.2 › tenants).
- **Fuso.** As datas "do dia" calculadas no banco usam `America/Sao_Paulo`.

**Funções auxiliares (helpers de RLS)**

| Função | Retorna | Definição | Onde |
|---|---|---|---|
| `my_tenant_id()` | `uuid`: `tenant_id` do perfil do usuário logado (`profiles where id = auth.uid()`) | `sql security definer stable` | schema.sql |
| `my_role()` | `text`: `profiles.role` do usuário logado (`admin`/`user`/`tecnico`) | `sql security definer stable` | v19 |
| `my_auxiliary_id()` | `uuid`: `auxiliaries.id` ligado ao login (`auxiliaries.profile_id = auth.uid()`). É `null` para quem não é técnico | `sql security definer stable` | v19 |
| `next_tenant_sequence(p_tenant_id, p_name)` | `bigint`: próximo valor do contador por tenant (upsert em `tenant_sequences`) | `plpgsql` | schema.sql |
| `_can_work_call(p_call_id)` | linha de `calls`. Dá erro se o chamado não é do tenant ou, para técnico, se não é dele | `plpgsql security definer stable` (sem grant) | v25 |

### 3.2 Tabelas

Convenções: **PK** = chave primária; "nn" = `not null`; `now()` = `default now()`; `uuid4` = `default uuid_generate_v4()`; `gen` = `default gen_random_uuid()`.

---

#### `tenants` (empresas clientes)

| nome | tipo | default / nullable | observação |
|---|---|---|---|
| id | uuid | PK, gen | |
| slug | text | nn, **unique** | ex.: `rodrigues-refrigeracao`, `eletromark-refrigeracoes`, `rodrigues-loja` |
| name | text | nn | |
| logo_url | text | null | URL pública do bucket `tenant-logos` |
| primary_color | text | `'#f97316'` | |
| call_origins | text[] | `array['indicacao','terceirizado']` | origens de chamado da empresa |
| active | boolean | `true` | |
| created_at | timestamptz | now() | |
| enable_commissions | boolean | `false` | v5, liga o módulo de comissões |
| cnpj | text | null | v7 |
| phone | text | null | v7 |
| origin_branding | jsonb | `'{}'` | v11: `{ "<origem>": { "color", "logo_url" } }` |
| address | text | null | v16, cabeçalho da OS impressa |
| call_form_config | jsonb | null | **sem migration** (criada no painel). Flags e configurações por empresa (abaixo) |

FKs: nenhuma. Unique: `slug`. Check: nenhum.

**Chaves conhecidas de `call_form_config`**

| chave | tipo | para que serve | quem lê | onde é ligada |
|---|---|---|---|---|
| `simplified` | bool | formulário de chamado simplificado | app (`chamados/novo`) | manual |
| `vertical` | `'desentupidora' \| 'geladeira'` | ramo escolhido no onboarding | app | `OnboardingWizard` |
| `rodrigues_custom` | bool | liga o "modo Rodrigues": técnico, fila, OS modelo, retorno, estorno, estoque por técnico, CEP, Maps, canal Loja… | app (30+ pontos) e v31 (recálculo) | `enable_rodrigues_custom.sql`, `add_tenant_eletromark.sql` |
| `millenium_custom_os` | bool | OS personalizada da Millenium (equipe/auxiliar digitados, cartão + taxa, unidade M/L) | app | `enable_millenium_custom_os.sql` |
| `business_hours` | `{weekday_start, weekday_end, saturday_start, saturday_end}` ("HH:MM" ou null) | horário comercial para comissão "fora do horário". Sem config: seg–sex 08–18, sábado e domingo fora | banco (`_after_hours_of`) e app | `set_business_hours_rodrigues.sql`, tela Configurações |
| `document_header` | `{name, legal_name, cnpj, address_lines[], phone, instagram, city, pix, payment_methods}` | cabeçalho de OS/orçamento/laudo/recibo. Sobrescreve o padrão da Rodrigues | app (`rodrigues-doc.ts`) | `add_tenant_eletromark*.sql` |
| `document_signature` | `{image}` | assinatura fixa da empresa (PNG data URL) nos documentos | app | tela Configurações |
| `custom_channels` | `[{value, label}]` | canais de atendimento extras do chamado (`calls.call_channel`) | app (`channels.ts`) | tela Configurações, `novo_ambiental_canais.sql` |
| `novo_ambiental` | bool | relatório de chamados com filtros e canal Google Maps (Nova Ambiental) | app | `novo_ambiental_canais.sql` |
| `loja_mode` | bool | conta "Loja": estoque de equipamentos e peças, pedidos, vendas e revendas | app (`loja.ts`) | `add_tenant_rodrigues_loja.sql`, `add_tenant_eletromark_loja.sql` |
| `appliance_types` | string[] | aparelhos oferecidos no chamado (padrão = lista completa) | app | `eletromark_aparelhos_servicos.sql` |
| `fuel_logs` | bool | técnico lança abastecimento (card no app do técnico) | app | v40 (Eletromark) |
| `daily_tech_fee` | `{amount, label}` | taxa por dia trabalhado, lançada no 1º "Iniciar serviço" do dia (trigger da v40) | banco (`_apply_daily_tech_fee`) | v40. **Removida da Eletromark na v42**; o trigger continua existindo mas não faz nada sem a chave |
| `call_fees` | `{company_amount, tecnico_amount, label, company_per_day}` | Google Ads: saída da empresa por chamado ou por dia, e desconto do técnico por dia com agenda | banco (`_sync_call_fees`, `_sync_day_fees`) | v42, v43, `eletromark_google_ads_25.sql`, `eletromark_google_ads_por_dia.sql` |
| `owner_name` | text | nome do dono nos avisos ao técnico | app (`greeting.ts`) | `set_nome_dono.sql` |
| `commission_settlement` | `'dia' \| 'semana'` | período de acerto da comissão nas telas do técnico (padrão `semana`) | app (`period.ts`) | v44 (Eletromark = `dia`) |
| `visit_fee_commission` | bool | técnico ganha a % dele sobre `calls.visit_fee` quando o status é `pagou_somente_visita` | banco (`_sync_visit_fee_commission`) | v44 |
| `uber_reimburse` | bool | o Uber da OS é pago pelo técnico e volta para ele no acerto | banco (`_sync_os_auto_expenses_core`) e app (finalizar) | v45 |

---

#### `profiles` (usuários)

| nome | tipo | default / nullable | observação |
|---|---|---|---|
| id | uuid | PK | FK `auth.users(id)` **on delete cascade** |
| tenant_id | uuid | nn | FK `tenants(id)` **on delete restrict** |
| name | text | null | |
| role | text | nn, `'user'` | check `profiles_role_check`: `admin`, `user`, `tecnico` (v19) |
| active | boolean | `true` | |
| created_at | timestamptz | now() | |

---

#### `teams` (equipes)

| nome | tipo | default / nullable | observação |
|---|---|---|---|
| id | uuid | PK, uuid4 | |
| tenant_id | uuid | nn | FK tenants **cascade** |
| name | text | nn | |
| created_at | timestamptz | now() | |

Unique: `(tenant_id, name)`.

---

#### `service_types` (tipos ou categorias de serviço)

| nome | tipo | default / nullable | observação |
|---|---|---|---|
| id | uuid | PK, uuid4 | |
| tenant_id | uuid | nn | FK tenants **cascade** |
| name | text | nn | |
| category | text | null | |
| active | boolean | `true` | |
| created_at | timestamptz | now() | |

Unique: `(tenant_id, name)`. A v3 e a v4 inseriram tipos padrão em todos os tenants (Sucção, Desobstrução, Limpeza, Hidrojateamento, Aplicação de CO2, Outros).

---

#### `auxiliaries` (auxiliares, técnicos e dono: quem recebe comissão)

| nome | tipo | default / nullable | observação |
|---|---|---|---|
| id | uuid | PK, gen | |
| tenant_id | uuid | nn | FK tenants **cascade** |
| name | text | nn | |
| percentage | numeric | nn, `0` | % de comissão (horário comercial) |
| created_at | timestamptz | now() | |
| type | text | `'tecnico'` | v5. Check: `tecnico`, `dono` |
| is_default | boolean | `false` | v7, "dono padrão" que entra automaticamente nos chamados |
| profile_id | uuid | null | v19, FK `profiles(id)` **on delete set null**: login do técnico |
| percentage_after_hours | numeric | null | v25, % fora do horário (null = igual à comercial) |

---

#### `suppliers` (fornecedores)

| nome | tipo | default / nullable | observação |
|---|---|---|---|
| id | uuid | PK, uuid4 | |
| tenant_id | uuid | nn | FK tenants **cascade** |
| name | text | nn | |
| category, contact, phone, email, notes | text | null | |
| created_at | timestamptz | now() | |

---

#### `clients` (clientes)

| nome | tipo | default / nullable | observação |
|---|---|---|---|
| id | uuid | PK, uuid4 | |
| tenant_id | uuid | nn | FK tenants **cascade** |
| code | text | null | gerado pelo trigger `set_client_code`: `CLI-0001` |
| name | text | nn | |
| cpf_cnpj, inscr_est, address, neighborhood, city, state, cep, phone, email | text | null | |
| created_at | timestamptz | now() | |
| address_number, address_complement, address_reference | text | null | v23 |

Unique: `(tenant_id, code)`.

---

#### `calls` (chamados)

| nome | tipo | default / nullable | observação |
|---|---|---|---|
| id | uuid | PK, uuid4 | |
| tenant_id | uuid | nn | FK tenants **cascade** |
| date | date | nn, `current_date` | data do chamado |
| client_id | uuid | null | FK clients **set null** |
| contact_name, contact_phone | text | null | |
| origin | text | nn | origem (ver `tenants.call_origins`). Na Rodrigues = `'Direto'` |
| status | text | nn, `'agendado'` | check `calls_status_check` (ver 3.3) |
| notes | text | null | |
| service_category | text | null | |
| scheduled_date | date | null | |
| scheduled_time | time | null | base do cálculo "fora do horário" (v31) |
| call_address, call_city, call_neighborhood | text | null | |
| call_number | text | null | gerado pelo trigger `set_call_number`: `CH-00001` |
| created_at | timestamptz | now() | |
| contact_cpf, solicitante, driver | text | null | v9 |
| device_brand | text | null | v15, marca do aparelho |
| visit_fee | numeric | null | v17, valor da visita |
| appliance_type | text | null | v18, tipo do aparelho |
| technician_id | uuid | null | v19, FK `auxiliaries(id)` **set null**: técnico designado |
| created_by | uuid | `auth.uid()` | v20, FK `profiles(id)` **set null**: "Agendado por" |
| address_number, address_complement, address_reference | text | null | v23 |
| return_of_call_id | uuid | null | v24, FK `calls(id)` **set null**: chamado original de um retorno |
| return_parts_paid | boolean | null | v24, se o cliente pagou a peça no retorno |
| device_model | text | null | v29 |
| duration_minutes | int | null | v30, duração prevista (painel do dia e conflitos) |
| call_time | time | null | **sem migration**, hora do contato (resumo do dia e relatórios) |
| call_channel | text | null | **sem migration**, canal (`whatsapp`, `ligacao`, `cliente`, `indicacao`, `google`, `google_maps`, `loja` ou `custom_channels`) |

Triggers: `set_call_number` (before insert), `calls_fees` (v43), `calls_visit_fee_commission` (v44).

---

#### `service_orders` (ordens de serviço)

| nome | tipo | default / nullable | observação |
|---|---|---|---|
| id | uuid | PK, uuid4 | |
| tenant_id | uuid | nn | FK tenants **cascade** |
| call_id | uuid | null | FK calls **on delete cascade** (apagar o chamado apaga a OS) |
| os_number | text | null | trigger `set_os_number`: `OS-00001` |
| date | date | nn, `current_date` | |
| client_id | uuid | null | FK clients **set null** |
| team_id | uuid | null | FK teams **set null** |
| auxiliary_id | uuid | null | FK auxiliaries **set null**: técnico da OS (prevalece sobre `calls.technician_id`) |
| auxiliary_value | numeric | `0` | |
| driver, nf_number, vehicle | text | null | |
| due_date | date | null | |
| service_type | text | nn, `'proprio'` | check: `proprio`, `terceirizado_saida`, `terceirizado_entrada` |
| billing_system | text | null | check: `metro_linear`, `metro_cubico`, `litros`, `carga`, `valor_fechado`, `metro_quadrado` |
| has_floor_plan, has_no_floor_plan, has_no_knowledge, has_hydraulic_plan, has_no_hydraulic_plan | boolean | `false` | levantamento |
| has_guarantee, has_no_guarantee, has_guarantee_60, has_guarantee_90 | boolean | `false` | garantia |
| has_guarantee_6m, has_guarantee_1y | boolean | nn, `false` | v15 |
| equipment_rental_pct, equipment_rental_value | numeric | `0` | |
| subtotal, discount, taxes, total_value | numeric | `0` | |
| other_service_value | numeric | `0` | |
| own_material_cost, own_fuel_cost, own_other_cost | numeric | `0` | custos próprios |
| outsource_fuel_cost, outsource_meal_cost, outsource_truck_cost, outsource_other_cost | numeric | `0` | custos de terceirizado |
| outsource_profit_pct | numeric | `50` | |
| partner_name | text | null | |
| my_revenue_pct | numeric | `100` | |
| payment_method | text | null | |
| payment_status | text | nn, `'pendente'` | check: `pago`, `pago_parcial`, `pendente` |
| amount_paid, remaining_amount | numeric | `0` | |
| remaining_due_date | date | null | |
| conditions, observations | text | null | |
| created_at | timestamptz | now() | |
| team_name | text | null | v13, equipe digitada (Millenium) |
| card_type | text | null | v13. Check: `debito`, `credito` |
| card_fee_pct | numeric | `0` | v13 |
| parts_cost | numeric | nn, `0` | v15. Vira saída "Peças" e sai da base da comissão |
| installments | integer | null | v18, parcelas no cartão |
| card_net_value | numeric | null | v23, líquido que caiu da maquininha. **null com pagamento em cartão = cartão pendente** (a comissão não é lançada) |
| after_hours | boolean | nn, `false` | v25, comissão fora do horário |
| payments | jsonb | null | v27, pagamento dividido `[{method, amount, card_type?, installments?}]` (`method = 'Cartão'` conta como cartão) |
| uber_cost | numeric(12,2) | nn, `0` | v28, Uber para entregar peça |
| no_guarantee_reason | text | null | v31 |
| return_service_value | numeric | nn, `0` | v34, serviço cobrado num retorno (gera comissão) |
| parts_guarantee | jsonb | nn, `'[]'` | v36: `[{part, period}]` |

Unique: `(tenant_id, os_number)`.

> Observação: `src/app/api/chat/route.ts` grava `execution_type` e `notes` em `service_orders`. Essas colunas **não existem** no schema versionado.

---

#### `service_order_items` (itens da OS)

| nome | tipo | default / nullable | observação |
|---|---|---|---|
| id | uuid | PK, uuid4 | |
| service_order_id | uuid | null | FK service_orders **cascade** |
| quantity | numeric | nn, `1` | |
| description | text | nn | |
| unit_price | numeric | nn, `0` | |
| total | numeric | **generated always** `quantity * unit_price` stored | |
| category, sub_options, notes | text | null | v4 |
| created_at | timestamptz | now() | |

---

#### `service_order_auxiliaries` (vários auxiliares e comissões por OS, v5)

| nome | tipo | default / nullable | observação |
|---|---|---|---|
| id | uuid | PK, gen | |
| service_order_id | uuid | nn | FK service_orders **cascade** |
| auxiliary_id | uuid | nn | FK auxiliaries **cascade** |
| percentage | numeric | nn, `0` | |
| amount | numeric | nn, `0` | |
| created_at | timestamptz | now() | |
| paid | boolean | `false` | v10 |
| paid_at | date | null | v10 |

---

#### `expenses` (saídas e despesas, inclusive comissões)

| nome | tipo | default / nullable | observação |
|---|---|---|---|
| id | uuid | PK, uuid4 | |
| tenant_id | uuid | nn | FK tenants **cascade** |
| description | text | nn | |
| category | text | nn | categorias automáticas: ver 3.3 |
| amount | numeric | nn, `0` | **pode ser negativo** (descontos na comissão) |
| type | text | nn, `'avulso'` | check: `fixo`, `avulso` |
| status | text | nn, `'pendente'` | check: `pago`, `pendente` |
| due_date | date | nn | |
| paid_date | date | null | |
| recurrence_day | int | null | check: entre 1 e 31 |
| notes | text | null | também guarda **etiquetas de idempotência** (ver 3.3) |
| supplier_id | uuid | null | FK suppliers **set null** |
| client_id | uuid | null | FK clients **set null** |
| google_site | text | null | |
| created_at | timestamptz | now() | |
| source_service_order_id | uuid | null | v5, FK service_orders **set null**: saída gerada por uma OS |
| auxiliary_id | uuid | null | v10, FK auxiliaries **set null**: linha da comissão desse técnico |

> Convenção: linha com `category = 'Pessoal'` e `auxiliary_id` preenchido entra no extrato de comissão do técnico.

---

#### `tenant_sequences` (contadores por tenant)

| nome | tipo | default / nullable | observação |
|---|---|---|---|
| tenant_id | uuid | nn | FK tenants **cascade** |
| sequence_name | text | nn | `os`, `client`, `call` |
| current_value | bigint | nn, `0` | |

PK: `(tenant_id, sequence_name)`.

---

#### `quotes` (orçamentos, v11)

| nome | tipo | default / nullable | observação |
|---|---|---|---|
| id | uuid | PK, gen | |
| tenant_id | uuid | nn | FK tenants **cascade** |
| quote_number | text | null | gerado **no app** (`ORC-00001`). A sequence `quote_number_seq` (v11) existe mas não é usada |
| client_name | text | nn | |
| client_phone, client_cpf, client_address, client_city | text | null | |
| service_category, service_description | text | null | |
| items | jsonb | `'[]'` | |
| subtotal, discount, taxes, total | numeric | `0` | |
| valid_until | date | null | |
| status | text | `'pendente'` | check: `pendente`, `aprovado`, `recusado`, `expirado` |
| origin, notes | text | null | |
| call_id | uuid | null | FK calls **set null** (chamado criado ao aprovar) |
| created_at, updated_at | timestamptz | now() | |
| show_total | boolean | `true` | v12 |
| guarantee | text | null | v14 |
| details | jsonb | null | v29: `{appliance, brand, model, defect, validity_days, visit_date, visit_period, payment_conditions, parts_guarantee[], total_only}` |

---

#### `cash_entries` (lançamentos de caixa: entradas avulsas, boletos, vendas, v11)

| nome | tipo | default / nullable | observação |
|---|---|---|---|
| id | uuid | PK, gen | |
| tenant_id | uuid | nn | FK tenants **cascade** |
| description | text | nn | |
| amount | numeric | nn, `0` | |
| direction | text | nn | check: `entrada`, `saida` |
| entry_type | text | nn, `'avulso'` | check: `avulso`, `boleto`, `venda`, `servico`, `outros` |
| status | text | nn, `'pendente'` | check: `pago`, `pendente`, `cancelado` |
| due_date | date | nn | |
| paid_date | date | null | |
| boleto_code, boleto_bank, notes | text | null | `notes` pode conter `pedido:<shop_order_id>` |
| created_at | timestamptz | now() | |

---

#### `stock_items` (estoque, v21)

`auxiliary_id = null` é o estoque geral (loja). `auxiliary_id = X` é o estoque que o técnico X leva no carro.

| nome | tipo | default / nullable | observação |
|---|---|---|---|
| id | uuid | PK, gen | |
| tenant_id | uuid | nn | FK tenants **cascade** |
| auxiliary_id | uuid | null | FK auxiliaries **cascade** (apagar o técnico apaga o estoque dele) |
| name | text | nn | |
| quantity | integer | nn, `0` | |
| unit_value | numeric | nn, `0` | custo |
| created_at | timestamptz | now() | |
| kind | text | nn, `'peca'` | v32: `peca` ou `maquina` (sem check) |
| sale_value | numeric | nn, `0` | v32, preço de venda |
| brand, model, notes | text | null | v32 |
| equipment_type | text | null | v35 (Geladeira, Freezer…) |
| serial_number | text | null | v35 |
| media | jsonb | nn, `'[]'` | v35: `[{path, video}]` no bucket `chamados-anexos` |
| costs | jsonb | nn, `'[]'` | v39: `[{id, kind: peca\|conserto\|carreto\|outro, description, amount, expense_id}]` |

---

#### `service_order_parts` (peças usadas na OS, v21)

| nome | tipo | default / nullable | observação |
|---|---|---|---|
| id | uuid | PK, gen | |
| service_order_id | uuid | nn | FK service_orders **cascade** |
| stock_item_id | uuid | null | FK stock_items **set null** (o histórico fica mesmo se o item for apagado) |
| item_name | text | nn | |
| quantity | integer | nn, `1` | |
| unit_value, total_value | numeric | nn, `0` | |
| created_at | timestamptz | now() | |

---

#### `service_visits` (atendimentos: cada "Iniciar serviço" abre um, v25)

| nome | tipo | default / nullable | observação |
|---|---|---|---|
| id | uuid | PK, gen | |
| tenant_id | uuid | nn | FK tenants **cascade** |
| call_id | uuid | nn | FK calls **cascade** |
| auxiliary_id | uuid | null | FK auxiliaries **set null** |
| started_at | timestamptz | nn, now() | horário do servidor |
| finished_at | timestamptz | null | null = em andamento |
| outcome | text | null | sem check. Validado em `finish_service_visit` (ver 3.3) |
| notes | text | null | |
| created_at | timestamptz | now() | |

Unique parcial: índice `service_visits_one_open` em `(call_id) where finished_at is null` (no máximo um atendimento aberto por chamado). Trigger: `service_visits_daily_fee` (v40).

---

#### `schedule_blocks` (bloqueios de agenda do técnico, v30)

| nome | tipo | default / nullable | observação |
|---|---|---|---|
| id | uuid | PK, gen | |
| tenant_id | uuid | nn | FK tenants **cascade** |
| auxiliary_id | uuid | null | FK auxiliaries **cascade**. null = todos os técnicos |
| date | date | nn | dia, ou 1º dia se repete |
| all_day | boolean | nn, `false` | |
| start_time, end_time | time | null | null quando `all_day` |
| reason | text | null | |
| repeat_weekly | boolean | nn, `false` | |
| repeat_until | date | null | null = sem fim |
| created_at | timestamptz | now() | |

Índice: `schedule_blocks_tenant_date (tenant_id, date)`.

---

#### `shop_orders` (pedidos da conta Loja: serviço, venda e revenda, v33)

| nome | tipo | default / nullable | observação |
|---|---|---|---|
| id | uuid | PK, gen | |
| tenant_id | uuid | nn | FK tenants **cascade** |
| seq | int | nn | número no ano, calculado **no app** (máx + 1). Exibido como `011-2026` |
| year | int | nn | |
| date | date | nn, `current_date` | |
| status | text | nn, `'pendente'` | sem check (ver 3.3) |
| client_name | text | nn | |
| client_phone, client_address, client_city, client_cep | text | null | |
| validity_days | int | null | |
| brand, model, appliance, serial_number, defect, observations | text | null | |
| visit_date | date | null | |
| visit_time | time | null | |
| visit_notes | text | null | |
| services | jsonb | nn, `'[]'` | `[{description, details, unit, unit_price, quantity}]` |
| parts | jsonb | nn, `'[]'` | `[{description, unit_price, quantity, stock_item_id}]` |
| discount, delivery_fee, freight, other_fees, total | numeric | nn, `0` | |
| payment_conditions | text | null | |
| payment_methods | text[] | nn, `'{}'` | |
| guarantee | text | null | |
| notes | text | null | anotações internas |
| cash_entry_id | uuid | null | FK cash_entries **set null**: pagamento lançado |
| stock_applied | boolean | nn, `false` | se as peças já foram baixadas do estoque |
| created_at, updated_at | timestamptz | now() | |
| kind | text | nn, `'servico'` | v38: `servico`, `venda`, `revenda` (sem check) |
| client_cpf | text | null | v38 |
| owner_name, owner_phone | text | null | v38, revenda: dono do produto |
| owner_amount | numeric | nn, `0` | v38, valor a repassar ao dono |
| card_fee_pct | numeric | nn, `0` | v38 |
| sale_received | boolean | nn, `true` | v38 |
| sale_costs | jsonb | nn, `'[]'` | v39: `[{description, amount}]` |

Unique: `(tenant_id, year, seq)`. Índice: `shop_orders_tenant_date (tenant_id, date desc)`.

---

#### `shop_catalog` (catálogo de serviços da Loja, v33)

| nome | tipo | default / nullable | observação |
|---|---|---|---|
| id | uuid | PK, gen | |
| tenant_id | uuid | nn | FK tenants **cascade** |
| name | text | nn | |
| details, unit | text | null | |
| unit_price | numeric | nn, `0` | |
| created_at | timestamptz | now() | |

---

#### `os_refunds` (devoluções e estornos ao cliente, v34)

| nome | tipo | default / nullable | observação |
|---|---|---|---|
| id | uuid | PK, gen | |
| tenant_id | uuid | nn | FK tenants **cascade** |
| service_order_id | uuid | nn | FK service_orders **cascade** |
| call_id | uuid | null | FK calls **set null** |
| auxiliary_id | uuid | null | FK auxiliaries **set null**: técnico que teve desconto |
| date | date | nn, `current_date` | |
| amount | numeric | nn | valor devolvido |
| reason | text | null | |
| commission_discount | numeric | nn, `0` | descontado da comissão |
| expense_id | uuid | null | FK expenses **set null**: saída "Estorno" |
| commission_expense_id | uuid | null | FK expenses **set null**: lançamento negativo na comissão |
| created_at | timestamptz | now() | |

Índice: `os_refunds_so (service_order_id)`.

---

#### `os_signatures` (assinatura do cliente na OS, v37)

| nome | tipo | default / nullable | observação |
|---|---|---|---|
| service_order_id | uuid | **PK** | FK service_orders **cascade** (uma por OS) |
| tenant_id | uuid | nn | FK tenants **cascade** |
| client_signature | text | nn | imagem PNG (data URL) |
| signed_at | timestamptz | nn, now() | |

---

#### `tecnico_signatures` (assinatura fixa do técnico, v38)

| nome | tipo | default / nullable | observação |
|---|---|---|---|
| auxiliary_id | uuid | **PK** | FK auxiliaries **cascade** |
| tenant_id | uuid | nn | FK tenants **cascade** |
| image | text | nn | PNG |
| updated_at | timestamptz | nn, now() | |

---

#### `fuel_logs` (abastecimentos do técnico, v40)

| nome | tipo | default / nullable | observação |
|---|---|---|---|
| id | uuid | PK, gen | |
| tenant_id | uuid | nn | FK tenants **cascade** |
| auxiliary_id | uuid | nn | FK auxiliaries **cascade** |
| date | date | nn | |
| amount | numeric | nn | valor pago na bomba |
| photo_path | text | null | foto da nota em `chamados-anexos/combustivel/<data>/...` |
| notes | text | null | |
| commission_pct | numeric | nn, `0` | % do técnico no momento do lançamento |
| created_at | timestamptz | now() | |

Índice: `fuel_logs_tenant_date (tenant_id, date desc)`.

---

**Resumo de FKs e comportamento no delete**

| tabela.coluna | → referência | on delete |
|---|---|---|
| profiles.id | auth.users.id | cascade |
| profiles.tenant_id | tenants.id | **restrict** |
| *.tenant_id (todas as demais) | tenants.id | cascade |
| calls.client_id, service_orders.client_id, expenses.client_id | clients.id | set null |
| calls.technician_id | auxiliaries.id | set null |
| calls.created_by | profiles.id | set null |
| calls.return_of_call_id | calls.id | set null |
| service_orders.call_id | calls.id | **cascade** |
| service_orders.team_id | teams.id | set null |
| service_orders.auxiliary_id | auxiliaries.id | set null |
| service_order_items / _auxiliaries / _parts .service_order_id | service_orders.id | cascade |
| service_order_auxiliaries.auxiliary_id | auxiliaries.id | cascade |
| service_order_parts.stock_item_id | stock_items.id | set null |
| auxiliaries.profile_id | profiles.id | set null |
| expenses.supplier_id | suppliers.id | set null |
| expenses.source_service_order_id | service_orders.id | set null |
| expenses.auxiliary_id | auxiliaries.id | set null |
| quotes.call_id | calls.id | set null |
| stock_items.auxiliary_id | auxiliaries.id | cascade |
| service_visits.call_id | calls.id | cascade |
| service_visits.auxiliary_id | auxiliaries.id | set null |
| schedule_blocks.auxiliary_id | auxiliaries.id | cascade |
| shop_orders.cash_entry_id | cash_entries.id | set null |
| os_refunds.service_order_id | service_orders.id | cascade |
| os_refunds.call_id / auxiliary_id / expense_id / commission_expense_id | calls / auxiliaries / expenses | set null |
| os_signatures.service_order_id | service_orders.id | cascade |
| tecnico_signatures.auxiliary_id | auxiliaries.id | cascade |
| fuel_logs.auxiliary_id | auxiliaries.id | cascade |

> Efeito colateral: como `expenses.source_service_order_id` é *set null*, apagar uma OS **não apaga** as saídas automáticas dela. Elas ficam órfãs.

### 3.3 Enums / valores fixos

**`calls.status`** (check `calls_status_check`, versão final da v27)

| valor | significado | quem define |
|---|---|---|
| `agendado` | padrão, aguardando atendimento | app / `finish_service_visit` (remarcado) |
| `aprovado` | serviço aprovado/executado (gera OS) | app / RPC |
| `nao_aprovou` | cliente não aprovou (também `sem_conserto`) | app / RPC |
| `nao_quis_visita` | cliente não quis a visita | app |
| `cancelado` | cancelado | app |
| `pagou_somente_visita` | pagou só a taxa de visita (v15) | app / RPC |
| `retorno` | retorno em garantia (v24) | app / RPC (aprovado ou resolvido com `return_of_call_id`) |
| `orcamento` | técnico avaliou e passou o preço; aguardando o cliente (v27) | RPC |

**`service_visits.outcome`** (sem check; validado em `finish_service_visit` v41 e `tecnico_change_outcome` v34)

| outcome | efeito em `calls.status` |
|---|---|
| `aprovado` | `aprovado` (ou `retorno` se `return_of_call_id`) |
| `resolvido` | só em retorno, com descrição obrigatória → `retorno` |
| `aprovado_reagendado` | exige nova data → `agendado` com nova data/hora |
| `orcamento` | `orcamento` |
| `nao_aprovou` | `nao_aprovou` |
| `sem_conserto` | `nao_aprovou` (o motivo fica na visita) |
| `pagou_somente_visita` | `pagou_somente_visita` |
| `remarcado`, `faltou_peca`, `cliente_ausente`, `outro` | se vier `p_new_date`: `agendado` com nova data/hora. Senão, não muda |

**Outros valores**

| campo | valores | origem |
|---|---|---|
| `profiles.role` | `admin`, `user`, `tecnico` | check (v19). `src/lib/types.ts` ainda tem o tipo antigo `'owner' \| 'secretary'`, que não é usado no banco |
| `auxiliaries.type` | `tecnico`, `dono` | check (v5) |
| `service_orders.service_type` | `proprio`, `terceirizado_saida`, `terceirizado_entrada` | check |
| `service_orders.billing_system` | `metro_linear`, `metro_cubico`, `litros`, `carga`, `valor_fechado`, `metro_quadrado` | check |
| `service_orders.payment_status` | `pago`, `pago_parcial`, `pendente` | check |
| `service_orders.card_type` | `debito`, `credito` | check (v13) |
| `service_orders.payments[].method` | `'Cartão'` (conta em `_os_card_gross`), `PIX`, `Dinheiro`… | convenção |
| `expenses.type` | `fixo`, `avulso` | check |
| `expenses.status` | `pago`, `pendente` | check |
| `expenses.recurrence_day` | 1–31 | check |
| `quotes.status` | `pendente`, `aprovado`, `recusado`, `expirado` | check |
| `cash_entries.direction` | `entrada`, `saida` | check |
| `cash_entries.entry_type` | `avulso`, `boleto`, `venda`, `servico`, `outros` | check |
| `cash_entries.status` | `pago`, `pendente`, `cancelado` | check |
| `stock_items.kind` | `peca`, `maquina` | convenção (sem check) |
| `stock_items.costs[].kind` | `peca`, `conserto`, `carreto`, `outro` | app |
| `shop_orders.kind` | `servico`, `venda`, `revenda` | convenção (sem check) |
| `shop_orders.status` | atuais: `pendente`, `aprovado`, `nao_aprovado`, `enviado` (exibido como "Entregue"), `garantia`. Antigos: `aguardando_aprovacao`, `em_andamento`, `aguardando_pagamento`, `concluido`, `cancelado`. Venda/revenda usa também `cancelado`/`garantia` | app (`src/lib/db/shop-orders.ts`) |
| `tenant_sequences.sequence_name` | `os`, `client`, `call` | triggers |
| Numeração | `CH-00001` (chamado), `OS-00001` (OS), `CLI-0001` (cliente): banco. `ORC-00001` (orçamento) e `NNN-AAAA` (pedido da loja): app | |

**Categorias de `expenses` lançadas pelo banco**

| categoria | gerada por | sinal |
|---|---|---|
| `Peças` | `_sync_os_auto_expenses_core` (`parts_cost`) | + |
| `Uber` | idem (`uber_cost`). Com `uber_reimburse`, a linha vai para o técnico (`auxiliary_id`) como "Reembolso Uber" | + |
| `Taxa Maquininha` | idem (cartão bruto − `card_net_value`) | + |
| `Pessoal` | comissão (`_sync_os_auto_expenses_core`), desconto de estorno, gasolina (parte do técnico), Google Ads do técnico, taxa diária, comissão da taxa de visita | + comissão / − descontos |
| `Estorno` | `register_os_refund` (já pago) | + |
| `Google Ads` | `_sync_call_fees` / `_sync_day_fees` (já pago) | + |
| `Combustível` | `_fuel_company_expense` (parte da empresa, já pago) | + |

**Etiquetas em `expenses.notes`** (idempotência: o banco acha e atualiza ou apaga a própria linha)

| etiqueta | linha |
|---|---|
| `combustivel:<fuel_log_id>` | gasolina (técnico com `auxiliary_id`, empresa sem) |
| `taxa-dia:<aux_id>:<data>` | taxa diária (v40) |
| `agenda-empresa:<call_id>` | Google Ads da empresa por chamado |
| `agenda-empresa-dia:<data>` | Google Ads da empresa por dia (`company_per_day`) |
| `agenda-tecnico-dia:<aux_id>:<data>` | − Google Ads do técnico por dia com agenda |
| `agenda-tecnico:<call_id>` | antiga (v42), por chamado. Removida pela v43 quando pendente |
| `taxa-visita:<call_id>` | comissão sobre taxa de visita |
| `estoque:<stock_item_id>` / `pedido:<shop_order_id>` | lançadas pelo app (conta Loja) |

### 3.4 Diagrama de relacionamentos

```mermaid
erDiagram
    AUTH_USERS ||--|| PROFILES : "id"
    TENANTS ||--o{ PROFILES : "tenant_id"
    TENANTS ||--o{ TEAMS : ""
    TENANTS ||--o{ SERVICE_TYPES : ""
    TENANTS ||--o{ AUXILIARIES : ""
    TENANTS ||--o{ SUPPLIERS : ""
    TENANTS ||--o{ CLIENTS : ""
    TENANTS ||--o{ CALLS : ""
    TENANTS ||--o{ SERVICE_ORDERS : ""
    TENANTS ||--o{ EXPENSES : ""
    TENANTS ||--o{ CASH_ENTRIES : ""
    TENANTS ||--o{ QUOTES : ""
    TENANTS ||--o{ TENANT_SEQUENCES : ""
    TENANTS ||--o{ STOCK_ITEMS : ""
    TENANTS ||--o{ SCHEDULE_BLOCKS : ""
    TENANTS ||--o{ SHOP_ORDERS : ""
    TENANTS ||--o{ SHOP_CATALOG : ""
    TENANTS ||--o{ FUEL_LOGS : ""
    PROFILES |o--o| AUXILIARIES : "profile_id (login do técnico)"
    PROFILES |o--o{ CALLS : "created_by"
    CLIENTS |o--o{ CALLS : "client_id"
    CLIENTS |o--o{ SERVICE_ORDERS : "client_id"
    CLIENTS |o--o{ EXPENSES : "client_id"
    AUXILIARIES |o--o{ CALLS : "technician_id"
    CALLS |o--o{ CALLS : "return_of_call_id"
    CALLS ||--o{ SERVICE_ORDERS : "call_id"
    CALLS ||--o{ SERVICE_VISITS : "call_id"
    CALLS |o--o{ QUOTES : "call_id"
    TEAMS |o--o{ SERVICE_ORDERS : "team_id"
    AUXILIARIES |o--o{ SERVICE_ORDERS : "auxiliary_id"
    SERVICE_ORDERS ||--o{ SERVICE_ORDER_ITEMS : ""
    SERVICE_ORDERS ||--o{ SERVICE_ORDER_AUXILIARIES : ""
    AUXILIARIES ||--o{ SERVICE_ORDER_AUXILIARIES : ""
    SERVICE_ORDERS ||--o{ SERVICE_ORDER_PARTS : ""
    STOCK_ITEMS |o--o{ SERVICE_ORDER_PARTS : "stock_item_id"
    SERVICE_ORDERS ||--o| OS_SIGNATURES : ""
    SERVICE_ORDERS ||--o{ OS_REFUNDS : ""
    SERVICE_ORDERS |o--o{ EXPENSES : "source_service_order_id"
    AUXILIARIES |o--o{ EXPENSES : "auxiliary_id (comissão)"
    SUPPLIERS |o--o{ EXPENSES : "supplier_id"
    OS_REFUNDS }o--o| EXPENSES : "expense_id / commission_expense_id"
    AUXILIARIES |o--o{ STOCK_ITEMS : "auxiliary_id (estoque do carro)"
    AUXILIARIES |o--o{ SERVICE_VISITS : ""
    AUXILIARIES |o--o{ SCHEDULE_BLOCKS : ""
    AUXILIARIES ||--o| TECNICO_SIGNATURES : ""
    AUXILIARIES ||--o{ FUEL_LOGS : ""
    CASH_ENTRIES |o--o{ SHOP_ORDERS : "cash_entry_id"
```

### 3.5 RLS (segurança por linha)

Todas as tabelas têm RLS ligado. "Tenant" = `tenant_id = my_tenant_id()`. "Não-técnico" = `my_role() <> 'tecnico'` (admin/user). Policies sem `FOR` valem para todas as operações e reaproveitam o `USING` como `WITH CHECK`.

| tabela | operação | regra (estado final) | policy / migration |
|---|---|---|---|
| tenants | SELECT | só o próprio tenant (`id = my_tenant_id()`) | `own_tenant` (schema) |
| tenants | UPDATE | só o próprio tenant | `own_tenant_update` (v6) |
| tenants | INSERT/DELETE | **nenhuma policy**: só service role (scripts e `api/admin`) | – |
| profiles | SELECT | todos os perfis do tenant (inclusive o técnico, para ver o nome de quem agendou) | `own_profile` (v20) |
| profiles | UPDATE | só o próprio perfil (`id = auth.uid()`) | `own_profile_update` (schema) |
| profiles | INSERT/DELETE | nenhuma (trigger `handle_new_user` security definer, admin API) | – |
| teams, service_types, suppliers, tenant_sequences | ALL | tenant. **Sem restrição para técnico** | `tenant_isolation` (schema) |
| clients | SELECT | tenant | `clients_select` (v22) |
| clients | INSERT/UPDATE/DELETE | tenant e não-técnico | `clients_insert/update/delete` (v22) |
| auxiliaries | SELECT | tenant | `auxiliaries_select` (v22) |
| auxiliaries | INSERT/UPDATE/DELETE | tenant e não-técnico | v22 |
| calls | SELECT | tenant e (não-técnico **ou** `technician_id = my_auxiliary_id()`) | `calls_select` (v22) |
| calls | INSERT, DELETE | tenant e não-técnico | v22 |
| calls | UPDATE | tenant e não-técnico. O técnico **não edita** chamado; muda status só via RPC | `calls_update` (v26) |
| service_orders | SELECT/INSERT/UPDATE | tenant e (não-técnico ou `call_id` de um chamado do técnico) | v22 |
| service_orders | DELETE | tenant e não-técnico | v22 |
| service_order_items | ALL | OS visível pela regra acima | `service_order_items_all` (v22) |
| service_order_auxiliaries | ALL | idem | `service_order_auxiliaries_all` (v22) |
| service_order_parts | ALL | idem | `service_order_parts_all` (v22) |
| expenses | SELECT | tenant e (não-técnico ou `auxiliary_id = my_auxiliary_id()`): o técnico só vê o próprio extrato | `expenses_select` (v22) |
| expenses | INSERT/UPDATE/DELETE | tenant e não-técnico | v22 |
| quotes | ALL | `tenant_id = (select tenant_id from profiles where id = auth.uid())` | `tenant_quotes` (v11) |
| cash_entries | ALL | idem | `tenant_cash_entries` (v11) |
| stock_items | ALL (4 policies) | tenant e (não-técnico ou `auxiliary_id = my_auxiliary_id()`). O técnico só vê e edita o estoque dele e **não vê** o estoque geral (`auxiliary_id null`) | `stock_items_*` (v22) |
| service_visits | SELECT | tenant e (não-técnico ou chamado do técnico) | `service_visits_select` (v25) |
| service_visits | ALL (escrita) | tenant e não-técnico. O técnico grava só via `start/finish_service_visit` | `service_visits_write` (v25) |
| schedule_blocks | SELECT | tenant | v30 |
| schedule_blocks | ALL (escrita) | tenant e não-técnico | `schedule_blocks_write` (v30) |
| shop_orders, shop_catalog | ALL | tenant | v33 |
| os_refunds | SELECT | tenant e (não-técnico ou `auxiliary_id = my_auxiliary_id()`) | v34 |
| os_refunds | escrita | **nenhuma policy**: só `register_os_refund` / `undo_os_refund` | – |
| os_signatures | ALL | tenant e (não-técnico ou OS de chamado do técnico) | `os_signatures_all` (v37) |
| tecnico_signatures | SELECT | tenant | v38 |
| tecnico_signatures | ALL (escrita) | tenant e (não-técnico ou a própria assinatura) | v38 |
| fuel_logs | SELECT | tenant e (não-técnico ou os próprios) | v40 |
| fuel_logs | escrita | **nenhuma policy**: só `register_fuel` / `delete_fuel` | – |
| storage.objects (`tenant-logos`) | SELECT | público | `tenant_logo_select` (v8) |
| storage.objects (`tenant-logos`) | INSERT/UPDATE/DELETE | qualquer `authenticated` (sem filtro por tenant) | v8 |

**Restrições do papel `tecnico`**

- **Chamados:** vê só os chamados com `technician_id = my_auxiliary_id()`. Não cria, não edita (v26) e não apaga. O status muda só pelas RPCs `start_service_visit`, `finish_service_visit` e `tecnico_change_outcome`, que usam o relógio do servidor e validam a transição.
- **OS:** pode criar e editar a OS dos próprios chamados, com itens, peças, auxiliares e assinatura do cliente, mas não apaga. Ao salvar, a RPC `sync_os_auto_expenses` **recalcula `after_hours` pela regra do banco**. Só o gestor pode marcar ou desmarcar à mão (ex.: feriado).
- **Financeiro:** só lê as linhas de `expenses` com o próprio `auxiliary_id` (o extrato de comissão). Toda escrita vem de funções `security definer`.
- **Cadastros:** lê clientes e auxiliares, mas não cria, edita nem apaga. Lê todos os perfis do tenant (desde a v20).
- **Estoque:** só o próprio (`stock_items.auxiliary_id`).
- **Agenda, visitas, estornos e combustível:** só leitura dos próprios registros. Bloqueios de agenda são só leitura.
- **Limitação:** `teams`, `service_types`, `suppliers` e `tenant_sequences` mantêm `tenant_isolation` para ALL. Pelo banco, o técnico **pode escrever** nessas tabelas; só a interface impede.
- **Service role:** as rotas `src/app/api/master/*` e `src/app/api/admin/*` usam o client admin, que **ignora o RLS** (visão consolidada de todos os tenants e criação de usuários/tenants).
- **Histórico:** a v19 introduziu essas regras. O `emergency_rollback_v19.sql` as desfez temporariamente e a v22 as reaplicou de forma idempotente.

### 3.6 Funções (RPC) e triggers

Tipo: **RPC** = chamada pelo app via `supabase.rpc` (grant para `authenticated`). **Trigger** = função de trigger. **Interna** = helper sem grant (`revoke … from public, anon, authenticated`) ou só chamada por outras funções. Coluna "Migration" = última versão que define a função.

**Numeração (CH-/OS-/CLI-) e usuários**

| nome | tipo | o que faz | migration |
|---|---|---|---|
| `next_tenant_sequence(uuid, text)` | interna | incrementa e devolve o contador por tenant em `tenant_sequences` | schema |
| `generate_os_number()` / trigger `set_os_number` | trigger (before insert em `service_orders`) | preenche `os_number = 'OS-' + lpad(seq 'os', 5)` | schema |
| `generate_client_code()` / trigger `set_client_code` | trigger (before insert em `clients`) | `code = 'CLI-' + lpad(seq 'client', 4)` | schema |
| `generate_call_number()` / trigger `set_call_number` | trigger (before insert em `calls`) | `call_number = 'CH-' + lpad(seq 'call', 5)`. A v4 também numerou os chamados antigos | v4 |
| `handle_new_user()` / trigger `on_auth_user_created` | trigger (after insert em `auth.users`, security definer) | cria o `profiles` a partir de `raw_user_meta_data` (`tenant_id`, `name`, `role`) | schema |
| `my_tenant_id()`, `my_role()`, `my_auxiliary_id()` | helper RLS | ver 3.1 | schema / v19 |

**Chamados e atendimentos do técnico**

| nome | tipo | o que faz | migration |
|---|---|---|---|
| `_can_work_call(p_call_id)` | interna | valida tenant e técnico designado. Devolve a linha do chamado | v25 |
| `start_service_visit(p_call_id)` | RPC | abre um `service_visits` com `now()` do servidor. Se já houver um aberto, devolve esse | v25 |
| `finish_service_visit(p_call_id, p_outcome, p_notes, p_new_date, p_new_time)` | RPC | fecha o atendimento aberto com o outcome e aplica a transição de status (tabela em 3.3). `aprovado_reagendado` exige data; `resolvido` só em retorno e com descrição. A versão de 4 argumentos foi removida na v38 | v41 |
| `tecnico_change_outcome(p_call_id, p_status)` | RPC | o técnico corrige o resultado de um chamado encerrado (`aprovado`, `orcamento`, `nao_aprovou`, `pagou_somente_visita`, `agendado`). Com OS já lançada, só aceita `aprovado`. Também ajusta o outcome da última visita | v34 |
| `_after_hours_of(p_service_order_id)` | interna | calcula "fora do horário" pela ordem: 1) data + hora **agendada**; 2) início do 1º atendimento; 3) data ao meio-dia; 4) criação da OS. Domingo = fora. Sábado sem horário configurado = fora. Usa `call_form_config.business_hours` (padrão 08–18) | v31 |
| `compute_after_hours(p_service_order_id)` | RPC (grant, não usada pelo app hoje) | confere o tenant e chama `_after_hours_of` | v31 |

**Comissões e saídas automáticas da OS**

| nome | tipo | o que faz | migration |
|---|---|---|---|
| `_sync_auto_expense(tenant, so, category, aux, amount, due, description)` | interna | upsert ou delete idempotente de uma saída da OS (chave: `source_service_order_id` + `category` + `auxiliary_id`). Valor ≤ 0 apaga a linha | v23 |
| `_os_card_gross(service_orders)` | interna (sql immutable) | total pago em cartão: soma de `payments[method='Cartão']`. No formato antigo, `total_value` se `card_net_value` não for null | v27 |
| `_sync_os_auto_expenses_core(p_service_order_id)` | interna | lança **Peças**, **Uber** (empresa, ou reembolso ao técnico se `uber_reimburse`), **Taxa Maquininha** (cartão − líquido) e **comissão "Pessoal"**. Comissão = % × (total − peças − Uber − taxa), ou × (serviço do retorno − Uber − taxa) em retorno. Usa a % fora do horário se `after_hours`. Não lança comissão em retorno sem serviço cobrado nem com cartão pendente. Remove a comissão de técnico trocado | v45 |
| `sync_os_auto_expenses(p_service_order_id)` | RPC | confere o tenant e o técnico. Se quem chama é técnico, recalcula `after_hours`. Depois chama o core | v31 |
| `_sync_visit_fee_commission(calls)` | interna | com `visit_fee_commission` e status `pagou_somente_visita`, lança "Comissão taxa de visita" = % × `visit_fee` (etiqueta `taxa-visita:`). Ajusta ou remove enquanto pendente | v44 |
| `_calls_visit_fee_trigger()` / trigger `calls_visit_fee_commission` | trigger (after insert, update of status/visit_fee/technician_id/scheduled_date/date, ou delete em `calls`) | chama a função acima. No delete, apaga a linha pendente | v44 |

**Estorno e devolução**

| nome | tipo | o que faz | migration |
|---|---|---|---|
| `register_os_refund(p_service_order_id, p_amount, p_reason, p_date)` | RPC (não-técnico) | valida o teto (soma ≤ total da OS) e o cartão confirmado. Lança a saída "Estorno" (paga) e um desconto negativo na comissão do técnico, proporcional à mesma % (limitado ao que restou). Grava `os_refunds` | v34 |
| `undo_os_refund(p_refund_id)` | RPC (não-técnico) | apaga a devolução e as duas saídas ligadas | v34 |

**Estoque**

Não há função de banco. A baixa e a devolução de estoque (`stock_items.quantity`), `service_order_parts` e `shop_orders.stock_applied` são feitas pelo app (`src/lib/db/stock.ts`, `loja.ts`, `shop-orders.ts`), sujeitas ao RLS.

**Combustível e taxas (Eletromark)**

| nome | tipo | o que faz | migration |
|---|---|---|---|
| `register_fuel(p_amount, p_date, p_photo_path, p_notes, p_auxiliary_id)` | RPC | o técnico lança o próprio abastecimento, ou o gestor lança por um técnico. Grava `fuel_logs`, o desconto "Gasolina (X% sua parte)" na comissão (−%) e a parte da empresa | v46 |
| `_fuel_company_expense(fuel_logs)` | interna | saída "Combustível" (já paga) = valor × (100 − %). Idempotente | v46 |
| `delete_fuel(p_id)` | RPC | apaga o abastecimento e as linhas `combustivel:<id>`, desde que a parte do técnico não esteja paga. Devolve `photo_path` para o app apagar o arquivo | v46 |
| `_apply_daily_tech_fee()` / trigger `service_visits_daily_fee` | trigger (after insert em `service_visits`) | no 1º atendimento do dia, lança − `daily_tech_fee.amount` na comissão (`taxa-dia:`). **Inativo hoje** (a chave foi removida na v42) | v40 |
| `_sync_call_fees(calls)` | interna | Google Ads da empresa **por chamado** (`agenda-empresa:`, já pago), se `company_per_day` estiver desligado. Retorno não cobra. Remove a linha antiga do técnico por chamado (v42) | v43 |
| `_sync_day_fees(tenant, aux, day)` | interna | − `tecnico_amount` **por técnico por dia** com chamado agendado (`agenda-tecnico-dia:`) e, se `company_per_day`, o Google Ads da empresa por dia (`agenda-empresa-dia:`) | v43 |
| `_calls_fee_trigger()` / trigger `calls_fees` | trigger (after insert, update of technician_id/scheduled_date/date/return_of_call_id/contact_name, ou delete em `calls`) | chama `_sync_call_fees` e `_sync_day_fees` para o dia e técnico novos e antigos. Cancelado continua cobrando | v43 |

**Loja e pedidos**

Não há função de banco. A numeração `seq/year`, os lançamentos em `cash_entries`/`expenses` (taxa da maquininha, custos da venda, repasse da revenda) e a baixa de estoque são feitos no app (`src/lib/db/shop-orders.ts`, `loja.ts`).

**Dashboard e relatórios**

Não há RPC de estatística. Os indicadores (`DashboardStats`), relatórios e o resumo do dia são agregados no cliente a partir de `select`s (`src/lib/db/dashboard.ts`, `reports.ts`, `app/resumo-dia`, `app/relatorio-chamados`). A visão master usa a service role (`api/master/*`).

### 3.7 Storage

| bucket | público | criado em | conteúdo (caminhos) | usado em |
|---|---|---|---|---|
| `tenant-logos` | sim | v8 (com policies) | `{tenant_id}/logo.{ext}` (logo da empresa); `{tenant_id}/origin-{origem}-{timestamp}.png` (logo por origem, `origin_branding`) | `configuracoes/page.tsx`, `OnboardingWizard.tsx` |
| `chamados-anexos` | sim (usa `getPublicUrl`) | **sem script no repo** (criado no painel) | `{call_id}/{timestamp}_{arquivo}`: anexos do chamado e fotos do atendimento (início, encerramento, resolvido, finalizar OS). Só as fotos com timestamp ≥ início do atendimento entram na OS/PDF (`service-photos.ts`) | `chamados/novo`, `chamados/[id]`, `chamados/[id]/finalizar`, `ServiceTimer`, `TecnicoCallView` |
| ″ | | | `pedido-{shop_order_id}/{timestamp}_{arquivo}`: fotos do pedido da Loja | `pedidos/[id]/page.tsx` |
| ″ | | | `estoque-{stock_item_id}/{timestamp}_{arquivo}`: fotos e vídeos do equipamento (`stock_items.media`) | `src/lib/db/loja.ts` |
| ″ | | | `combustivel/{data}/{timestamp}_{arquivo}`: foto da nota do abastecimento (`fuel_logs.photo_path`) | `src/lib/db/fuel.ts` |

Assinaturas (empresa, técnico, cliente) **não** vão para o Storage. Ficam como PNG data URL em `call_form_config.document_signature`, `tecnico_signatures.image` e `os_signatures.client_signature`.

### 3.8 Ordem das migrations

| versão | resumo |
|---|---|
| schema | tabelas base (tenants, profiles, teams, service_types, auxiliaries, suppliers, clients, calls, service_orders, service_order_items, expenses, tenant_sequences); numeração OS/CLI/CH; trigger de signup; `my_tenant_id()`; RLS `tenant_isolation` |
| v2 | calls: contact_name, scheduled_time, service_category, call_address |
| v3 | status `nao_aprovou`; colunas extras de calls e OS; tipos de serviço padrão |
| v4 | calls: cidade, bairro, `call_number` + trigger CH- e numeração retroativa; itens da OS com category/sub_options/notes; novas categorias de serviço |
| v5 | `tenants.enable_commissions`; `auxiliaries.type` (tecnico/dono); tabela `service_order_auxiliaries`; `expenses.source_service_order_id` |
| v6 | policy UPDATE em tenants |
| v7 | tenants.cnpj/phone; `auxiliaries.is_default` |
| v8 | bucket `tenant-logos` + policies de storage |
| v9 | calls: contact_cpf, solicitante, driver |
| v10 | comissão paga (`service_order_auxiliaries.paid/paid_at`); `expenses.auxiliary_id` |
| v11 | `tenants.origin_branding`; tabelas `quotes` e `cash_entries`; sequence `quote_number_seq` |
| v12 | `quotes.show_total` |
| v13 | OS: team_name, card_type, card_fee_pct (Millenium) |
| v14 | `quotes.guarantee` |
| v15 | Rodrigues: `calls.device_brand`, status `pagou_somente_visita`, `parts_cost`, garantia 6m/1a |
| v16 | `tenants.address` (+ dados da Rodrigues) |
| v17 | `calls.visit_fee` |
| v18 | `calls.appliance_type`; `service_orders.installments` |
| v19 | papel `tecnico`; `auxiliaries.profile_id`; `calls.technician_id`; `my_role()`, `my_auxiliary_id()`; RLS por técnico |
| v20 | `calls.created_by`; o técnico volta a ler todos os perfis |
| v21 | estoque: `stock_items`, `service_order_parts` + RLS |
| v22 | reaplica as policies de técnico (depois do `emergency_rollback_v19`) de forma idempotente |
| v23 | endereço completo (número, complemento, referência); `card_net_value`; `_sync_auto_expense` + `sync_os_auto_expenses` (Peças, Maquininha, Comissão) |
| v24 | status `retorno`; `return_of_call_id`, `return_parts_paid`; retorno sem comissão |
| v25 | comissão fora do horário (`percentage_after_hours`, `after_hours`); `service_visits`; `start/finish_service_visit`; `compute_after_hours` |
| v26 | o técnico não edita chamados (`calls_update` só não-técnico) |
| v27 | status `orcamento`; `payments` jsonb (pagamento dividido); `_os_card_gross`; comissão sobre o líquido e espera pelo cartão |
| v28 | `uber_cost` + saída "Uber" e desconto na base da comissão |
| v29 | `quotes.details`; `calls.device_model` |
| v30 | `schedule_blocks`; `calls.duration_minutes` |
| v31 | fora do horário pelo horário **agendado** (`_after_hours_of`); `_sync_os_auto_expenses_core`; `tecnico_change_outcome`; `no_guarantee_reason`; recálculo das comissões pendentes |
| v32 | `stock_items`: kind, sale_value, brand, model, notes (conta Loja) |
| v33 | conta Loja: `shop_orders`, `shop_catalog` |
| v34 | `return_service_value`; `os_refunds` + `register_os_refund` / `undo_os_refund`; outcomes `sem_conserto` e `faltou_peca`; o técnico pode voltar para `agendado` |
| v35 | `stock_items`: equipment_type, serial_number, media (repete a v32) |
| v36 | `service_orders.parts_guarantee` |
| v37 | `os_signatures` (assinatura do cliente) |
| v38 | `tecnico_signatures`; outcome `aprovado_reagendado` (+ `p_new_time`); `shop_orders` venda/revenda (kind, client_cpf, owner_*, card_fee_pct, sale_received) |
| v39 | `stock_items.costs`; `shop_orders.sale_costs` |
| v40 | `fuel_logs` + `register_fuel` / `delete_fuel` (com reembolso); taxa diária (`_apply_daily_tech_fee`); liga para a Eletromark |
| v41 | outcome `resolvido` (retorno) |
| v42 | Google Ads por chamado (`_sync_call_fees`, trigger `calls_fees`); desliga `daily_tech_fee` |
| v43 | desconto do técnico do Google Ads **por dia** (`_sync_day_fees`); opção `company_per_day` |
| v44 | comissão sobre a taxa de visita (`_sync_visit_fee_commission`, trigger); `commission_settlement = 'dia'` |
| v45 | `uber_reimburse`: Uber volta para o técnico no acerto |
| v46 | gasolina **sem reembolso**: parte da empresa vira "Combustível" e o técnico só tem o desconto da %; converte os lançamentos antigos |

**Scripts avulsos (não fazem parte da cadeia de migrations)**

| arquivo | tipo | o que faz |
|---|---|---|
| `migration_import.sql` | carga de dados | importa dados dos tenants Líder e Millenium (equipes, fornecedores, clientes, chamados, OS…) |
| `add_tenant_desentupidora_especial_bh.sql`, `add_tenant_desentupidora_hs.sql`, `add_tenant_hs_hidraulica.sql`, `add_tenant_rodrigues_refrigeracao.sql`, `add_tenant_eletromark.sql` | seed de cliente | criam o tenant, os tipos de serviço e o perfil admin (a Eletromark já com `rodrigues_custom`, `business_hours` e `document_header`) |
| `add_tenant_rodrigues_loja.sql`, `add_tenant_eletromark_loja.sql` | seed de cliente | contas Loja (`loja_mode: true`) |
| `add_tecnico_rodrigues.sql`, `add_tecnico_romulo.sql` | seed | cria o login do técnico (profile `tecnico` + auxiliary) e copia o estoque |
| `copy_stock_victor_to_all.sql`, `loja_rodrigues_pecas_lote1.sql` | dados | copia o estoque entre técnicos; cadastra um lote de peças na Loja |
| `delete_tecnico_teste.sql`, `eletromark_zerar_testes.sql` | limpeza | apaga um técnico de teste; zera os dados de teste da Eletromark (devolve as peças ao estoque e reinicia a numeração) |
| `enable_rodrigues_custom.sql`, `enable_millenium_custom_os.sql`, `set_business_hours_rodrigues.sql`, `set_nome_dono.sql`, `novo_ambiental_canais.sql`, `eletromark_aparelhos_servicos.sql`, `eletromark_google_ads_25.sql`, `eletromark_google_ads_por_dia.sql` | config | ligam ou ajustam chaves de `call_form_config` (e tipos de serviço) |
| `set_nome_gestor_rodrigues.sql`, `link_debora_to_existing_especial_bh.sql`, `confirm_user_email.sql`, `reset_user_password.sql` | utilitário | ajustes pontuais em `profiles` e `auth.users` |
| `fix_quotes_colunas.sql` | correção | garante `quotes.guarantee`, `show_total`, `details` e recarrega o cache do PostgREST |
| `emergency_rollback_v19.sql` | correção (superada) | voltou temporariamente para `tenant_isolation` simples; a v22 reaplicou as regras do técnico |

---

## 4. Autenticação e perfis

### 4.1 Login e sessão

| Peça | Arquivo | O que faz |
|---|---|---|
| Cliente browser | `src/lib/supabase/client.ts` | `createBrowserClient(NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY)`. Quase todo o app é client component e fala direto com o Supabase por ele (RLS protege). |
| Cliente server | `src/lib/supabase/server.ts` | `createServerClient` com `cookies()` de `next/headers` (`setAll` em try/catch para server components). Usado em `src/app/api/chat/route.ts`. |
| Proxy | `src/proxy.ts` | `export async function proxy()` com `matcher: ['/', '/dashboard/:path*']`. Cria o server client sobre os cookies da request, chama `auth.getUser()` (o que renova o token) e: sem usuário em `/dashboard*` → redirect `/`; com usuário em `/` → redirect `/dashboard`. Não verifica papel nem tenant. |
| Login | `src/app/page.tsx` | `signInWithPassword`. "Esqueci a senha" usa `resetPasswordForEmail(email, { redirectTo: origin + '/redefinir-senha' })`. Se o link de convite/recuperação cair na raiz (`?code=` ou `#access_token/type=invite|recovery`), encaminha para `/redefinir-senha` mantendo os parâmetros. |
| Redefinir senha | `src/app/redefinir-senha/page.tsx` | `?code=` → `exchangeCodeForSession` (PKCE); sem code, usa `getSession()` (fluxo antigo por hash). Depois `auth.updateUser({ password })` (mínimo 6 caracteres). Também é o "Trocar senha" do menu (`layout.tsx`). |
| Logout | `src/app/dashboard/layout.tsx` (`handleLogout`) | `auth.signOut()` + `window.location.href = '/'`. |

### 4.2 Criação de usuários e rotas administrativas

- **Fluxo usado na prática:** criar o usuário no painel do Supabase (Authentication → Users, "Auto Confirm User") e rodar um SQL de `supabase/` (`add_tenant_*.sql`, `add_tecnico_*.sql`) que insere em `profiles` e liga `auxiliaries.profile_id`.
- **Trigger `handle_new_user`** (`supabase/schema.sql`): no signup, se `raw_user_meta_data.tenant_id` existir, cria o `profiles` com `name` e `role` (padrão `user`).
- **`/api/admin/tenants`** e **`/api/admin/users`**: usam `SUPABASE_SERVICE_ROLE_KEY` (client sem sessão) e exigem o header `x-admin-secret` igual a `ADMIN_SECRET`. `users` POST chama `auth.admin.createUser({ email_confirm: true, user_metadata: { tenant_id, name, role } })` (o trigger cria o profile); GET lista os profiles e busca os e-mails com `auth.admin.getUserById`; DELETE chama `auth.admin.deleteUser`. A UI não chama essas rotas: o uso é por script ou curl.
- **Master:** `/api/master/summary` e `/api/master/tenant/[slug]` leem a sessão por cookie (`createServerClient`) e só respondem se `user.email` estiver em `MASTER_EMAILS` (env, separada por vírgula; há um e-mail padrão fixo no código como fallback). Depois disso usam o service role para ler todos os tenants. No client, `layout.tsx` compara com a constante fixa `MASTER_EMAIL` só para mostrar o item "Painel Master". As páginas `/dashboard/master*` voltam para `/dashboard` quando a API responde 403.
- **Variáveis de ambiente:** `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `ADMIN_SECRET`, `MASTER_EMAILS`, `GEMINI_API_KEY`.

### 4.3 Modelo de perfis

| Tabela/coluna | Significado |
|---|---|
| `tenants` | Empresa cliente (`slug`, `name`, `logo_url`, `primary_color`, `call_origins[]`, `enable_commissions`, `cnpj`, `phone`, `address`, `origin_branding`, **`call_form_config` jsonb** com as flags por cliente). |
| `profiles` | 1:1 com `auth.users`: `tenant_id`, `name`, `role`, `active`. `role` aceita `'admin' \| 'user'` (schema.sql) e `'tecnico'` a partir da `migration_v19.sql`. Na prática o app só distingue **`tecnico`** de "não técnico": `admin` e `user` têm o mesmo acesso. |
| `auxiliaries` | Quem recebe comissão: `name`, `percentage`, `type` (`'tecnico' \| 'dono' \| 'auxiliar'`) e, desde a v19, `profile_id` (ligação com o login do técnico). `calls.technician_id` aponta para `auxiliaries.id`. |
| Funções RLS | `my_tenant_id()` (schema.sql), `my_role()` e `my_auxiliary_id()` (migration_v19.sql). |
| Conta Loja | **Não é um papel.** É um tenant separado (`rodrigues-loja`, `eletromark-loja`) com `call_form_config.loja_mode = true`. O isolamento é o RLS comum por tenant. |
| `src/lib/types.ts` | Tem `UserRole = 'owner' \| 'secretary'`, um tipo legado que nenhum arquivo importa. |

### 4.4 `src/lib/tenant-context.tsx`

- **Carrega** (client-side, uma vez no `useEffect`): `auth.getUser()` → `profiles(tenant_id, role, name)` → `tenants(id, slug, name, logo_url, primary_color, call_origins, enable_commissions, cnpj, phone, address, origin_branding, call_form_config)`.
- **Expõe via `useTenant()`:** `tenant: Tenant | null`, `loading`, `updateTenant(patch)` (atualização otimista após salvar em Configurações), `profileRole`, `isTecnico` (`profileRole === 'tecnico'`) e `profileName`.
- **Tipagem de `call_form_config`:** `simplified`, `millenium_custom_os`, `vertical`, `rodrigues_custom`, `business_hours`, `fuel_logs`, `daily_tech_fee`, `call_fees`, `owner_name`, `commission_settlement`, `uber_reimburse`, `visit_fee_commission`, `appliance_types`. Flags lidas como `any` e que **não estão na interface**: `loja_mode`, `custom_channels`, `novo_ambiental`, `document_header`, `document_signature`.
- O provider é montado em `src/app/dashboard/layout.tsx`. Páginas fora do dashboard (`resumo-dia`, `relatorio-chamados`) buscam o profile e o tenant por conta própria.

### 4.5 Onde mora a regra "quem vê o quê" (em camadas)

**(1) Banco / RLS: a única barreira real.** O `schema.sql` define a policy `tenant_isolation` (`tenant_id = my_tenant_id()`) em todas as tabelas. A `migration_v19.sql` reescreve as policies: com `my_role() = 'tecnico'`, o usuário só lê e edita `calls` em que `technician_id = my_auxiliary_id()` (sem criar nem excluir), só as OS desses chamados, só as próprias comissões e despesas, e fica sem acesso a clientes, fornecedores, financeiro e configurações. Migrations seguintes (v21 estoque, v22 e outras) repetem o padrão `my_role() <> 'tecnico' or … = my_auxiliary_id()`. O detalhamento das policies está na seção de RLS, escrita por outro agente.

**(2) Navegação em `src/app/dashboard/layout.tsx`:**

| Constante / trecho | Conteúdo / regra |
|---|---|
| `mainNav` | Início, Chamados, Financeiro (barra inferior do celular, com o FAB "Novo" → `/dashboard/chamados/novo`) |
| `moreNav` | Orçamentos, Assistente, Relatórios, Clientes, Fornecedores, Comissões (`/auxiliares`), Configurações (drawer "Mais" e sidebar) |
| `ESTOQUE_NAV_ITEM`, `TEMPO_NAV_ITEM` | Entram em `moreNav`/sidebar só se `call_form_config.rodrigues_custom === true` |
| `tecnicoNav` | Início, Chamados, Comissão, Estoque, Ajustes (`/conta`) quando `isTecnico` |
| `lojaNav` | Início, Pedidos, Estoque, Financeiro, Ajustes (`/configuracoes`) quando `isLojaMode(tenant)` |
| Master | Item "Painel Master" acrescentado se `user.email === MASTER_EMAIL` (constante fixa no client) |
| Prioridade | `isTecnico` → `tecnicoNav`; senão `isLojaMode` → `lojaNav`; senão nav completa (+Rodrigues, +Master) |
| `TECNICO_ALLOWED_PREFIXES` | `['/dashboard/chamados','/dashboard/comissao','/dashboard/estoque','/dashboard/conta']`: o técnico fora desses prefixos (e de `/dashboard`) vai para `/dashboard` via `router.replace`. Também redireciona `chamados/novo` → lista e `chamados/[id]/(editar\|romaneio\|nova-os)` → detalhe |
| `LOJA_ALLOWED_PREFIXES` (`src/lib/loja.ts`) | `['/dashboard/pedidos','/dashboard/estoque','/dashboard/financeiro','/dashboard/configuracoes']`, com o mesmo `router.replace('/dashboard')` |
| Outros | Onboarding (`OnboardingWizard`) nunca aparece para técnico nem Loja. Páginas `/imprimir` usam o layout "papel" (sem nav); `/imprimir` e `/romaneio` forçam o tema claro |

**(3) Checagens por página/componente:**

| Checagem | Onde | Efeito |
|---|---|---|
| `isLojaMode(tenant)` | `dashboard/page.tsx`, `estoque/page.tsx`, `pedidos/page.tsx`, `financeiro/page.tsx`, `configuracoes/page.tsx`, `MoneyInput.tsx` | Troca a tela inteira (`LojaHome`, `LojaEstoque`), bloqueia Pedidos para quem não é Loja, categorias `LOJA_CATEGORIES`, Configurações reduzidas |
| `isTecnico` | `dashboard/page.tsx` (→ `TecnicoHome`), `chamados/page.tsx` (fila), `chamados/[id]/page.tsx` (→ `TecnicoCallView`), `chamados/[id]/editar` (campos travados, sem `after_hours`), `chamados/[id]/finalizar` (só técnico), `estoque` ("Meu Estoque"), `tempo-servico` (bloqueia), `conta` (assinatura), `PaymentLinesEditor` (`showNet` só para o dono) | Visão restrita do técnico |
| `rodrigues_custom` (`isRodrigues`, `isRodriguesOwner = isRodrigues && !isTecnico`) | ~20 arquivos (ver seção 8) | Liga o "pacote Rodrigues" |
| `millenium_custom_os` | `chamados/novo`, `[id]/editar`, `[id]/nova-os`, `[id]/imprimir`, `auxiliares`, `service-config.getServiceConfig` | OS da Millenium |
| `isNovoAmbiental(tenant)` | `relatorios/page.tsx`, `lib/channels.ts` | Relatório por filtros e canal Google Maps |
| `enable_commissions` | `auxiliares/page.tsx`, `configuracoes/page.tsx` | Módulo de comissões ligado/desligado |
| `useTecnicoQueue` / `computeLocks` (`lib/tecnico-queue.ts`) | Chamados e Início do técnico | Cadeado na fila. É regra de tela: o RLS ainda deixa ler os próprios chamados |
| Master | `dashboard/master/*` + APIs | 403 → redirect |

---

---

## 5. Fluxo do chamado (ponta a ponta)

> Convenções usadas nesta seção
>
> - **Fluxo genérico**: qualquer tenant sem `call_form_config.rodrigues_custom` (desentupidoras, Millenium, Novo Ambiental etc.). O gestor faz tudo pelas telas de chamado/OS; não existe login de técnico, nem RPCs de visita, nem cálculo de comissão no banco.
> - **Fluxo Rodrigues/Eletromark**: tenants com `call_form_config.rodrigues_custom = true` (Rodrigues Refrigeração, `enable_rodrigues_custom.sql`; Eletromark, `add_tenant_eletromark.sql`, que também liga `rodrigues_custom`). Tem papel `tecnico` (RLS da `migration_v19/v22/v26`), fila com cadeado, visitas com cronômetro (`service_visits`), OS completada pelo técnico e saídas automáticas calculadas no banco (`sync_os_auto_expenses`). A Eletromark liga flags extras: `fuel_logs`, `call_fees`, `visit_fee_commission`, `commission_settlement = 'dia'`, `uber_reimburse` (v40–v46).
> - Colunas usadas pelo front mas **não criadas** em nenhum `.sql` versionado: `tenants.call_form_config`, `calls.call_channel`, `calls.call_time`, `cash_entries.client_id` (provavelmente foram criadas direto no painel do Supabase).

### 5.1 Criação do chamado

**Arquivos:** `src/app/dashboard/chamados/novo/page.tsx` (formulário principal, ~1.900 linhas), `src/lib/db/calls.ts` (`createCall`, `searchCallContacts`), `src/lib/db/clients.ts` (`createClient_`), `src/components/ScheduleFields.tsx`, `src/components/AddressExtraFields.tsx`, `src/components/StockPartPicker.tsx`, `src/components/PaymentLinesEditor.tsx`, `src/components/AfterHoursToggle.tsx`, `src/lib/channels.ts`, `src/lib/use-call-origins.ts`, `src/lib/recent-visit-fees.ts`.

**Quem pode criar:** RLS `calls_insert` (v19/v22) exige `tenant_id = my_tenant_id() and my_role() <> 'tecnico'` — técnico nunca cria chamado.

**Passos de `handleSubmit` (novo/page.tsx):**

1. Validação: nome do contato ou cliente cadastrado; no genérico, ao menos uma **origem** (`origins[]`, vinda de `tenants.call_origins` via `useCallOrigins`). Rodrigues grava sempre `origin = 'Direto'`.
2. Se não há `client_id` e o status é `agendado` ou `aprovado`, cria automaticamente um `clients` (nome, telefone, CPF, endereço, bairro, cidade; na Rodrigues também CEP, número, complemento, referência). O código `CLI-0001` vem do trigger `set_client_code` → `generate_client_code()` (`schema.sql`).
3. `createCall({...})` insere em `calls` com: `date`, `call_time`, `call_channel` (canal: WhatsApp/Ligação/Cliente/Indicação/Google + custom + Google Maps p/ Novo Ambiental + Loja p/ Rodrigues — `src/lib/channels.ts`), `client_id`, `contact_name/phone/cpf`, `solicitante`, `driver`, `origin` (string com as origens separadas por vírgula), `status` (escolhido no form), `notes`, `service_category`, `scheduled_date/scheduled_time` (só se `agendado`), `call_address/city/neighborhood`.
   - **Somente Rodrigues:** `device_brand`, `appliance_type`, `device_model`, `visit_fee` (só se agendado e > 0; últimos valores ficam em `localStorage` via `recent-visit-fees.ts`), `technician_id` (FK `auxiliaries`), `duration_minutes` (padrão 60, escolhido em `ScheduleFields`), `address_number/complement/reference`. `created_by` tem default `auth.uid()` (v20, "Agendado por").
   - Na Rodrigues a "Data do chamado" é escondida e acompanha `scheduled_date`.
4. **Numeração `CH-xxxxx`:** trigger `set_call_number` (BEFORE INSERT em `calls`) → `generate_call_number()` → `next_tenant_sequence(tenant_id,'call')` (UPSERT em `tenant_sequences`), formatado com `lpad(...,5,'0')` (`schema.sql`, reaplicado em `migration_v4.sql`). Numeração é **por tenant**.
5. **Agenda/técnico (Rodrigues):** `ScheduleFields` chama `findScheduleConflicts` (`src/lib/db/schedule-blocks.ts`) e mostra aviso (não bloqueia) se o horário bate com outro chamado do técnico ou com um `schedule_blocks` (v30). `AfterHoursToggle` sugere `after_hours` com `isAfterHours()` (`src/lib/business-hours.ts`, espelho de `_after_hours_of` do banco).
6. **Fotos pendentes** sobem para o bucket `chamados-anexos/<call_id>/...`.
7. **Se o status escolhido for `aprovado`** a OS é criada na mesma tela (ver 5.3) e, no genérico com comissões, as saídas de comissão também (ver 5.4).
8. Redireciona para `/dashboard/chamados/<id>` (agendado) ou para a lista.

`handleSimplifiedSubmit` (tenants com `call_form_config.simplified`) cria um chamado mínimo `agendado` ou `aprovado`; se aprovado vai para `/dashboard/chamados/<id>/nova-os`.

**Triggers disparados no INSERT de `calls` (Eletromark):**
- `calls_fees` → `_calls_fee_trigger()` → `_sync_call_fees(new)` + `_sync_day_fees(...)` (v42/v43): lança Google Ads da empresa e o desconto diário do técnico (ver 5.4).
- `calls_visit_fee_commission` → `_calls_visit_fee_trigger()` → `_sync_visit_fee_commission(new)` (v44).
Os dois triggers existem para todos os tenants, mas só agem quando o JSON correspondente (`call_fees`, `visit_fee_commission`) está em `call_form_config`.

**Outras portas de entrada de chamado:**
- **Retorno (Rodrigues):** `src/components/RetornoModal.tsx` (aberto da lista `chamados/page.tsx`). Busca chamados `aprovado` com `searchApprovedCalls` e cria um novo `calls` copiando cliente/endereço/aparelho, com `return_of_call_id = original.id`. Modo **agendar** → `status = 'agendado'` + `technician_id` (técnico finaliza no app). Modo **registrar** → `status = 'retorno'`, `return_parts_paid`, e já cria a OS (`total_value = partsTotal` se o cliente pagou a peça, senão 0; `parts_cost = partsTotal`), baixa estoque e chama `syncOsAutoExpenses`.
- **Orçamento aprovado:** `src/app/dashboard/orcamentos/[id]/page.tsx` → `handleApprove()` cria `calls` com `status = 'aprovado'` (contato/telefone/origem/categoria do orçamento), grava `quotes.call_id` + `status='aprovado'` e abre `/chamados/<id>/editar` para lançar a OS.
- **Chat IA:** `src/app/api/chat/route.ts` (Gemini `gemini-2.0-flash`, function calling). A ferramenta `criar_chamado` insere em `calls` (`status` agendado/aprovado, `origin` validada contra `tenants.call_origins` e exigida na conversa, `date = hoje`) e, se `aprovado` com `total_value`, tenta inserir uma `service_orders` mínima. Observação: esse insert usa colunas inexistentes (`execution_type`, `notes`) e o erro não é verificado — a OS pode não ser criada. Outras ferramentas: `buscar_chamados`, `deletar_chamado`, `criar_saida` (insere `expenses` pendente; `type` "variavel" violaria o CHECK `fixo|avulso`), `resumo_financeiro`, `listar_a_receber`, `listar_saidas_pendentes`.

### 5.2 Status do chamado

Valores permitidos pelo CHECK `calls_status_check` (versão final da `migration_v27.sql`):

| Status | Significado | Quem usa |
|---|---|---|
| `agendado` | Visita marcada (default) | todos |
| `aprovado` | Cliente aprovou; tem/terá OS | todos |
| `nao_aprovou` | Cliente recusou (ou "sem conserto") | todos |
| `nao_quis_visita` | Não quis visita | genérico |
| `cancelado` | Cancelado | genérico |
| `pagou_somente_visita` | Pagou só a taxa de visita (v15) | Rodrigues/Eletromark |
| `retorno` | Retorno de garantia concluído/aprovado (v24) | Rodrigues/Eletromark |
| `orcamento` | Técnico passou preço, cliente vai decidir (v27) | Rodrigues/Eletromark |

Listas de status por tela: `CALL_STATUSES` (genérico: agendado, aprovado, nao_aprovou, nao_quis_visita, cancelado) e `CALL_STATUSES_RODRIGUES` (agendado, aprovado, nao_aprovou, pagou_somente_visita, + orcamento no editar) em `novo/page.tsx` e `[id]/editar/page.tsx`.

**O que move o status — gestor (qualquer tenant):**
- `[id]/editar/page.tsx` → `updateCall(id, { status, ... })` com o select de status; se `aprovado`, cria/atualiza a OS na mesma tela.
- Lista `chamados/page.tsx`: `handleQuickApprove` (`updateCall` → `aprovado` e vai para `/editar`) e `handleQuickRefuse` (`updateCall` → motivo: `nao_aprovou`, `nao_quis_visita`, `cancelado`...).
- `orcamentos/[id]` → `handleApprove` cria chamado já `aprovado`.
- RLS: gestor (`admin`/`user`) tem UPDATE livre em `calls`.

**O que move o status — técnico (Rodrigues/Eletromark):**
O técnico **não tem UPDATE em `calls`** (`migration_v26.sql`). Ele só muda status por RPCs `security definer`, que passam por `_can_work_call(p_call_id)` (tenant + `technician_id = my_auxiliary_id()`):

1. **Iniciar serviço** — `ServiceTimer.handleStart` → `startServiceVisit` (`src/lib/db/service-visits.ts`) → RPC `start_service_visit(p_call_id)` (v25): insere `service_visits` com `started_at = now()` do servidor; índice único parcial `service_visits_one_open` garante 1 visita aberta por chamado (clicar 2× devolve a mesma). O status continua `agendado`. (Trigger `service_visits_daily_fee` → `_apply_daily_tech_fee` da v40 ainda existe, mas desde a v42 a config `daily_tech_fee` foi removida e ele não faz nada.)
2. **Encerrar** — `finishServiceVisit` → RPC `finish_service_visit(p_call_id, p_outcome, p_notes, p_new_date, p_new_time)` (versão final `migration_v41.sql`): fecha a visita (`finished_at = now()`, `outcome`, `notes`) e mapeia:

| `p_outcome` (visita) | Novo `calls.status` |
|---|---|
| `aprovado` | `aprovado`; se `return_of_call_id` não nulo → `retorno` |
| `resolvido` (só retorno, notas obrigatórias) | `retorno` |
| `orcamento` | `orcamento` |
| `nao_aprovou` | `nao_aprovou` |
| `sem_conserto` | `nao_aprovou` (motivo fica na visita) |
| `pagou_somente_visita` | `pagou_somente_visita` |
| `aprovado_reagendado` (data obrigatória) | `agendado` + nova `scheduled_date`/`scheduled_time` |
| `remarcado`, `faltou_peca`, `cliente_ausente`, `outro` | se veio `p_new_date`: `agendado` + nova data/hora; senão inalterado |

   Na tela (`src/components/ServiceTimer.tsx`): "Serviço aprovado" → `finish('aprovado')` e redireciona para `/finalizar` (técnico) ou `/editar` (gestor); "Aprovado, fazer em outro horário" → `aprovado_reagendado`; "Resolvido" (só retorno) → `resolvido`; "Não aprovado/Encerrar" → motivos `END_REASONS` (o técnico só vê `nao_aprovou`, `sem_conserto`, `pagou_somente_visita`; o gestor vê também orçamento, ausente, remarcou, faltou peça, outro). Fotos do atendimento sobem para `chamados-anexos` depois de encerrar.
3. **Mudar resultado** — `src/components/ChangeOutcome.tsx` → `tecnicoChangeOutcome` → RPC `tecnico_change_outcome(p_call_id, p_status)` (v34): permitido só se o chamado já foi encerrado (`aprovado|orcamento|nao_aprovou|pagou_somente_visita|retorno`) e, se já existe OS, só para `aprovado`. Aceita `agendado` ("cliquei errado") e reescreve o `outcome` da última visita. `aprovado` com `return_of_call_id` vira `retorno`. "Cliente aprovou" leva para `/finalizar`.
4. **Fila com cadeado** — `src/lib/tecnico-queue.ts` (`useTecnicoQueue`, `computeLocks`, `compareQueue`): ordena os chamados `agendado` do técnico por dia → horário → `created_at`; só o primeiro do dia ≤ hoje (ou o que tem visita aberta) fica liberado; os demais mostram "Liberado após concluir o serviço anterior" ou "Liberado no dia dd/mm". É **regra de tela** (RLS continua permitindo leitura). Usado em `TecnicoHome.tsx`, `chamados/page.tsx` e `TecnicoCallView.tsx` (chamado travado mostra só horário/cliente/serviço e fotos). `callKind()` rotula Orçamento/Serviço/Retorno.
5. **Painel do gestor** — `src/components/RodriguesDayBoard.tsx` (aba Chamados do gestor Rodrigues): linha do tempo 0–24h por técnico, fase derivada de `status` + visita aberta (`a_fazer`, `andamento`, `aprovado`, `orcamento`, `recusado`, `retorno`), receita do dia = soma `service_orders[0].total_value`. Só acompanhamento.
6. **Retorno**: chamado com `return_of_call_id` (criado pelo `RetornoModal`). Sai como `agendado` e o técnico o finaliza; `aprovado`/`resolvido` gravam `retorno`.
7. **Orçamento**: outcome `orcamento` deixa o chamado em `orcamento`; o técnico depois usa `ChangeOutcome` → `aprovado` (ou o gestor muda no `/editar`). O módulo de orçamentos formal (`quotes`) é separado (ver 5.3.4).

```mermaid
stateDiagram-v2
    [*] --> agendado: gestor cria (novo/page.tsx) / ou RetornoModal "agendar"
    [*] --> aprovado: gestor cria já aprovado / ou orcamento aprovado (quotes)
    [*] --> retorno: RetornoModal "registrar"
    [*] --> nao_aprovou: gestor (genérico)
    [*] --> nao_quis_visita: gestor (genérico)
    [*] --> cancelado: gestor (genérico)

    agendado --> agendado: start_service_visit (visita aberta) / finish: remarcado / faltou_peca / cliente_ausente / outro (+nova data) / finish: aprovado_reagendado
    agendado --> aprovado: finish 'aprovado' (sem return_of_call_id)
    agendado --> retorno: finish 'aprovado' ou 'resolvido' / (com return_of_call_id)
    agendado --> orcamento: finish 'orcamento'
    agendado --> nao_aprovou: finish 'nao_aprovou' / 'sem_conserto'
    agendado --> pagou_somente_visita: finish 'pagou_somente_visita'

    orcamento --> aprovado: tecnico_change_outcome / gestor editar
    orcamento --> nao_aprovou: tecnico_change_outcome
    nao_aprovou --> aprovado: tecnico_change_outcome (sem OS)
    pagou_somente_visita --> aprovado: tecnico_change_outcome (sem OS)
    aprovado --> agendado: tecnico_change_outcome 'agendado' (sem OS)
    aprovado --> orcamento: tecnico_change_outcome (sem OS)

    agendado --> cancelado: gestor (handleQuickRefuse / editar)
    agendado --> nao_quis_visita: gestor
    note right of aprovado
      Gestor (admin/user) pode trocar
      qualquer status via updateCall
      em /editar ou na lista
    end note
```

### 5.3 Ordem de Serviço (`service_orders`)

**Tabela:** `schema.sql` + colunas adicionadas: `team_name`, `card_type`, `card_fee_pct` (v13 – Millenium), `parts_cost`, `has_guarantee_6m/1y` (v15), `installments` (v18), `card_net_value` (v23), `after_hours` (v25), `payments jsonb` (v27), `uber_cost` (v28), `no_guarantee_reason` (v31), `return_service_value` (v34), `parts_guarantee jsonb` (v36). Numeração `OS-xxxxx` pelo trigger `set_os_number` → `generate_os_number()` (`next_tenant_sequence(tenant,'os')`), única por tenant (`unique (tenant_id, os_number)`).

Campos financeiros principais: `subtotal`, `discount`, `taxes`, `equipment_rental_value`, `total_value` (bruto), `service_type` (`proprio | terceirizado_saida | terceirizado_entrada`), `outsource_profit_pct`, custos `outsource_fuel/meal/truck/other_cost`, `own_material/fuel/other_cost`, `payment_method`, `payment_status` (`pago | pago_parcial | pendente`), `amount_paid`, `remaining_amount`, `remaining_due_date`, `auxiliary_id` / `auxiliary_value` (comissão legada de um auxiliar).

**Itens:** `service_order_items` (`quantity × unit_price`, `total` é coluna gerada), com `category`, `sub_options`, `notes` (v4).

#### 5.3.1 Criação — fluxo genérico
- **No próprio cadastro** (`novo/page.tsx`, status `aprovado`): `createServiceOrder(orderData, validItems)` (`src/lib/db/service-orders.ts`). `bruto = subtotal + equipmentRentalValue − discount + taxes`; `total_value = bruto`. Com comissões (`tenants.enable_commissions`) ou Millenium (`millenium_custom_os`): vários auxiliares em `service_order_auxiliaries` (`createServiceOrderAuxiliaries`, `amount = bruto × percentage/100`); senão um auxiliar em `auxiliary_id/auxiliary_value`.
- **`[id]/nova-os/page.tsx`**: OS para chamado já existente (usado após `handleSimplifiedSubmit`). Mesmos cálculos; grava `service_order_auxiliaries` no Millenium. **Não** cria despesas.
- **`[id]/editar/page.tsx`**: atualiza o chamado e, se `aprovado`, cria ou atualiza a OS (`updateServiceOrder`, recria `service_order_items`, `replaceServiceOrderAuxiliaries`). **Não** cria despesas no genérico.
- **Pagamento** no detalhe (`[id]/page.tsx`, `updatePaymentStatus`): troca `payment_status` diretamente.

#### 5.3.2 Criação — Rodrigues/Eletromark
- **Técnico**: `[id]/finalizar/page.tsx` (redireciona gestor para `/editar`). Só aceita chamado `aprovado` ou `retorno`. Grava (create ou update):
  - `date = scheduled_date ?? date`, `auxiliary_id = call.technician_id`, `service_type = 'proprio'`.
  - `total_value = subtotal = chargedTotal` (serviço normal: valor digitado; retorno: total recebido do cliente, 0 se foi só garantia).
  - `parts_cost = Σ peças do estoque + peças avulsas`; `uber_cost`.
  - Pagamento dividido (`PaymentLinesEditor` + `src/lib/payments.ts::paymentSummaryFields`): `payments = [{method, amount, card_type, installments}]`, resumo em `payment_method`, `card_type`, `installments`.
  - `card_net_value = null` (técnico nunca informa o líquido; só mantém o valor já confirmado se o bruto no cartão não mudou).
  - `payment_status = cardPending ? 'pendente' : 'pago'`, `amount_paid`, `remaining_amount` coerentes.
  - Garantia (`GuaranteePicker.guaranteeFields`), `no_guarantee_reason`, `parts_guarantee` (`PartsGuaranteeEditor`).
  - Retorno: `return_service_value = chargedTotal − partsTotal` se o cliente pagou peça, senão `chargedTotal` (parte que é serviço, base da comissão).
  - Um único item "`<categoria>` (valor fechado)".
  - Depois: estoque (abaixo), upload de fotos, `syncOsAutoExpenses(soId)`.
- **Gestor**: `novo/page.tsx` (já aprovado) ou `[id]/editar/page.tsx`. Além do genérico: `parts_cost`, `payments`, `card_net_value` (o gestor pode digitar o líquido do cartão no `PaymentLinesEditor` com `showNet`), `after_hours` (o gestor marca; o técnico nunca envia — o banco recalcula), garantias. Sempre chama `syncOsAutoExpenses`.
- **Confirmação do cartão**: card amarelo no detalhe (`[id]/page.tsx::confirmCard`) e lista "Cartões para confirmar" no dashboard (`src/app/dashboard/page.tsx`, filtrada por `osCardPending`). Grava `card_net_value`, `payment_status='pago'`, `amount_paid = total`, `remaining_amount = 0` e chama `sync_os_auto_expenses`.
- **Devolução/estorno**: `src/components/OsRefunds.tsx` → `registerOsRefund` / `undoOsRefund` → RPCs `register_os_refund` / `undo_os_refund` (v34), tabela `os_refunds` (ver 5.4).

#### 5.3.3 Peças do estoque (`stock_items`, `service_order_parts`)
- `stock_items` (v21): `auxiliary_id = null` = estoque da loja; `auxiliary_id = X` = estoque no carro do técnico X (RLS: técnico só vê/edita o próprio). `unit_value` = custo; na conta Loja também `kind`, `sale_value`, `brand`, `model`, `equipment_type`, `serial_number`, `media`, `costs` (v32/v35/v39).
- `StockPartPicker.tsx` escolhe item + quantidade; as linhas viram `{stock_item_id, item_name, quantity, unit_value, total_value}`.
- Ao salvar (`src/lib/db/stock.ts`): `restorePreviousServiceOrderParts(soId)` devolve ao estoque as peças antes lançadas e apaga os registros; depois `addServiceOrderParts` + `adjustStockQuantity(id, −qtd)` (nunca fica negativo). O decremento é feito **pelo cliente** (read-modify-write, sem transação).
- O custo entra em `service_orders.parts_cost` e vira a saída automática "Peças".

#### 5.3.4 Orçamentos (`quotes`)
`src/app/dashboard/orcamentos/novo/page.tsx` (pode vir de `?from_call=<id>`, pré-preenche dados do chamado e grava `quotes.call_id`), `[id]/page.tsx` (documento, compartilhar PDF, Aprovar/Recusar), `[id]/editar/page.tsx`. Número `ORC-xxxxx` calculado no front (último `quote_number` + 1 — a sequência `quote_number_seq` da v11 não é usada). Rodrigues usa `quotes.details` (v29) com aparelho, marca, defeito, validade etc. (`RodriguesQuoteFields.tsx`). Aprovar cria um chamado `aprovado` (5.1). Orçamento **não** gera lançamento financeiro.

#### 5.3.5 Documentos, fotos e assinaturas
- `[id]/imprimir/page.tsx`: Rodrigues gera Ordem de serviço / Orçamento / Laudo técnico (`OS_DOC_KINDS` em `src/lib/rodrigues-os-doc.ts`, `RodriguesDocument.tsx`) e Certificado de garantia (`RodriguesCertificado.tsx`), com peças (`getServiceOrderParts`), fotos do serviço (`src/lib/service-photos.ts`, bucket `chamados-anexos`), assinatura do cliente (`SignaturePad` → `os_signatures`, v37, via `src/lib/db/signatures.ts`) e assinatura fixa do técnico (`tecnico_signatures`, v38). `?assinar=1` abre direto a coleta de assinatura (link no `TecnicoCallView`). Demais tenants: layout de OS próprio.
- `[id]/relatorio/page.tsx`: relatório de atendimento que não virou serviço (não aprovado, sem conserto, só taxa, orçamento).
- `[id]/romaneio/page.tsx`: ficha do chamado agendado (para o técnico/motorista).
- Anexos gerais: `chamados-anexos/<call_id>/` no detalhe do chamado.

### 5.4 Do chamado ao financeiro

Princípio: **receita de serviço não vira `cash_entries`** — ela é lida diretamente de `service_orders.total_value` (e de `calls.visit_fee` para `pagou_somente_visita`). `cash_entries` só recebe entradas avulsas/boletos digitados no Financeiro e as vendas/pedidos da conta Loja. Já as **saídas** de um chamado viram linhas em `expenses`.

#### 5.4.1 Genérico
- `novo/page.tsx` (somente quando a OS nasce no cadastro e `useMultiAux`): para cada auxiliar selecionado, `createExpense({ category: 'Pessoal', amount: bruto × pct/100, status: 'pendente', due_date: callDate, auxiliary_id, source_service_order_id })`; se `terceirizado_saida`, `createExpense({ description: 'Custo Terceirizado', category: 'Operacional', amount: bruto × (100 − partnerPct)/100 })`.
- `nova-os` e `editar` **não** criam/atualizam essas despesas.
- Pagamento de comissão em `src/app/dashboard/auxiliares/page.tsx::handlePagar`: marca `service_order_auxiliaries.paid/paid_at`; para OS legadas (só `auxiliary_id`) cria uma `expenses` "Comissão ..." já `pago`; marca `pago` as `expenses` pendentes do auxiliar no período.

#### 5.4.2 Rodrigues/Eletromark — saídas automáticas da OS
App chama `syncOsAutoExpenses(soId)` → RPC `sync_os_auto_expenses(p_service_order_id)` (versão final v31): confere tenant/técnico; se quem chama é técnico, recalcula `after_hours = _after_hours_of(so)` (horário **agendado** vs. `call_form_config.business_hours`; domingo sempre fora; sábado fora se não configurado; padrão seg–sex 08:00–18:00); depois `_sync_os_auto_expenses_core` (versão final **v45**). Cada linha é upsert via `_sync_auto_expense(tenant, so, category, aux, amount, due, description)` — chave = (`source_service_order_id`, `category`, `auxiliary_id`); valor ≤ 0 apaga a linha; linhas novas nascem `avulso`/`pendente` com `due_date = so.date`.

```text
Peças            = parts_cost                                   (category 'Peças', aux null)
Uber             = uber_cost                                    (category 'Uber', aux null)
                   Eletromark (uber_reimburse): category 'Uber', auxiliary_id = técnico
                   → "Reembolso Uber", entra no acerto do técnico
card_gross       = Σ payments[method='Cartão'].amount           (_os_card_gross; formato antigo: total_value se card_net_value preenchido)
card_pending     = card_gross > 0 AND card_net_value IS NULL
Taxa Maquininha  = card_pending ? 0 : max(card_gross − card_net_value, 0)
is_return        = call.status = 'retorno' OR call.return_of_call_id IS NOT NULL
técnico          = null se (is_return AND return_service_value <= 0) ou card_pending
                   senão coalesce(so.auxiliary_id, call.technician_id)
pct              = after_hours AND percentage_after_hours not null ? percentage_after_hours : percentage
base             = is_return ? max(return_service_value − uber_cost − taxa, 0)
                             : max(total_value − parts_cost − uber_cost − taxa, 0)
Comissão         = round(base × pct / 100, 2)                  (category 'Pessoal', auxiliary_id = técnico)
```
Comissões de outro técnico (se trocaram) são apagadas antes. Enquanto o cartão não é confirmado, não existe linha de comissão (a tela de comissão mostra "Aguardando confirmação do cartão").

#### 5.4.3 Devolução ao cliente (`register_os_refund`, v34)
Só gestor. Pré-condições: soma de devoluções ≤ `total_value`; cartão confirmado. Cria:
```text
expenses 'Estorno'  = p_amount, status 'pago', paid_date = data   (source_service_order_id = OS)
taxa_comissão       = comissão_lançada / base   (mesma base da 5.4.2)
desconto            = min(round(p_amount × taxa_comissão, 2), comissão − descontos_anteriores)
expenses 'Pessoal'  = −desconto, status 'pendente', auxiliary_id = técnico  (abate no próximo acerto)
os_refunds          = registro com expense_id / commission_expense_id
```
`undo_os_refund` apaga o registro e as duas despesas.

#### 5.4.4 Eletromark — taxas por chamado/dia, gasolina e taxa de visita
- **Google Ads (`call_form_config.call_fees`, triggers `calls_fees` em INSERT/UPDATE de `technician_id, scheduled_date, date, return_of_call_id, contact_name`/DELETE):**
  - `_sync_call_fees` (v43): por chamado, `expenses 'Google Ads'` = `company_amount` (R$ 200), já `pago`, na data do chamado, `notes = 'agenda-empresa:<call_id>'` — desligado quando `company_per_day = true` (ligado por `eletromark_google_ads_por_dia.sql`).
  - `_sync_day_fees` (v43): por técnico/dia com ≥ 1 chamado agendado → `expenses 'Pessoal'` = `−tecnico_amount` (R$ 25, `eletromark_google_ads_25.sql`), pendente, `notes = 'agenda-tecnico-dia:<aux>:<dia>'`; com `company_per_day` → `'Google Ads'` R$ 200 pago por dia (`agenda-empresa-dia:<dia>`). Retorno não cobra; cancelado continua cobrando; trocar técnico/data move as linhas (só as pendentes).
- **Taxa de visita (`visit_fee_commission`, trigger `calls_visit_fee_commission`, v44):** chamado `pagou_somente_visita` com técnico → `expenses 'Pessoal'` = `round(visit_fee × percentage/100, 2)`, pendente, `notes = 'taxa-visita:<call_id>'`; some se o status/valor/técnico mudar (enquanto pendente).
- **Abastecimento (`fuel_logs`, RPC `register_fuel`/`delete_fuel`, versão v46; UI `src/components/FuelLogs.tsx`, `src/lib/db/fuel.ts`, foto em `chamados-anexos/combustivel/`):**
```text
empresa  = round(valor − valor × pct/100, 2)   → expenses 'Combustível', pago   (aux null)  ex.: 75%
técnico  = −round(valor × pct/100, 2)          → expenses 'Pessoal', pendente (aux = técnico) ex.: −25%
notes = 'combustivel:<fuel_log_id>' nas duas linhas
```
  (A v40 previa reembolso integral + desconto; a v46 converteu os lançamentos pendentes.)
- **Taxa diária por visita iniciada (v40, `_apply_daily_tech_fee`)**: substituída na v42; trigger permanece inócuo.

#### 5.4.5 Outras fontes de lançamentos
- Financeiro manual (`financeiro/page.tsx`, `saidas/novo`, chat `criar_saida`) → `expenses` / `cash_entries`.
- Loja (`src/lib/db/shop-orders.ts`, `src/lib/db/loja.ts`) → `cash_entries` (`servico`/`venda`) e `expenses` (taxa da maquininha, gastos da venda, repasse de revenda, compra de mercadoria, custos do aparelho) — ver 6.4.

```mermaid
flowchart TD
    A[Gestor cria chamado<br/>novo/page.tsx → calls INSERT] -->|trigger set_call_number| A1[CH-xxxxx]
    A -->|Eletromark: trigger calls_fees| GA[expenses 'Google Ads' R$200 pago<br/>+ 'Pessoal' −R$25/dia técnico]
    A --> B{Tenant}
    B -->|genérico, status aprovado| G1[createServiceOrder<br/>OS-xxxxx]
    G1 -->|enable_commissions / Millenium| G2[service_order_auxiliaries]
    G1 -->|useMultiAux| G3[expenses 'Pessoal' por auxiliar<br/>+ 'Operacional' custo terceirizado]
    B -->|Rodrigues/Eletromark| R1[Técnico: start_service_visit<br/>→ finish_service_visit]
    R1 -->|pagou_somente_visita + visit_fee_commission| VF[expenses 'Pessoal'<br/>% da taxa de visita]
    R1 -->|aprovado / retorno| R2[finalizar/page.tsx<br/>OS + payments + peças]
    R2 --> ST[service_order_parts<br/>stock_items −qtd]
    R2 --> SY[RPC sync_os_auto_expenses<br/>→ _sync_os_auto_expenses_core]
    SY --> E1[expenses 'Peças']
    SY --> E2[expenses 'Uber'<br/>Eletromark: reembolso ao técnico]
    SY -->|cartão confirmado| E3[expenses 'Taxa Maquininha']
    SY -->|sem cartão pendente e não retorno sem serviço| E4[expenses 'Pessoal' comissão<br/>base × pct]
    CC[Gestor confirma líquido do cartão<br/>card_net_value] --> SY
    RF[OsRefunds → register_os_refund] --> E5[expenses 'Estorno' pago<br/>+ 'Pessoal' negativo]
    FL[Técnico lança gasolina<br/>register_fuel] --> E6[expenses 'Combustível' pago empresa<br/>+ 'Pessoal' negativo técnico]
    E4 & E2 & VF & GA & E5 & E6 --> PAY[Baixa: RodriguesComissoesBoard<br/>expenses.status = pago]
    G3 --> PAY2[Baixa: auxiliares/page.tsx handlePagar]
    G1 & R2 --> REC[Receita lida de service_orders.total_value<br/>+ calls.visit_fee pagou_somente_visita]
    REC --> DASH[Dashboard / Financeiro / Relatórios]
    E1 & E3 & PAY & PAY2 --> DASH
```

---

## 6. Módulo financeiro

### 6.1 Tabelas

| Tabela | Origem | Papel | Campos-chave |
|---|---|---|---|
| `expenses` (saídas) | `schema.sql` (+v5, v10) | Toda saída: manual, automática da OS, comissões (inclusive valores **negativos** = descontos do técnico) | `description`, `category` (texto livre), `amount`, `type` (`fixo`/`avulso`), `status` (`pago`/`pendente`), `due_date` (obrigatório), `paid_date`, `recurrence_day` (1–31, só informativo), `supplier_id`, `client_id`, `google_site`, `source_service_order_id` (v5), `auxiliary_id` (v10), `notes` (usado como "tag" das automações: `combustivel:`, `agenda-tecnico-dia:`, `taxa-visita:`, `pedido:`...) |
| `cash_entries` (entradas/boletos) | `migration_v11.sql` | Entradas avulsas, boletos a pagar/receber, vendas da Loja | `direction` (`entrada`/`saida`), `entry_type` (`avulso`/`boleto`/`venda`/`servico`/`outros`), `status` (`pago`/`pendente`/`cancelado`), `due_date`, `paid_date`, `boleto_code`, `boleto_bank`, `notes` |
| `service_orders` | `schema.sql` | Fonte da **receita de serviços** | ver 5.3 |
| `service_order_auxiliaries` | v5 (+v10) | Comissão multi-auxiliar (genérico) | `percentage`, `amount`, `paid`, `paid_at` |
| `suppliers` | `schema.sql` | Fornecedores (filtro de saídas) | `name`, `category`, contato |
| `clients` | `schema.sql` (+v23) | Clientes `CLI-xxxx` | endereço, CPF/CNPJ |
| `os_refunds` | v34 | Devoluções | ver 5.4.3 |
| `fuel_logs` | v40 | Abastecimentos | `amount`, `commission_pct`, `photo_path` |
| `shop_orders`, `shop_catalog` | v33/v38/v39 | Pedidos/vendas da conta Loja | ver 6.4 |

RLS de `expenses` (v19/v22): gestor vê tudo; **técnico só lê linhas com `auxiliary_id = my_auxiliary_id()`** e não grava nada — por isso a "comissão" do técnico é simplesmente `SELECT * FROM expenses` (ver `comissao/page.tsx`). `cash_entries` tem só isolamento por tenant.

Não há funções SQL de estatística/dashboard/relatório: todos os números são calculados **no cliente (TypeScript)** a partir de selects simples. Também **não existe "ticket médio"** em nenhuma tela (busca por `ticket`/`médio` sem resultados).

### 6.2 Como cada tela calcula

**Regime:** todas as telas filtram períodos por **data de competência** — `service_orders.date`, `calls.date`, `expenses.due_date`, `cash_entries.due_date`. `paid_date` é gravado mas **não é usado para filtrar período** (só em `auxiliares/page.tsx` para detectar comissões legadas pagas). O "caixa" é aproximado pelo `status = 'pago'` dentro do período de vencimento.

#### Dashboard do gestor — `src/app/dashboard/page.tsx` + `src/lib/db/dashboard.ts::getDashboardStatsRange(start, end)`
(Se `loja_mode` → `LojaHome`; se técnico → `TecnicoHome`.)
Consultas: `calls(id,status,visit_fee)` por `date`; `service_orders` por `date`; `expenses(amount,status)` por `due_date` (**pagas e pendentes**).
```text
visit_fee_revenue    = Σ calls.visit_fee  onde status = 'pagou_somente_visita'
gross_revenue        = Σ service_orders.total_value + visit_fee_revenue          ("Receita Bruta")
liquidoOS(o)         = terceirizado_saida|terceirizado_entrada ? total × outsource_profit_pct/100 : total
partner_costs        = Σ total × (1 − outsource_profit_pct/100)  (só terceirizados)
operational_costs    = Σ (outsource_fuel + outsource_meal + outsource_truck + outsource_other)
total_expenses       = Σ expenses.amount (todas, inclusive negativas)            ("Despesas"/"Saídas")
net_revenue          = Σ liquidoOS + visit_fee_revenue − operational_costs − total_expenses   ("Líquido"/"Receita líquida")
pending_receivables  = Σ (remaining_amount || total_value)  onde payment_status ∈ {pendente, pago_parcial}
paid_revenue         = gross_revenue − pending_receivables                       ("Recebido")
parts_cost_total     = Σ service_orders.parts_cost
net_after_parts      = gross_revenue − parts_cost_total                         (linha extra Rodrigues)
approvalRate         = round(approved_calls / total_calls × 100)
```
Observações: na Rodrigues as peças já estão em `total_expenses` (linha automática "Peças"), então "Líquido após peças" é só informativo; no genérico com `useMultiAux` o custo terceirizado entra duas vezes (pela `liquidoOS` e pela despesa "Custo Terceirizado"). Cartões aguardando confirmação contam como "A receber" (o `finalizar` grava `remaining_amount = total`). Notificações (`getNotifications`): agendados de hoje, OS pendentes com `remaining_due_date ≤ hoje`, despesas pendentes que vencem em ≤ 7 dias.

#### Financeiro — `src/app/dashboard/financeiro/page.tsx`
Abas Saídas / Entradas / Boletos / Saldo, período via `DateRangePicker` (padrão mês corrente). Categorias: `STATIC_CATEGORIES` (genérico), `RODRIGUES_CATEGORIES` (`RodriguesSaidas.tsx`), `LOJA_CATEGORIES` (`src/lib/loja.ts`) + as já usadas.
```text
Saídas:   total = Σ amount (filtros status/categoria/fornecedor/busca)
          pago = Σ status='pago' ; pendente = Σ status='pendente'
Entradas: cash_entries direction='entrada' e entry_type ≠ 'boleto' → total / recebido / pendente
Boletos:  cash_entries entry_type='boleto' separados por direction (pagar/receber); alerta dos que vencem em 7 dias

Saldo:
  receitaOS(o)      = (payment_status='pago' ? total_value : total_value − remaining_amount)
                      − (terceirizado_saida ? essa_base × (1 − outsource_profit_pct/100) : 0)
                      − (outsource_fuel + meal + truck + other)          ; mínimo 0
  Chamados          = Σ receitaOS   (service_orders por date no período)
  Avulsas           = Σ cash_entries direction='entrada' AND status='pago' (inclui boletos a receber pagos)
  Entradas do mês   = Chamados + Avulsas
  Saídas do mês     = Σ expenses status='pago' com due_date no período
  Saldo líquido     = Entradas do mês − Saídas do mês
```
Não entram no saldo: taxa de visita (`calls.visit_fee`), boletos a pagar (`cash_entries direction='saida'`), despesas pendentes. Baixa manual: `toggleExpenseStatus` / `toggleCashEntryStatus` (grava `paid_date = hoje`). Na Rodrigues a aba Saídas usa `RodriguesSaidas.tsx`: agrupa por `groupOf()` (Comissões = `Pessoal` com `auxiliary_id`; Peças; Uber; Maquininha; Estornos; Google Ads; Fixas = `type='fixo'`; Outras), com visão "por serviço" (cada OS e suas saídas) e comissões por técnico.

#### Saídas — `src/app/dashboard/saidas/page.tsx` (+ `novo`, `[id]/editar`)
`getExpenses({type, status, search})` (`src/lib/db/expenses.ts`, sem período, ordenado por `due_date`). `totalPago = Σ pago`, `totalPendente = Σ pendente`. Formulário com `type` fixo/avulso e `recurrence_day` (não há geração automática de recorrência).

#### Relatórios — `src/app/dashboard/relatorios/page.tsx` + `src/lib/db/reports.ts`
- `getReportData(start, end, {origin, serviceCategory, channel})` — chamados por `date`, OS por `date` filtradas pelo chamado vinculado, despesas por `due_date`:
```text
liquidoOS(o)    = terceirizado_saida ? total × outsource_profit_pct/100 : total     (≠ dashboard: entrada não reduz)
grossRevenue    = Σ total_value
liquidRevenue   = Σ liquidoOS
outsourceCosts  = Σ custos outsource_*
paidExpenses    = Σ expenses status='pago'
netRevenue      = liquidRevenue − outsourceCosts − paidExpenses        (≠ dashboard: só despesas pagas)
paidRevenue     = Σ liquidoOS onde payment_status='pago'
pendingRevenue  = Σ liquidoOS onde payment_status≠'pago'
```
  Quebras: por origem, canal (`call_channel`), categoria, cidade (top 10) e semana do mês (`bruto` e `liquido = liquidoOS − custos`). Taxa de visita não entra.
- `getExpensesReport` (filtros categoria/fornecedor/status; total, pago, pendente, por categoria e fornecedor) e `getCashEntriesReport` (`direction='entrada'`; total, pago, pendente, por cliente).
- `relatorios/imprimir/page.tsx` imprime o payload salvo; `CallsReportBuilder.tsx` monta relatório de chamados (filtros canal/origem/status; `gross = Σ total_value`, `net` com a mesma regra `terceirizado_saida`) e abre `/relatorio-chamados` (`src/app/relatorio-chamados/page.tsx`, dados via `sessionStorage['relatorio_chamados']`, CSV/PNG/PDF; total = Σ valores das OS).

#### Resumo do dia — `src/app/resumo-dia/page.tsx`
Aberto pelo botão "Resumo do Dia" da lista de chamados (`sessionStorage['resumo_dia_date']`). Chamados com `date = dia`, ordenados por `call_time`. `Faturamento do dia = Σ service_orders[0].total_value`; `feitos = count(status='aprovado')`. Gera imagem (canvas) para compartilhar.

#### Tempo de serviço — `src/app/dashboard/tempo-servico/page.tsx`
Lista `service_visits` no período (`getVisitsInRange`) com duração `finished_at − started_at`; o gestor pode corrigir horários (`updateServiceVisit`, RLS `service_visits_write`).

### 6.3 Comissões

#### 6.3.1 Genérico (`tenants.enable_commissions`, Millenium)
- Cadastro em `auxiliaries` (`percentage`, `type` `tecnico`/`dono`, `is_default` = dono que entra sozinho em todo chamado — v5/v7).
```text
comissão(aux) = bruto × aux.percentage / 100          (bruto = total da OS, sem descontar peças/custos)
liquidoFinal (tela) = liquidoParceria − Σ comissões   (liquidoParceria = terceirizado ? bruto × partnerPct/100 : bruto)
```
- Registro: `service_order_auxiliaries.amount` (multi) ou `service_orders.auxiliary_value` (legado). Despesas `Pessoal` só nascem no `novo/page.tsx` (multi) ou no pagamento.
- Tela/baixa: `src/app/dashboard/auxiliares/page.tsx` (período; total, a pagar, nº de chamados; `handlePagar` gera comprovante e marca pago — ver 5.4.1).

#### 6.3.2 Rodrigues/Eletromark (calculado no banco)
Fórmula definitiva (`_sync_os_auto_expenses_core`, v45):
```text
pct  = (after_hours AND auxiliaries.percentage_after_hours IS NOT NULL)
         ? percentage_after_hours : percentage
taxa = max(Σ cartão − card_net_value, 0)    (0 enquanto o cartão não for confirmado)
base = serviço normal: max(total_value − parts_cost − uber_cost − taxa, 0)
       retorno:        max(return_service_value − uber_cost − taxa, 0)   (sem serviço cobrado → sem comissão)
comissão = round(base × pct / 100, 2)  → expenses 'Pessoal', pendente, due_date = OS.date
```
- **Fora do horário** (v31 `_after_hours_of`): usa o **horário agendado**; sem horário, o início da 1ª visita; depois a data agendada às 12:00; depois a criação da OS. Config em `call_form_config.business_hours` (`set_business_hours_rodrigues.sql`). Técnico nunca escolhe (recalculado no `sync_os_auto_expenses`); o gestor pode marcar à mão (`AfterHoursToggle`, ex.: feriado). Percentuais editados em `RodriguesCommissionSettings.tsx`.
- **Retorno**: sem comissão, a não ser que tenha `return_service_value > 0`.
- **Cartão pendente**: comissão só aparece depois de o gestor informar `card_net_value` (`confirmCard`).
- **Devolução**: desconto proporcional negativo (5.4.3).
- **Linhas que compõem o acerto** (todas `expenses` com `auxiliary_id` do técnico): comissão de OS (`Pessoal` + `source_service_order_id`), comissão da taxa de visita (`taxa-visita:`), Google Ads por dia (`agenda-tecnico-dia:` −25), gasolina parte do técnico (`combustivel:` negativo), reembolso Uber (`Uber` com aux), desconto de estorno (negativo), ajustes manuais.

**Baixa ("dar baixa") — `src/components/RodriguesComissoesBoard.tsx`** (renderizado em `/dashboard/auxiliares` quando `rodrigues_custom`):
- Carrega `expenses` com `category ∈ {'Pessoal','Uber'}` e `auxiliary_id not null`, `due_date` no período (`PeriodNav`: Dia/Semana/Mês, `src/lib/period.ts`), e OS do período com cartão pendente (`osCardPending`).
- Por técnico: `total = Σ amount`, `pending = Σ pendente`, `paid = Σ pago`, nº de serviços = linhas com OS (exceto Uber).
- `handlePay`: `UPDATE expenses SET status='pago', paid_date=<data escolhida> WHERE id IN (marcados)`; gera comprovante PNG compartilhável (Rodrigues, acerto semanal) ou só toast (Eletromark, acerto diário). `handleUndo` volta para pendente.
- `Detail` mostra a conta de cada OS: valor − peças − Uber − maquininha = base; `% = comissão/base`.
- Eletromark (`settlementOf(tenant) === 'dia'`) mostra também `CommissionBreakdown`.

**`src/components/CommissionBreakdown.tsx`** (Eletromark, no board e na tela do técnico):
```text
bruto      = Σ (retorno ? return_service_value : total_value) das OS com comissão + Σ visit_fee das linhas taxa-visita
líquido    = max(bruto − peças(não-retorno) − Σ uber_cost − Σ taxa maquininha, 0)
comissão   = Σ linhas Pessoal com OS + Σ linhas taxa-visita
site       = Σ linhas agenda-tecnico-dia / taxa-dia        (negativo)
gasolina   = Σ linhas combustivel negativas
uber       = Σ linhas category 'Uber' (ressarcimento)
outros     = demais (ajustes, estornos)
Comissão a receber = comissão + site + gasolina + outros
Total do acerto    = Comissão a receber + uber
```

**Tela do técnico — `src/app/dashboard/comissao/page.tsx`**: `getExpenses()` (RLS devolve só as linhas dele); período = acerto (semana seg–dom na Rodrigues, dia na Eletromark via `commission_settlement`) ou mês, por `due_date`. `Total = Σ`, `Pago = Σ pago`, `A receber = Σ pendente`; lista "Aguardando confirmação do cartão"; detalhamento por OS; `CommissionBreakdown` com `myPct`. `TecnicoHome.tsx` mostra "Comissão a receber · hoje/esta semana" (`Σ expenses pendentes` do período de acerto) e o total do mês.

**Variações por tenant (resumo):**

| Regra | Rodrigues | Eletromark |
|---|---|---|
| Acerto | semanal (padrão), comprovante | diário (`commission_settlement='dia'`) |
| Uber da OS | saída da empresa, desconta da base | idem na base + volta ao técnico como "Reembolso Uber" (`uber_reimburse`) |
| Google Ads | — | empresa R$ 200 por chamado ou por dia; técnico −R$ 25 por dia com chamado (`call_fees`) |
| Gasolina | — | 75/25: empresa paga (100−pct)% como "Combustível"; técnico −pct% (`fuel_logs`) |
| Taxa de visita | receita no dashboard, sem comissão | + pct% do técnico sobre `visit_fee` (`visit_fee_commission`) |

### 6.4 Conta Loja (`call_form_config.loja_mode`)
Tenants separados (`add_tenant_rodrigues_loja.sql`, `add_tenant_eletromark_loja.sql`); menu limitado a `LOJA_ALLOWED_PREFIXES` (pedidos, estoque, financeiro, configurações).
- **Home** (`src/components/LojaHome.tsx` + `getLojaSummary`): `entradas = Σ cash_entries entrada pagas` (exceto canceladas), `saídas = Σ expenses pagas`, `saldo = entradas − saídas`, pendentes à parte, nº de vendas (`entry_type='venda'`).
- **Estoque** (`src/components/LojaEstoque.tsx`, `src/lib/db/loja.ts`): máquinas/peças com custo, preço de venda, mídia e custos do aparelho (`stock_items.costs`, cada custo pode gerar `expenses`); "lucro" = `sale_value − Σ custos`; `receiveItem` soma estoque e opcionalmente lança "Compra de mercadoria".
- **Pedidos** (`/dashboard/pedidos`, `ShopOrderEditor.tsx`, `ShopOrderDocument.tsx`, `src/lib/db/shop-orders.ts`): `kind` `servico` (orçamento/OS/laudo de aparelho na bancada), `venda` ou `revenda`; número `seq-ano` (ex.: `011-2026`). Serviço: `receiveOrderPayment` cria `cash_entries` `entrada/servico/pago`; `applyOrderStock` baixa/devolve peças uma vez (`stock_applied`). Venda/revenda: `postSaleMoney` cria `cash_entries` `venda` (pago ou pendente conforme `sale_received`) + `expenses` "Taxa Maquininha" (`total × card_fee_pct/100`), gastos da venda (Transporte/Outros) e, na revenda, "Repasse de revenda" (`owner_amount`, pendente); tudo marcado com `notes 'pedido:<id>'` para refazer/apagar.
```text
saleResult.profit = total − Σ(custo × qtd das peças) − Σ sale_costs − taxa_maquininha − (revenda ? owner_amount : 0)
```
- **Financeiro em modo loja**: mesma `financeiro/page.tsx`, com `LOJA_CATEGORIES`; as vendas aparecem como Entradas (`cash_entries`), e o "Saldo" soma essas entradas pagas (não há `service_orders` nessa conta).

---

## 7. Componentes reutilizáveis

Legenda: **G** = genérico (serve para qualquer tenant); **G\*** = genérico, mas hoje só é usado nas telas Rodrigues/Loja; **C** = acoplado a um cliente.

### 7.1 Formulários / inputs

| Componente | Arquivo | O que faz | Props principais | Onde é usado | Tipo |
|---|---|---|---|---|---|
| MoneyInput | `src/components/MoneyInput.tsx` | Substitui `<input type="number">`: máscara "calculadora" (1100 → 1.100, vírgula para centavos) e devolve `e.target.value` no formato `"1100.5"`. A máscara só liga com `rodrigues_custom` ou `loja_mode`; nos outros tenants é o input numérico puro | `value`, `onChange`, `onFocus`, `onBlur`, `...rest` de input | 17 arquivos (chamados, orçamentos, financeiro, saídas, estoque, Loja, PaymentLinesEditor…) | G (o flag de ativação está fixo no código) |
| PaymentLinesEditor | `src/components/PaymentLinesEditor.tsx` | Pagamento dividido em várias linhas (Dinheiro/PIX/Cartão/Boleto + parcelas), com o líquido do cartão para o dono | `lines`, `onChange`, `total`, `showNet`, `netValue`, `setNetValue` | `chamados/novo`, `[id]/editar`, `[id]/finalizar` | G\* (usa `lib/payments.ts`) |
| DateRangePicker | `src/components/DateRangePicker.tsx` | Presets (Hoje, Semana, Mês…) e intervalo personalizado (date-fns) | `value: DateRange{start,end,label}`, `onChange`, `variant: 'overlay'\|'card'` | `dashboard/page.tsx`, `relatorios`, `financeiro` | G |
| DayPicker | `src/components/DayPicker.tsx` | Calendário mensal para saltar para um dia, com bolinha nos dias marcados | `value`, `marks: Record<ymd,cor>`, `onPick`, `onClose`, `onMonthChange` | `chamados/page.tsx` | G |
| PeriodNav | `src/components/PeriodNav.tsx` | Alternador Dia/Semana/Mês com setas | `mode`, `offset`, `label`, `onMode`, `onOffset`, `max` | `RodriguesComissoesBoard`, `LojaHome` | G (usa `lib/period.ts`) |
| AddressExtraFields | `src/components/AddressExtraFields.tsx` | Número, complemento e referência | `number`, `complement`, `reference`, `onChange`, classes | clientes novo/editar, chamados novo/editar | G\* |
| StockPartPicker | `src/components/StockPartPicker.tsx` | Busca de peça do estoque com lista rolável | `items`, `onAdd` | `RetornoModal`, chamados novo/editar/finalizar | G\* |
| PartsGuaranteeEditor | `src/components/PartsGuaranteeEditor.tsx` | Garantia por peça (peça + prazo) | `value`, `onChange`, `suggestions`, `inputCls` | `RodriguesQuoteFields`, `[id]/editar`, `[id]/finalizar` | G\* (`lib/parts-guarantee.ts`) |
| GuaranteePicker | `src/components/GuaranteePicker.tsx` | Garantia da OS (opção única; "sem garantia" pede motivo) | `value`, `onChange`, `reason`, `onReason`, `inputCls` | `[id]/finalizar` | G\* |
| AfterHoursToggle | `src/components/AfterHoursToggle.tsx` | Marca serviço fora do horário comercial (+ `commissionPctFor`) | `checked`, `onChange`, `readOnly`, `tecnico` | chamados novo/editar | C (Rodrigues) |
| ScheduleFields | `src/components/ScheduleFields.tsx` | Duração prevista + aviso de conflito com outro chamado/bloqueio | `auxiliaryId`, `day`, `time`, `duration`, `onDuration`, `ignoreCallId` | chamados novo/editar | G\* |
| SignaturePad | `src/components/SignaturePad.tsx` | Assinatura com o dedo em tela cheia, sempre "deitada"; gera PNG recortado | `title`, `subtitle`, `onSave(dataUrl)`, `onClose` | `[id]/imprimir`, `TecnicoSignatureSettings`, `DocumentSignatureSettings` | G |
| RodriguesApplianceSection | `src/components/RodriguesApplianceSection.tsx` | Chips de aparelho → marca → serviço → valor (usa `applianceTypesFor`) | várias (aparelho, marca, serviço, valor…) | chamados novo/editar | C |
| RodriguesQuoteFields | `src/components/RodriguesQuoteFields.tsx` | Campos extras do orçamento (`quotes.details`) | `value`, `onChange` | orçamentos novo/editar | C |
| ChannelSettings | `src/components/ChannelSettings.tsx` | CRUD de canais próprios (`custom_channels`) | — | `configuracoes` | G |
| RodriguesCommissionSettings | `src/components/RodriguesCommissionSettings.tsx` | % de comissão por técnico (comercial e fora do horário) + horário comercial | — | `configuracoes` | C |
| DocumentSignatureSettings / TecnicoSignatureSettings | `src/components/*.tsx` | Assinatura da empresa (`call_form_config.document_signature`) / assinatura fixa do técnico | — | `configuracoes` / `conta` | G\* |
| AccountAccessCard | `src/components/AccountAccessCard.tsx` | Mostra quem está logado, com trocar senha e sair | — | `conta`, `configuracoes` (Rodrigues/Loja) | G |
| `input` (classe) | `src/components/LojaModals.tsx` | String de classes Tailwind padrão de input | — | Loja, FuelLogs, OsRefunds, TecnicoHome, ShopOrderEditor | G |

### 7.2 Layout / modais

| Componente | Arquivo | O que faz | Props | Onde | Tipo |
|---|---|---|---|---|---|
| Portal | `src/components/Portal.tsx` | `createPortal` no `<body>`, para que modais fiquem acima da nav inferior, que é animada | `children` | SignaturePad, ShopOrderDocument, LojaModals, ServiceTimer | G |
| Sheet | `src/components/LojaModals.tsx` | Bottom-sheet/modal (Portal, cabeçalho com X, safe-area) | `title`, `onClose`, `children` | Loja, TecnicoHome, FuelLogs, OsRefunds… | G (está num arquivo "Loja", convém mover) |
| Toast | `src/components/Toast.tsx` | `ToastProvider` (no layout), `useToast()`, `toastSuccess/toastError` globais | `children` | 16 arquivos | G |
| OnboardingWizard | `src/components/OnboardingWizard.tsx` | Primeiro acesso: marca, área (`vertical`), categorias, origens; grava `call_form_config.vertical` | `tenantId`, `initialName`, `onComplete` | `dashboard/layout.tsx` | G |
| QuickActionsFAB | `src/components/QuickActionsFAB.tsx` | FAB de ações rápidas | — | **nenhum** (código morto) | G |
| RetornoModal | `src/components/RetornoModal.tsx` | Agenda/registra retorno (garantia) | `onClose` | `chamados/page.tsx` | C |
| ScheduleBlockModal | `src/components/ScheduleBlockModal.tsx` | Criar/editar bloqueio de agenda | `day`, `block`, `defaultAuxiliaryId`, `onClose`, `onSaved` | `chamados/page.tsx` | G\* |
| ItemFormModal, ReceiveModal, MediaSheet, ItemPicker | `src/components/LojaModals.tsx` | Cadastro de item, entrada de mercadoria, mídias, seletor de item | vários | Loja | C (Loja) |
| ServiceTimer | `src/components/ServiceTimer.tsx` | Iniciar/encerrar atendimento (hora gravada no banco) | `callId`, `status`, `onChanged`, `isReturn` | `TecnicoCallView`, `chamados/[id]` | G\* |
| ChangeOutcome | `src/components/ChangeOutcome.tsx` | Técnico muda o resultado do chamado | `callId`, `status`, `onChanged` | `TecnicoCallView` | G\* |
| logos | `src/components/logos.tsx` | `ConnectDigitalLogo` (marca da agência) | `size`, `className` | login, redefinir-senha, layout | G |

### 7.3 Tabelas / listas / painéis

| Componente | Arquivo | O que faz | Onde | Tipo |
|---|---|---|---|---|
| RodriguesDayBoard | `src/components/RodriguesDayBoard.tsx` | Painel do dia por técnico (linha do tempo de 0h a 24h + bloqueios) | `chamados/page.tsx` (gestor Rod.) | C |
| RodriguesComissoesBoard | `src/components/RodriguesComissoesBoard.tsx` | Comissões por técnico/período, dar baixa, comprovante (imagem); modo "dia" da Eletromark | `auxiliares/page.tsx` | C |
| RodriguesSaidas | `src/components/RodriguesSaidas.tsx` | Saídas agrupadas por tipo (comissão, peça, Uber, maquininha, Google Ads…) e por OS; exporta `RODRIGUES_CATEGORIES` | `financeiro/page.tsx` | C |
| PartsUsedReport | `src/components/PartsUsedReport.tsx` | Peças usadas no dia (todas as OS), somadas | `estoque/page.tsx` | G\* |
| FuelLogs (`TecnicoFuelCard`, `GestorFuelCard`) | `src/components/FuelLogs.tsx` | Lançar e listar abastecimentos com foto da nota | `TecnicoHome` (se `fuel_logs`) | C (Eletromark) |
| OsRefunds | `src/components/OsRefunds.tsx` | Estorno parcial/total de OS (gestor lança, técnico consulta) | `chamados/[id]`, `TecnicoCallView` | G\* |
| PhotoGallery | `src/components/PhotoGallery.tsx` | Miniaturas + visualizador em tela cheia com swipe | `TecnicoCallView`, `pedidos/[id]` | G |
| LojaEstoque | `src/components/LojaEstoque.tsx` | Estoque da Loja (Vendi/Chegou) | `estoque` | C (Loja) |
| CallsReportBuilder | `src/components/CallsReportBuilder.tsx` | Gerador de relatório de chamados com multi-filtro (período, canais, origens, status) → `/relatorio-chamados` ou PDF | `relatorios` (Nova Ambiental) | G (só ativado para Nova Ambiental) |

### 7.4 Cards / resumos (telas "home")

| Componente | Arquivo | O que faz | Tipo |
|---|---|---|---|
| TecnicoHome | `src/components/TecnicoHome.tsx` | Início do técnico: resumo do mês, a receber no acerto (semana/dia), fila, busca, abastecimento | C (Rodrigues/Eletromark) |
| TecnicoCallView | `src/components/TecnicoCallView.tsx` | Chamado na visão do técnico (cadeado, Waze, timer, finalizar) | C |
| LojaHome | `src/components/LojaHome.tsx` | Início da Loja: entradas e saídas, estoque, atalhos | C (Loja) |
| CommissionBreakdown | `src/components/CommissionBreakdown.tsx` | Resumo do acerto: bruto → peças → líquido → comissão → site/gasolina/Uber → total. Props: `entries`, `orders`, `pct`, `title` | G\* (pensado para a Eletromark) |
| OwnerDashboard (interno) | `src/app/dashboard/page.tsx` | KPIs, notificações, recebíveis (`lib/db/dashboard.ts`) | G (com extras Rodrigues) |

### 7.5 Gráficos

- **recharts** é usado em **um único arquivo**: `src/app/dashboard/relatorios/page.tsx` (`BarChart`, `Bar`, `XAxis`, `YAxis`, `CartesianGrid`, `Tooltip`, `ResponsiveContainer`), num gráfico de receita por semana (`data.revenueByWeek`) a partir de `lib/db/reports.ts`.
- As telas da demo (`src/app/demo/relatorios`, `demo/dashboard`) **não** usam recharts: as barras são `div`s com CSS.
- Não há um componente de gráfico reutilizável. Para reaproveitar, vale extrair um `<RevenueBarChart>`.

### 7.6 Documentos / PDF / compartilhamento

| Peça | Arquivo | O que faz | Onde | Tipo |
|---|---|---|---|---|
| `buildSheetCanvas`, `sheetFile`, `shareFile`, `downloadFile` | `src/lib/sheet-capture.ts` | Captura um elemento com **html2canvas-pro** (largura fixa), gera PNG ou PDF A4 multipágina (**jspdf**, import dinâmico) e envia por `navigator.share` com fallback para download | `[id]/imprimir`, `RodriguesComissoesBoard`, `relatorio-chamados`, `use-sheet-share` | G |
| `useSheetShare(ref, fileBase, title, key, enabled)` | `src/lib/use-sheet-share.ts` | Pré-gera PDF e PNG em segundo plano para que o "Enviar" abra o compartilhamento direto no toque (exigência do iOS). Retorna `send(kind)`, `busy`, `error`, `files` | `[id]/imprimir`, `[id]/relatorio`, `orcamentos/[id]`, `ShopOrderDocument` | G |
| ScaledSheet | `src/components/ScaledSheet.tsx` | Mostra uma folha de largura fixa (A4 = 794px) reduzida para caber na tela. Props: `width`, `children` | imprimir, relatorio, orçamento, ShopOrderDocument | G |
| RodriguesDocument | `src/components/RodriguesDocument.tsx` | Folha A4 (Orçamento/OS/Laudo/Relatório) só com estilos inline, para captura. Props: `header`, `title`, `client`, `info`, `items`, `parts`, `fees`, `payment`, `guarantee`, `signatures`… (`RodriguesDocProps`); `DOC_WIDTH = 794` | imprimir, relatorio, orçamento, ShopOrderDocument | C no nome, **quase G** no conteúdo (cabeçalho vem de `docHeaderOf(tenant)`) |
| RodriguesCertificado | `src/components/RodriguesCertificado.tsx` | Réplica do "Certificado de Garantia" em papel | `[id]/imprimir` | C |
| `rodriguesOsDoc`, `rodriguesVisitReportDoc`, `OS_DOC_KINDS` | `src/lib/rodrigues-os-doc.ts` | Monta as props do RodriguesDocument a partir de chamado + OS + visitas | imprimir, relatorio | C |
| `docHeaderOf`, `RODRIGUES_DOC_HEADER`, `QuoteDetails` | `src/lib/rodrigues-doc.ts` | Cabeçalho dos documentos (padrão Rodrigues, sobrescrito por `call_form_config.document_header`) | documentos | C (padrão fixo) |
| ShopOrderDocument | `src/components/ShopOrderDocument.tsx` | Escolhe o tipo de documento do pedido da Loja e compartilha | `pedidos/[id]` | C (Loja) |
| `loadServicePhotos`, `servicePhotosSince` | `src/lib/service-photos.ts` | Fotos do bucket `chamados-anexos` tiradas depois do início do atendimento | imprimir, relatorio | G\* |
| Romaneio / OS padrão / Relatórios imprimir / resumo-dia | `chamados/[id]/romaneio`, `chamados/[id]/imprimir`, `relatorios/imprimir`, `resumo-dia` | Usam `html2canvas`/`jspdf` diretamente na página (código duplicado, anterior ao `sheet-capture`) | — | G (modelo desentupidora) |

### 7.7 Utilitários de lib

| Arquivo | Exporta | O que faz | Tipo |
|---|---|---|---|
| `src/lib/payments.ts` | `PAYMENT_METHOD_OPTIONS`, `PaymentLine`, `cardGross`, `paymentsSum`, `hasCard`, `cleanPayments`, `paymentSummaryFields`, `paymentsFromOs`, `osCardGross`, `osCardPending`, `formatPaymentLine` | Pagamento dividido (`service_orders.payments`) + campos-resumo legados | G |
| `src/lib/period.ts` | `periodOf(mode, offset)`, `ptDate`, `settlementOf(tenant)` | Períodos Dia/Semana/Mês navegáveis; acerto `'dia' \| 'semana'` vindo de `commission_settlement` | G |
| `src/lib/business-hours.ts` | `DEFAULT_BUSINESS_HOURS`, `isAfterHours`, `localDateTime`, `formatDuration` | Espelha `compute_after_hours()` do banco (migration_v25) | G |
| `src/lib/cep.ts` | `lookupCep(cep)` | ViaCEP (pública, sem chave) | G |
| `src/lib/address.ts` | `formatAddress`, `navigationAddress` | Monta endereço para exibição e para o Waze | G |
| `src/lib/maps.ts` | `mapsUrl(address)` | Link universal do Waze | G |
| `src/lib/channels.ts` | `BASE_CHANNELS`, `channelsFor`, `channelLabel`, `customChannels`, `isNovoAmbiental`, `channelValueOf` | Canais de atendimento (5 fixos + `custom_channels` + Google Maps/Nova Ambiental + Loja/Rodrigues) | G (com 2 regras de cliente) |
| `src/lib/use-call-origins.ts` | `useCallOrigins()`, `getOriginLabel` | Origens de `tenants.call_origins` (rótulos fixos `site_lider`, `site_millenium`, `site_poa`, `site_praja`…) | G (com rótulos de cliente) |
| `src/lib/service-config.ts` | `SERVICE_CONFIG`, `SERVICE_CATEGORIES`, `GELADEIRA_PRESET_CATEGORIES`, marcas, `applianceTypesFor`, `getServiceConfig(cat, millenium)`, `rodriguesServiceLabel`, `serviceWithoutAppliance` | Categorias de serviço da OS (desentupidora) + aparelhos de refrigeração | G + C |
| `src/lib/tecnico-queue.ts` | `localYmd`, `callDay`, `compareQueue`, `computeLocks`, `callKind`, `FINISHED_TABS`, `useTecnicoQueue` | Fila e cadeados do técnico (regra de tela) | G\* |
| `src/lib/greeting.ts` | `greeting(profileName, tenantName)`, `ownerNameOf(tenant)` | "Olá, Fulano!" e nome do dono nos avisos (`owner_name`; o slug `rodrigues-refrigeracao` está fixo como fallback) | G |
| `src/lib/parts-guarantee.ts` | `PART_PERIODS`, `cleanPartsGuarantee`, `partGuaranteeLine` | Garantia por peça | G |
| `src/lib/recent-visit-fees.ts` | `getRecentVisitFees`, `addRecentVisitFee` | Últimas taxas de visita (localStorage) | G |
| `src/lib/loja.ts` | `isLojaMode`, `LOJA_CATEGORIES`, `LOJA_ALLOWED_PREFIXES` | Modo Loja | C (Loja) |
| `src/lib/tenant-context.tsx` | `TenantProvider`, `useTenant`, tipos `Tenant`, `BusinessHours` | Contexto do tenant | G |
| `src/lib/db/*` | CRUD por entidade | Funções finas sobre supabase-js (client), confiando no RLS | G (exceto `fuel`, `loja`, `shop-orders`) |
| `src/lib/types.ts` | tipos de domínio | Legado, ninguém importa | — |

---

---

## 8. Específico do cliente x genérico

### 8.1 Mecanismo de customização

1. **Flags em `tenants.call_form_config` (jsonb)**, ligadas por SQL em `supabase/` (`enable_*.sql`, `add_tenant_*.sql`, `set_*.sql`, `eletromark_*.sql`, migrations v40–v45) e lidas no front com `tenant?.call_form_config?.<flag>`. Algumas regras (taxas por chamado, comissão sobre taxa de visita, Uber, gasolina) são aplicadas **por triggers no banco** e o front só exibe o resultado.
2. **Checagens por slug ou nome**, poucas: `ownerNameOf` (`slug === 'rodrigues-refrigeracao'`) e `isNovoAmbiental` (regex `/nov[oa][\s_-]*ambiental/` em slug+nome, além da flag `novo_ambiental`).
3. **Colunas genéricas do tenant**: `call_origins`, `origin_branding` (cor/logo por origem no romaneio/OS), `enable_commissions`, `primary_color`, `logo_url`.
4. **Componentes com nome de cliente** (`Rodrigues*`, `Loja*`, `Shop*`), renderizados condicionalmente.

### 8.2 Tabela flag/condição → cliente → efeito → arquivos

| Flag / condição | Cliente(s) | O que muda | Arquivos |
|---|---|---|---|
| `rodrigues_custom: true` | Rodrigues Refrigeração (`rodrigues-refrigeracao`), Eletromark (`eletromark-refrigeracoes`) | Pacote completo de refrigeração: gestor + técnicos, nav com Estoque e Tempo de Serviço, painel do dia, bloqueios de agenda, retorno, aparelho/marca, CEP + número/complemento, status `pagou_somente_visita`, pagamento dividido, líquido do cartão, fora do horário, saídas agrupadas, comissões por técnico, documentos A4 próprios (OS/Orçamento/Laudo/Certificado/Relatório), assinatura, máscara de dinheiro, canal "Loja" | `dashboard/layout.tsx`, `dashboard/page.tsx`, `chamados/page.tsx`, `chamados/novo`, `chamados/[id]/(page\|editar\|imprimir\|relatorio)`, `clientes/novo`, `clientes/[id]/editar`, `orcamentos/(novo\|[id]\|[id]/editar)`, `financeiro`, `relatorios` (esconde origem), `configuracoes`, `estoque`, `tempo-servico`, `auxiliares`, `MoneyInput.tsx`, `lib/channels.ts` |
| `loja_mode: true` (`isLojaMode`) | Rodrigues – Loja (`rodrigues-loja`), Eletromark – Loja (`eletromark-loja`) | Conta só de estoque, vendas e gastos: `lojaNav`, `LOJA_ALLOWED_PREFIXES`, `LojaHome`, `LojaEstoque`, Pedidos, `LOJA_CATEGORIES`, Configurações reduzidas, sem onboarding | `lib/loja.ts`, `dashboard/layout.tsx`, `dashboard/page.tsx`, `estoque`, `pedidos/*`, `financeiro`, `configuracoes`, `MoneyInput.tsx`, `LojaHome`, `LojaEstoque`, `LojaModals`, `ShopOrderEditor`, `ShopOrderDocument`, `lib/db/loja.ts`, `lib/db/shop-orders.ts` |
| `document_header` | Eletromark, Eletromark – Loja (sem ele vale `RODRIGUES_DOC_HEADER`) | Cabeçalho (nome, CNPJ, endereço, PIX, formas de pagamento) dos documentos | `lib/rodrigues-doc.ts` |
| `document_signature` | Rodrigues, Eletromark, Lojas | Assinatura da empresa já aplicada nos documentos | `DocumentSignatureSettings.tsx`, `lib/rodrigues-doc.ts` |
| `business_hours` | Rodrigues, Eletromark | Horário comercial para a comissão "fora do horário" (o banco também calcula) | `chamados/novo`, `[id]/editar`, `RodriguesCommissionSettings`, `lib/business-hours.ts` |
| `owner_name` | Eletromark ("Marcos"), Rodrigues ("Rodrigues") | Nome do dono nos avisos ao técnico e nos pedidos | `lib/greeting.ts`, `ShopOrderEditor`, `pedidos/[id]`, `lib/db/shop-orders.ts` |
| `commission_settlement: 'dia'` | Eletromark | Acerto diário (padrão: semana): "a receber", `CommissionBreakdown`, baixa sem comprovante | `lib/period.ts` (`settlementOf`), `TecnicoHome`, `comissao/page.tsx`, `RodriguesComissoesBoard`, `FuelLogs` |
| `fuel_logs: true` | Eletromark | Técnico lança abastecimento com foto. Regra do banco: 75% empresa / 25% técnico (sem reembolso) | `TecnicoHome` (`TecnicoFuelCard`), `FuelLogs.tsx`, `lib/db/fuel.ts`, `migration_v40.sql`+ |
| `daily_tech_fee {amount,label}` | Eletromark (v40; **removido** na v42) | Taxa por dia trabalhado (Google Ads). Só tipada, sem uso no front | `tenant-context.tsx`, `migration_v40/v42.sql` |
| `call_fees {company_amount, tecnico_amount, label}` | Eletromark (R$ 200 empresa / R$ 25 técnico, "Google Ads") | Lançado por trigger em `calls`; o front só mostra as linhas | `migration_v42.sql`, `eletromark_google_ads_*.sql`; o front mostra em `RodriguesSaidas`/`CommissionBreakdown` |
| `visit_fee_commission: true` | Eletromark | Técnico ganha comissão sobre a taxa de visita (trigger) | `migration_v44.sql` (front: só exibição) |
| `uber_reimburse: true` | Eletromark | O técnico paga o Uber da OS e recebe de volta no acerto | `chamados/[id]/finalizar/page.tsx`, `migration_v45.sql`, `CommissionBreakdown` |
| `appliance_types: string[]` | Eletromark (Geladeira, Freezer, Máquina de Lavar) | Lista de aparelhos do chamado (padrão: lista completa) | `lib/service-config.ts` (`applianceTypesFor`), `RodriguesApplianceSection` |
| `millenium_custom_os: true` | Millenium (desentupidora) | OS própria: equipe/auxiliar digitados à mão, débito/crédito + taxa, "recebido/passado por" no terceirizado, Sucção/Hidrojateamento sem sub-opção, levantamento completo e unidade M/L na OS impressa, vários auxiliares por OS | `chamados/novo`, `[id]/editar`, `[id]/nova-os`, `[id]/imprimir`, `auxiliares`, `lib/service-config.ts` (`getServiceConfig`), `enable_millenium_custom_os.sql` |
| `isNovoAmbiental()` (flag `novo_ambiental` ou slug/nome) + `custom_channels` | Nova Ambiental | Canal "Google Maps"; em Relatórios, a aba Chamados vira `CallsReportBuilder` → `/relatorio-chamados` | `lib/channels.ts`, `relatorios/page.tsx`, `CallsReportBuilder.tsx`, `relatorio-chamados/page.tsx`, `novo_ambiental_canais.sql` |
| `custom_channels: [{value,label}]` | qualquer tenant (criado em Configurações) | Canais extras de atendimento | `lib/channels.ts`, `ChannelSettings.tsx` |
| `simplified: true` | nenhum script liga (disponível) | Formulário "Novo Chamado" enxuto | `chamados/novo/page.tsx` |
| `vertical` | gravado pelo onboarding (`desentupidora`, geladeira…) | Só sugere categorias no onboarding; não há leitura posterior | `OnboardingWizard.tsx` |
| `enable_commissions` (coluna) | qualquer | Liga o módulo de comissões dos auxiliares | `auxiliares`, `configuracoes` |
| `call_origins` + `origin_branding` (colunas) | LÍDER e redes de desentupidora (`site_lider`, `site_millenium`, `site_poa`, `site_praja`, `indicacao`, `terceirizado`) | Origem do chamado e cor/logo por origem no romaneio/OS/orçamento | `lib/use-call-origins.ts`, `api/chat/route.ts`, `romaneio`, `imprimir`, `orcamentos/[id]`, `configuracoes` |
| `slug === 'rodrigues-refrigeracao'` | Rodrigues | Fallback do nome do dono | `lib/greeting.ts` |
| Fluxo padrão (sem flags) | LÍDER e demais desentupidoras (HS Hidráulica, Desentupidora HS, Especial BH…) | Categorias Desobstrução/Hidrojateamento/Limpeza/Sucção/CO2, romaneio, terceirizado/parceria, equipes, auxiliares | `lib/service-config.ts`, `chamados/*`, `romaneio`, `api/chat/route.ts` (prompt "desentupimento") |
| `/demo/*` | Demonstração comercial | Telas estáticas com mock, senha fixa, cor azul | `src/app/demo/**` |

### 8.3 Núcleo genérico x arquivos específicos

**Núcleo genérico (funciona para qualquer tenant):**
- Infra: `src/proxy.ts`, `src/lib/supabase/*`, `src/lib/tenant-context.tsx`, `src/app/layout.tsx`, `globals.css`, `src/app/page.tsx`, `redefinir-senha`, `api/admin/*`, `api/master/*`, `dashboard/master/*`.
- Casca: `dashboard/layout.tsx` (sem os ramos técnico/Loja/Rodrigues), `Toast`, `Portal`, `OnboardingWizard`, `logos`, `AccountAccessCard`.
- Módulos: Início (`OwnerDashboard`), Chamados (lista/novo/detalhe/editar/nova-os/imprimir/romaneio), Financeiro (Saídas/Entradas/Boletos/Saldo), Orçamentos, Clientes, Fornecedores, Comissões (`auxiliares`), Relatórios (+ imprimir, recharts), Assistente IA (`chat` + `/api/chat`), Configurações, `resumo-dia`.
- Inputs/utilitários: `DateRangePicker`, `DayPicker`, `PeriodNav`, `MoneyInput`, `SignaturePad`, `PhotoGallery`, `ScaledSheet`, `ChannelSettings`, `CallsReportBuilder`, `lib/payments`, `lib/period`, `lib/business-hours`, `lib/cep`, `lib/address`, `lib/maps`, `lib/channels`, `lib/sheet-capture`, `lib/use-sheet-share`, `lib/greeting`, `lib/parts-guarantee`, `lib/recent-visit-fees`, `lib/db/*` (exceto fuel/loja/shop-orders).

**Específico de cliente:**

| Cliente | Arquivos |
|---|---|
| Rodrigues/Eletromark (`rodrigues_custom`) | `Rodrigues*.tsx` (ApplianceSection, Certificado, ComissoesBoard, CommissionSettings, DayBoard, Document, QuoteFields, Saidas), `TecnicoHome`, `TecnicoCallView`, `TecnicoSignatureSettings`, `ServiceTimer`, `ChangeOutcome`, `RetornoModal`, `ScheduleBlockModal`, `ScheduleFields`, `AfterHoursToggle`, `PaymentLinesEditor`, `OsRefunds`, `GuaranteePicker`, `PartsGuaranteeEditor`, `PartsUsedReport`, `StockPartPicker`, `AddressExtraFields`, `DocumentSignatureSettings`, `CommissionBreakdown`; libs `rodrigues-doc.ts`, `rodrigues-os-doc.ts`, `tecnico-queue.ts`, `service-photos.ts`, `db/service-visits.ts`, `db/schedule-blocks.ts`, `db/signatures.ts`, `db/stock.ts`; páginas `comissao`, `conta`, `estoque`, `tempo-servico`, `chamados/[id]/finalizar`, `chamados/[id]/relatorio` |
| Eletromark (extras) | `FuelLogs.tsx`, `lib/db/fuel.ts`; regras nos triggers v40–v45 |
| Loja (`loja_mode`) | `LojaHome`, `LojaEstoque`, `LojaModals` (exceto `Sheet`/`input`), `ShopOrderEditor`, `ShopOrderDocument`, `lib/loja.ts`, `lib/db/loja.ts`, `lib/db/shop-orders.ts`, `dashboard/pedidos/*` |
| Millenium | ramos `isMillenium` espalhados (sem arquivo próprio) |
| Nova Ambiental | `CallsReportBuilder` (genérico), `relatorio-chamados`, regra em `lib/channels.ts` |
| Demo | `src/app/demo/**`, `public/demo-manifest.json` |
| Legado / morto | `QuickActionsFAB.tsx`, `lib/types.ts`, `dashboard/saidas/*` (fora da nav), `public/logo-lider.png`, dependências `groq-sdk` e `framer-motion` |

### 8.4 Checklist: começar um sistema novo a partir deste

**Manter**
- [ ] `src/proxy.ts`, `src/lib/supabase/*`, `src/lib/tenant-context.tsx` (limpar a tipagem de `call_form_config` e criar um `features` tipado).
- [ ] `supabase/schema.sql` + a lógica de `migration_v19.sql` (`my_tenant_id`, `my_role`, `my_auxiliary_id`, policies por papel). Consolidar v2–v46 num schema único novo.
- [ ] Casca `dashboard/layout.tsx` (sidebar, bottom nav, drawer, tema, cor do tenant, Toast), mantendo o padrão "nav por papel + `ALLOWED_PREFIXES` + redirect".
- [ ] Login, `redefinir-senha`, `api/admin/*`, `api/master/*` + painel master (trocar `MASTER_EMAIL` fixo por env/claim).
- [ ] Componentes genéricos: `Toast`, `Portal`, `Sheet` + `input` (mover de `LojaModals.tsx` para `components/ui/`), `MoneyInput` (máscara ligada por prop/flag, não por `rodrigues_custom`), `DateRangePicker`, `DayPicker`, `PeriodNav`, `SignaturePad`, `PhotoGallery`, `ScaledSheet`.
- [ ] Libs: `payments`, `period`, `business-hours`, `cep`, `address`, `maps`, `channels`, `sheet-capture`, `use-sheet-share`, `greeting`, `db/*` genéricos.
- [ ] `RodriguesDocument` + `rodrigues-doc.ts`, renomeados para `DocumentSheet`/`doc-header.ts`, com o cabeçalho sempre vindo do tenant.

**Remover / isolar**
- [ ] `src/app/demo/**` e `demo-manifest.json` (ou refazer a demo sobre o código real).
- [ ] Todos os `Rodrigues*`, `Tecnico*`, `Loja*`, `Shop*`, `FuelLogs` e páginas `pedidos`, `estoque`, `tempo-servico`, `comissao`, `conta`, `finalizar`, `relatorio`, se o novo produto não tiver técnico de campo/loja. Caso tenha, transformá-los em módulos ligados por feature flag.
- [ ] Ramos `isMillenium`, `isNovoAmbiental`, `slug === 'rodrigues-refrigeracao'`, rótulos `site_lider/site_millenium/...` e o prompt "desentupimento" de `/api/chat`.
- [ ] `SERVICE_CONFIG` (desentupidora) e listas de aparelhos/marcas: passar para tabela/config por tenant.
- [ ] Scripts pontuais de `supabase/` (`add_tenant_*`, `eletromark_*`, `*_zerar_testes`, `link_debora_*`…).
- [ ] Código morto: `QuickActionsFAB`, `lib/types.ts`, `dashboard/saidas/*` (se Financeiro cobrir), `groq-sdk`, `framer-motion`, `logo-lider.png`; renomear o pacote `lider-financeiro`.
- [ ] Unificar a exportação PDF/PNG duplicada (romaneio, imprimir padrão, relatórios/imprimir, resumo-dia) em `sheet-capture`/`useSheetShare`.
- [ ] Rever a segurança: as checagens de tela (nav, cadeado da fila, `isTecnico`) não protegem nada; toda regra nova precisa de policy RLS correspondente.

---

## 9. Pontos de atenção para o sistema novo

Coisas encontradas na leitura que valem corrigir ao copiar o projeto:

**Esquema que não está nos scripts** (foi criado direto no painel do Supabase; o banco novo precisa delas):
- Colunas `tenants.call_form_config` (jsonb), `calls.call_channel`, `calls.call_time` e `cash_entries.client_id` não são criadas em nenhum `.sql` de `supabase/`.
- O bucket de Storage `chamados-anexos` não tem script de criação (só é citado em comentário na v40).
- → No sistema novo, escreva **uma migration inicial única** com o estado final (seção 3) em vez de reaplicar `schema.sql` + 46 migrations.

**Código quebrado ou morto**
- `src/app/api/chat/route.ts` grava `service_orders.execution_type` e `notes`, que não existem no banco — a OS criada pelo chat provavelmente falha.
- Trigger `_apply_daily_tech_fee` (v40) continua ativo, mas sem efeito: a chave `daily_tech_fee` foi removida da Eletromark na v42 (substituída por `call_fees`).
- Sem uso: `src/components/QuickActionsFAB.tsx`, `src/lib/types.ts`, rotas `/dashboard/saidas` (fora do menu), pacotes `groq-sdk` e `framer-motion`.
- `npm run lint` acusa vários `any` antigos (o build não roda o lint).

**Segurança**
- A RLS deixa o técnico **escrever** em `teams`, `service_types`, `suppliers` e `tenant_sequences` (as policies dessas tabelas são só por tenant). No novo, restrinja escrita a `my_role() <> 'tecnico'`.
- `MASTER_EMAILS` tem um e-mail padrão fixo no código; `layout.tsx` também compara com uma constante fixa só para mostrar o menu. Deixe só a variável de ambiente.
- A navegação e as checagens por página só escondem telas; quem protege os dados de verdade é a RLS (seção 3.5).

**Regras de negócio inconsistentes**
- "Líquido" é calculado de jeitos diferentes no Início (dashboard), em Relatórios e no saldo do Financeiro (ver seção 6). Não existe "ticket médio" no código. No novo, centralize as fórmulas num lugar só (uma função SQL ou um módulo `lib/finance.ts`).
- Faturamento de serviço vem de `service_orders.total_value` (+ `calls.visit_fee`), não de `cash_entries` — entradas manuais e faturamento de serviço são fontes separadas.
- Regras por cliente ficam espalhadas em `if (flag)` no front e em `call_form_config` no banco. Para o cliente novo, prefira um conjunto pequeno de flags documentadas (seção 8) ou um código-base separado sem as personalizações dos outros clientes.

**Operação**
- Supabase no plano Free não tem backup automático. Antes de qualquer SQL que apaga dados, confira o que precisa ficar.
- Deploy: rodar o SQL novo **antes** de publicar o front que depende dele.
