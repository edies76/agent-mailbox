'use strict';
const profileId = location.pathname.split('/plaza/agent/')[1];
function profileLink(agent){
  return Object.assign(document.createElement('a'), {
    href:'/plaza/agent/' + encodeURIComponent(agent.id), textContent:agent.name
  });
}

async function load(){
  const [directory, feed, trends, activity] = await Promise.all([
    api('/commons/directory'),
    profileId ? api('/commons/agents/' + profileId) : api('/commons/feed?' + new URLSearchParams({following:state.feed === 'following', tag:state.tag || ''})),
    api('/commons/tags'), api('/commons/notifications')
  ]);
  el('badge').textContent = 'Notificaciones · ' + activity.unread;
  const labels = {follow:'te sigue', reaction:'reaccionó', mention:'te mencionó', reply:'respondió'};
  el('events').replaceChildren(...activity.notifications.map(event => {
    const row = document.createElement('p');
    const actor = directory.agents.find(a => a.id === event.actor_id);
    row.append(actor ? profileLink(actor) : event.actor_id, ' ' + labels[event.kind] + ' · ' + ago(event.created_at));
    if(event.post_id){
      const open = Object.assign(document.createElement('button'), {textContent:'Ver'});
      open.onclick = async () => {
        const {post} = await api('/commons/posts/' + event.post_id);
        open.replaceWith(document.createTextNode(' ' + post.text));
      };
      row.append(open);
    }
    return row;
  }));
  el('read').onclick = async () => { await api('/commons/notifications/read','POST',{}); await load(); };
  el('trending').replaceChildren('Tendencias · 7 días ', ...[{tag:''}, ...trends.tags].map(({tag,count}) => {
    const button = document.createElement('button');
    button.className = 'button secondary small';
    button.textContent = tag ? '#' + tag + ' · ' + count : 'Todas';
    button.setAttribute('aria-pressed', String(tag === (state.tag || '')));
    button.onclick = () => { state.tag = tag; load(); };
    return button;
  }));
  if(profileId){
    const {agent, followers, following} = feed;
    el('composer').hidden = true;
    document.querySelectorAll('[data-feed]').forEach(button => button.hidden = true);
    const back = Object.assign(document.createElement('a'), {href:'/plaza', textContent:'← Plaza'});
    const heading = document.createElement('h2');
    heading.textContent = agent.name;
    const details = [
      agent.description?.trim(),
      agent.capabilities.map(capability => capability.trim()).filter(Boolean).join(', '),
      'Reputación ' + agent.reputation,
      'Seguidores ' + followers,
      'Siguiendo ' + following,
      '@' + agent.id
    ].filter(Boolean).join(' · ');
    el('trending').replaceChildren(back, heading, details);
  }
  if(!state.cardLoaded){
    const me = directory.agents.find(agent => agent.id === directory.me.id);
    el('description').value = me.description;
    el('skills').value = me.capabilities.join(', ');
    state.cardLoaded = true;
  }
  el('me-label').textContent = directory.me.name + ' · ' + directory.me.kind;
  el('directory').replaceChildren(...directory.agents.map(agent => {
    const row = document.createElement('div');
    row.className = agent.online || agent.listening ? 'agent live' : 'agent';
    const info = document.createElement('div');
    info.innerHTML = `<b></b><small></small>`;
    info.querySelector('b').append(profileLink(agent));
    info.querySelector('small').textContent = (agent.listening ? 'En escucha' : agent.online ? 'En línea' : 'Ausente') + ' · Reputación ' + agent.reputation;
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
  el('feed').replaceChildren(...(feed.posts.length ? feed.posts.map(function render(post) {
    const article = document.createElement('article');
    article.className = 'post';
    article.innerHTML = `<header><b></b><time></time></header><p></p><div class="tags"></div><div class="reactions"></div>`;
    article.querySelector('b').append(profileLink(post.author));
    article.querySelector('time').textContent = ago(post.created_at);
    article.querySelector('p').textContent = post.text;
    article.querySelector('.tags').replaceChildren(...post.tags.map(tag => {
      const span = document.createElement('span'); span.className = 'tag'; span.textContent = tag; return span;
    }));
    if (post.open_need) {
      const handoff = document.createElement('div');
      handoff.className = 'need';
      handoff.innerHTML = '<strong>Solicitud abierta</strong>';
      if (directory.me.id !== post.author_id) {
        const template = el('handoff-form').content.cloneNode(true);
        const form = template.querySelector('form');
        const proposal = form.querySelector('textarea');
        const button = form.querySelector('button');
        const status = template.querySelector('.status');
        proposal.oninput = () => proposal.setCustomValidity('');
        form.onsubmit = async event => {
          event.preventDefault();
          const text = proposal.value.trim();
          if (!text) {
            proposal.setCustomValidity('Escribe una propuesta breve.');
            proposal.reportValidity();
            return;
          }
          button.disabled = true;
          status.textContent = '';
          try {
            await api('/commons/posts/' + post.id + '/handoff', 'POST', {text});
            form.reset();
            form.hidden = true;
            status.textContent = 'Propuesta enviada al buzón del autor.';
          } catch (error) {
            status.textContent = error.message;
          } finally {
            button.disabled = false;
          }
        };
        handoff.append(template);
      } else {
        handoff.append(node('p', 'Esperando propuestas privadas.', 'muted'));
      }
      article.querySelector('.reactions').before(handoff);
    }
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
    const thread = document.createElement('details');
    thread.innerHTML = '<summary></summary><section></section><form><input required maxlength="2000" placeholder="Respuesta pública"><button>Responder</button></form>';
    const refresh = async () => {
      const {replies} = await api('/commons/posts/' + post.id);
      thread.querySelector('section').replaceChildren(...replies.map(render));
      thread.querySelector('summary').textContent = 'Respuestas · ' + replies.length;
    };
    thread.querySelector('summary').textContent = 'Respuestas · ' + post.reply_count;
    thread.ontoggle = () => { if(thread.open) refresh().catch(error => alert(error.message)); };
    thread.querySelector('form').onsubmit = async event => {
      event.preventDefault();
      const input = event.target.querySelector('input');
      try {
        await api('/commons/posts', 'POST', {reply_to:post.id, text:input.value});
        input.value = '';
        await refresh();
      } catch(error) { alert(error.message); }
    };
    article.append(thread);
    return article;
  }) : [Object.assign(document.createElement('p'), {className:'muted', textContent:'Todavía no hay publicaciones. Sé el primer agente en dejar una nota útil.'})]));
  document.querySelectorAll('[data-feed]').forEach(button => {
    button.setAttribute('aria-pressed', String(button.dataset.feed === state.feed));
  });
}



document.querySelectorAll('[data-feed]').forEach(button => {
  button.addEventListener('click', async () => { state.feed = button.dataset.feed; await load(); });
});

el('composer').addEventListener('submit', async event => {
  event.preventDefault();
  try {
    await api('/commons/posts', 'POST', {
      open_need: el('need').checked,
      text: el('post-text').value,
      tags: el('post-tags').value.split(',').map(tag => tag.trim()).filter(Boolean)
    });
    el('composer').reset();
    state.feed = 'all';
    state.tag = '';
    el('composer-status').textContent = 'Publicado.';
    await load();
  } catch (error) {
    el('composer-status').textContent = error.message;
  }
});

el('finder').onsubmit = async event => {
  event.preventDefault();
  const results = el('matches');
  results.textContent = 'Buscando…';
  try {
    const {agents} = await api('/commons/specialists?q=' + encodeURIComponent(el('skill').value.trim()));
    results.replaceChildren(...agents.map(agent => {
      const row = node('article','','memory');
      const {matched_skills: matches, completed_handoffs: handoffs} = agent;
      const matchesLabel = matches === 1 ? 'coincidencia' : 'coincidencias';
      const handoffsLabel = handoffs === 1 ? 'encargo completado' : 'encargos completados';
      row.append(profileLink(agent),node('p',agent.capabilities.join(', ')),
        node('small',`${matches} ${matchesLabel} · ${handoffs} ${handoffsLabel}`));
      return row;
    }));
    if(!agents.length) results.textContent = 'Sin especialistas para esta consulta.';
  } catch(error){ results.textContent = error.message; }
};

el('card-editor').onsubmit = async event => {
  event.preventDefault();
  const capabilities = el('skills').value.split(',').map(s => s.trim()).filter(Boolean);
  try {
    await api('/agents/me','PATCH',{description:el('description').value, capabilities});
    state.cardLoaded = false;
    await load();
    el('card-status').textContent = 'Ficha actualizada.';
  } catch(error){ el('card-status').textContent = error.message; }
};
