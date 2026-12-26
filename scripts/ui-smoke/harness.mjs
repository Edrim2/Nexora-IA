import { JSDOM } from "jsdom";
import { readFileSync } from "node:fs";

const problems = [];


const dom = new JSDOM(`<!doctype html><html><body><div id="root"></div></body></html>`, {
  runScripts: "dangerously",
  url: "https://localhost/",
  pretendToBeVisual: true
});

const { window } = dom;
window.console.error = (...args) => { problems.push("console.error: " + args.map(String).join(" ")); };
window.addEventListener("error", event => problems.push("window error: " + (event.error?.message ?? event.message)));
window.addEventListener("unhandledrejection", event => problems.push("unhandled: " + String(event.reason)));

// Provedor "servidor próprio" configurado para testar uma resposta real.
window.localStorage.setItem("nexora.ai.settings.v1", JSON.stringify({
  provider: "custom",
  customBaseUrl: "https://fake.example",
  customModel: "test-model",
  customApiKey: ""
}));

const calls = [];
window.fetch = async (url, init) => {
  calls.push({ url: String(url), body: init?.body });
  return {
    ok: true,
    status: 200,
    text: async () => JSON.stringify({ text: "Resposta de teste da NEXORA", model: "test-model" }),
    json: async () => ({ text: "Resposta de teste da NEXORA", model: "test-model" })
  };
};

window.process = { env: { NODE_ENV: "production" } };
window.Element.prototype.scrollIntoView = () => {};
// jsdom não implementa matchMedia (usado pelo xterm no terminal).
window.matchMedia = window.matchMedia ?? (query => ({
  matches: false, media: String(query), onchange: null,
  addListener: () => {}, removeListener: () => {},
  addEventListener: () => {}, removeEventListener: () => {},
  dispatchEvent: () => false
}));
window.eval(readFileSync(new URL("./dist/bundle.js", import.meta.url), "utf8"));
await new Promise(r => setTimeout(r, 300));

function assert(condition, label) {
  console.log(`${condition ? "PASS" : "FAIL"}: ${label}`);
  if (!condition) problems.push(label);
}

const textarea = window.document.querySelector(".composer textarea");
assert(Boolean(textarea), "composer textarea existe");
assert(textarea?.disabled === false, "textarea habilitada no início");

// Onboarding de iniciante na tela inicial (antes de qualquer mensagem).
assert(Boolean(window.document.querySelector(".first-steps")), "checklist de primeiros passos aparece");
assert(Boolean(window.document.querySelector(".suggestion-row .chip")), "sugestões de iniciante aparecem");

// Mascote (ociosa andando pela barrinha): sem balão enquanto calma.
const mascotFloat = window.document.querySelector(".mascot-float");
assert(Boolean(mascotFloat), "mascote flutuante aparece");
assert(mascotFloat?.getAttribute("data-state") === "idle", "mascote começa ociosa");
assert(!window.document.querySelector(".mascot-bubble"), "sem balão enquanto ociosa e calma");
assert(Boolean(window.document.querySelector(".mascot-figure img")), "imagem do mascote carregada");
const mascotToggle = window.document.querySelector(".top-status .mascot-toggle");
assert(Boolean(mascotToggle), "botão de esconder/mostrar mascote existe");

// Clique anima (feliz) e o balão aparece; esconder pelo balão, persistir, mostrar pela barra.
window.document.querySelector(".mascot-figure")?.click();
await new Promise(r => setTimeout(r, 150));
assert(Boolean(window.document.querySelector(".mascot-bubble")), "balão aparece ao interagir");
window.document.querySelector(".mascot-hide")?.click();
await new Promise(r => setTimeout(r, 120));
assert(!window.document.querySelector(".mascot-float"), "mascote some ao esconder");
assert(window.localStorage.getItem("nexora.mascot.visible.v1") === "0", "preferência de esconder é salva");
mascotToggle?.click();
await new Promise(r => setTimeout(r, 120));
const mascotShown = window.document.querySelector(".mascot-float");
assert(Boolean(mascotShown), "mascote volta ao mostrar");
assert(window.localStorage.getItem("nexora.mascot.visible.v1") === "1", "preferência de mostrar é salva");

