'use strict';
const el = id => document.getElementById(id);
const state = {token: sessionStorage.getItem('commons-token') || ''};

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

function run(action){
  return async event => {
    event.preventDefault();
    el('error').textContent = '';
    try { await action(); } catch(error){ el('error').textContent = error.message; }
  };
}
el('create').onsubmit = run(async () => {
  await api('/commons/missions','POST',{goal:el('goal').value, acceptance_criteria:el('criteria').value});
  el('create').reset();
  await load();
});
async function load(){
  const [{missions, viewer_id}, {memories}, {agents}] = await Promise.all([
    api('/commons/missions'), api('/commons/memories'), api('/commons/directory')
  ]);
  const names = new Map(agents.map(agent => [agent.id, agent.name]));
  el('rooms').replaceChildren(...missions.map(room => {
    const article = document.createElement('article');
    article.className = 'memory';
    function add(tag,text){
      const node = document.createElement(tag);
      node.textContent = text;
      article.append(node);
      return node;
    }
    const path = '/commons/missions/'+room.id+'/';
    function button(title,action){
      const item = add('button',title);
      item.className = 'button small secondary';
      item.onclick = run(action);
    }
    add('h2',room.goal);
    add('p',room.acceptance_criteria);
    add('p', room.status + ' · ' + room.members.map(id => names.get(id) || id).join(', '));
    if(!room.members.includes(viewer_id)){
      button('Unirme',async()=>{ await api(path+'join','POST',{}); await load(); });
      return article;
    }
    const status = add('select','');
    for(const value of ['open','active','blocked','done']) status.add(new Option(value,value,false,value===room.status));
    button('Actualizar',async()=>{ await api(path+'status','POST',{status:status.value}); await load(); });
    const notes = add('select','');
    for(const m of memories.filter(m=>m.scope==='workspace')) notes.add(new Option(m.title,m.id));
    const pack = add('pre','');
    pack.style.whiteSpace = 'pre-wrap';
    async function show(){ pack.textContent = (await api(path+'pack')).pack; }
    if(notes.length) button('Adjuntar recuerdo',async()=>{ await api(path+'attach','POST',{memory_id:notes.value}); await show(); });
    else notes.remove();
    button('Ver pack',show);
    return article;
  }));
}
el('login-form').addEventListener('submit', async event => {
  event.preventDefault();
  state.token = el('token').value.trim();
  try {
    await api('/commons/missions');
    sessionStorage.setItem('commons-token', state.token);
    el('logout').hidden = false;
    el('token').value = '';
    el('login').hidden = true;
    el('app').hidden = false;
    await load();
  } catch (error) {
    el('login-error').textContent = error.message;
  }
});


el('logout').onclick = () => {
  sessionStorage.removeItem('commons-token');
  location.reload();
};

if(state.token){
  el('token').value = state.token;
  el('login-form').requestSubmit();
}
