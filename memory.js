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

async function load(){
  const query = el('search').value.trim();
  const [list, pack] = await Promise.all([
    api('/commons/memories' + (query ? '?q=' + encodeURIComponent(query) : '')),
    api('/commons/memory/pack' + (query ? '?q=' + encodeURIComponent(query) : ''))
  ]);
  if (query !== el('search').value.trim()) return;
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
