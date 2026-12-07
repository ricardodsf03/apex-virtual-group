import { test } from "node:test";
import assert from "node:assert/strict";
import { roomLayout, officeModel, directorStats, officeSummary, ROOM, CORRIDOR, MOOD_LABELS } from "../office-core.js";

const AGENTS = ["CEO", "CFO", "COO", "CTO", "CLO", "CMO", "CCO", "CSO", "CRO"]
  .map(role => ({ role, name: `Diretor ${role}`, desc: `Área ${role}` }));

const state = {
  tasks: [
    { title: "A", owner: "CTO", status: "Em curso" },
    { title: "B", owner: "CTO", status: "Por iniciar" },
    { title: "C", owner: "CTO", status: "Concluída" },
    { title: "D", owner: "CMO", status: "Por iniciar" }
  ],
  decisions: [
    { title: "X", proposer: "CFO", status: "Pendente" },
    { title: "Y", proposer: "CFO", status: "Aprovada" },
    { title: "Z", proposer: "Fundador", status: "Pendente" }
  ],
  projects: [{ name: "P", owner: "CEO" }]
};

test("nove salas, uma por diretor, sem sobreposição", () => {
  const rooms = roomLayout();
  assert.equal(rooms.length, 9);
  assert.deepEqual(rooms.map(r => r.role).sort(), AGENTS.map(a => a.role).sort());
  const boxes = rooms.map(r => ({ role: r.role, x0: r.x - r.w / 2, x1: r.x + r.w / 2, z0: r.z - r.d / 2, z1: r.z + r.d / 2 }));
  for (const a of boxes) for (const b of boxes) {
    if (a === b) continue;
    const overlap = a.x0 < b.x1 - 1e-9 && b.x0 < a.x1 - 1e-9 && a.z0 < b.z1 - 1e-9 && b.z0 < a.z1 - 1e-9;
    assert.equal(overlap, false, `${a.role} sobrepõe ${b.role}`);
  }
  // as salas laterais deixam o corredor livre
  for (const r of rooms.filter(r => r.role !== "CEO")) assert.ok(Math.abs(r.x) - r.w / 2 >= CORRIDOR / 2 - 1e-9);
  assert.equal(rooms.find(r => r.role === "CTO").w, ROOM);
});

test("estado de cada diretor vem das tarefas e decisões reais", () => {
  const cto = directorStats("CTO", state);
  assert.equal(cto.openTasks, 2);
  assert.equal(cto.inProgress, 1);
  assert.equal(cto.done, 1);
  assert.equal(cto.mood, "working");
  assert.deepEqual(cto.topTasks.map(t => t.title), ["A", "B"]);
  assert.equal(directorStats("CFO", state).mood, "attention");
  assert.equal(directorStats("CMO", state).mood, "queued");
  assert.equal(directorStats("CSO", state).mood, "idle");
  assert.equal(directorStats("CEO", state).projects, 1);
  for (const mood of ["attention", "working", "queued", "idle"]) assert.ok(MOOD_LABELS[mood]);
});

test("modelo junta salas, diretores e cores; estado vazio não quebra", () => {
  const model = officeModel(state, AGENTS);
  const cfo = model.find(r => r.role === "CFO");
  assert.equal(cfo.name, "Diretor CFO");
  assert.equal(cfo.stats.pendingDecisions, 1);
  assert.equal(typeof cfo.color, "number");
  const empty = officeModel({}, []);
  assert.equal(empty.length, 9);
  assert.ok(empty.every(r => r.stats.mood === "idle"));
});

test("resumo do telão conta tudo, incluindo decisões do Fundador", () => {
  assert.deepEqual(officeSummary(state), { openTasks: 3, inProgress: 1, pendingDecisions: 2, projects: 1 });
  assert.deepEqual(officeSummary(undefined), { openTasks: 0, inProgress: 0, pendingDecisions: 0, projects: 0 });
});

// ---------------------------------------------------------------------------
// Estado ao vivo (v0.12.0)
// ---------------------------------------------------------------------------
import { liveActivity, liveSummaryText, parsePrUrl, runOwner } from "../office-core.js";

const DECISIONS = [
  { id: "d-tool", title: "Ferramenta: Simulador de IRS", proposer: "CMO", status: "Aprovada" },
  { id: "d-cfo", title: "Contratar contabilista", proposer: "CFO", status: "Aprovada" },
  { id: "d-fund", title: "Ideia do fundador", proposer: "Fundador", status: "Aprovada" }
];
const PR = number => `https://github.com/ricardodsf03/apex-virtual-group/pull/${number}`;

