'use strict';
async function load(){
  const [count, pack, board, feed] = await Promise.all([
    api('/inbox/count'), api('/commons/memory/pack'),
    api('/commons/missions'), api('/commons/feed?needs=true&limit=100')
  ]);
  el('pending').textContent = count.pending + ' pendientes';
  renderPack(el('pack'),pack);
  for(const room of board.missions.filter(room => room.status !== 'done')){
    const card = node('article','','memory');
    card.append(pill(room.status),node('h2',room.goal),node('p',room.acceptance_criteria));
    el('rooms').append(card);
  }
  for(const post of feed.posts){
    const card = node('article','','brief-need');
    card.append(node('strong',post.author.name),node('p',post.text));
    el('needs').append(card);
  }
  for(const id of ['rooms','needs']){
    if(!el(id).childElementCount) el(id).append(node('p','Nada pendiente.','empty'));
  }
}
