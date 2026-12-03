import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { recordIssue, loadDesk, validateEvent, publicationGate } from '../scripts/plantao.mjs';
import { assignDistribution } from '../src/lib/editorial/distribution.mjs';
import { withChoice } from '../scripts/distribution-choice.mjs';
import { projectEditorial } from '../scripts/public-editorial-policy.mjs';
import { sourceLinks } from '../src/lib/editorial/source-links.mjs';

test('a publicação anterior e as demandas permanecem quando a pauta ganha nova versão', async t=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'pauteiro-teste-plantao-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const at='2026-01-02T08:30:00-03:00';
  const article={title:'Um fato documentado',deck:'O serviço da cidade',paragraphs:['Primeiro fato.','Segundo fato.']};
  async function issue(n,route) {
    const brief='2026-01-02/v'+n+'/brief.json';
    const file=path.join(root,'triagens',brief);
    const doc={id:'ato-'+n,status:'draft',source:{documentSha256:'1'.repeat(64),url:'https://example.org/edicao'},editorial:{mainAngle:'serviço',whyItMatters:'atendimento',headlineOptions:['Um','Dois'],reportingQuestions:['Quando?','Onde?'],verifiedFacts:['Fato'],doNotState:[],publication:article}};
    await fs.mkdir(path.dirname(file),{recursive:true});await fs.writeFile(file,JSON.stringify(doc));
    return {id:'ed-'+n,at:at.replace('08:',n===1?'08:':'09:'),summary:'Fechamento',cases:[{key:'caso',briefId:doc.id,brief,route,scores:[3,2,1,1],reason:'Afeta o atendimento.'}]};
  }
  const first=await issue(1,'publicar_e_apurar');
  first.cases[0].publicUrl='https://example.org/materia';
  first.cases[0].events=['sms','hospital'].map(id=>({id,at,type:'demanda',recipient:id,note:'Pedido enviado.'}));
  await recordIssue(root,first);await recordIssue(root,first);
  await assert.rejects(()=>recordIssue(root,{...first,summary:'Outra versão'}));
  const second=await issue(2,'apurar');await recordIssue(root,second);
  const id=first.cases[0].brief;
  const desk=await loadDesk(root,{caso:[{id:'retorno',at,type:'resposta',replyTo:'sms',note:'Resposta da Saúde.',brief:id}]});
  assert.deepEqual(desk.ranking,[]);assert.equal(desk.cases[0].changes.length,2);
  assert.equal(desk.cases[0].publicUrl,first.cases[0].publicUrl);
  assert.deepEqual(desk.cases[0].pending.map(e=>e.id),['hospital']);
  const conditional={...desk.cases[0],route:'publicar_e_apurar',mandatoryHumanReview:true};
  assert.match(publicationGate(conditional,{verified:true}),/revisão humana/);
  assert.equal(publicationGate({...conditional,reviewed:true},{verified:true,brief:conditional.brief}),'');
  assert.match(publicationGate({...conditional,reviewed:true},{verified:true,brief:'anterior'}),/outra versão/);
  assert.throws(()=>validateEvent({id:'e',at,type:'resposta',note:'Sem destinatário'}));
  const broken=structuredClone(second);broken.cases[0].scores[0]=5;await assert.rejects(()=>recordIssue(root,broken));
});

test('posição confirmada mexe só na capa e o pacote público omite apuração',()=>{
  const records=['a','b','c'].map((id,i)=>({id,title:id,date:'2026-01-0'+(3-i),year:2026,recordType:'story'}));
  const placements=records.map(s=>({id:s.id,sectionId:'saude',placement:'capa'}));
  const pin=(id,n)=>({...placements.find(p=>p.id===id),coverPosition:n});
  let state=withChoice({stories:[],placements},pin('a',1));
  state=withChoice(state,pin('c',1));
  state=withChoice(state,pin('b',2));
  const exported=projectEditorial({'story-overrides.json':{...state,privateNotes:['restrito']}});
  const result=assignDistribution(records,exported['story-overrides.json'].placements,2026);
  assert.deepEqual(result.cover.map(s=>s.id),['c','b','a']);
  assert.deepEqual(result.desks.saude.map(s=>s.id),['a','b','c']);
  assert(!JSON.stringify(exported).includes('restrito'));
  assert.deepEqual(sourceLinks('Leia [o ato](https://example.org/doc#page=2).')[1],{text:'o ato',url:'https://example.org/doc#page=2'});
  assert(!sourceLinks('[ato](javascript:alert(1))').some(s=>s.url));
});
