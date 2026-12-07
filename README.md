# Apex Virtual Group

Protótipo responsivo do centro de comando da Apex Virtual Group, pensado para iPadOS e computadores. Versão atual: **0.12.0** ("Apex Core").

## O que já existe
- Dashboard responsivo com cinco vistas: Visão geral, Conselho, Projetos, Tarefas e Documentos.
- Nove diretores virtuais (CEO, CFO, COO, CTO, CLO, CMO, CCO, CSO, CRO) como perfis. **Não há IA conectada.**
- **Persistência local:** projetos, tarefas e atividade ficam salvos no `localStorage` do navegador (chave `apex.core.v02`). Os dados são validados ao carregar e, se estiverem corrompidos, o app volta ao estado inicial.
- **Projetos:** criação com validação de nome vazio e duplicado.
- **Tarefas:** criar, atribuir a um diretor, mudar o estado (Por iniciar, Em curso, Concluída), excluir com confirmação e filtrar por estado.
- **Atividade recente:** histórico local das últimas 100 ações.
- **Conta (Supabase Auth):** botão Entrar/Sair no topo, com e-mail e senha. Ao entrar pela primeira vez cria a organização "Apex Virtual Group", o membro `owner` e os 9 diretores (idempotente). **Os projetos e tarefas continuam no `localStorage`; ainda não são sincronizados com o Supabase.**
- **Supabase (conexão base):** `supabase-config.js` (URL e chave pública validadas) e `supabase-client.js` (cliente oficial numa versão fixa). O estado aparece no rodapé da barra lateral. **Ainda não há tabelas, autenticação nem leitura/escrita de dados.**
- **PWA:** manifesto com ícones e service worker que funciona offline (incluindo as fontes depois da primeira visita).
- **Controlo de qualidade:** testes automáticos e um quality gate executados no GitHub Actions em cada push e pull request.

Os dois projetos e as seis tarefas iniciais são exemplos. Os dados ficam apenas neste dispositivo e navegador, sem sincronização.

## O que ainda NÃO está conectado
Não existem agentes de IA reais, uso das tabelas de projetos e tarefas do Supabase pelo app, sincronização entre dispositivos, execução em segundo plano nem integração com APIs. A estatística "Decisões pendentes" está sempre em zero porque ainda não há módulo de decisões. Não introduza chaves secretas no frontend.

## Executar localmente
```bash
python3 -m http.server 8000 --directory .
```
Abra `http://localhost:8000`. Num Codespace, abra a porta 8000 na aba **Ports**.

Também pode publicar esta interface estática em qualquer hosting de sites estáticos. Para produção, configure domínio, HTTPS e políticas de segurança.

## Supabase
O projeto Supabase está conectado apenas no nível da configuração. Os dados do app continuam no `localStorage`.

- `supabase-config.js` salva o URL e a **publishable key** (`sb_publishable_...`), que é pública por desenho. A proteção dos dados virá das políticas RLS.
- **Nunca** colocar aqui `service_role`, `sb_secret_*`, a senha do banco de dados ou comandos de terminal. O quality gate falha se aparecerem.
- `supabase-client.js` carrega `@supabase/supabase-js` de uma versão fixa (`SUPABASE_JS_VERSION`) e expõe `window.apexSupabase` (`client`, `validation`, `testConnection()`). Se a rede falhar, o dashboard continua a funcionar.
- Antes de criar tabelas: ativar RLS em todas e validar com os avisos de segurança do Supabase. Não correr migrações sem rever o esquema.

## Autenticação
- Entrada por **e-mail e senha** (Supabase Auth). Ao criar conta, a senha precisa ter 12 ou mais caracteres. A sessão fica salva pelo cliente Supabase no navegador.
- O Supabase pode pedir confirmação de e-mail ao criar conta. Nesse caso o app avisa e só deixa entrar depois de confirmar.
- Depois de criar a conta do fundador, **desativar a criação de contas** no painel do Supabase (Authentication, Sign In / Providers) e ativar MFA. Qualquer pessoa com o URL consegue, por padrão, se registrar (só vê os seus próprios dados, mas é desnecessário).
- A lógica (`auth-core.js`) não toca no DOM e tem testes com um cliente simulado; o fluxo completo foi testado no browser com um Supabase simulado. O login real depende do projeto Supabase e da rede.
- **Esqueci a senha:** no diálogo de entrada, digite o e-mail e toque em "Esqueci a senha". O link enviado abre o app e pede a nova senha (mínimo de 12 caracteres). No Supabase, em Authentication › URL Configuration, o endereço do app tem de estar em Site URL e em Redirect URLs.

