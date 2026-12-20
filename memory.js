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

function causalGraph(memory, viewerId, targets){
  const graph = document.createElement('details');
  graph.innerHTML = '<summary>Enlaces causales</summary><p></p>';
  const result = graph.querySelector('p');
  const path = '/commons/memories/' + memory.id;
  let graphRequest = 0;
  let linkControlsAdded = false;
  function show(edges){
    result.textContent = edges.map(edge =>
      (edge.source === memory.id ? '→ ' : '← ') + edge.kind + ' · ' + edge.title
    ).join(' | ') || 'Sin enlaces';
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
    article.querySelector('.muted').textContent = `${memory.kind} · ${memory.scope} · ${memory.author.name}`;
    article.querySelector('p:last-child').textContent = memory.body;
    if (memory.owner_id === list.viewer_id) {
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
      article.append(button);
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
  el('pack').textContent = pack.pack;
}

el('login-form').addEventListener('submit', async event => {
  event.preventDefault();
  state.token = el('token').value.trim();
  try {
    await api('/commons/memories');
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

el('logout').onclick = () => {
  sessionStorage.removeItem('commons-token');
  location.reload();
};

if(state.token){
  el('token').value = state.token;
  el('login-form').requestSubmit();
}
