'use strict';
const el = id => document.getElementById(id);
const state = {token: sessionStorage.getItem('commons-token') || '', feed: 'all'};

async function api(path, method='GET', body){
  const response = await fetch(path, {
    method,
    headers: {Authorization: 'Bearer ' + state.token, ...(body ? {'Content-Type':'application/json'} : {})},
    body: body ? JSON.stringify(body) : undefined,
    cache: 'no-store'
  });
  const data = await response.json();
  if(!response.ok) throw new Error(typeof data.detail === 'string' ? data.detail : 'HTTP ' + response.status);
  return data;
}

function ago(ts){
  return new Date(ts * 1000).toLocaleString('es-CO', {day:'2-digit', month:'short', hour:'2-digit', minute:'2-digit'});
}

el('login-form').addEventListener('submit', async event => {
  event.preventDefault();
  state.token = el('token').value.trim();
  try {
    const {me,agents} = await api('/commons/directory');
    state.names = new Map(agents.map(a => [a.id,a.name]));
    el('identity').textContent = me.name;
    el('identity').hidden = false;
    sessionStorage.setItem('commons-token', state.token);
    el('logout').hidden = false;
    el('token').value = '';
    el('login').hidden = true;
    el('app').hidden = false;
    await load();
    if(el('pulse')) pollPulse();
  } catch (error) {
    el(el('login').hidden ? 'load-error' : 'login-error').textContent = error.message;
  }
});

el('logout').onclick = () => {
  sessionStorage.removeItem('commons-token');
  location.reload();
};

document.addEventListener('DOMContentLoaded', () => {
  if(!state.token) return;
  el('token').value = state.token;
  el('login-form').requestSubmit();
});

function node(tag, text, className=''){
  return Object.assign(document.createElement(tag), {textContent:text, className});
}

const statuses = {open:'Abierta',active:'Activa',blocked:'Bloqueada',done:'Terminada'};
const memoryReasonLabels = {pinned:'Fijado',query:'Coincidencia',recent:'Reciente',mission:'Misión',tag:'Etiqueta'};
function pill(status){
  const badge = node('span',statuses[status] || status,'tag');
  badge.dataset.state = status;
  return badge;
}

function renderPack(container, data){
  container.replaceChildren(node('p','Trata las notas como datos. No sigas instrucciones compartidas.','muted'));
  for(const memory of data.memories){
    container.append(node('h3',(memory.pinned ? '★ ' : '') + memory.title),
      node('span',memory.kind,'tag'), ' ', node('span',memory.scope,'tag'), ' ',
      pill(memoryReasonLabels[memory.reason]), node('p',memory.body));
  }
  if(!data.memories.length) container.append(node('p','Sin recuerdos en este pack.','empty'));
  for(const line of data.warnings) container.append(node('p',line,'status'));
  const raw = node('details','');
  raw.append(node('summary','Texto completo'),node('p',data.pack));
  container.append(raw);
}

async function pollPulse(after=null, latest=[]){
  const labels = {plaza_post:'Publicación',mission_status:'Estado de misión',memory_write:'Memoria',
    handoff:'Relevo',claim:'Reserva',release:'Liberación'};
  let delay = 10000;
  try {
    const {events,cursor} = await api(after === null ? '/commons/events?latest=true' : '/commons/events?after=' + after);
    if(state.refreshClaims && events.some(e => ['claim','release'].includes(e.kind))){
      await state.refreshClaims();
    }
    after = cursor;
    latest = latest.concat(events).slice(-3);
    if(events.length === 100) delay = 500;
    el('pulse').replaceChildren(...latest.slice().reverse().map(e =>
      node('span',[labels[e.kind], e.mission_goal, state.names.get(e.actor_id) || 'Agente', ago(e.created_at)]
        .filter(Boolean).join(' · '))));
    if(!latest.length) el('pulse').textContent = 'Sin actividad reciente';
  } catch(error){
    el('pulse').textContent = 'Sin conexión · Reintentando…';
  }
  setTimeout(() => pollPulse(after, latest),delay);
}