## Banco de dados
`supabase/migrations/20261115190000_core_schema.sql` define organizações, membros, diretores, projetos, tarefas e atividade, com **RLS em todas as tabelas**: cada usuário só vê os dados das organizações a que pertence, o papel anônimo não tem acesso e a atividade é só de acrescentar.

**Estado: aplicada ao projeto Supabase (15/11/2026), com 0 avisos de segurança. As tabelas estão vazias e o frontend continua usando o `localStorage`.** O app já faz login e cria a organização e os diretores; falta conectar os projetos, tarefas e atividade.

- As políticas usam funções `SECURITY DEFINER` no esquema privado `private` (com `search_path` fixo) para evitar recursão entre políticas.
- Para testar o banco de dados com um Postgres local (variáveis `PGHOST`, `PGUSER`, `PGPASSWORD`): `./scripts/test-rls.sh`. Cria um banco temporário, aplica as migrações e corre `supabase/tests/rls.test.sql` (dois usuários, escritas cruzadas, anônimo, restrições). O CI faz o mesmo num Postgres 16.
- Convites de membros não estão incluídos: hoje só o criador da organização pode ser membro. Serão uma migração à parte, com fluxo feito no servidor.
- Depois de aplicar uma nova migração ao Supabase, correr os avisos de segurança (`get_advisors`).

## Sincronização (desde a v0.5.0)
Com a sessão iniciada, projetos, tarefas e atividade são copiados para o Supabase (organização do usuário, protegida por RLS).
- **Primeira entrada:** se a organização está vazia, os dados locais são enviados.
- **Entradas seguintes:** o estado da nuvem substitui a cópia local (alterações locais feitas sem sessão e ainda não enviadas são perdidas).
- **Depois de cada alteração:** envio automático (cerca de 0,6 s depois). Sem rede ou com erro, o app continua com os dados locais e mostra "Sem sincronização".
- **Sem sessão:** tudo funciona só em modo local, como antes.
- Código: `sync-core.js` (lógica, testada com cliente simulado) e `supabase-sync.js` (ligação à interface).
- Limitação conhecida: sem resolução de conflitos entre dispositivos (vale o último envio).

## Decisões (v0.6.0)
Vista **Decisões**: qualquer diretor (ou o fundador) propõe; só o **dono** da organização aprova ou rejeita.
- Quem decidiu e quando é preenchido pelo servidor (gatilho no banco), não pelo navegador.
- Uma decisão tomada **não pode ser alterada nem apagada** (aplicado no banco e na interface).
- O contador "Decisões pendentes" da visão geral é real.
- Migração: `supabase/migrations/20261115210000_decisions.sql`, com testes RLS (dono decide, membro não, isolamento entre organizações).
- Conflito entre dispositivos: se a mesma decisão for tomada de forma diferente em dois lugares, vale a primeira e a sincronização do outro mostra "Sem sincronização".

## Bridge (v0.7.0)
Leva uma **decisão aprovada** ao repositório como **Draft PR**, sem nunca escrever no `main`.
- Na vista Decisões, com sessão iniciada, cada decisão aprovada mostra **Registrar no repositório**.
- A Edge Function `bridge` (`supabase/functions/bridge/`) confere a sessão, que a decisão é da organização, que está aprovada e que quem pede é o dono.
- Cria o branch `apex/decisao-<nome>-<id>`, faz um commit com `docs/decisoes/<data>-<nome>.md` e abre um Draft PR. O CI roda no PR e o merge é humano.
- Auditoria na tabela `bridge_runs` (quem pediu, decisão, branch, commit, PR). O navegador só lê; quem escreve é a função. Uma execução por decisão; se falhar, pode tentar de novo.
- Travas no código (`core.js`): só branches `apex/*`; recusa `.github/`, migrações, funções, `.env` e chaves; bloqueia conteúdo que pareça chave ou token; no máximo 20 arquivos.
- Credencial: **GitHub App** com permissões *Contents: read & write* e *Pull requests: read & write*, instalada só neste repositório.
- Segredos (Supabase › Edge Functions › Secrets): `GITHUB_APP_ID` e `GITHUB_APP_PRIVATE_KEY` (conteúdo do `.pem`). Nunca no código nem no chat.
- Implantação com `verify_jwt = false`: a sessão é verificada no código (`auth.getUser`), como o Supabase recomenda para as chaves novas.

