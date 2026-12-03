const endpoint = "/api/justica/edicoes";
const day = (value) => value?.split("-").reverse().join("/") || "a conferir";
const time = (value) => new Date(value).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" });
const tjSections = {
  I: "Tribunal (2º grau)",
  II: "Goiânia (1º grau)",
  III: "Comarcas do interior (1º grau)"
};

export function editionLabel(source, pages) {
  const title = source.edition;
  if (source.org === "MPGO" && pages) {
    const sections = source.sections || [];
    const labels = new Set(sections.map(part => part.title));
    if (pages.some(page => !sections.some(part => page >= part.start && page <= part.end))) labels.add("Parte a conferir no PDF");
    return [title, ...labels].join(" · ");
  }
  if (source.org !== "TJGO") return title;
  const match = /\bseção\s+(I{1,3})\b/iu.exec(title);
  return match ? title + " · " + tjSections[match[1].toUpperCase()] : title;
}

function el(tag, content) {
  const element = document.createElement(tag);
  element.textContent = content;
  return element;
}
function mpContents(doc) {
  if (!doc.sections?.length) return el("small", "Partes a conferir no PDF original.");
  const contents = el("details", "");
  contents.open = true;
  contents.append(el("summary", "Partes desta edição (" + doc.sections.length + ")"));
  const list = el("ul", "");
  for (const part of doc.sections) {
    const pages = part.start === part.end ? "p. " + part.start : "pp. " + part.start + "–" + part.end;
    const link = el("a", part.title + " · " + pages);
    link.href = doc.pdf + "#page=" + part.start;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    const row = el("li", "");
    row.append(link);
    list.append(row);
  }
  contents.append(list);
  return contents;
}

function documentRow(doc) {
  const row = el("li", "");
  const link = el("a", editionLabel(doc) + (doc.pdf ? " · PDF" : " · fonte oficial"));
  link.href = doc.pdf || doc.official;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  row.append(link, el("small", doc.pdf ? "Publicação em " + day(doc.date) + " · " + doc.pages + " páginas" : "Preservação pendente"));
  if (doc.pdf) {
    const count = doc.reviewed?.cards;
    const label = count == null ? "Aguardando triagem editorial" : count === 0 ? "Leitura concluída · acervo" :
      "Leitura concluída · " + count + (count === 1 ? " pauta" : " pautas");
    row.append(el("small", label));
    if (doc.org === "MPGO") row.append(mpContents(doc));
    const reference = el("details", "");
    const official = el("a", "Abrir no órgão");
    official.href = doc.official; official.target = "_blank"; official.rel = "noopener noreferrer";
    reference.append(el("summary", "Origem e hash"), official, el("small", "SHA-256: " + doc.sha256));
    row.append(reference);
  }
  return row;
}
function list(docs) {
  const ul = el("ul", "");
  ul.append(...docs.map(documentRow));
  return ul;
}
function byOrg(org, status, all) {
  const group = el("section", "");
  group.append(el("h3", org + (status?.latestNumber ? " · Edição " + status.latestNumber : "")));
  const indexLink = el("a", "Consultar índice oficial");
  indexLink.href = org === "TJGO" ? "https://tjdocs.tjgo.jus.br/pastas/333" : "https://www.mpgo.mp.br/portal/domp";
  indexLink.target = "_blank"; indexLink.rel = "noopener noreferrer";
  group.append(indexLink);
  if (!status) {
    group.append(el("p", "Aguardando a primeira consulta ao índice."));
    return group;
  }
  const valid = status.lastValidAt ? time(status.lastValidAt) : "ainda sem consulta válida";
  group.append(el("p", "Última consulta válida: " + valid + "."));
  if (status.pending.length) {
    group.append(el("p", "Pendências da tentativa de " + time(status.checkedAt)), listErrors(status.pending));
  } else {
    group.append(el("p", status.added === 0 ? "Nenhum PDF novo na última busca." : "PDFs novos na última busca: " + status.added + "."));
  }
  const own = all.filter((d) => d.org === org);
  const latest = own.filter((d) => d.number === status.latestNumber);
  if (latest.length) {
    group.append(el("p", "Disponibilização em " + day(latest[0].availableDate) + "."), list(latest));
  }
  const older = own.filter((d) => d.number !== status.latestNumber);
  if (older.length) {
    const previous = el("details", "");
    previous.append(el("summary", "PDFs de edições anteriores (" + older.length + ")"), list(older));
    group.append(previous);
  }
  return group;
}
function listErrors(rows) {
  const ul = el("ul", "");
  ul.className = "pendencias";
  ul.append(...rows.map((s) => el("li", s)));
  return ul;
}
export function setupEditions(getToken, onReadingsChanged) {
  const button = document.getElementById("find-editions");
  const output = document.getElementById("editions-result");
  const message = document.getElementById("editions-status");
  let timer, generation = 0, previousReadings = null, lastIndex = "";
  async function refresh() {
    const seq = ++generation;
    clearTimeout(timer);
    try {
      const response = await fetch(endpoint, { cache: "no-store" });
      if (!response.ok) throw Error();
      const data = await response.json();
      if (seq !== generation) return;
      const hours = document.getElementById("justice-schedule");
      hours.hidden = !data.schedule;
      if (data.schedule) hours.textContent = "De segunda a sexta, no horário de Brasília. Coleta às " +
        data.schedule.coleta.join(", ") + ". Triagem das pautas às " + data.schedule.triagem.join(", ") + ".";
      const last = document.getElementById("justice-last-run");
      last.hidden = !data.lastAutomatic;
      if (data.lastAutomatic) last.textContent = "Última coleta automática " + data.lastAutomatic.status + " em " +
        time(data.lastAutomatic.finishedAt) + ". Novos PDFs na rodada: " + data.lastAutomatic.added + ".";
      const index = JSON.stringify([data.orgs, data.documents]);
      if (index !== lastIndex) {
        output.replaceChildren(...["TJGO", "MPGO"].map((org) => byOrg(org, data.orgs[org], data.documents)));
        lastIndex = index;
      }
      button.disabled = data.active;
      message.textContent = data.error || (data.active ? "Consultando os dois índices oficiais…" : "");
      const count = data.documents.filter(doc => doc.reviewed).length;
      if (previousReadings !== null && count !== previousReadings) onReadingsChanged();
      previousReadings = count;
      if (data.active) timer = setTimeout(refresh, 1200);
      else if (data.schedule && !document.hidden) timer = setTimeout(refresh, 60000);
    } catch {
      if (seq !== generation) return;
      button.disabled = false;
      message.textContent = "A consulta falhou. O caderno vai tentar de novo em um minuto. Para consultar agora, use Reler caderno.";
      if (!document.hidden) timer = setTimeout(refresh, 60000);
    }
  }
  button.onclick = async () => {
    const token = getToken();
    if (!token) { message.textContent = "Aguarde o carregamento das fichas ou releia o caderno."; return; }
    ++generation; clearTimeout(timer); button.disabled = true;
    message.textContent = "Consultando os dois índices oficiais…";
    try {
      const res = await fetch(endpoint, { method: "POST", headers: { "x-pauteiro-csrf": token } });
      if (!res.ok) throw Error((await res.json()).error || "Falha ao iniciar a busca.");
      await refresh();
    } catch (error) {
      button.disabled = false; message.textContent = error.message;
    }
  };
  document.getElementById("reload").addEventListener("click", refresh);
  window.addEventListener("focus", refresh);
  refresh();
}
