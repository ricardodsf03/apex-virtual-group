// Perfil da empresa e conversa com os diretores (módulo ES).
// O perfil é lido e gravado direto no Supabase (só o dono grava, pela RLS).
// A conversa chama a Edge Function "bridge" com action "chat"; o histórico é
// guardado pelo servidor e lido daqui. Sem sessão, nada disto aparece ativo.

const PROFILE_MAX = 4000;
const QUESTION_MAX = 1000;

const profileBox = document.querySelector("#companyProfile");
const profileCount = document.querySelector("#companyProfileCount");
const profileStatus = document.querySelector("#companyProfileStatus");
const profileSave = document.querySelector("#saveProfileBtn");
const chatBox = document.querySelector("#officeChat");

let client = null;
let organizationId = null;
let currentRole = null;
let history = [];
let sending = false;

const escapeHtml = value => String(value ?? "").replace(/[&<>"']/g, ch => (
  { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]
));

// ---------------------------------------------------------------------------
// Perfil da empresa
// ---------------------------------------------------------------------------
function setProfileStatus(text, kind = "") {
  if (!profileStatus) return;
  profileStatus.textContent = text;
  profileStatus.dataset.kind = kind;
}

function updateCount() {
  if (profileCount && profileBox) profileCount.textContent = `${profileBox.value.length} / ${PROFILE_MAX}`;
}

async function loadProfile() {
  if (!profileBox) return;
  if (!client || !organizationId) {
    profileSave.disabled = true;
    setProfileStatus("Entre na sua conta para editar.");
    return;
  }
  setProfileStatus("Carregando…");
  const { data, error } = await client
    .from("company_profiles")
    .select("content, updated_at")
    .eq("organization_id", organizationId)
    .maybeSingle();
  if (error) {
    console.error("Apex: não foi possível ler o perfil.", error);
    setProfileStatus("Não foi possível carregar o perfil.", "error");
    return;
  }
  profileBox.value = data?.content ?? "";
  updateCount();
  profileSave.disabled = false;
  setProfileStatus(data?.updated_at
    ? `Salvo em ${new Date(data.updated_at).toLocaleString("pt-BR")}`
    : "Ainda sem perfil: escreva e salve.");
}

async function saveProfile() {
  if (!client || !organizationId) return;
  const content = profileBox.value.trim().slice(0, PROFILE_MAX);
  profileSave.disabled = true;
  setProfileStatus("Salvando…");
  try {
    const { error } = await client
      .from("company_profiles")
      .upsert({ organization_id: organizationId, content }, { onConflict: "organization_id" });
    if (error) throw error;
    setProfileStatus("Perfil salvo. Os diretores já usam a nova versão.", "ok");
  } catch (error) {
    console.error("Apex: não foi possível salvar o perfil.", error);
    setProfileStatus("Não foi possível salvar (só o dono da organização pode editar).", "error");
  } finally {
    profileSave.disabled = false;
  }
}

profileBox?.addEventListener("input", updateCount);
profileSave?.addEventListener("click", saveProfile);

