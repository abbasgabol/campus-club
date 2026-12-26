const sections = ['Home','People','Collaborate','Teams','Projects','Spaces','Events','Messages','Mentorship','Activity','Settings','Admin'];
const nav = document.querySelector('#navigation');
const content = document.querySelector('#content');
const viewer = document.querySelector('#viewer');
let data, section = 'Home', tab = 'Latest', page = 1, selectedChat = 0;
function el(tag, text, cls) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (cls) node.className = cls;
  return node;
}
function button(text, action) {
  const b = el('button', text, 'action');
  b.type = 'button'; b.onclick = action; return b;
}
function card(title, body) {
  const c = el('article', null, 'card');
  if (title) c.append(el('h3', title));
  if (body) c.append(el('p', body));
  content.append(c); return c;
}
function person(id) { return data.people.find(p => p.id === id); }
function identity(p) {
  const row = el('div', null, 'person'), img = el('img');
  img.src = '/assets/memoji/' + p.avatarKey; img.alt = '';
  const label = el('div'); label.append(el('strong', p.name), el('small', p.role + ' · ' + p.university));
  row.append(img, label); return row;
}
function show(name) { section = name; page = 1; render(); }
function render() {
  if (!data) return;
  document.querySelector('#title').textContent = section;
  nav.replaceChildren();
  for (const name of sections) {
    const b = el('button', name);
    if (name === section) b.setAttribute('aria-current','page');
    b.onclick = () => show(name); nav.append(b);
  }
  content.replaceChildren();
  const me = data.people[Number(viewer.value)];
  if (section === 'Home') {
    const controls = el('div', null, 'controls');
    for (const name of ['Latest','For you','Following']) controls.append(button(name, () => {tab=name; page=1; render();}));
    controls.append(el('small', tab + ' feed')); content.append(controls);
    let posts = data.posts.slice();
    if (tab === 'Following') posts = posts.filter(p => data.follows.some(f => f.followerId===me.id && f.followedId===p.authorId));
    if (tab === 'For you') posts.sort((a,b) => Number(person(b.authorId).role===me.role)-Number(person(a.authorId).role===me.role));
    for (const p of posts.slice(0,page*10)) {
      const c = card(); c.append(identity(person(p.authorId)), el('small',p.kind), el('p',p.body));
      if (p.image) { const img=el('img',null,'art'); img.src=p.image; img.alt=p.imageAlt; c.append(img); }
      if (p.pollOptions) for (const option of p.pollOptions) c.append(el('span',option,'tag'));
      c.append(el('small',data.likes.filter(l=>l.postId===p.id).length+' likes · '+data.comments.filter(l=>l.postId===p.id).length+' comments'));
    }
    if (page*10<posts.length) content.append(button('Load older',()=>{page++; render();}));
  } else if (section === 'People') {
    const search = el('input'); search.placeholder='Search people or skills'; search.setAttribute('aria-label','Search people');
    const list = el('div'); content.append(search,list);
    const fill = () => {
      list.replaceChildren();
      for (const p of data.people.filter(p=>[p.name,p.username,...p.skills].join(' ').toLowerCase().includes(search.value.toLowerCase()))) {
        const c=el('article',null,'card'); c.append(identity(p),el('h3',p.headline),el('p',p.bio||'New member'),el('small',p.city+' · '+p.availability+' hours per week'));
        for (const skill of p.skills) c.append(el('span',skill,'tag')); list.append(c);
      }
    };
    search.oninput=fill; fill();
  } else if (section === 'Collaborate') {
    for (const r of data.requests) card(r.title,r.idea).append(el('small',r.status+' · '+r.openSpots+' spots · '+r.hoursPerWeek+' hours/week'));
  } else if (section === 'Teams') {
    for (const t of data.teams) { const c=card('Team room',t.memberIds.map(id=>person(id)?.name).join(' · ')); for(const task of t.tasks)c.append(el('p',(task.done?'✓ ':'○ ')+task.title)); }
  } else if (section === 'Projects') {
    for (const p of data.projects.filter(p=>p.ownerId===me.id)) card(p.title,p.description).append(el('small',p.visibility));
  } else if (section === 'Spaces') {
    for (const s of data.spaces) {const c=card(s.name,s.memberIds.map(id=>person(id)?.name).join(', ')); for(const p of s.posts)c.append(el('p',p.body),el('small',p.pinned?'Pinned resource':'Post'));}
  } else if (section === 'Events') {
    for (const e of data.events) card(e.title,new Date(e.startsAt).toLocaleDateString()+' · '+e.saves+' saves');
  } else if (section === 'Messages') {
    const controls=el('div',null,'controls');
    data.conversations.forEach((c,i)=>controls.append(button('Chat '+(i+1),()=>{selectedChat=i;render();})));
    content.append(controls);
    const chat=data.conversations[selectedChat], c=card(chat.memberIds.map(id=>person(id)?.name).join(' / '));
    for(const m of chat.messages) c.append(el('p',(person(m.senderId)?.name||'Member')+': '+m.body));
  } else if (section === 'Mentorship') {
    for(const m of data.mentorship) card(m.topic,person(m.mentorId)?.name+' · '+m.status);
  } else if (section === 'Activity') {
    for(const n of data.notifications) card(person(n.actorId)?.name,n.kind+' · '+(n.read?'read':'unread'));
  } else if (section === 'Settings') {
    card(me.name,me.email+' · '+me.visibility); card('Profile',me.bio||'New profile');
  } else if (section === 'Admin') {
    for(const r of data.reports) card('Open sample report',r.reason);
  }
}
viewer.onchange=render;
fetch('/demo/data.json').then(r=>{if(!r.ok)throw Error();return r.json();}).then(d=>{data=d;render();}).catch(()=>{content.textContent='Demo data could not be loaded. Refresh to try again.';});
