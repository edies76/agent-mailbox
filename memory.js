'use strict';
const causalRelationLabels = {supports:'Respalda',contradicts:'Contradice',supersedes:'Reemplaza',caused:'Causó'};

function causalGraph(memory, viewerId, targets){
  const graph = document.createElement('details');
  graph.innerHTML = '<summary>Enlaces causales</summary><p></p>';
  const result = graph.querySelector('p');
  const path = '/commons/memories/' + memory.id;
  let graphRequest = 0;
  let linkControlsAdded = false;
  function show(edges){
    draw(memory, edges);
  }
  async function focus(id){
    const request = ++graphRequest;
    try {
      const data = await api('/commons/memories/' + id + '/graph');
      if(request === graphRequest) draw(data.memory, data.edges);
    } catch(error){
      if(request === graphRequest) result.textContent = error.message;
    }
  }
  function draw(selected, edges){
    const form = graph.querySelector('form');
    if(form) form.hidden = selected.id !== memory.id;
    const root = node('button',selected.title,'button small');
    root.onclick = () => focus(memory.id);
    root.title = 'Volver al recuerdo inicial';
    result.replaceChildren(root);
    if(selected.id !== memory.id){
      const back = node('button','↩ ' + memory.title,'button small secondary');
      back.onclick = root.onclick;
      result.prepend(back,' ');
      result.append(node('span',selected.body,'muted'));
    }
    for(const edge of edges){
      const outgoing = edge.source === selected.id;
      const next = node('button',edge.title,'button secondary small');
      next.onclick = () => focus(outgoing ? edge.target : edge.source);
      const branch = node('span','','branch');
      branch.append(node('span',(outgoing ? '↳ → ' : '↳ ← ') + (causalRelationLabels[edge.kind] || 'Relación'),'tag'),next);
      result.append(branch);
    }
    if(!edges.length) result.append(' Sin enlaces');
  }
  graph.ontoggle = async () => {
    if (!graph.open) return;
    if (memory.owner_id === viewerId && !linkControlsAdded) {
      linkControlsAdded = true;
      const otherMemories = targets.filter(note => note.id !== memory.id);
      if (otherMemories.length) {
        const form = el('causal-link-form').content.firstElementChild.cloneNode(true);
        const target = form.elements.namedItem('target_id');
        const kind = form.elements.namedItem('kind');
        const button = form.querySelector('button');
        const status = form.querySelector('.status');
        for (const note of otherMemories) {
          target.add(new Option(note.title + ' · ' + note.author.name, note.id));
        }
        form.onsubmit = async event => {
          event.preventDefault();
          button.disabled = true;
          status.textContent = '';
          try {
            const {edges} = await api(path + '/link', 'POST', {target_id: target.value, kind: kind.value});
            graphRequest++;
            show(edges);
            form.reset();
            status.textContent = 'Enlace guardado.';
          } catch (error) {
            status.textContent = error.message;
          } finally {
            button.disabled = false;
          }
        };
        graph.append(form);
      } else {
        graph.append(Object.assign(document.createElement('p'), {
          className: 'muted', textContent: 'Necesitas otro recuerdo visible para crear un enlace.'
        }));
      }
    }
    const request = ++graphRequest;
    try {
      const {edges} = await api(path + '/graph');
      if (request === graphRequest) show(edges);
    } catch (error) {
      if (request === graphRequest) result.textContent = error.message;
    }
  };
  return graph;
}

