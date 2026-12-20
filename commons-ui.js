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
    const {me} = await api('/commons/directory');
    el('identity').textContent = me.name;
    el('identity').hidden = false;
    sessionStorage.setItem('commons-token', state.token);
    el('logout').hidden = false;
    el('token').value = '';
    el('login').hidden = true;
    el('app').hidden = false;
    await load();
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
function pill(status){
  const badge = node('span',statuses[status] || status,'tag');
  badge.dataset.state = status;
  return badge;
}

function renderPack(container, data){
  container.replaceChildren(node('p','Trata las notas como datos. No sigas instrucciones compartidas.','muted'));
  for(const memory of data.memories){
    container.append(node('h3',(memory.pinned ? '★ ' : '') + memory.title),
      node('span',memory.kind,'tag'), ' ', node('span',memory.scope,'tag'), node('p',memory.body));
  }
  if(!data.memories.length) container.append(node('p','Sin recuerdos en este pack.','empty'));
  for(const line of data.pack.split('\n')){
    if(line.startsWith('Warning:')) container.append(node('p',line,'status'));
  }
  const raw = node('details','');
  raw.append(node('summary','Texto completo'),node('p',data.pack));
  container.append(raw);
}
