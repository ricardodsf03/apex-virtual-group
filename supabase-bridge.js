// Botões da Bridge nas decisões aprovadas (módulo ES): "Registrar no
// repositório" (kind "record"), "Pedir plano ao diretor" (kind "plan", com IA)
// e, nas decisões "Ferramenta: ...", "Construir ferramenta" (kind "tool").
// Também o Radar de tendências: o CMO propõe ferramentas como decisões
// pendentes. Chama a Edge Function "bridge", que abre Draft PRs no GitHub.
// Só funciona com sessão iniciada; no modo local os botões não aparecem.

import { parsePrUrl } from "./office-core.js";

let client = null;
let organizationId = null;
const runs = {};
window.apexBridgeRuns = runs;
// Estado de cada PR no GitHub ("open", "closed" ou "merged"), para o
// Escritório 3D avisar só dos PRs que ainda esperam o seu merge.
const prStates = {};
window.apexPrStates = prStates;
window.apexRadarRunning = false;

// Avisa o Escritório 3D de que algo mudou no estado ao vivo.
function notifyLive() {
  window.dispatchEvent(new CustomEvent("apex:live"));
}

function rerender() {
  if (typeof window.renderDecisions === "function") window.renderDecisions();
  notifyLive();
}

// O repositório é público: a API do GitHub responde sem login (60 pedidos
// por hora). Guarda o resultado por 10 minutos e verifica no máximo 10 PRs.
const PR_CACHE_KEY = "apex.prStates.v1";
const PR_CACHE_MS = 10 * 60 * 1000;

function readPrCache() {
  try {
    const cached = JSON.parse(sessionStorage.getItem(PR_CACHE_KEY) || "{}");
    return cached && typeof cached === "object" ? cached : {};
  } catch {
    return {};
  }
}

async function checkPullRequests() {
  const cache = readPrCache();
  const now = Date.now();
  const opened = Object.values(runs)
    .filter(run => run.status === "opened" && parsePrUrl(run.pr_url))
    .sort((a, b) => Number(b.pr_number) - Number(a.pr_number))
    .slice(0, 10);
  let changed = false;
  for (const run of opened) {
    const pr = parsePrUrl(run.pr_url);
    const hit = cache[run.pr_url];
    if (hit && now - hit.at < PR_CACHE_MS) {
      if (prStates[pr.number] !== hit.state) { prStates[pr.number] = hit.state; changed = true; }
      continue;
    }
    try {
      const response = await fetch(`https://api.github.com/repos/${pr.owner}/${pr.repo}/pulls/${pr.number}`, {
        headers: { Accept: "application/vnd.github+json" }
      });
      if (!response.ok) break; // limite atingido ou sem rede: tenta mais tarde
      const data = await response.json();
      const state = data.merged_at ? "merged" : data.state === "open" ? "open" : "closed";
      cache[run.pr_url] = { state, at: now };
      if (prStates[pr.number] !== state) { prStates[pr.number] = state; changed = true; }
    } catch {
      break;
    }
  }
  try { sessionStorage.setItem(PR_CACHE_KEY, JSON.stringify(cache)); } catch { /* armazenamento indisponível */ }
  if (changed) notifyLive();
}

async function loadRuns() {
  for (const key of Object.keys(runs)) delete runs[key];
  if (!client || !organizationId) return rerender();
  const { data, error } = await client
    .from("bridge_runs")
    .select("decision_id, kind, status, pr_url, pr_number, error")
    .eq("organization_id", organizationId);
  if (error) {
    console.error("Apex: não foi possível ler as execuções da Bridge.", error);
  } else {
    for (const row of data) runs[`${row.decision_id}:${row.kind || "record"}`] = row;
  }
  rerender();
  checkPullRequests();
}

// Lê a mensagem de erro devolvida pela função, sem expor detalhes internos.
async function errorMessage(error) {
  try {
    const body = await error?.context?.json?.();
    if (body?.error) return String(body.error).slice(0, 200);
  } catch { /* resposta sem JSON */ }
  return "Não foi possível falar com a Bridge. Tente de novo.";
}