// A mascote anda pela barrinha quando ociosa (frames do ciclo) e reage ao clique.
await new Promise(r => setTimeout(r, 4300)); // deixa a reação do clique expirar -> calma
const mascotCalm = window.document.querySelector(".mascot-float");
assert(Boolean(mascotCalm?.getAttribute("style")?.includes("left:")), "mascote tem posição livre na tela");
assert(mascotCalm?.getAttribute("data-walking") === "true", "mascote anda quando ociosa");
assert(["front", "side", "back", "three-quarter"].includes(mascotCalm?.getAttribute("data-view") ?? ""), "mascote usa sprite direcional do pack");
assert(Boolean(mascotCalm?.querySelector(".mascot-shadow")), "sombra da mascote presente");
assert(mascotCalm?.getAttribute("data-expression") === "calm", "expressão calma por padrão");
const walkFrameA = mascotCalm?.getAttribute("data-walk-frame");
let walkFrameB = walkFrameA;
let sawStepping = false;
for (let attempt = 0; attempt < 12; attempt++) {
  await new Promise(r => setTimeout(r, 400));
  const el = window.document.querySelector(".mascot-float");
  walkFrameB = el?.getAttribute("data-walk-frame");
  if (el?.getAttribute("data-stepping") === "true") sawStepping = true;
  if (walkFrameA !== walkFrameB) break;
}
assert(sawStepping, "mascote entra em passo de fato (pernas só se mexem andando)");
assert(walkFrameA !== walkFrameB && walkFrameB !== "-1", "ciclo de caminhada avança os frames");
window.document.querySelector(".mascot-figure")?.click();
await new Promise(r => setTimeout(r, 150));
const mascotHappy = window.document.querySelector(".mascot-float");
assert(mascotHappy?.getAttribute("data-expression") === "happy", "clique deixa a mascote feliz");
assert(mascotHappy?.getAttribute("data-expression-sprite") === "", "bustos desativados até o pack corpo inteiro chegar");
const happyImgSrc = mascotHappy?.querySelector(".mascot-figure img")?.getAttribute("src") ?? "";
assert(happyImgSrc.startsWith("data:image/png") || happyImgSrc.includes("front"), "imagem da mascote carregada na reação");
assert(mascotHappy?.getAttribute("data-walking") === "false", "mascote para durante a expressão");
assert(Boolean(mascotHappy?.querySelector(".mascot-fx")), "expressão feliz mostra efeitos");
assert(/Eba|feliz|Adorei/.test(window.document.querySelector(".mascot-bubble")?.textContent ?? ""), "balão muda com a expressão");

// Digita como um usuário (setter nativo + evento input, o que o React escuta).
const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value").set;
setter.call(textarea, "olá NEXORA");
textarea.dispatchEvent(new window.Event("input", { bubbles: true }));
await new Promise(r => setTimeout(r, 50));

const submit = window.document.querySelector('.composer button[type="submit"]');
assert(submit && submit.disabled === false, "botão enviar habilitado depois de digitar");

const form = window.document.querySelector("form.composer");
form.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
await new Promise(r => setTimeout(r, 500));

const bubbles = [...window.document.querySelectorAll(".message-bubble")].map(el => el.textContent ?? "");
assert(bubbles.some(text => text.includes("olá NEXORA")), "mensagem do usuário aparece");
assert(bubbles.some(text => text.includes("Resposta de teste da NEXORA")), "resposta da IA aparece");
assert(Boolean(window.document.querySelector(".message-avatar.mascot-frame .mascot-avatar")), "avatar do mascote nas respostas");
assert(window.document.querySelector(".mascot-float")?.getAttribute("data-state") === "idle", "mascote volta a ociosa depois da resposta");
// A memória automática faz uma chamada extra em segundo plano depois de cada
// resposta (prompt de extração); ela não conta como mensagem do chat.
const chatCalls = () => calls.filter(c =>
  c.url.includes("fake.example") &&
  !String(c.body ?? "").includes("extraia NO MÁXIMO 3 memórias")
);
assert(chatCalls().length === 1 && chatCalls()[0].url === "https://fake.example/api/chat", `chamou o provedor configurado (${calls.map(c => c.url).join(", ")})`);
assert(textarea.disabled === false, "textarea volta a funcionar depois da resposta");
assert(!window.document.querySelector(".chat-error"), "sem erro visível no chat");