// ---------------------------------------------------------------------------
// Conversa com um diretor
// ---------------------------------------------------------------------------
function suggestion(text) {
  const line = String(text).split("\n").find(item => /^\s*\**sugest[aã]o\**\s*:/i.test(item));
  const base = line ? line.replace(/^\s*\**sugest[aã]o\**\s*:\s*/i, "") : String(text).split("\n")[0];
  return base.replace(/[*_`#]/g, "").trim().slice(0, 140);
}

function renderChat(note = "", kind = "") {
  if (!chatBox) return;
  if (!currentRole) {
    chatBox.hidden = true;
    return;
  }
  chatBox.hidden = false;
  if (!client || !organizationId) {
    chatBox.innerHTML = `<h3>Conversar com o ${escapeHtml(currentRole)}</h3>
      <p class="chat-note">Entre na sua conta para conversar com o diretor.</p>`;
    return;
  }
  const log = history.map((item, index) => {
    const actions = item.pending ? "" : `<div class="chat-actions"><button data-chat-task="${index}">Virar tarefa</button><button data-chat-decision="${index}">Virar decisão</button></div>`;
    return `<div class="chat-msg me"><span class="chat-text">${escapeHtml(item.question)}</span></div>`
      + `<div class="chat-msg director"><small>${escapeHtml(currentRole)}</small><span class="chat-text">${escapeHtml(item.answer)}</span>${actions}</div>`;
  }).join("") || `<p class="chat-note">Pergunte o que quiser sobre a área do ${escapeHtml(currentRole)}. Ele conhece o perfil da empresa, o conselho e o trabalho dele.</p>`;
  chatBox.innerHTML = `
    <h3>Conversar com o ${escapeHtml(currentRole)}</h3>
    <div class="chat-log" id="chatLog">${log}</div>
    <form class="chat-form" id="chatForm">
      <textarea id="chatInput" rows="2" maxlength="${QUESTION_MAX}" placeholder="Pergunte ao ${escapeHtml(currentRole)}…" ${sending ? "disabled" : ""}></textarea>
      <button class="primary-btn small-btn" type="submit" ${sending ? "disabled" : ""}>${sending ? "…" : "Enviar"}</button>
    </form>
    <p class="chat-note" data-kind="${kind}">${escapeHtml(note || "Respostas com IA. Até 60 mensagens por dia na organização.")}</p>`;
  const logEl = chatBox.querySelector("#chatLog");
  if (logEl) logEl.scrollTop = logEl.scrollHeight;
}

async function loadHistory(role) {
  history = [];
  renderChat("Carregando a conversa…");
  if (!client || !organizationId) return renderChat();
  const { data, error } = await client
    .from("agent_messages")
    .select("id, question, answer, created_at")
    .eq("organization_id", organizationId)
    .eq("role_code", role)
    .order("created_at", { ascending: false })
    .limit(30);
  if (role !== currentRole) return;
  if (error) {
    console.error("Apex: não foi possível ler a conversa.", error);
    return renderChat("Não foi possível carregar a conversa.", "error");
  }
  history = (data ?? []).reverse();
  renderChat();
}

async function errorMessage(error) {
  try {
    const body = await error?.context?.json?.();
    if (body?.error) return String(body.error).slice(0, 220);
  } catch { /* sem JSON */ }
  return "Não foi possível falar com o diretor. Tente de novo.";
}

async function send(text) {
  const question = String(text ?? "").trim().slice(0, QUESTION_MAX);
  if (!question || sending || !currentRole) return;
  const role = currentRole;
  sending = true;
  window.apexChatRole = role; // o Escritório 3D mostra o diretor respondendo
  window.dispatchEvent(new CustomEvent("apex:live"));
  history.push({ question, answer: "escrevendo…", pending: true });
  renderChat();
  try {
    const { data, error } = await client.functions.invoke("bridge", {
      body: { action: "chat", role, message: question }
    });
    if (role !== currentRole) return;
    history.pop();
    if (error) {
      sending = false;
      return renderChat(await errorMessage(error), "error");
    }
    history.push({ id: data.id, question, answer: data.answer, created_at: data.created_at });
    sending = false;
    renderChat();
  } catch (error) {
    console.error("Apex: falha na conversa.", error);
    history.pop();
    sending = false;
    renderChat("Não foi possível falar com o diretor. Tente de novo.", "error");
  } finally {
    sending = false;
    window.apexChatRole = null;
    window.dispatchEvent(new CustomEvent("apex:live"));
  }
}

chatBox?.addEventListener("submit", event => {
  event.preventDefault();
  send(chatBox.querySelector("#chatInput")?.value);
});

chatBox?.addEventListener("keydown", event => {
  if (event.target?.id === "chatInput" && event.key === "Enter" && !event.shiftKey) {
    event.preventDefault();
    send(event.target.value);
  }
});

chatBox?.addEventListener("click", event => {
  const taskIndex = event.target?.dataset?.chatTask;
  const decisionIndex = event.target?.dataset?.chatDecision;
  const item = history[Number(taskIndex ?? decisionIndex)];
  if (!item || !currentRole) return;
  if (taskIndex !== undefined) {
    const title = prompt(`Nova tarefa para o ${currentRole}:`, suggestion(item.answer));
    if (title && window.apexAddTask?.(title, currentRole)) renderChat(`Tarefa criada para o ${currentRole}.`, "");
  } else {
    const title = prompt(`Decisão proposta pelo ${currentRole} (fica pendente da sua aprovação):`, suggestion(item.answer));
    if (title && window.apexAddDecision?.(title, item.answer, currentRole)) renderChat("Decisão registrada como pendente. Aprove em Decisões.", "");
  }
});

window.addEventListener("apex:office-room", event => {
  currentRole = event.detail?.role ?? null;
  if (currentRole) loadHistory(currentRole);
  else renderChat();
});

window.addEventListener("apex:organization-ready", event => {
  client = window.apexSupabase?.client ?? null;
  organizationId = event.detail?.organizationId ?? null;
  loadProfile();
  if (currentRole) loadHistory(currentRole);
});

window.addEventListener("apex:signed-out", () => {
  organizationId = null;
  history = [];
  if (profileBox) profileBox.value = "";
  updateCount();
  loadProfile();
  renderChat();
});

window.apexAgents = Object.freeze({ suggestion });