## Agentes: planos com IA (v0.8.0)
Numa decisão aprovada, **Pedir plano ao diretor** faz o diretor que propôs a decisão (ou o CEO, se foi o Fundador) escrever um plano de execução com o Claude.
- A Bridge commita o plano em `docs/planos/<data>-<nome>.md` num branch `apex/plano-*` e abre um Draft PR. O agente não escolhe caminhos nem altera código.
- O texto da decisão vai para o modelo marcado como dado (não como instrução). O plano passa pelo filtro de segredos antes de ir para o GitHub.
- A auditoria (`bridge_runs`) distingue `record` (registro) de `plan` (plano): no máximo um de cada por decisão.
- Provedor de IA (v0.9.1): se existir `GROQ_API_KEY`, os planos usam o **Groq** (plano gratuito, modelo `openai/gpt-oss-120b`, raciocínio baixo); senão, a **Claude API** (`ANTHROPIC_API_KEY`). Opcionais: `GROQ_MODEL` e `ANTHROPIC_MODEL`.
- O texto do plano é limpo antes do commit (sem espaços no fim das linhas, que o CI recusa) (v0.9.2).
- Erros do provedor aparecem com a explicação dele (por exemplo, falta de saldo ou limite de uso).
- Limites do Groq grátis (referência; o valor exato está em console.groq.com › Limits): ~200 mil tokens/dia e ~8 mil/minuto. Um plano gasta ~2 mil tokens: dezenas por dia, ~3 por minuto.
- O agente recebe a lista real dos 9 diretores da organização e só atribui responsáveis entre eles e o Fundador (v0.8.1).
- A justificativa da decisão é obrigatória (mínimo de 20 caracteres): é a base do plano (v0.8.1).
- Custo: cada plano é uma chamada à Claude API, paga por uso na conta Anthropic do fundador.

## Escritório 3D (v0.9.0)
Vista **Escritório 3D**: a sede virtual da Apex, com os 9 diretores do conselho cada um na sua sala de vidro com néon, ao longo de um corredor. O CEO fica no fundo, com o telão do conselho.
- Cada sala mostra, no monitor e no painel lateral, as **tarefas e decisões reais** daquele diretor.
- O estado do diretor muda a cena: **digitando** (tarefa em curso), **com fila** (tarefas por iniciar), **livre**, ou com um **anel vermelho pulsando** quando há uma decisão dele à espera do fundador.
- Tocar numa sala aproxima a câmara e abre os detalhes; arrastar gira; dois dedos aproximam. Funciona no iPad (horizontal e em pé).
- Código: `office-core.js` (modelo, testado em Node) e `office3d.js` (cena). three.js r170 fica em `vendor/three/` (cópia oficial, MIT), carregado só quando a vista abre, e funciona offline.
- Sem WebGL, a vista avisa e o resto do app continua igual.

## Perfil da empresa e conversa com os diretores (v0.10.0)
- **Perfil da empresa** (Documentos): um texto que todos os agentes leem antes de responder ou planejar (fase, equipe, orçamento, ferramentas). Só o dono grava; tabela `company_profiles`.
- **Conversa com um diretor** (Escritório 3D → tocar numa sala): o diretor responde com base no perfil, no conselho e nas tarefas e decisões dele. As respostas têm **Virar tarefa** e **Virar decisão** (pendente da sua aprovação).
- Histórico e auditoria em `agent_messages` (o navegador só lê; quem grava é a função). Limite de **60 mensagens por 24 h** por organização (`CHAT_DAILY_LIMIT`).
- Usa o mesmo provedor dos planos (Groq grátis, ou Claude). Uma mensagem gasta ~2 mil tokens.

## Escritório 3D ao vivo (v0.12.0)
O Escritório 3D mostra o que cada diretor está fazendo **agora**, inspirado no Pixel Agents:

- **Balão em cima do diretor** quando ele está gerando com IA: o CTO "construindo a ferramenta…", quem propôs a decisão "escrevendo o plano…", o CMO "lendo as tendências…" (radar) e quem está na conversa "respondendo você…". O anel no chão pulsa na cor dele e ele digita mais rápido.
- **Alerta "!" vermelho** e o balão "PR #N espera o seu merge" quando um Draft PR da Bridge continua aberto no GitHub. O app confirma o estado na API pública do GitHub (sem login, até 10 PRs, guardado por 10 minutos) e só avisa quando o PR está mesmo aberto.
- **Selo "AO VIVO"** na cena (por exemplo, "2 diretores trabalhando · 1 PR espera você"), selos **IA** e **PR** nos cards das salas e o bloco **Agora** no painel da sala, com o link do PR.
- **Diretores livres** (sem tarefas, sem IA, sem PR) levantam e andam pela sala. Com "reduzir movimento" ativo no aparelho, ficam sentados.

O modelo (`liveActivity` em `office-core.js`) é testado em Node; o desenho fica em `office3d.js`.

## Fábrica de ferramentas (v0.11.0)
A Apex transforma assuntos em alta em **ferramentas web gratuitas** (calculadoras, geradores, conversores, checklists) publicadas no GitHub Pages. Você só aprova; o resto é dos agentes.

