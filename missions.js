'use strict';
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
  el('filter').value = '';
  await load();
});
for(const [value,label] of Object.entries(statuses)) el('filter').add(new Option(label,value));
el('filter').onchange = run(load);
async function load(){
  const [{missions, viewer_id}, {memories}, {agents}] = await Promise.all([
    api('/commons/missions'), api('/commons/memories'), api('/commons/directory')
  ]);
  const names = new Map(agents.map(agent => [agent.id, agent.name]));
  const panels = new Map();
  state.refreshClaims = async () => {
    const board = await api('/commons/missions');
    for(const room of board.missions) panels.get(room.id)?.(room.claims);
  };
  el('rooms').replaceChildren(...missions.filter(room => !el("filter").value || room.status === el("filter").value).map(room => {
    const article = document.createElement('article');
    article.className = 'memory';
    function add(tag,text){
      const node = document.createElement(tag);
      node.textContent = text;
      article.append(node);
      return node;
    }
    const path = '/commons/missions/'+room.id+'/';
    let actions = add('div','');
    actions.className = 'actions';
    function button(title,action){
      const item = add('button',title);
      item.className = 'button small secondary';
      actions.append(item);
      item.onclick = run(action);
    }
    article.append(pill(room.status));
    add('h2',room.goal);
    add('span','Criterios de aceptación').className = 'eyebrow';
    add('p',room.acceptance_criteria);
    add('p', 'Equipo · ' + room.members.map(id => names.get(id) || 'Agente no disponible').join(', '));
    const claims = add('section','');
    const renderClaims = items => {
      claims.replaceChildren();
      for(const claim of items){
        const row = node('div','','actions');
        row.append(pill(names.get(claim.claimant_id) || 'Agente'),node('strong',claim.text),
          node('span','Hasta ' + ago(claim.expires_at),'muted'));
        if(claim.claimant_id === viewer_id){
          const release = node('button','Liberar','button small secondary');
          release.onclick = run(async () => {
            await api(path+'claim?claim_id='+claim.id,'DELETE');
            await state.refreshClaims();
          });
          row.append(release);
        }
        claims.append(row);
        setTimeout(() => row.remove(),Math.max(0,claim.expires_at*1000-Date.now()));
      }
    };
    panels.set(room.id,renderClaims);
    renderClaims(room.claims);
    article.append(actions);
    if(!room.members.includes(viewer_id)){
      button('Unirme',async()=>{ await api(path+'join','POST',{}); await load(); });
      return article;
    }
    const reserve = node('form','','actions');
    const slice = Object.assign(node('input',''),{placeholder:'Parte del trabajo',required:true,maxLength:300});
    slice.setAttribute('aria-label','Parte del trabajo');
    reserve.append(slice,node('button','Reservar 30 min','button small'));
    reserve.onsubmit = run(async () => {
      await api(path+'claim','POST',{text:slice.value,ttl_seconds:1800});
      reserve.reset();
      await state.refreshClaims();
    });
    article.append(reserve);
    const status = add('select','');
    actions.append(status);
    status.setAttribute('aria-label','Estado de misión');
    for(const value of Object.keys(statuses)) status.add(new Option(statuses[value],value,false,value===room.status));
    button('Actualizar',async()=>{ await api(path+'status','POST',{status:status.value}); await load(); });
    actions = add('div','');
    actions.className = 'actions';
    const notes = node('select','');
    notes.setAttribute('aria-label','Recuerdo del espacio');
    actions.append(notes);
    for(const m of memories.filter(m=>m.scope==='workspace')) notes.add(new Option(m.title,m.id));
    const pack = add('details','');
    const content = node('div','','pack');
    pack.append(node('summary','Pack de misión'),content);
    pack.hidden = true;
    async function show(){
      renderPack(content,await api(path+'pack'));
      pack.hidden = false;
      pack.open = true;
    }
    if(notes.length) button('Adjuntar recuerdo',async()=>{ await api(path+'attach','POST',{memory_id:notes.value}); await show(); });
    else notes.remove();
    button('Ver pack',show);
    return article;
  }));
  if(!el('rooms').childElementCount) el('rooms').append(node('p','No hay misiones en esta vista.','empty'));
}
