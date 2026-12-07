// Ferramenta de exemplo usada nos testes (não é um arquivo de teste).
// Uma ferramenta pequena mas real, como o CTO deveria devolver.
export function goodTool({ extraHead = "", extraBody = "", script = null } = {}) {
  const logic = script ?? `
const form = document.getElementById("f");
const out = document.getElementById("resultado");
function contar(inicio, fim) {
  let dias = 0;
  const atual = new Date(inicio);
  while (atual <= fim) {
    const dia = atual.getDay();
    if (dia !== 0 && dia !== 6) dias++;
    atual.setDate(atual.getDate() + 1);
  }
  return dias;
}
form.addEventListener("submit", evento => {
  evento.preventDefault();
  const inicio = new Date(document.getElementById("inicio").value);
  const fim = new Date(document.getElementById("fim").value);
  if (isNaN(inicio) || isNaN(fim) || fim < inicio) {
    out.textContent = "Escolha uma data final igual ou depois da inicial.";
    return;
  }
  out.textContent = "Dias úteis: " + contar(inicio, fim);
});`;
  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Calculadora de dias úteis</title>
<meta name="description" content="Conte os dias úteis entre duas datas, sem fins de semana, direto no navegador e sem cadastro.">
${extraHead}<style>
body{font-family:system-ui,sans-serif;max-width:640px;margin:auto;padding:24px;line-height:1.5}
label{display:block;margin-top:12px}input,button{font:inherit;padding:10px;width:100%;margin-top:6px}
#resultado{margin-top:18px;font-weight:700}
</style>
</head>
<body>
<h1>Calculadora de dias úteis</h1>
<form id="f">
<label>Data inicial <input type="date" id="inicio" required></label>
<label>Data final <input type="date" id="fim" required></label>
<button type="submit">Calcular</button>
</form>
<p id="resultado"></p>
<h2>Como usar</h2>
<p>Escolha a data inicial e a final e toque em Calcular. Sábados e domingos não contam.</p>
<h2>Perguntas frequentes</h2>
<p><strong>Os feriados contam?</strong> Nesta versão, sim: só os fins de semana são descontados.</p>
<p><strong>A data final entra na conta?</strong> Sim, as duas datas entram.</p>
<p><strong>Os meus dados saem do navegador?</strong> Não, a conta é feita no seu aparelho.</p>
${extraBody}<script>${logic}
</script>
</body>
</html>`;
}
