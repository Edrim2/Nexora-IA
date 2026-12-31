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
  customApiKey: "",
  terminalAutonomy: false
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
// Espera o app montar e o test hook ficar disponível
await new Promise(r => setTimeout(r, 1500));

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

// Mascote arquivada por enquanto (código/assets guardados para reativar depois).
assert(!window.document.querySelector(".mascot-float"), "mascote arquivada (não renderiza)");
assert(!window.document.querySelector(".top-status .mascot-toggle"), "toggle da mascote arquivado");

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
assert(!window.document.querySelector(".message-avatar.mascot-frame .mascot-avatar"), "avatar da mascote arquivado nas respostas");
assert(!window.document.querySelector(".mascot-float"), "mascote continua arquivada depois da resposta");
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

// Pedido de construção (jogo) com autonomia desligada: o chat oferece abrir no Code.
setter.call(textarea, "crie um jogo de xadrez completo com regras");
textarea.dispatchEvent(new window.Event("input", { bubbles: true }));
await new Promise(r => setTimeout(r, 50));
window.document.querySelector("form.composer").dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
await new Promise(r => setTimeout(r, 700));
const buildCta = window.document.querySelector(".build-cta");
assert(Boolean(buildCta), "CTA 'Construir no Code' aparece para pedido de jogo");
const buildBtn = buildCta && [...buildCta.querySelectorAll("button")].find(b => b.textContent?.includes("Construir no Code"));
assert(Boolean(buildBtn), "botão Construir no Code existe");
buildBtn?.click();
await new Promise(r => setTimeout(r, 900));
assert(Boolean(window.document.querySelector(".code-screen")), "CTA abre a tela Code");
const codeGoalValue = window.document.querySelector(".code-composer textarea")?.value ?? "";
assert(codeGoalValue.includes("xadrez"), "pedido do chat é levado para o composer do Code");

// Navega até o Code: a tela deve montar com sessão, abas, workspace e composer.
const codeNav = [...window.document.querySelectorAll(".nav-item")].find(el => el.textContent?.trim() === "Code");
assert(Boolean(codeNav), "item Code no menu");
// Aguarda o test hook ficar disponível
for (let i = 0; i < 20; i++) {
  if (window.__setSectionForTest) break;
  await new Promise(r => setTimeout(r, 100));
}
// Força a mudança de seção direto no React state se possível, senão click nativo
if (window.__setSectionForTest) {
  console.log("Usando test hook para mudar seção");
  window.__setSectionForTest("code");
} else {
  console.log("Test hook não disponível, usando click nativo");
  codeNav.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  codeNav.click?.();
}
// Aguarda React renderizar a nova seção
await new Promise(r => setTimeout(r, 2000));
// Força um microtask flush
await Promise.resolve();
assert(Boolean(window.document.querySelector(".code-screen")), "tela Code monta");
assert(Boolean(window.document.querySelector(".code-session-bar")), "barra de sessão do Code existe");
assert(Boolean(window.document.querySelector(".code-composer textarea")), "composer do Code existe");
// Workspace só aparece na aba Arquivos
const filesTab = [...window.document.querySelectorAll(".code-tab")].find(el => el.textContent?.trim() === "Arquivos");
assert(Boolean(filesTab), "aba Arquivos existe");
filesTab.click();
await new Promise(r => setTimeout(r, 300));
assert(Boolean(window.document.querySelector(".code-workspace")), "workspace do Code existe na aba Arquivos");
// Volta para Agente para os outros testes
const agentTab = [...window.document.querySelectorAll(".code-tab")].find(el => el.textContent?.trim() === "Agente");
agentTab?.click();
await new Promise(r => setTimeout(r, 200));
const codeTabs = [...window.document.querySelectorAll(".code-tab")].map(el => el.textContent?.trim());
assert(codeTabs.includes("Agente") && codeTabs.includes("Testes") && codeTabs.includes("Entrega"), "abas do Code existem: " + codeTabs.join(","));
assert(!codeTabs.includes("Configurações"), "Configurações NÃO é aba dentro do Code (tela própria da engrenagem)");
const maxPill = [...window.document.querySelectorAll(".composer-bar .pill")].find(el => el.textContent?.includes("Máximo"));
assert(Boolean(maxPill), "preset Máximo visível no composer");
assert(Boolean(window.document.querySelector(".code-conversation")), "conversa do Code monta");
assert(Boolean(window.document.querySelector(".composer-bar .pill")), "chips do composer (permissão/modelo) existem");
assert(Boolean(window.document.querySelector(".composer-bar .send")), "botão enviar do Code existe");

// O seletor de tokens foi removido do chat.
const chatNav2 = [...window.document.querySelectorAll(".nav-item")].find(el => el.textContent?.trim() === "Conversar");
chatNav2.click();
await new Promise(r => setTimeout(r, 400));
assert(!window.document.querySelector(".tokens"), "seletor manual de tokens removido");

// A engrenagem "Configurações" da sidebar abre uma tela PRÓPRIA (não o modo Code).
const settingsGear = window.document.querySelector(".nav-item.settings");
assert(Boolean(settingsGear), "engrenagem Configurações existe na sidebar");
settingsGear.click();
await new Promise(r => setTimeout(r, 700));
assert(!window.document.querySelector(".code-screen"), "Code NÃO fica montado ao abrir Configurações");
assert(Boolean(window.document.querySelector(".tools")), "tela própria de Configurações/Ferramentas monta");
assert(Boolean(window.document.querySelector(".provider-option")), "opções de provedor (IA) existem");
assert(Boolean(window.document.querySelector(".studio-tabs")), "abas de ferramentas (IA, Agentes, Memória, Conexões, etc.) existem");

// Seleciona OpenCode na tela de Configurações: campos do servidor aparecem.
const opencodeOption = [...window.document.querySelectorAll(".provider-option")].find(el => el.textContent?.includes("OpenCode"));
assert(Boolean(opencodeOption), "opção OpenCode (agente) existe nas Configurações");
opencodeOption.click();
await new Promise(r => setTimeout(r, 300));
assert([...window.document.querySelectorAll(".field")].some(el => el.textContent?.includes("URL do servidor OpenCode")), "campos do OpenCode aparecem");

// Volta ao chat e verifica se o badge APARECE (provider agora é OpenCode)
const chatNav = [...window.document.querySelectorAll(".nav-item")].find(el => el.textContent?.trim() === "Conversar");
chatNav.click();
await new Promise(r => setTimeout(r, 500));
assert(Boolean(window.document.querySelector(".opencode-badge")), "selo OpenCode APARECE quando provedor é OpenCode");
assert(window.document.querySelector(".opencode-badge")?.textContent?.includes("OpenCode mode"), "selo tem o texto OpenCode mode");

// Botão de atualização na barra lateral.
const updateButton = [...window.document.querySelectorAll(".sidebar .update-link")][0];
assert(Boolean(updateButton), "botão de atualização existe");
assert(/Atualização|Verificar atualização/.test(updateButton?.textContent ?? ""), "texto do botão de atualização");

console.log("\nPROBLEMAS:", problems.length ? problems : "nenhum");
process.exit(problems.length ? 1 : 0);
