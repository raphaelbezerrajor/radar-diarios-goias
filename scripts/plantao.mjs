import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { validateEditorialBrief } from '../src/lib/editorial/curation.mjs';

export const routes = ['publicar', 'publicar_e_apurar', 'apurar', 'acervo'];
const limits = [4, 2, 2, 2];
const text = value => typeof value === 'string' && Boolean(value.trim());
const safeKey = value => typeof value === 'string' && /^[a-z0-9][a-z0-9._-]{0,185}$/i.test(value);
const instant = value => typeof value === 'string' && /(?:Z|[+-]\d\d:\d\d)$/.test(value) && Number.isFinite(Date.parse(value));
const httpUrl = value => { try { return ['https:', 'http:'].includes(new URL(value).protocol); } catch { return false; } };

export function validateEvent(event) {
  if (!event || !safeKey(event.id) || !instant(event.at) || !text(event.note) || event.note.length > 2400) throw Error('Andamento sem identificação, data ou descrição válida.');
  if (!['demanda', 'resposta', 'nota', 'revisao', 'publicacao', 'encerramento'].includes(event.type)) throw Error('Tipo de andamento inválido.');
  if (event.type === 'demanda' && (!text(event.recipient) || (event.deadline && !instant(event.deadline)))) throw Error('Informe o destinatário e confira o prazo da demanda.');
  if (event.type === 'resposta' && !safeKey(event.replyTo)) throw Error('Selecione a demanda que recebeu a resposta.');
  if (event.type === 'publicacao' && !httpUrl(event.url)) throw Error('Informe o link da publicação confirmada.');
  if (event.route && !routes.includes(event.route)) throw Error('Destino editorial inválido.');
}

export async function readBrief(root, item) {
  if (!/^\d{4}-\d{2}-\d{2}\/[A-Za-z0-9._-]+\/brief\.json$/.test(item.brief)) throw Error('Caminho de ficha inválido.');
  const file = path.join(root, 'triagens', ...item.brief.split('/'));
  const brief = JSON.parse((await fs.readFile(file, 'utf8')).replace(/^\uFEFF/, ''));
  if (!validateEditorialBrief(brief).valid || brief.id !== item.briefId || !/^[a-f0-9]{64}$/.test(brief.source?.documentSha256) || !httpUrl(brief.source?.url)) throw Error('Confira a ficha, a fonte e o identificador de ' + item.briefId);
  if (item.route.startsWith('publicar') && (brief.status === 'rejected' || !brief.editorial.publication?.paragraphs?.length)) throw Error('Pauta sem texto editorial elegível para a proposta: ' + item.briefId);
  return brief;
}

export async function validateIssue(root, issue) {
  if (!safeKey(issue.id) || !instant(issue.at) || !text(issue.summary) || !Array.isArray(issue.cases) || issue.cases.length > 12) throw Error('Edição de plantão inválida (máximo de 12 casos).');
  const keys = new Set(), acts = new Set();
  for (const item of issue.cases) {
    if (!safeKey(item.key) || keys.has(item.key) || acts.has(item.briefId) || !routes.includes(item.route) || !text(item.reason)) throw Error('Caso duplicado ou incompleto.');
    if (!Array.isArray(item.scores) || item.scores.length !== limits.length || !item.scores.every((v,i) => Number.isInteger(v) && v >= 0 && v <= limits[i])) throw Error('Pontuação inválida em ' + item.key);
    if (item.publicUrl && !httpUrl(item.publicUrl)) throw Error('Link público inválido.');
    for (const event of item.events || []) validateEvent(event);
    keys.add(item.key); acts.add(item.briefId);
    await readBrief(root, item);
  }
}

async function directoryFiles(dir) {
  try { return (await fs.readdir(dir)).filter(name => name.endsWith('.json')).sort(); }
  catch (error) { if (error.code === 'ENOENT') return []; throw error; }
}

