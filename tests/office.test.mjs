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
