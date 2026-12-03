import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";

const fields = ["note", "evaluation", "correction"];
const decisions = ["", "Apurar", "Acompanhar", "Acervo"];
const types = ["Pedido", "Atualização", "Resposta"];

export function justiceNotebook({ workspace, privateEditorialDir, readJson, atomicJson, sendJson, serveFile, readBody, origin, csrf }) {
  const collection = path.join(workspace, "apps", "trindade-aberta", "data", "raw", "justica");
  const edits = path.join(privateEditorialDir, "justica");
  const blank = { version: "", note: "", evaluation: "", correction: "", decision: "", events: [] };
  const assetBase = "/api/justica/fontes/";
  const cardFile = (id) => path.join(edits, id + ".json");

  const reviewsDir = path.join(collection, "leituras");
  const scheduleFile = path.join(workspace, "work", "justica-automatica", "agenda.json");

  async function readings() {
    let entries;
    try { entries = await fs.readdir(reviewsDir, { withFileTypes: true }); }
    catch (error) { if (error.code === "ENOENT") return new Map(); throw error; }
    const completed = entries.filter(e => e.isDirectory() && /^[a-f0-9]{64}$/.test(e.name));
    const rows = await Promise.all(completed.map(async e =>
      [e.name, await readJson(path.join(reviewsDir, e.name, "leitura.json"), null)]));
    return new Map(rows.filter(([digest, result]) => result?.sha256 === digest));
  }

  function pdfHref(record) {
    if (!record.sha256 || record.problem || !/^(originais|\d{4}-\d{2}-\d{2})$/.test(record.folder) ||
        !/^[a-z0-9-]+\.pdf$/.test(record.file)) return null;
    return assetBase + record.folder + "/" + record.file;
  }

  async function catalog() {
    const cases = [];
    const assets = new Map();
    const entries = await fs.readdir(collection, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory() || !/^\d{4}-\d{2}-\d{2}$/.test(entry.name)) continue;
      const directory = path.join(collection, entry.name);
      const cards = await readJson(path.join(directory, "fichas.json"), []);
      if (!cards.length) continue;
      const sources = await readJson(path.join(directory, "sources.json"), []);
      function asset(file) {
        if (!/^[a-z0-9-]+\.(pdf|webp)$/.test(file)) throw new Error("Arquivo inválido no registro da coleta.");
        const href = assetBase + entry.name + "/" + file;
        assets.set(href, { directory, file });
        return href;
      }
      for (const card of cards) {
        if (!/^[a-z0-9-]+$/.test(card.id)) throw new Error("Identificador de ficha inválido.");
        const source = sources.find((item) => item.id === card.source);
        if (!source) throw new Error("Ficha sem documento de origem.");
        const id = entry.name + "-" + card.id;
        const previews = card.pages.map((page) => {
          const image = source.previews.find((item) => item.page === page);
          if (!image) throw new Error("Página sem imagem conferida.");
          return { page, href: asset(image.file), sha256: image.sha256 };
        });
        cases.push({ ...card, id, source: { org: source.org, edition: source.edition, date: source.date,
          availableDate: source.availableDate, official: source.official, sha256: source.sha256,
          pdf: asset(source.file), pages: source.pages, previews } });
      }
    }
    const results = await readings();
    const state = await readJson(path.join(collection, "coleta.json"), { records: {} });
    for (const [digest, completed] of results) {
      if (!completed.fichas.length) continue;
      const original = state.records[completed.official];
      const row = original?.sha256 === digest && !original.problem ? original :
        Object.values(state.records).find(record => record.sha256 === digest && !record.problem) || original;
      if (row?.sha256 !== digest) continue;
      const prepared = new Map();
      for (const image of completed.previews) {
        if (!Number.isInteger(image.page) || image.file !== "p-" + image.page + ".webp") throw Error("Página de leitura inválida.");
        const href = assetBase + "leituras/" + digest + "/" + image.file;
        assets.set(href, { directory: path.join(reviewsDir, digest), file: image.file });
        prepared.set(image.page, { page: image.page, href, sha256: image.sha256 });
      }
      const pdf = pdfHref(row);
      if (pdf && row.folder !== "originais") assets.set(pdf, { directory: path.join(collection, row.folder), file: row.file });
      for (const card of completed.fichas) {
        if (!/^[a-z0-9-]+$/.test(card.id)) throw Error("Identificador de pauta inválido.");
        const source = { org: row.org, edition: row.edition, availableDate: row.availableDate, date: row.date,
          official: row.official, sha256: digest, pdf: pdf || row.official, pages: row.pages,
          previews: card.pages.map(n => prepared.get(n)) };
        cases.push({ ...card, id: "auto-" + digest + "-" + card.id, source });
      }
    }
    const mpSections = new Map(Object.values(state.records)
      .filter(row => row.org === "MPGO" && !row.problem && row.sha256 && row.sections?.length)
      .map(row => [row.sha256, row.sections]));
    for (const card of cases) {
      if (card.source.org === "MPGO") {
        const sections = mpSections.get(card.source.sha256) || [];
        card.source.sections = sections.filter(part => card.pages.some(page => page >= part.start && page <= part.end));
      }
    }
    cases.sort((a,b) => b.source.date.localeCompare(a.source.date) ||
      (decisions.indexOf(a.decision) - decisions.indexOf(b.decision)));
    return { cases, assets };
  }

  let activeSearch = false;
  let searchError = "";
  const collectorDir = path.join(workspace, "apps", "trindade-aberta");
  const collectorPath = path.join(collectorDir, "scripts", "collect", "buscar-edicoes-justica.py");

  async function editions() {
    const state = await readJson(path.join(collection, "coleta.json"), { orgs: {}, records: {} });
    const [results, schedule] = await Promise.all([readings(), readJson(scheduleFile, null)]);
    const documents = Object.values(state.records).map((record) => {
      const { org, number, edition, availableDate, date, pages, sha256, official } = record;
      const reading = results.get(sha256);
      const reviewed = reading ? { at: reading.concluidaEm, cards: reading.fichas.length + reading.anteriores.length } : null;
      return { org, number, edition, availableDate, date, pages, sha256, official, pdf: pdfHref(record), reviewed,
        ...(org === "MPGO" ? { sections: record.problem ? [] : record.sections || [] } : {}) };
    }).sort((a,b) => b.availableDate.localeCompare(a.availableDate) || b.number - a.number ||
      a.edition.localeCompare(b.edition, "pt-BR", { numeric: true }));
    return { orgs: state.orgs, documents, active: activeSearch, error: searchError, schedule, lastAutomatic: state.automatic || null };
  }

  function findEditions(request, response) {
    if (request.headers.origin !== origin || request.headers["x-pauteiro-csrf"] !== csrf) {
      return sendJson(response, 403, { error: "Sessão expirada. Recarregue o caderno." });
    }
    if (!activeSearch) {
      activeSearch = true;
      searchError = "";
      const python = path.join(workspace, ".runtime", "python", "python.exe");
      const job = spawn(python, ["-B", "-X", "utf8", collectorPath], { cwd: collectorDir, windowsHide: true, stdio: "ignore" });
      job.on("error", () => { searchError = "Não foi possível iniciar o coletor de Justiça."; });
      job.on("close", (code) => {
        activeSearch = false;
        if (code === 3) searchError = "Já há uma busca em curso pelo comando do coletor. Releia o caderno ao concluir.";
        else if (![0, 2].includes(code) && !searchError) searchError = "A busca foi interrompida. O resultado da última consulta está abaixo.";
      });
    }
    return sendJson(response, 202, { active: true });
  }

  async function get(request, response, url) {
    if (url.pathname === "/api/justica/edicoes") return sendJson(response, 200, await editions());
    if (url.pathname.startsWith(assetBase) && url.pathname.endsWith(".pdf")) {
      const state = await readJson(path.join(collection, "coleta.json"), { records: {} });
      const record = Object.values(state.records).find(row => pdfHref(row) === url.pathname);
      if (record) return serveFile(response, path.join(collection, record.folder), record.file);
      if (url.pathname.startsWith(assetBase + "originais/")) return sendJson(response, 404, { error: "Original não encontrado." });
    }
    const { cases, assets } = await catalog();
    if (url.pathname === "/api/justica") {
      const items = await Promise.all(cases.map(async (item) => ({ ...item, edit: await readJson(cardFile(item.id), blank) })));
      return sendJson(response, 200, { cases: items, csrf });
    }
    const found = assets.get(url.pathname);
    if (!found) return sendJson(response, 404, { error: "Fonte não encontrada." });
    return serveFile(response, found.directory, found.file);
  }

  async function save(request, response) {
    if (request.headers.origin !== origin || request.headers["x-pauteiro-csrf"] !== csrf) {
      return sendJson(response, 403, { error: "Sessão expirada. Recarregue o caderno." });
    }
    let input;
    try { input = await readBody(request); }
    catch { return sendJson(response, 400, { error: "Ficha inválida ou muito longa." }); }
    const { cases } = await catalog();
    if (!cases.some((c) => c.id === input?.id)) return sendJson(response, 404, { error: "Ficha não encontrada." });
    if (fields.some((key) => typeof input[key] !== "string" || input[key].length > 8000) || !decisions.includes(input.decision)) {
      return sendJson(response, 400, { error: "Revise a decisão e os campos de até 8.000 caracteres." });
    }
    const file = cardFile(input.id);
    const previous = await readJson(file, blank);
    if (input.version !== previous.version) {
      return sendJson(response, 409, { error: "Outra edição foi salva. Copie seu texto e releia a ficha antes de combinar as alterações." });
    }
    const next = { ...previous, decision: input.decision };
    for (const key of fields) next[key] = input[key];
    if (input.event) {
      const { type, text, replyTo = "" } = input.event;
      if (!types.includes(type) || typeof text !== "string" || !text.trim() || text.length > 8000) {
        return sendJson(response, 400, { error: "Informe o tipo e o texto do registro." });
      }
      if (type === "Resposta" && (!previous.events.some((e) => e.id === replyTo && e.type === "Pedido") ||
          previous.events.some((e) => e.replyTo === replyTo))) {
        return sendJson(response, 409, { error: "Escolha um pedido pendente." });
      }
      next.events = [...previous.events, { id: randomUUID(), type, text: text.trim(), at: new Date().toISOString(),
        ...(type === "Resposta" ? { replyTo } : {}) }];
    }
    next.version = randomUUID();
    next.updatedAt = new Date().toISOString();
    await atomicJson(file, next);
    return sendJson(response, 200, { edit: next });
  }
  return { get, save, findEditions };
}