export async function loadDesk(root, manualEvents) {
  if (manualEvents === undefined) {
    try { manualEvents=JSON.parse(await fs.readFile(path.join(root,'plantao','andamentos.json'),'utf8')); }
    catch(e) { if(e.code!=='ENOENT') throw e; manualEvents={}; }
  }
  const dir = path.join(root, 'plantao', 'edicoes');
  const gathered = new Map(), issues = [];
  for (const name of await directoryFiles(dir)) issues.push(JSON.parse(await fs.readFile(path.join(dir,name), 'utf8')));
  issues.sort((a,b) => Date.parse(a.at) - Date.parse(b.at) || a.id.localeCompare(b.id));
  for (const issue of issues) for (const row of issue.cases) {
    const older = gathered.get(row.key);
    const history = [...(older?.history || [])];
    if (!history.some(entry => entry.brief === row.brief)) history.push({brief:row.brief, briefId:row.briefId});
    gathered.set(row.key, {...row, edition:issue.id, history, publicUrl:row.publicUrl || older?.publicUrl || '', publicTitle:row.publicTitle || older?.publicTitle || '', publicRecordId:row.publicRecordId || older?.publicRecordId || '', events:[...(older?.events || []), ...(row.events || [])]});
  }
  const holdFile = path.join(root, 'publication-holds.json');
  let holds = [];
  try { holds = JSON.parse(await fs.readFile(holdFile,'utf8')).items || []; } catch(e) { if(e.code !== 'ENOENT') throw e; }
  const cases = await Promise.all([...gathered.values()].map(async row => {
    const brief = await readBrief(root, row);
    const pub = brief.editorial.publication || {};
    const events = [...new Map([...row.events, ...(manualEvents[row.key] || [])].map(e=>[e.id,e])).values()].sort((a,b)=>Date.parse(a.at)-Date.parse(b.at));
    const pending = events.filter(e=>e.type === 'demanda' && !events.some(reply=>reply.type==='resposta' && reply.replyTo===e.id));
    const decision = events.filter(e=>e.brief===row.brief && e.route).at(-1);
    const route = decision?.route || row.route;
    const confirmed = events.filter(e=>e.type==='publicacao').at(-1);
    const closed = events.filter(e=>e.brief===row.brief).at(-1)?.type==='encerramento' && !pending.length;
    const blocked = holds.some(h=>h.id===brief.id);
    const reviewed = events.some(e=>e.type==='revisao' && e.brief===row.brief);
    const applied = events.filter(e=>e.type==='aplicacao' && e.brief===row.brief).at(-1);
    const liveRevision = events.some(e=>e.type==='publicacao' && e.brief===row.brief);
    const changes = await Promise.all(row.history.map(async rev => {
      const b=rev.brief === row.brief ? brief : await readBrief(root,{...rev,route:'apurar'});
      return {date:b.officialPublicationDate || b.actDate, title:b.editorial.headlineOptions[0], url:b.source.url};
    }));
    return {...row, route, closed, blocked, reviewed, liveRevision, applied, events, pending, changes,
      publicUrl:confirmed?.url || row.publicUrl, publicTitle:confirmed?.note || row.publicTitle || '',
      title:pub.title || brief.editorial.headlineOptions[0], deck:pub.deck || '', paragraphs:pub.paragraphs || [],
      city:brief.city, actDate:brief.actDate, source:brief.source, questions:brief.editorial.reportingQuestions || [],
      mandatoryHumanReview:brief.mandatoryHumanReview === true || brief.status==='needs_review',
      total:row.scores.reduce((sum,n)=>sum+n,0)};
  }));
  const latest=issues.at(-1);
  const eligible=cases.filter(c=>c.edition===latest?.id && !c.blocked && !c.closed && c.route.startsWith('publicar') && c.paragraphs.length);
  eligible.sort((a,b)=>b.total-a.total || b.scores[1]-a.scores[1] || b.scores[0]-a.scores[0] || b.scores[2]-a.scores[2] || a.key.localeCompare(b.key));
  return {edition:latest ? {id:latest.id,at:latest.at,summary:latest.summary} : null, cases, ranking:eligible.map(c=>c.key)};
}

export function publicationGate(item, {verified, brief}) {
  if (brief && brief!==item.brief) return 'A pauta ganhou outra versão. Reabra a ficha antes de aplicar.';
  if (item.blocked || item.closed || !item.route.startsWith('publicar')) return 'A pauta continua em apuração, no acervo ou com bloqueio. Confira a ficha e registre a decisão editorial.';
  if (item.mandatoryHumanReview && !item.reviewed) return 'Registre a revisão humana desta versão e a conclusão sobre o contraditório na ficha do plantão.';
  return verified===true ? '' : 'Confirme a conferência do documento na mesa de edição.';
}

export async function recordIssue(root, issue) {
  await validateIssue(root,issue);
  const dir=path.join(root,'plantao','edicoes');
  await fs.mkdir(dir,{recursive:true});
  const dest=path.join(dir,issue.id+'.json'), tmp=dest+'.'+randomUUID()+'.tmp';
  const body=JSON.stringify(issue,null,2)+'\n';
  await fs.writeFile(tmp,body,{flag:'wx'});
  try {
    try { await fs.link(tmp,dest); }
    catch(err) { if(err.code!=='EEXIST' || await fs.readFile(dest,'utf8')!==body) throw err; }
  } finally { await fs.unlink(tmp); }
  return dest;
}