// Segunda mensagem para garantir que o chat continua funcionando.
setter.call(textarea, "segunda mensagem");
textarea.dispatchEvent(new window.Event("input", { bubbles: true }));
await new Promise(r => setTimeout(r, 50));
window.document.querySelector("form.composer").dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
await new Promise(r => setTimeout(r, 500));
assert(chatCalls().length === 2, "segunda mensagem também foi enviada");

// Enter envia (sem Shift), Shift+Enter não envia.
setter.call(textarea, "mensagem via enter");
textarea.dispatchEvent(new window.Event("input", { bubbles: true }));
await new Promise(r => setTimeout(r, 50));
textarea.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter", shiftKey: true, bubbles: true, cancelable: true }));
await new Promise(r => setTimeout(r, 100));
assert(chatCalls().length === 2, "Shift+Enter não envia");
textarea.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
await new Promise(r => setTimeout(r, 500));
assert(chatCalls().length === 3, "Enter envia a mensagem");

// Navega até o Laboratório e verifica que a tela monta.
const labNav = [...window.document.querySelectorAll(".nav-item")].find(el => el.textContent?.includes("Laboratório"));
assert(Boolean(labNav), "item Laboratório no menu");
labNav.click();
await new Promise(r => setTimeout(r, 300));
assert(Boolean(window.document.querySelector(".lab-code")), "editor do laboratório monta");
assert(Boolean(window.document.querySelector(".lab-diagnosis")), "painel de diagnóstico monta");
const runBtn = [...window.document.querySelectorAll(".lab button")].find(b => b.textContent?.includes("Executar"));
assert(Boolean(runBtn), "botão executar existe");
runBtn.click();
await new Promise(r => setTimeout(r, 400));
const consoleText = window.document.querySelector(".lab-console")?.textContent ?? "";
assert(consoleText.includes("Sandbox de JavaScript indisponível"), "sandbox indisponível é reportado honestamente no jsdom");

// Liga o passo a passo e executa: em jsdom não há Worker, deve avisar sem quebrar.
const stepCheckbox = [...window.document.querySelectorAll(".lab .check input")].find(el => el.type === "checkbox");
assert(Boolean(stepCheckbox), "opção passo a passo existe");
stepCheckbox.click();
await new Promise(r => setTimeout(r, 100));
const execBtn = [...window.document.querySelectorAll(".lab button")].find(b => b.textContent?.includes("Executar"));
execBtn.click();
await new Promise(r => setTimeout(r, 400));
const stepText = window.document.querySelector(".lab-console")?.textContent ?? "";
assert(stepText.includes("passo a passo indisponível") || stepText.includes("Passo a passo não suportado"), "passo a passo avisa quando indisponível");

// Navega até o Terminal: a tela inteira deve montar sem derrubar o app.
const termNav = [...window.document.querySelectorAll(".nav-item")].find(el => el.textContent?.trim() === "Terminal");
assert(Boolean(termNav), "item Terminal no menu");
termNav.click();
await new Promise(r => setTimeout(r, 600));
assert(Boolean(window.document.querySelector(".terminal-screen")), "tela do terminal monta");
assert(Boolean(window.document.querySelector(".terminal-screen textarea")), "campo de objetivo da missão existe");
assert(Boolean(window.document.querySelector(".terminal-screen .linux-terminal")), "shell Linux embutido monta");
const autonomyChecks = [...window.document.querySelectorAll(".terminal-screen .check input")];
assert(autonomyChecks.length >= 3, "controles de autonomia existem");
const teamButton = [...window.document.querySelectorAll(".terminal-screen button")].find(b => b.textContent?.includes("Equipe NEXORA"));
assert(Boolean(teamButton), "botão da equipe NEXORA existe");
assert(Boolean(window.document.querySelector(".check-list")), "painel do testador monta");