1. **Radar (CMO):** em Decisões, **📡 Radar de tendências**. A função lê o Google Trends de Portugal e do Brasil (RSS, sem IA e sem custo) e faz **uma** chamada ao modelo para escolher até 3 ideias boas. Cada uma vira uma decisão pendente `Ferramenta: ...` com problema, público, porquê e tendência. Se nada servir, o CMO não propõe nada.
2. **Aprovação (você):** aprove só as que fazem sentido.
3. **Construção (CTO):** numa decisão de ferramenta aprovada, **Construir ferramenta (CTO)**. O CTO gera uma página HTML única; um **controle de qualidade automático** a testa antes de chegar ao GitHub; se passar, a Bridge abre um Draft PR em `ferramentas/<nome>/index.html`.
4. **Merge (você):** teste a página e faça o merge. O workflow `apex-tools-pages.yml` publica só a pasta `ferramentas/` (com catálogo, `sitemap.xml` e `robots.txt`). O painel da Apex nunca é publicado.

**Controle de qualidade** (`validateTool` em `core.js`, o mesmo no servidor, no CI e na publicação): arquivo único com `lang="pt-BR"`, título, meta description e viewport; campos para o usuário e lógica real em JavaScript; nada externo (scripts, CSS, fontes, imagens, links), sem rede, cookies, `eval`, iframes nem formulários para fora; sem texto de exemplo nem segredos; entre 2 e 40 KB. A Bridge ainda acrescenta uma **CSP** que bloqueia no navegador qualquer coisa externa e um aviso de que a página foi feita com IA.

**Limites para o Groq gratuito:** radar até 2 vezes por dia (`RADAR_DAILY_LIMIT`), ferramentas até 3 por dia (`TOOL_DAILY_LIMIT`), sem novas tentativas automáticas. Um radar gasta ~3 mil tokens; uma ferramenta, ~7 mil (cabe no limite de ~8 mil por minuto). Regiões do radar: `RADAR_GEOS` (padrão `PT,BR`).

**Para ligar (uma vez):**
- Aplicar a migração `20261207000000_tool_factory.sql` e implantar de novo a função `bridge`.
- GitHub: Settings › Pages › Build and deployment › Source: **GitHub Actions**. O site fica em `https://ricardodsf03.github.io/apex-virtual-group/`.
- Anúncios e afiliados **não** estão incluídos: só depois de haver visitas, e com a sua aprovação.

## Cargos
| Código | Cargo |
| --- | --- |
| CEO | Estratégia e administração |
| CFO | Finanças |
| COO | Operações |
| CTO | Tecnologia |
| CLO | Jurídico e conformidade |
| CMO | Marketing (marca, campanhas, aquisição) |
| CCO | Comunicação e clientes |
| CSO | Segurança (inclui riscos, auditoria e continuidade) |
| CRO | Receitas e crescimento |

## Testes e qualidade
Requer Node.js 22 ou superior, sem dependências a instalar.

```bash
node --test tests/*.test.mjs        # app, configuração Supabase e autenticação (cliente simulado)
node scripts/quality-gate.mjs    # estrutura, versões coerentes, PWA e segredos
```

Ao mudar a versão, atualize `APP_VERSION` em `app.js`, `VERSION` em `service-worker.js` e este README. O quality gate falha se ficarem desalinhados.

## Estrutura
```
index.html, styles.css, app.js   interface e lógica
supabase-config.js, supabase-client.js   conexão com o Supabase
supabase-auth.js, auth-core.js           login (interface) e lógica testável (organização, diretores)
supabase/migrations, supabase/tests      esquema SQL com RLS e testes
ferramentas/                     ferramentas publicadas no GitHub Pages (uma pasta por ferramenta)
scripts/build-tools-site.mjs     monta o site das ferramentas (catálogo, sitemap)
manifest.json, service-worker.js, icons/   PWA
tests/                           testes (DOM simulado, sem dependências)
scripts/quality-gate.mjs         verificações estáticas
.github/workflows/               CI
```

## Próximas etapas técnicas
1. Criar backend FastAPI e autenticação.
2. Criar projeto Supabase e tabelas com políticas RLS.
3. Implementar o CEO-orquestrador e os agentes especializados.
4. Implementar filas duráveis para tarefas longas.
5. Integrar fornecedores de modelos de IA através do backend.
6. Conectar o dashboard a dados reais e criar o módulo de decisões.
7. Construir a experiência 3D com React Three Fiber numa fase posterior.

## Segurança
- Nunca salvar tokens/API keys em `app.js`, HTML ou outros arquivos públicos.
- Usar variáveis de ambiente no backend/hosting.
- Ativar MFA nas contas cloud.
- Começar com repositório privado.
- Não permitir pagamentos, contratos, mensagens externas ou alterações destrutivas sem aprovação humana.
