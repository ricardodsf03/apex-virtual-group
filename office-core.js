// Modelo do Escritório 3D: posição das salas e estado de cada diretor.
// Sem three.js nem DOM, para ser testado em Node. Quem desenha é office3d.js.

export const ROOM = 8;          // lado de cada sala (metros da cena)
export const CORRIDOR = 4;      // largura do corredor central
export const HEAD_ROOM = 12;    // sala do CEO, no fundo do corredor

const LEFT = ["CFO", "COO", "CTO", "CLO"];
const RIGHT = ["CMO", "CCO", "CSO", "CRO"];

// Cor de néon de cada diretor (hex), usada na placa, na luz e no avatar.
export const ROLE_COLORS = {
  CEO: 0xff4fd8, CFO: 0x41e2a6, COO: 0xffb547, CTO: 0x4fa8ff, CLO: 0xb68cff,
  CMO: 0xff6b8a, CCO: 0x5ce1ff, CSO: 0xff5050, CRO: 0x9dff6b
};

// Posição (centro) e orientação da porta de cada sala.
// Corredor ao longo de Z; salas à esquerda (x < 0) e à direita (x > 0).
export function roomLayout() {
  const rooms = [];
  const side = CORRIDOR / 2 + ROOM / 2;
  LEFT.forEach((role, i) => rooms.push({ role, x: -side, z: i * ROOM, w: ROOM, d: ROOM, door: "east" }));
  RIGHT.forEach((role, i) => rooms.push({ role, x: side, z: i * ROOM, w: ROOM, d: ROOM, door: "west" }));
  const end = (LEFT.length - 1) * ROOM + ROOM / 2 + HEAD_ROOM / 2;
  rooms.push({ role: "CEO", x: 0, z: end, w: CORRIDOR + 2 * ROOM, d: HEAD_ROOM, door: "south" });
  return rooms;
}

export function directorStats(role, state) {
  const tasks = (state?.tasks ?? []).filter(task => task.owner === role);
  const decisions = (state?.decisions ?? []).filter(item => item.proposer === role);
  const open = tasks.filter(task => task.status !== "Concluída");
  const stats = {
    openTasks: open.length,
    inProgress: tasks.filter(task => task.status === "Em curso").length,
    done: tasks.filter(task => task.status === "Concluída").length,
    pendingDecisions: decisions.filter(item => item.status === "Pendente").length,
    approvedDecisions: decisions.filter(item => item.status === "Aprovada").length,
    projects: (state?.projects ?? []).filter(project => project.owner === role).length,
    topTasks: open.slice(0, 3).map(task => ({ title: task.title, status: task.status }))
  };
  // Atenção (decisão à espera do fundador) > a trabalhar > com fila > livre.
  stats.mood = stats.pendingDecisions > 0 ? "attention"
    : stats.inProgress > 0 ? "working"
    : stats.openTasks > 0 ? "queued"
    : "idle";
  return stats;
}

export const MOOD_LABELS = {
  attention: "Aguarda a sua decisão",
  working: "Trabalhando",
  queued: "Com tarefas na fila",
  idle: "Livre"
};

// Tudo o que a cena precisa, a partir do estado do app e da lista de diretores.
export function officeModel(state, agents = []) {
  const byRole = Object.fromEntries(agents.map(agent => [agent.role, agent]));
  return roomLayout().map(room => {
    const agent = byRole[room.role] ?? { role: room.role, name: room.role, desc: "" };
    return {
      ...room,
      name: agent.name,
      desc: agent.desc ?? "",
      color: ROLE_COLORS[room.role] ?? 0xffffff,
      stats: directorStats(room.role, state)
    };
  });
}

// Resumo geral, mostrado no telão da entrada.
export function officeSummary(state) {
  const tasks = state?.tasks ?? [];
  const decisions = state?.decisions ?? [];
  return {
    openTasks: tasks.filter(task => task.status !== "Concluída").length,
    inProgress: tasks.filter(task => task.status === "Em curso").length,
    pendingDecisions: decisions.filter(item => item.status === "Pendente").length,
    projects: (state?.projects ?? []).length
  };
}

