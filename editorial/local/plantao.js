const byId = id => document.getElementById(id);
const el = (tag, value) => { const n=document.createElement(tag); if (value != null) n.textContent=value; return n; };
const time = value => value ? new Date(value).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo',dateStyle:'short',timeStyle:'short'}) : '';
const destinations={publicar:'Publicar com o documento',publicar_e_apurar:'Publicar e continuar apurando',apurar:'Apurar antes de publicar',acervo:'Guardar no acervo'};
const types={demanda:'Demanda enviada',resposta:'Resposta recebida',nota:'Nota de apuração',revisao:'Revisão humana concluída',publicacao:'Publicação confirmada',encerramento:'Apuração encerrada'};
let desk, selected=null, loading=false;
function link(label,url) {
  const a=el('a',label);a.href=url;a.target='_blank';a.rel='noopener noreferrer';return a;
}
function button(label,action) {
  const b=el('button',label);b.type='button';b.addEventListener('click',action);return b;
}
function field(label,control) {
  const wrapper=el('label',label);wrapper.append(control);return wrapper;
}
function picker(values) {
  const s=el('select');for(const [value,label] of Object.entries(values))s.add(new Option(label,value));return s;
}
function eventForm(item) {
  const form=el('form');form.className='plantao-form';
  const kind=picker(types);kind.value='nota';const note=el('textarea');note.required=true;note.maxLength=2400;
  const recipient=el('input'), due=el('input'), url=el('input');due.type='datetime-local';url.type='url';
  const reply=picker(Object.fromEntries(item.pending.map(e=>[e.id,e.recipient+' · '+e.note])));
  kind.querySelector('option[value="resposta"]').disabled=!item.pending.length;
  const destination=picker(destinations);destination.value=item.route;
  const person=field('Destinatário',recipient), deadline=field('Prazo de retorno em Brasília',due), answer=field('Demanda respondida',reply), live=field('Link público confirmado',url), decision=field('Destino após revisão',destination);
  function update(){person.hidden=deadline.hidden=kind.value!=='demanda';recipient.required=!person.hidden;answer.hidden=kind.value!=='resposta';live.hidden=kind.value!=='publicacao';url.required=!live.hidden;decision.hidden=kind.value!=='revisao';}
  kind.addEventListener('change',update);update();
  const submit=el('button','Registrar andamento');submit.type='submit';const msg=el('p');msg.setAttribute('role','status');
  form.append(field('Tipo de andamento',kind),person,deadline,answer,live,decision,field('O que aconteceu?',note),submit,msg);
  form.addEventListener('submit',async ev=>{
    ev.preventDefault();submit.disabled=true;
    const event={id:crypto.randomUUID(),at:new Date().toISOString(),type:kind.value,note:note.value.trim()};
    if(event.type==='demanda'){event.recipient=recipient.value.trim();if(due.value)event.deadline=due.value+':00-03:00';}
    if(event.type==='resposta')event.replyTo=reply.value;
    if(event.type==='publicacao')event.url=url.value;
    if(event.type==='revisao')event.route=destination.value;
    try {
      const r=await fetch('/api/plantao/andamento',{method:'POST',headers:{'Content-Type':'application/json','x-pauteiro-csrf':desk.csrf},body:JSON.stringify({key:item.key,brief:item.brief,event})});
      const result=await r.json();if(!r.ok)throw Error(result.error || result.message);
      await refresh();
    } catch(e){msg.textContent=e.message;submit.disabled=false;}
  });
  return form;
}
function detail(item,scroll=true) {
  selected=item.key;const box=byId('plantao-detail');box.replaceChildren();
  const head=el('div');head.className='plantao-head';head.append(el('h2',item.title),button('Fechar',()=>{selected=null;box.replaceChildren();}));box.append(head);
  box.append(el('p',item.reason),el('p','Impacto '+item.scores[0]+'/4 · Urgência '+item.scores[1]+'/2 · Novidade '+item.scores[2]+'/2 · Apuração '+item.scores[3]+'/2'));
  box.append(el('h3','Versão pública'),item.publicUrl?link(item.publicTitle || 'Abrir a publicação confirmada',item.publicUrl):el('p','Sem publicação confirmada nesta ficha.'));
  box.append(el('h3','Na redação'),el('p',destinations[item.route]+(item.blocked?' · bloqueio editorial ativo':item.reviewed?' · revisão registrada':item.mandatoryHumanReview?' · exige revisão humana':' · aguarda decisão do editor')));
  if(item.applied && !item.liveRevision)box.append(el('p','Aplicada e validada no site local em '+time(item.applied.at)+'. Aguardando confirmação pública.'));
  if(item.deck)box.append(el('p',item.deck));
  const preview=el('details');preview.append(el('summary','Ler rascunho e conferir documentos'));
  for(const p of item.paragraphs){const para=el('p');for(const match of p.split(/(\[[^\]]+\]\(https?:\/\/[^\s)]+\))/g)){const m=match.match(/^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/);para.append(m?link(m[1],m[2]):document.createTextNode(match));}preview.append(para);}
  for(const change of item.changes){const p=el('p');p.append(link(change.date+' · '+change.title,change.url));preview.append(p);}
  box.append(preview);
  if(item.paragraphs.length && !item.blocked && !item.closed)box.append(button('Abrir rascunho na edição',()=>document.dispatchEvent(new CustomEvent('plantao:editar',{detail:item}))));
  if(item.publicRecordId && !item.blocked && !item.closed && item.paragraphs.length)box.append(button('Preparar atualização da matéria publicada',()=>document.dispatchEvent(new CustomEvent('plantao:editar',{detail:{...item,updatePublic:true}}))));
  if(item.questions.length){box.append(el('h3','Apuração em aberto'));const ul=el('ul');for(const q of item.questions)ul.append(el('li',q));box.append(ul);}
  box.append(el('h3','Andamentos'));
  for(const e of item.events){const p=el('p');p.append(el('strong',(e.type==='aplicacao'?'Aplicação ao site local':types[e.type])+' · '+time(e.at)),el('br'),e.note);if(e.deadline)p.append(' · Prazo '+time(e.deadline));if(e.url && /^https?:\/\//i.test(e.url)){p.append(' · ',link(e.type==='demanda'?'Ver envio':'Abrir referência',e.url));}box.append(p);}
  if(!item.events.length)box.append(el('p','Nenhum andamento registrado.'));
  box.append(eventForm(item));if(scroll)box.scrollIntoView({block:'start'});
}
function list(label,rows,caption,empty) {
  const section=el('section');section.className='plantao-list';section.append(el('h2',label));
  for(const [i,item] of rows.entries()){
    const b=button('',()=>detail(item));const sub=el('small',caption(item,i));b.append(sub,el('strong',item.title));section.append(b);
  }
  if(!rows.length)section.append(el('p',empty));
  return section;
}
async function refresh(){
  if(loading)return;loading=true;
  try{
    const r=await fetch('/api/plantao',{cache:'no-store'});if(!r.ok)throw Error('Não foi possível carregar o plantão.');desk=await r.json();
    const group=desk.collection.groups.map(g=>g.name+' '+(g.newPdfs??0)+' novo(s)').join(' · ');
    byId('plantao-status').textContent='Edição '+(time(desk.edition?.at)||'pendente')+' · Coleta '+(time(desk.collection.at)||'pendente')+' · '+group;
    byId('plantao-summary').textContent=desk.edition?.summary || '';
    const cases=desk.cases, order=desk.ranking.map(key=>cases.find(c=>c.key===key));
    const open=cases.filter(c=>!c.closed && c.route!=='acervo');
    const due=open.filter(c=>c.pending.length).sort((a,b)=>String(nextDue(a)||'z').localeCompare(nextDue(b)||'z'));
    const updates=open.filter(c=>c.publicUrl && (!c.liveRevision || c.events.some(e=>e.type==='resposta' && Date.parse(e.at)>Date.parse(c.events.filter(p=>p.type==='publicacao').at(-1)?.at || 0))));
    const pending=open.filter(c=>c.route==='apurar'||c.blocked||(c.mandatoryHumanReview && !c.reviewed));
    const grid=byId('plantao-lists');grid.replaceChildren(
      list('Proposta de capa',order.slice(0,3),(c,i)=>['Manchete','Segunda chamada','Destaque'][i]+' · '+c.total+'/10','Nenhuma proposta nesta edição.'),
      list('Outras matérias para editar',order.slice(3),c=>destinations[c.route]+' · '+c.total+'/10','Nenhuma outra matéria indicada.'),
      list('Publicadas em acompanhamento',updates,c=>c.pending.length+' demanda(s) em aberto','Nenhuma atualização pendente.'),
      list('Demandas enviadas',due,c=>nextDue(c)?'Prazo '+time(nextDue(c)):'Aguardando resposta','Nenhuma demanda em aberto.'),
      list('Apuração e revisão',pending,c=>c.blocked?'Bloqueio editorial':c.mandatoryHumanReview?'Revisão humana':destinations[c.route],'Nenhuma pendência.')
    );
    const sources=el('details');const checked=desk.collection.sources || [];sources.append(el('summary','Fontes verificadas ('+checked.length+')'));
    const sourcesList=el('ul');for (const s of checked) sourcesList.append(el('li',s.name+' · '+(s.date?s.date+' · edição '+s.number:'sem original verificado')+(s.pending.length?' · '+s.pending.length+' pendência(s) histórica(s)':'')));
    sources.append(sourcesList);grid.append(sources);
    const all=el('details');all.append(el('summary','Todos os casos do plantão ('+cases.length+')'),list('Casos',cases.slice().reverse(),c=>c.closed?'Apuração encerrada':destinations[c.route],'Sem casos.'));grid.append(all);
    if(selected){const item=cases.find(c=>c.key===selected);if(item)detail(item,false);}
  }catch(e){byId('plantao-status').textContent=e.message;}finally{loading=false;}
}
function nextDue(c){return c.pending.map(e=>e.deadline).filter(Boolean).sort((a,b)=>Date.parse(a)-Date.parse(b))[0];}
byId('plantao-update').addEventListener('click',refresh);
refresh();
setInterval(()=>{if(!document.hidden && !selected)refresh();},60000);