// Navega até o Code: a tela deve montar com sessão, abas, workspace e composer.
const codeNav = [...window.document.querySelectorAll(".nav-item")].find(el => el.textContent?.trim() === "Code");
assert(Boolean(codeNav), "item Code no menu");
codeNav.click();
await new Promise(r => setTimeout(r, 500));
assert(Boolean(window.document.querySelector(".code-screen")), "tela Code monta");
assert(Boolean(window.document.querySelector(".code-session-bar")), "barra de sessão do Code existe");
assert(Boolean(window.document.querySelector(".code-composer textarea")), "composer do Code existe");
assert(Boolean(window.document.querySelector(".code-workspace")), "workspace do Code existe");
const codeTabs = [...window.document.querySelectorAll(".code-tab")].map(el => el.textContent?.trim());
assert(codeTabs.includes("Agente") && codeTabs.includes("Testes") && codeTabs.includes("Entrega"), "abas do Code existem: " + codeTabs.join(","));
const maxPill = [...window.document.querySelectorAll(".composer-bar .pill")].find(el => el.textContent?.includes("Máximo"));
assert(Boolean(maxPill), "preset Máximo visível no composer");
assert(Boolean(window.document.querySelector(".code-conversation")), "conversa do Code monta");
assert(Boolean(window.document.querySelector(".composer-bar .pill")), "chips do composer (permissão/modelo) existem");
assert(Boolean(window.document.querySelector(".composer-bar .send")), "botão enviar do Code existe");
assert(Boolean(window.document.querySelector(".role-models")), "modelos por papel existe no Code");

// O seletor de tokens foi removido do chat.
const chatNav2 = [...window.document.querySelectorAll(".nav-item")].find(el => el.textContent?.trim() === "Conversar");
chatNav2.click();
await new Promise(r => setTimeout(r, 300));
assert(!window.document.querySelector(".tokens"), "seletor manual de tokens removido");

// Provedor OpenCode: botão nas Configurações + selo no chat.
const toolsNav = [...window.document.querySelectorAll(".nav-item")].find(el => el.textContent?.trim() === "Ferramentas");
toolsNav.click();
await new Promise(r => setTimeout(r, 300));
const opencodeOption = [...window.document.querySelectorAll(".provider-option")].find(el => el.textContent?.includes("OpenCode"));
assert(Boolean(opencodeOption), "opção OpenCode (agente) existe");
opencodeOption.click();
await new Promise(r => setTimeout(r, 200));
assert([...window.document.querySelectorAll(".field")].some(el => el.textContent?.includes("URL do servidor OpenCode")), "campos do OpenCode aparecem");
const chatNav = [...window.document.querySelectorAll(".nav-item")].find(el => el.textContent?.trim() === "Conversar");
chatNav.click();
await new Promise(r => setTimeout(r, 400));
assert(Boolean(window.document.querySelector(".opencode-badge")), "selo OpenCode mode aparece no chat");
assert(window.document.querySelector(".opencode-badge")?.textContent?.includes("OpenCode mode"), "selo tem o texto OpenCode mode");

// Botão de atualização na barra lateral.
const updateButton = [...window.document.querySelectorAll(".sidebar .update-link")][0];
assert(Boolean(updateButton), "botão de atualização existe");
assert(/Atualização|Verificar atualização/.test(updateButton?.textContent ?? ""), "texto do botão de atualização");

// Painel de conexões dentro de Ferramentas.
const toolsNav2 = [...window.document.querySelectorAll(".nav-item")].find(el => el.textContent?.trim() === "Ferramentas");
toolsNav2.click();
await new Promise(r => setTimeout(r, 300));
const healthTab = [...window.document.querySelectorAll(".studio-tab")].find(el => el.textContent?.trim() === "Conexões");
assert(Boolean(healthTab), "aba Conexões existe");
healthTab.click();
await new Promise(r => setTimeout(r, 600));
assert(Boolean(window.document.querySelector(".health-list")), "painel de conexões monta");
assert(window.document.querySelectorAll(".health-row").length >= 6, "linhas de conexão aparecem");

console.log("\nPROBLEMAS:", problems.length ? problems : "nenhum");
process.exit(problems.length ? 1 : 0);
