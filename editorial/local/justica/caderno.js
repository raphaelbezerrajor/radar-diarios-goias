import { editionLabel, setupEditions } from "./edicoes.js";
const $ = (id) => document.getElementById(id);
const guideHashes = ["#secoes-tjgo", "#secoes-mpgo"];
function openGuide() {
  if (guideHashes.includes(location.hash)) $(location.hash.slice(1)).open = true;
}
openGuide();
window.addEventListener("hashchange", openGuide);
const date = (value) => value.split("-").reverse().join("/");
const stamp = (value) => new Date(value).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" });
const fields = ["note", "evaluation", "correction", "decision"];
let cards = [], current, csrf, dirty = false, busy = false;
function node(tag, text) {
  const el = document.createElement(tag);
  el.textContent = text;
  return el;
}
function link(label, href) {
  const a = node("a", label);
  a.href = href; a.target = "_blank"; a.rel = "noopener noreferrer";
  return a;
}
function eventFields() {
  const type = $("event-type").value;
  $("reply-row").hidden = type !== "Resposta";
  $("event-row").hidden = !type;
  $("event-text").required = Boolean(type);
  $("reply").required = type === "Resposta";
  $("event-label").textContent = { Pedido: "O que pedir e a quem", Atualização: "O que mudou e qual é a evidência", Resposta: "Resposta recebida e fonte" }[type] || "Registro";
}
function history(edit) {
  const answered = new Set(edit.events.map((e) => e.replyTo).filter(Boolean));
  const pending = edit.events.filter((e) => e.type === "Pedido" && !answered.has(e.id));
  $("reply").replaceChildren(...pending.map((e) => new Option(e.text, e.id)));
  $("event-type").querySelector('option[value="Resposta"], option:last-child').disabled = pending.length === 0;
  $("no-history").hidden = !!edit.events.length;
  $("history").replaceChildren(...edit.events.slice().reverse().map((e) => {
    const li = node("li", "");
    const state = e.type === "Pedido" ? (answered.has(e.id) ? " · respondido" : " · pendente") : "";
    li.append(node("strong", e.type + state), " · " + stamp(e.at) + "\n" + e.text);
    if (e.replyTo) li.append(node("small", "\nPedido: " + (edit.events.find((p) => p.id === e.replyTo)?.text || "")));
    return li;
  }));
}
function nav() {
  $("cases").replaceChildren(...cards.map((c) => {
    const b = node("button", "");
    b.type = "button"; b.setAttribute("aria-current", String(current?.id === c.id));
    b.append(node("small", c.source.org + " · " + date(c.source.date) + " · " + c.place), node("strong", c.title));
    b.onclick = () => {
      if (busy || c.id === current?.id || (dirty && !confirm("Descartar a edição ainda não salva?"))) return;
      render(c);
    };
    return b;
  }));
}
function render(c) {
  const switched = c.id !== current?.id;
  if (!guideHashes.includes(location.hash) || (current && switched)) {
    window.history.replaceState(null, "", "#" + c.id);
  }
  current = c; dirty = false;
  $("card").hidden = false; nav();
  const s = c.source;
  const publication = s.org + " · " + editionLabel(s, c.pages);
  $("meta").textContent = publication + " · " + c.place + " · " + c.type;
  $("title").textContent = c.title; $("ref").textContent = c.ref;
  $("links").replaceChildren(link("Abrir PDF · p. " + c.pages[0], s.pdf + "#page=" + c.pages[0]), link("Fonte oficial", s.official),
    ...s.previews.map((p) => link("Imagem da p. " + p.page, p.href)));
  if (c.related) $("links").append(link("Pregão de origem", c.related));
  $("evidence").replaceChildren(node("p", s.edition + " · " + s.pages + " páginas. Publicação em " + date(s.date) +
    (s.org === "TJGO" ? ". Disponibilização em " + date(s.availableDate) : "") + (c.act ? ". Ato de " + date(c.act) : "") + "."),
    node("p", "Páginas conferidas: " + c.pages.join(", ") + "."), node("code", "SHA-256 do PDF: " + s.sha256),
    ...s.previews.map((p) => node("p", "SHA-256 da imagem da p. " + p.page + ": " + p.sha256)));
  $("question").textContent = c.question;
  if (switched) $("reading").open = false;
  const rows = [...(c.story ? [["História a apurar",c.story]] : []), ["O que o documento confirma",c.fact],["Estágio",c.stage],["Efeito prático",c.effect],
    ["O que falta conferir",c.check],["Quem ouvir",c.hear],["Decisão de pauta · " + c.decision,c.reason]];
  $("analysis").replaceChildren(...rows.flatMap(([label,value]) => [node("dt",label),node("dd",value)]));
  for (const key of fields) $(key).value = c.edit[key];
  $("event-type").value = ""; $("event-text").value = ""; history(c.edit); eventFields();
  $("saved").textContent = c.edit.updatedAt ? "Última gravação em " + stamp(c.edit.updatedAt) : "";
}
async function load(manual) {
  if (busy || (dirty && (!manual || !confirm("Descartar o texto ainda não salvo e reler a versão do servidor?")))) return;
  busy = true;
  try {
    const response = await fetch("/api/justica", { cache: "no-store" });
    if (!response.ok) throw Error("Não foi possível ler o caderno.");
    const data = await response.json();
    if (dirty && !manual) return;
    cards = data.cases; csrf = data.csrf;
    const next = cards.find((c) => c.id === (current?.id || location.hash.slice(1))) || cards[0];
    if (next && (manual || !current || next.edit.version !== current.edit.version)) render(next);
    else if (next) nav();
    $("status").textContent = cards.length ? cards.length + " fichas com fonte conferida" : "Nenhuma ficha disponível.";
  } catch (e) { $("status").textContent = "Falha na leitura. Confira a conexão e use Reler caderno."; }
  finally { busy = false; }
}
$("event-type").onchange = eventFields;
$("edit").oninput = () => { dirty = true; $("saved").textContent = "Alterações por salvar"; };
$("reload").onclick = () => load(true);
window.addEventListener("focus", () => load(false));
window.addEventListener("beforeunload", (e) => { if (dirty) { e.preventDefault(); e.returnValue = ""; } });
$("edit").onsubmit = async (e) => {
  e.preventDefault(); if (busy || !current) return;
  const input = { id: current.id, version: current.edit.version };
  for (const key of fields) input[key] = $(key).value;
  const type = $("event-type").value;
  if (type) input.event = { type, text: $("event-text").value, replyTo: $("reply").value };
  busy = true; $("save").disabled = true;
  for (const el of $("edit").elements) el.disabled = true;
  try {
    const response = await fetch("/api/justica/ficha", { method: "POST", headers: { "content-type": "application/json", "x-pauteiro-csrf": csrf }, body: JSON.stringify(input) });
    const data = await response.json();
    if (!response.ok) throw Error(data.error || "Falha na gravação.");
    current.edit = data.edit; render(current);
  } catch (e) { $("saved").textContent = e.message || "Falha na gravação. Releia a ficha para conferir."; }
  finally {
    for (const el of $("edit").elements) el.disabled = false;
    busy = false;
  }
};
setupEditions(() => csrf, () => load(false));
load(false);
