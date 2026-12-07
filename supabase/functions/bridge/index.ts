// Edge Function "bridge": leva uma decisão aprovada ao repositório como Draft PR.
//
// Segredos (Supabase › Edge Functions › Secrets), nunca no código:
//   GITHUB_APP_ID            número da GitHub App
//   GITHUB_APP_PRIVATE_KEY   chave privada (.pem) da app, conteúdo completo
//   BRIDGE_REPO              opcional, "dono/repositório" (padrão abaixo)
//   GROQ_API_KEY             chave do Groq (plano gratuito); se existir, é usada nos planos
//   GROQ_MODEL               opcional, modelo do Groq (padrão em core.js)
//   ANTHROPIC_API_KEY        chave da Claude API (usada quando não há chave do Groq)
//   ANTHROPIC_MODEL          opcional, modelo do Claude (padrão em core.js)
//   CHAT_DAILY_LIMIT         opcional, mensagens por organização em 24 h (padrão em core.js)
//   TOOL_DAILY_LIMIT         opcional, ferramentas construídas por organização em 24 h
//   RADAR_DAILY_LIMIT        opcional, execuções do radar por organização em 24 h
//   RADAR_GEOS               opcional, regiões do Google Trends separadas por vírgula (padrão PT,BR)
// SUPABASE_URL e as chaves do projeto (SUPABASE_PUBLISHABLE_KEYS e
// SUPABASE_SECRET_KEYS, ou as antigas SUPABASE_ANON_KEY e
// SUPABASE_SERVICE_ROLE_KEY) já existem na Edge Function. A chave secreta só é
// usada aqui, para gravar a auditoria.
//
// Implantar com verify_jwt = false: a sessão do usuário é verificada abaixo
// (auth.getUser), como recomenda o Supabase para as chaves novas.
import { createClient } from "npm:@supabase/supabase-js@2.109.0";
import {
  CHAT_DEFAULT_DAILY_LIMIT, RADAR_DEFAULT_DAILY_LIMIT, RADAR_DEFAULT_GEOS, TOOL_DEFAULT_DAILY_LIMIT,
  chatWithDirector, chooseProvider, executeDecision, executePlan, executeTool, isDirectorRole,
  isToolDecision, planAuthorRole, publicError, runRadar, validateQuestion
} from "./core.js";

const DEFAULT_REPO = "ricardodsf03/apex-virtual-group";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS"
};

// Lê uma chave do dicionário novo (JSON por nome) ou, na falta, da variável antiga.
function projectKey(dictionaryVar: string, legacyVar: string): string {
  try {
    const keys = JSON.parse(Deno.env.get(dictionaryVar) ?? "{}");
    const key = keys.default ?? Object.values(keys)[0];
    if (typeof key === "string" && key) return key;
  } catch { /* usa a variável antiga */ }
  return Deno.env.get(legacyVar) ?? "";
}

function aiProvider() {
  return chooseProvider({
    groqKey: (Deno.env.get("GROQ_API_KEY") ?? "").trim(),
    groqModel: (Deno.env.get("GROQ_MODEL") ?? "").trim(),
    anthropicKey: (Deno.env.get("ANTHROPIC_API_KEY") ?? "").trim(),
    anthropicModel: (Deno.env.get("ANTHROPIC_MODEL") ?? "").trim()
  });
}

function reply(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json" }
  });
}