async function load(){
  const query = el('search').value.trim();
  const filter = query ? '?q=' + encodeURIComponent(query) : '';
  const [list, pack, unfiltered] = await Promise.all([
    api('/commons/memories' + filter),
    api('/commons/memory/pack' + filter),
    query ? api('/commons/memories') : null
  ]);
  if (query !== el('search').value.trim()) return;
  const targets = unfiltered
    ? [...new Map([...unfiltered.memories, ...list.memories].map(note => [note.id, note])).values()]
    : list.memories;
  el('list').replaceChildren(...(list.memories.length ? list.memories.map(memory => {
    const article = document.createElement('article');
    article.className = 'memory';
    article.innerHTML = `<h3></h3><p class="muted"></p><p></p>`;
    article.querySelector('h3').textContent = (memory.pinned ? '★ ' : '') + memory.title;
    article.querySelector('.muted').append(node('span',memory.kind,'tag'), ' ',
      node('span',memory.scope,'tag'), ' · ' + memory.author.name);
    article.querySelector('p:last-child').textContent = memory.body;
    if(memory.match_reasons?.length){
      const reasons = new Set(memory.match_reasons.map(reason => reason.split(':', 1)[0]));
      const badges = node('div','','tags');
      for(const [key, reason] of [['pinned','pinned'],['token','query'],['recency','recent'],['tag','tag']]){
        if(reasons.has(key)) badges.append(pill(memoryReasonLabels[reason]));
      }
      if(badges.childElementCount) article.append(badges);
    }
    if (memory.owner_id === list.viewer_id) {
      const actions = node('div', '', 'actions');
      if(!memory.pinned){
        const select = node('label', '', 'checkbox');
        const checkbox = node('input','');
        checkbox.type = 'checkbox';
        checkbox.value = memory.id;
        checkbox.dataset.scope = memory.scope;
        select.append(checkbox,'Incluir en resumen');
        actions.append(select);
      }
      const button = document.createElement('button');
      button.className = 'button secondary small';
      button.textContent = memory.pinned ? 'Desfijar' : 'Fijar';
      button.onclick = async () => {
        try {
          await api('/commons/memories/' + memory.id, 'PATCH', {pinned: !memory.pinned});
          await load();
        } catch (error) {
          el('memory-status').textContent = error.message;
        }
      };
      actions.append(button);
      article.append(actions);
    }
    article.append(causalGraph(memory, list.viewer_id, targets));
    if(memory.tags.length){
      const related = document.createElement('details');
      const summary = document.createElement('summary');
      summary.textContent = 'Relacionados · ' + memory.tags.join(', ');
      const notes = document.createElement('section');
      related.append(summary, notes);
      related.ontoggle = async () => {
        if(!related.open) return;
        try {
          const data = await api('/commons/memories/' + memory.id + '/related');
          notes.replaceChildren(...data.memories.map(note => Object.assign(document.createElement('p'),
            {textContent:note.title + ' · ' + note.body})));
          if(!data.memories.length) notes.textContent = 'Sin coincidencias.';
        } catch(error) { notes.textContent = error.message; }
      };
      article.append(related);
    }
    return article;
  }) : [Object.assign(document.createElement('p'), {className:'muted', textContent:'No hay recuerdos visibles todavía.'})]));
  renderPack(el('pack'),pack);
  const {receipts} = await api('/commons/memory/receipts');
  if(query !== el('search').value.trim()) return;
  const titles = new Map(targets.map(note => [note.id,note.title]));
  el('receipts').replaceChildren(...receipts.map(receipt => {
    const row = node('details','');
    const source = receipt.mission_id ? 'Misión' : 'Turno';
    row.append(node('summary',source + ' · ' + ago(receipt.created_at) + ' · ' + receipt.memory_ids.length),
      node('p',receipt.memory_ids.map(id => titles.get(id) || 'Recuerdo no disponible').join('\n') || 'Pack vacío'));
    return row;
  }));
  if(!receipts.length) el('receipts').textContent = 'Sin recibos todavía.';
}



el('memory-form').addEventListener('submit', async event => {
  event.preventDefault();
  try {
    await api('/commons/memories', 'POST', {
      title: el('title').value,
      body: el('body').value,
      kind: el('kind').value,
      scope: el('scope').value,
      tags: el('tags').value.split(',').map(tag => tag.trim()).filter(Boolean),
      pinned: el('pinned').checked
    });
    el('memory-form').reset();
    el('memory-status').textContent = 'Recuerdo guardado.';
    await load();
  } catch (error) {
    el('memory-status').textContent = error.message;
  }
});

el('search').addEventListener('input', () => { load().catch(error => { el('memory-status').textContent = error.message; }); });

el('merge').onsubmit = async event => {
  event.preventDefault();
  const selected = [...el('list').querySelectorAll('input:checked')];
  const status = el('merge-status');
  if(selected.length < 2 || selected.length > 100 || new Set(selected.map(item => item.dataset.scope)).size !== 1){
    status.textContent = 'Elige de 2 a 100 recuerdos del mismo alcance.';
    return;
  }
  const button = el('merge').querySelector('button');
  button.disabled = true;
  try {
    await api('/commons/memory/consolidate','POST',{
      scope:selected[0].dataset.scope, source_ids:selected.map(item => item.value),
      title:el('summary-title').value, summary:el('summary-body').value
    });
    el('merge').reset();
    el('search').value = '';
    status.textContent = 'Resumen guardado.';
    await load();
  } catch(error){ status.textContent = error.message; }
  finally { button.disabled = false; }
};