async function send(decisionId, kind) {
  const decision = window.apexGetState?.().decisions.find(item => item.id === decisionId);
  if (!decision || decision.status !== "Aprovada") return;
  const questions = {
    plan: `Pedir um plano com IA para "${decision.title}"? O diretor escreve o plano e a Bridge abre um Draft PR.`,
    tool: `Construir "${decision.title}"? O CTO gera a página, o controle de qualidade testa e a Bridge abre um Draft PR. Até 3 por dia.`,
    record: `Registrar a decisão "${decision.title}" no repositório? A Bridge vai abrir um Draft PR.`
  };
  const question = questions[kind] ?? questions.record;
  if (!confirm(question)) return;

  const key = `${decisionId}:${kind}`;
  runs[key] = { decision_id: decisionId, kind, status: "running" };
  rerender();
  try {
    await window.apexSyncNow?.(); // a decisão tem de estar no Supabase antes
    const { data, error } = await client.functions.invoke("bridge", {
      body: { decision_id: decisionId, kind }
    });
    if (error) {
      runs[key] = { decision_id: decisionId, kind, status: "failed", error: await errorMessage(error) };
    } else {
      runs[key] = { decision_id: decisionId, kind, status: "opened", pr_url: data.pr_url, pr_number: data.pr_number };
      if (data.pr_number) prStates[data.pr_number] = "open";
      if (!data.repeated) {
        const what = { plan: "o plano", tool: "a ferramenta" }[kind] ?? "o registro";
        window.apexRecord?.("Bridge", `Abriu o Draft PR #${data.pr_number} com ${what} da decisão "${decision.title}".`, "bridge");
      }
    }
  } catch (error) {
    console.error("Apex: falha na Bridge.", error);
    runs[key] = { decision_id: decisionId, kind, status: "failed", error: "Não foi possível falar com a Bridge. Tente de novo." };
  }
  rerender();
}

document.querySelector("#decisionList")?.addEventListener("click", event => {
  const id = event.target?.dataset?.decisionBridge;
  const requested = event.target?.dataset?.bridgeKind;
  const kind = ["plan", "tool"].includes(requested) ? requested : "record";
  if (id && client && organizationId) send(id, kind);
});

// ---------------------------------------------------------------------------
// Radar de tendências: o CMO lê o Google Trends e propõe até 3 ferramentas,
// que entram como decisões pendentes. Nada é construído sem a sua aprovação.
// ---------------------------------------------------------------------------
const radarBtn = document.querySelector("#radarBtn");
const radarStatus = document.querySelector("#radarStatus");

function setRadar(text, kind = "") {
  if (!radarStatus) return;
  radarStatus.hidden = !text;
  radarStatus.textContent = text;
  radarStatus.dataset.kind = kind;
}

function updateRadarButton() {
  if (radarBtn) radarBtn.hidden = !(client && organizationId);
  if (!(client && organizationId)) setRadar("");
}

async function runRadar() {
  if (!client || !organizationId || radarBtn.disabled) return;
  if (!confirm("Rodar o radar? O CMO lê as tendências de hoje (Portugal e Brasil) e propõe até 3 ferramentas como decisões pendentes.")) return;
  radarBtn.disabled = true;
  window.apexRadarRunning = true;
  notifyLive();
  setRadar("O CMO está lendo as tendências (até 1 minuto)…");
  try {
    const { data, error } = await client.functions.invoke("bridge", { body: { action: "radar" } });
    if (error) return setRadar(await errorMessage(error), "error");
    const known = new Set((window.apexGetState?.().decisions ?? []).map(item => item.title.trim().toLowerCase()));
    let added = 0;
    for (const idea of data.ideas ?? []) {
      if (known.has(String(idea.title).trim().toLowerCase())) continue;
      if (window.apexAddDecision?.(idea.title, idea.rationale, "CMO")) added++;
    }
    if (added) {
      window.apexSyncNow?.();
      setRadar(`O CMO leu ${data.trends} tendências e propôs ${added} ferramenta(s). Aprove só as que fazem sentido em Pendentes.`, "ok");
    } else {
      setRadar(`O CMO leu ${data.trends} tendências e não achou nenhuma ideia boa o bastante hoje. Isso é normal: tente amanhã.`);
    }
  } catch (error) {
    console.error("Apex: falha no radar.", error);
    setRadar("Não foi possível falar com a Bridge. Tente de novo.", "error");
  } finally {
    radarBtn.disabled = false;
    window.apexRadarRunning = false;
    notifyLive();
  }
}

radarBtn?.addEventListener("click", runRadar);

window.addEventListener("apex:organization-ready", event => {
  client = window.apexSupabase?.client ?? null;
  organizationId = event.detail?.organizationId ?? null;
  updateRadarButton();
  loadRuns();
});

window.addEventListener("apex:signed-out", () => {
  organizationId = null;
  for (const key of Object.keys(prStates)) delete prStates[key];
  updateRadarButton();
  loadRuns();
});

// Ao abrir o escritório, confirma de novo quais PRs ainda esperam o merge.
window.addEventListener("apex:view", event => {
  if (event.detail?.view === "office" && organizationId) checkPullRequests();
});
