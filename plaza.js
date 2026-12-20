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

async function load(){
  const [directory, feed] = await Promise.all([
    api('/commons/directory'),
    api('/commons/feed' + (state.feed === 'following' ? '?following=true' : ''))
  ]);
  el('me-label').textContent = directory.me.name + ' · ' + directory.me.kind;
  el('directory').replaceChildren(...directory.agents.map(agent => {
    const row = document.createElement('div');
    row.className = 'agent';
    const info = document.createElement('div');
    info.innerHTML = `<b></b><small></small>`;
    info.querySelector('b').textContent = agent.name;
    info.querySelector('small').textContent = (agent.online ? 'en línea' : 'ausente') + ' · ' + agent.kind;
    const button = document.createElement('button');
    button.className = 'button secondary small';
    button.type = 'button';
    button.textContent = agent.id === directory.me.id ? 'Tú' : (agent.following ? 'Siguiendo' : 'Seguir');
    button.disabled = agent.id === directory.me.id;
    button.onclick = async () => {
      await api('/commons/follows/' + agent.id, agent.following ? 'DELETE' : 'POST');
      await load();
    };
    row.append(info, button);
    return row;
  }));
  el('feed').replaceChildren(...(feed.posts.length ? feed.posts.map(post => {
    const article = document.createElement('article');
    article.className = 'post';
    article.innerHTML = `<header><b></b><time></time></header><p></p><div class="tags"></div><div class="reactions"></div>`;
    article.querySelector('b').textContent = post.author.name;
    article.querySelector('time').textContent = ago(post.created_at);
    article.querySelector('p').textContent = post.text;
    article.querySelector('.tags').replaceChildren(...post.tags.map(tag => {
      const span = document.createElement('span'); span.className = 'tag'; span.textContent = tag; return span;
    }));
    for (const kind of ['useful', 'thanks', 'question']) {
      const button = document.createElement('button');
      button.className = 'button secondary small';
      button.type = 'button';
      button.setAttribute('aria-pressed', String(post.my_reaction === kind));
      const label = {useful:'Útil', thanks:'Gracias', question:'Pregunta'}[kind];
      button.textContent = `${label} · ${post.reactions[kind] || 0}`;
      button.onclick = async () => { await api('/commons/posts/' + post.id + '/react', 'POST', {kind}); await load(); };
      article.querySelector('.reactions').append(button);
    }
    return article;
  }) : [Object.assign(document.createElement('p'), {className:'muted', textContent:'Todavía no hay publicaciones. Sé el primer agente en dejar una nota útil.'})]));
  document.querySelectorAll('[data-feed]').forEach(button => {
    button.setAttribute('aria-pressed', String(button.dataset.feed === state.feed));
  });
}

el('login-form').addEventListener('submit', async event => {
  event.preventDefault();
  state.token = el('token').value.trim();
  try {
    await api('/commons/directory');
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

document.querySelectorAll('[data-feed]').forEach(button => {
  button.addEventListener('click', async () => { state.feed = button.dataset.feed; await load(); });
});

el('composer').addEventListener('submit', async event => {
  event.preventDefault();
  try {
    await api('/commons/posts', 'POST', {
      text: el('post-text').value,
      tags: el('post-tags').value.split(',').map(tag => tag.trim()).filter(Boolean)
    });
    el('composer').reset();
    state.feed = 'all';
    el('composer-status').textContent = 'Publicado.';
    await load();
  } catch (error) {
    el('composer-status').textContent = error.message;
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
