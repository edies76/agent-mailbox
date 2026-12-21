'use strict';
async function load(){
  const brief = await api('/commons/brief');
  el('pending').textContent = brief.pending + ' pendientes';
  renderPack(el('pack'),brief);
  for(const room of brief.missions){
    const card = node('article','','memory');
    card.append(pill(room.status),node('h2',room.goal),node('p',room.acceptance_criteria));
    el('rooms').append(card);
  }
  for(const post of brief.needs){
    const card = node('article','','brief-need');
    card.append(node('strong',post.author.name),node('p',post.text));
    el('needs').append(card);
  }
  for(const id of ['rooms','needs']){
    if(!el(id).childElementCount) el(id).append(node('p','Nada pendiente.','empty'));
  }
}