// ---------------------------------------------------------------------------
// Estado ao vivo (v0.12.0): o que cada diretor está fazendo agora.
// Fontes: execuções da Bridge (window.apexBridgeRuns), estado dos PRs no
// GitHub (window.apexPrStates), radar do CMO e conversa aberta com um diretor.
// ---------------------------------------------------------------------------
export const DIRECTOR_ROLES = ["CEO", "CFO", "COO", "CTO", "CLO", "CMO", "CCO", "CSO", "CRO"];

const BUSY_TEXT = {
  tool: "construindo a ferramenta…",
  plan: "escrevendo o plano…",
  record: "registrando a decisão…",
  radar: "lendo as tendências…",
  chat: "respondendo você…"
};
const BUSY_PRIORITY = { tool: 0, plan: 1, record: 2, radar: 3, chat: 4 };

// Quem faz o trabalho de cada tipo de execução da Bridge.
export function runOwner(kind, decision) {
  if (kind === "tool") return "CTO";
  const proposer = decision?.proposer;
  return DIRECTOR_ROLES.includes(proposer) ? proposer : "CEO";
}

// Lê dono, repositório e número de um link de PR do GitHub (ou null).
export function parsePrUrl(url) {
  const match = String(url ?? "").match(/^https:\/\/github\.com\/([A-Za-z0-9-]{1,39})\/([A-Za-z0-9._-]{1,100})\/pull\/(\d{1,7})(?:[/?#].*)?$/);
  return match ? { owner: match[1], repo: match[2], number: Number(match[3]) } : null;
}

export function liveActivity({ decisions = [], runs = {}, prStates = {}, radarRunning = false, chatRole = null } = {}) {
  const byRole = Object.fromEntries(DIRECTOR_ROLES.map(role => [role, { busy: null, busyKind: null, merges: [] }]));
  const setBusy = (role, kind) => {
    const slot = byRole[role];
    if (!slot) return;
    if (slot.busyKind === null || BUSY_PRIORITY[kind] < BUSY_PRIORITY[slot.busyKind]) {
      slot.busyKind = kind;
      slot.busy = BUSY_TEXT[kind];
    }
  };
  const byId = new Map(decisions.map(item => [item.id, item]));
  for (const run of Object.values(runs ?? {})) {
    const kind = ["tool", "plan", "record"].includes(run?.kind) ? run.kind : "record";
    const decision = byId.get(run?.decision_id);
    const role = runOwner(kind, decision);
    if (run?.status === "running") setBusy(role, kind);
    // Só avisa de merge quando o GitHub confirmou que o PR continua aberto.
    if (run?.status === "opened" && prStates[run.pr_number] === "open" && parsePrUrl(run.pr_url)) {
      byRole[role].merges.push({ number: run.pr_number, url: run.pr_url, title: decision?.title ?? "", kind });
    }
  }
  if (radarRunning) setBusy("CMO", "radar");
  if (chatRole) setBusy(chatRole, "chat");
  for (const slot of Object.values(byRole)) slot.merges.sort((a, b) => b.number - a.number);
  const roles = Object.values(byRole);
  return {
    byRole,
    summary: {
      busy: roles.filter(slot => slot.busy).length,
      merges: roles.reduce((total, slot) => total + slot.merges.length, 0)
    }
  };
}

export function liveSummaryText(summary) {
  const parts = [];
  if (summary.busy) parts.push(summary.busy === 1 ? "1 diretor trabalhando" : `${summary.busy} diretores trabalhando`);
  if (summary.merges) parts.push(summary.merges === 1 ? "1 PR espera você" : `${summary.merges} PRs esperam você`);
  return parts.length ? `AO VIVO · ${parts.join(" · ")}` : "AO VIVO · todos livres";
}