test("ao vivo: quem faz cada execução (ferramenta = CTO, fundador = CEO)", () => {
  assert.equal(runOwner("tool", DECISIONS[0]), "CTO");
  assert.equal(runOwner("plan", DECISIONS[1]), "CFO");
  assert.equal(runOwner("plan", DECISIONS[2]), "CEO");
  assert.equal(runOwner("record", undefined), "CEO");
});

test("ao vivo: link de PR só do GitHub, com número", () => {
  assert.deepEqual(parsePrUrl(PR(23)), { owner: "ricardodsf03", repo: "apex-virtual-group", number: 23 });
  assert.equal(parsePrUrl("https://github.com/o/r/pull/7#x").number, 7);
  assert.equal(parsePrUrl("https://evil.com/o/r/pull/7"), null);
  assert.equal(parsePrUrl("javascript:alert(1)"), null);
  assert.equal(parsePrUrl(undefined), null);
});

test("ao vivo: execuções em curso, radar e conversa deixam o diretor ocupado", () => {
  const live = liveActivity({
    decisions: DECISIONS,
    runs: {
      "d-tool:tool": { decision_id: "d-tool", kind: "tool", status: "running" },
      "d-cfo:plan": { decision_id: "d-cfo", kind: "plan", status: "running" }
    },
    radarRunning: true,
    chatRole: "CSO"
  });
  assert.equal(live.byRole.CTO.busy, "construindo a ferramenta…");
  assert.equal(live.byRole.CFO.busy, "escrevendo o plano…");
  assert.equal(live.byRole.CMO.busy, "lendo as tendências…");
  assert.equal(live.byRole.CSO.busy, "respondendo você…");
  assert.equal(live.byRole.COO.busy, null);
  assert.deepEqual(live.summary, { busy: 4, merges: 0 });
  assert.equal(liveSummaryText(live.summary), "AO VIVO · 4 diretores trabalhando");
});

test("ao vivo: a tarefa mais importante ganha o balão (ferramenta antes da conversa)", () => {
  const live = liveActivity({
    decisions: DECISIONS,
    runs: { "d-tool:tool": { decision_id: "d-tool", kind: "tool", status: "running" } },
    chatRole: "CTO"
  });
  assert.equal(live.byRole.CTO.busy, "construindo a ferramenta…");
  assert.equal(live.summary.busy, 1);
});

test("ao vivo: só avisa de merge quando o GitHub confirma que o PR está aberto", () => {
  const runs = {
    "d-cfo:plan": { decision_id: "d-cfo", kind: "plan", status: "opened", pr_number: 23, pr_url: PR(23) },
    "d-tool:tool": { decision_id: "d-tool", kind: "tool", status: "opened", pr_number: 24, pr_url: PR(24) },
    "d-fund:record": { decision_id: "d-fund", kind: "record", status: "opened", pr_number: 25, pr_url: PR(25) },
    "x:record": { decision_id: "x", kind: "record", status: "opened", pr_number: 26, pr_url: "https://evil.com/pull/26" }
  };
  const unknown = liveActivity({ decisions: DECISIONS, runs });
  assert.equal(unknown.summary.merges, 0, "sem confirmação do GitHub não há alerta");

  const live = liveActivity({ decisions: DECISIONS, runs, prStates: { 23: "open", 24: "merged", 25: "open", 26: "open" } });
  assert.deepEqual(live.byRole.CFO.merges.map(item => item.number), [23]);
  assert.equal(live.byRole.CFO.merges[0].title, "Contratar contabilista");
  assert.equal(live.byRole.CTO.merges.length, 0, "PR já com merge não aparece");
  assert.deepEqual(live.byRole.CEO.merges.map(item => item.number), [25]);
  assert.equal(live.summary.merges, 2, "link fora do GitHub é ignorado");
  assert.equal(liveSummaryText(live.summary), "AO VIVO · 2 PRs esperam você");
  assert.equal(liveSummaryText({ busy: 1, merges: 1 }), "AO VIVO · 1 diretor trabalhando · 1 PR espera você");
  assert.equal(liveSummaryText({ busy: 0, merges: 0 }), "AO VIVO · todos livres");
});

test("ao vivo: sem dados, todos livres", () => {
  const live = liveActivity();
  assert.equal(Object.keys(live.byRole).length, 9);
  assert.deepEqual(live.summary, { busy: 0, merges: 0 });
});