Deno.serve(async request => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (request.method !== "POST") return reply(405, { error: "Método não permitido." });

  const authorization = request.headers.get("Authorization") ?? "";
  if (!authorization.startsWith("Bearer ")) return reply(401, { error: "Entre na sua conta." });

  let body: Record<string, unknown> = {};
  try {
    body = await request.json();
  } catch {
    return reply(400, { error: "Pedido inválido." });
  }
  if (body?.action === "chat") return handleChat(authorization, body);
  if (body?.action === "radar") return handleRadar(authorization);
  const decisionId = String(body?.decision_id ?? "");
  const kind = String(body?.kind ?? "record");
  if (!UUID.test(decisionId)) return reply(400, { error: "Decisão inválida." });
  if (!["record", "plan", "tool"].includes(kind)) return reply(400, { error: "Tipo de pedido inválido." });

  const url = Deno.env.get("SUPABASE_URL")!;
  // Cliente com a sessão do usuário: a RLS decide o que ele pode ver.
  const asUser = createClient(url, projectKey("SUPABASE_PUBLISHABLE_KEYS", "SUPABASE_ANON_KEY"), {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false }
  });
  const { data: userData, error: userError } = await asUser.auth.getUser();
  if (userError || !userData?.user) return reply(401, { error: "Sessão inválida. Entre de novo." });
  const userId = userData.user.id;

  const { data: decision, error: decisionError } = await asUser
    .from("decisions")
    .select("id, organization_id, title, rationale, proposed_by_role, status, decision_note, decided_at")
    .eq("id", decisionId)
    .maybeSingle();
  if (decisionError) return reply(500, { error: "Não foi possível ler a decisão." });
  if (!decision) return reply(404, { error: "Decisão não encontrada. Espere a sincronização e tente de novo." });
  if (decision.status !== "Aprovada") return reply(409, { error: "Só decisões aprovadas podem ir para o repositório." });
  if (kind === "tool" && !isToolDecision(decision)) {
    return reply(409, { error: "Só decisões com título \"Ferramenta: ...\" podem ser construídas." });
  }

  const { data: isOwner } = await asUser
    .from("organization_members")
    .select("role")
    .eq("organization_id", decision.organization_id)
    .eq("user_id", userId)
    .eq("role", "owner")
    .maybeSingle();
  if (!isOwner) return reply(403, { error: "Só o dono da organização pode usar a Bridge." });

  // Auditoria com a chave de serviço (o navegador não consegue escrever aqui).
  const asServer = createClient(url, projectKey("SUPABASE_SECRET_KEYS", "SUPABASE_SERVICE_ROLE_KEY"), {
    auth: { persistSession: false }
  });
  const { data: existing } = await asServer
    .from("bridge_runs")
    .select("id, status, pr_url, pr_number")
    .eq("decision_id", decisionId)
    .eq("kind", kind)
    .maybeSingle();
  if (existing?.status === "opened") {
    return reply(200, { status: "opened", kind, pr_url: existing.pr_url, pr_number: existing.pr_number, repeated: true });
  }
  if (existing?.status === "running") return reply(409, { error: "Esta decisão já está sendo enviada." });

  // Ferramentas gastam mais tokens: limite diário por organização.
  if (kind === "tool") {
    const limit = Number(Deno.env.get("TOOL_DAILY_LIMIT") ?? "") || TOOL_DEFAULT_DAILY_LIMIT;
    const { count } = await asServer
      .from("bridge_runs")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", decision.organization_id)
      .eq("kind", "tool")
      .gte("updated_at", new Date(Date.now() - 24 * 3600 * 1000).toISOString());
    if ((count ?? 0) >= limit) {
      return reply(429, { error: `Limite de ${limit} ferramentas em 24 horas atingido. Tente amanhã.` });
    }
  }

  let runId = existing?.id;
  if (runId) {
    await asServer.from("bridge_runs").update({ status: "running", error: null, requested_by: userId }).eq("id", runId);
  } else {
    const { data: run, error: runError } = await asServer
      .from("bridge_runs")
      .insert({ organization_id: decision.organization_id, decision_id: decisionId, requested_by: userId, kind })
      .select("id")
      .single();
    if (runError) return reply(409, { error: "Esta decisão já está sendo enviada." });
    runId = run.id;
  }

  const [owner, repo] = (Deno.env.get("BRIDGE_REPO") ?? DEFAULT_REPO).split("/");
  try {
    const github = {
      decision,
      fetchFn: fetch,
      appId: (Deno.env.get("GITHUB_APP_ID") ?? "").trim(),
      privateKey: Deno.env.get("GITHUB_APP_PRIVATE_KEY") ?? "",
      owner,
      repo
    };
    let result;
    if (kind === "plan") {
      // O conselho da organização, lido com a sessão do usuário (RLS): o autor
      // do plano e a lista que o agente usa para atribuir responsáveis.
      const { data: board } = await asUser
        .from("directors")
        .select("role_code, name, description")
        .eq("organization_id", decision.organization_id);
      const director = (board ?? []).find(item => item.role_code === planAuthorRole(decision));
      result = await executePlan({
        ...github,
        director,
        board: board ?? [],
        profile: await readProfile(asUser, decision.organization_id),
        ...aiProvider()
      });
    } else if (kind === "tool") {
      const { data: cto } = await asUser
        .from("directors")
        .select("role_code, name, description")
        .eq("organization_id", decision.organization_id)
        .eq("role_code", "CTO")
        .maybeSingle();
      result = await executeTool({
        ...github,
        director: cto ?? undefined,
        profile: await readProfile(asUser, decision.organization_id),
        ...aiProvider()
      });
    } else {
      result = await executeDecision(github);
    }
    await asServer.from("bridge_runs").update({
      status: "opened",
      branch: result.branch,
      commit_sha: result.commit,
      pr_number: result.number,
      pr_url: result.url
    }).eq("id", runId);
    return reply(200, { status: "opened", kind, pr_url: result.url, pr_number: result.number, branch: result.branch });
  } catch (error) {
    console.error("bridge:", error);
    const message = publicError(error);
    await asServer.from("bridge_runs").update({ status: "failed", error: message.slice(0, 300) }).eq("id", runId);
    return reply(502, { error: message });
  }
});

// ---------------------------------------------------------------------------
// Perfil da empresa e conversa com um diretor
// ---------------------------------------------------------------------------
// deno-lint-ignore no-explicit-any
async function readProfile(asUser: any, organizationId: string): Promise<string> {
  const { data } = await asUser
    .from("company_profiles")
    .select("content")
    .eq("organization_id", organizationId)
    .maybeSingle();
  return String(data?.content ?? "");
}

async function handleChat(authorization: string, body: Record<string, unknown>) {
  const role = String(body?.role ?? "");
  if (!isDirectorRole(role)) return reply(400, { error: "Diretor inválido." });
  const checked = validateQuestion(body?.message);
  if (!checked.ok) return reply(400, { error: checked.error });

  const url = Deno.env.get("SUPABASE_URL")!;
  const asUser = createClient(url, projectKey("SUPABASE_PUBLISHABLE_KEYS", "SUPABASE_ANON_KEY"), {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false }
  });
  const { data: userData, error: userError } = await asUser.auth.getUser();
  if (userError || !userData?.user) return reply(401, { error: "Sessão inválida. Entre de novo." });
  const userId = userData.user.id;

  // A organização da pessoa (RLS: só vê as suas).
  const { data: member } = await asUser
    .from("organization_members")
    .select("organization_id")
    .eq("user_id", userId)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (!member) return reply(403, { error: "Conta sem organização." });
  const organizationId = member.organization_id;

  // Limite diário por organização, para não estourar o plano gratuito.
  const limit = Number(Deno.env.get("CHAT_DAILY_LIMIT") ?? "") || CHAT_DEFAULT_DAILY_LIMIT;
  const since = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
  const { count } = await asUser
    .from("agent_messages")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", organizationId)
    .gte("created_at", since);
  if ((count ?? 0) >= limit) {
    return reply(429, { error: `Limite de ${limit} mensagens em 24 horas atingido. Tente mais tarde.` });
  }

  const [boardResult, tasksResult, decisionsResult, historyResult, profile] = await Promise.all([
    asUser.from("directors").select("role_code, name, description").eq("organization_id", organizationId),
    asUser.from("tasks").select("title, status").eq("organization_id", organizationId).eq("owner_role", role)
      .neq("status", "Concluída").order("created_at", { ascending: false }).limit(12),
    asUser.from("decisions").select("title, status").eq("organization_id", organizationId).eq("proposed_by_role", role)
      .order("created_at", { ascending: false }).limit(8),
    asUser.from("agent_messages").select("question, answer").eq("organization_id", organizationId).eq("role_code", role)
      .order("created_at", { ascending: false }).limit(6),
    readProfile(asUser, organizationId)
  ]);
  const board = boardResult.data ?? [];
  const director = board.find(item => item.role_code === role) ?? { role_code: role, name: role, description: "" };

  try {
    const answer = await chatWithDirector(fetch, {
      ...aiProvider(),
      director,
      board,
      profile,
      tasks: tasksResult.data ?? [],
      decisions: decisionsResult.data ?? [],
      history: (historyResult.data ?? []).reverse(),
      question: checked.question
    });
    const asServer = createClient(url, projectKey("SUPABASE_SECRET_KEYS", "SUPABASE_SERVICE_ROLE_KEY"), {
      auth: { persistSession: false }
    });
    const { data: saved } = await asServer.from("agent_messages").insert({
      organization_id: organizationId,
      user_id: userId,
      role_code: role,
      question: checked.question,
      answer: answer.text,
      provider: answer.provider,
      model: answer.model.slice(0, 80)
    }).select("id, created_at").single();
    return reply(200, { answer: answer.text, provider: answer.provider, id: saved?.id, created_at: saved?.created_at });
  } catch (error) {
    console.error("bridge chat:", error);
    return reply(502, { error: publicError(error) });
  }
}

// ---------------------------------------------------------------------------
// Radar de tendências: o CMO propõe ferramentas (só o dono pode pedir)
// ---------------------------------------------------------------------------
async function handleRadar(authorization: string) {
  const url = Deno.env.get("SUPABASE_URL")!;
  const asUser = createClient(url, projectKey("SUPABASE_PUBLISHABLE_KEYS", "SUPABASE_ANON_KEY"), {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false }
  });
  const { data: userData, error: userError } = await asUser.auth.getUser();
  if (userError || !userData?.user) return reply(401, { error: "Sessão inválida. Entre de novo." });
  const userId = userData.user.id;

  const { data: member } = await asUser
    .from("organization_members")
    .select("organization_id")
    .eq("user_id", userId)
    .eq("role", "owner")
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (!member) return reply(403, { error: "Só o dono da organização pode rodar o radar." });
  const organizationId = member.organization_id;

  const asServer = createClient(url, projectKey("SUPABASE_SECRET_KEYS", "SUPABASE_SERVICE_ROLE_KEY"), {
    auth: { persistSession: false }
  });
  const limit = Number(Deno.env.get("RADAR_DAILY_LIMIT") ?? "") || RADAR_DEFAULT_DAILY_LIMIT;
  const { count } = await asServer
    .from("radar_runs")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", organizationId)
    .gte("created_at", new Date(Date.now() - 24 * 3600 * 1000).toISOString());
  if ((count ?? 0) >= limit) {
    return reply(429, { error: `O radar já rodou ${limit} vezes nas últimas 24 horas. Tente amanhã.` });
  }

  const [decisionsResult, profile] = await Promise.all([
    asUser.from("decisions").select("title").eq("organization_id", organizationId)
      .order("created_at", { ascending: false }).limit(60),
    readProfile(asUser, organizationId)
  ]);
  const existingTitles = (decisionsResult.data ?? []).map(item => String(item.title));
  const geos = (Deno.env.get("RADAR_GEOS") ?? "").split(",").map(item => item.trim()).filter(item => /^[A-Za-z]{2}$/.test(item));

  try {
    const result = await runRadar({
      fetchFn: fetch,
      geos: geos.length ? geos : RADAR_DEFAULT_GEOS,
      ...aiProvider(),
      profile,
      existingTitles
    });
    await asServer.from("radar_runs").insert({
      organization_id: organizationId,
      requested_by: userId,
      status: "ok",
      trends_count: result.trends,
      ideas: result.ideas,
      provider: result.provider,
      model: result.model.slice(0, 80)
    });
    return reply(200, { trends: result.trends, ideas: result.ideas });
  } catch (error) {
    console.error("bridge radar:", error);
    const message = publicError(error);
    await asServer.from("radar_runs").insert({
      organization_id: organizationId,
      requested_by: userId,
      status: "failed",
      error: message.slice(0, 300)
    });
    return reply(502, { error: message });
  }
}
