/* Games catalog — data-driven. Games live in games.json (and an inline fallback in index.html). */
let CATS = window.__CATS__ || [];
let CATNAME = {};
const WA = '201080460443';

let GAMES = (window.__GAMES__ || []).slice();
function setCats(){ CATNAME = Object.fromEntries(CATS.map(c=>[c.id,c.name])); }
let activeCat = 'all';
let query = '';

const $ = s => document.querySelector(s);
const grid = $('#grid');
const chips = $('#chips');

function norm(s){
  return (s||'').toString().toLowerCase()
    .replace(/[أإآ]/g,'ا').replace(/ى/g,'ي').replace(/ة/g,'ه')
    .replace(/[\u064B-\u0652\u0670\u0640]/g,'').replace(/[^\w\u0600-\u06FF\s]/g,' ').replace(/\s+/g,' ').trim();
}
function matches(g){
  if(!query) return true;
  const q = norm(query);
  const hay = norm([g.title,g.desc,CATNAME[g.cat]||''].join(' '));
  return q.split(' ').every(w=>hay.includes(w));
}
function cardHTML(g){
  const cat = CATNAME[g.cat] || 'ألعاب';
  return `<article class="card" data-id="${g.id}" tabindex="0" role="button" aria-label="${escapeAttr(g.title)}">
    <div class="thumb">
      <img src="${g.img}" alt="${escapeAttr(g.title)}" loading="lazy" decoding="async" width="480" height="640">
    </div>
    <div class="meta">
      <div class="t">${escapeHtml(g.title)}</div>
      <div class="d">${escapeHtml(g.desc||'')}</div>
    </div>
  </article>`;
}
function escapeHtml(s){return String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
function escapeAttr(s){return escapeHtml(s);}

function render(){
  const list = GAMES.filter(matches);
  const filtered = list.filter(g => activeCat==='all' || g.cat===activeCat);
  if(!filtered.length){
    grid.innerHTML = `<div class="empty" style="grid-column:1/-1"><b>مفيش لعبة بالاسم ده</b>جرّب كلمة تانية أو اختار «الكل».</div>`;
    $('#count').textContent = '';
    return;
  }
  let html = '';
  if(activeCat==='all' && !query){
    for(const c of CATS){
      const items = filtered.filter(g=>g.cat===c.id);
      if(!items.length) continue;
      html += `<div class="cathead"><h2>${c.name}</h2><span class="n">${items.length} لعبة</span><span class="line"></span></div>
               <div class="grid">${items.map(cardHTML).join('')}</div>`;
    }
    const known = new Set(CATS.map(c=>c.id));
    const rest = filtered.filter(g=>!known.has(g.cat));
    if(rest.length) html += `<div class="cathead"><h2>ألعاب تانية</h2><span class="n">${rest.length}</span><span class="line"></span></div>
      <div class="grid">${rest.map(cardHTML).join('')}</div>`;
    grid.innerHTML = html;
  } else {
    grid.innerHTML = `<div class="grid">${filtered.map(cardHTML).join('')}</div>`;
  }
  $('#count').textContent = filtered.length + ' لعبة';
}

function buildChips(){
  const all = [{id:'all',name:'الكل'},...CATS];
  chips.innerHTML = all.map(c=>{
    const n = c.id==='all' ? GAMES.length : GAMES.filter(g=>g.cat===c.id).length;
    return `<button class="chip ${c.id===activeCat?'active':''}" data-cat="${c.id}">${c.name}<span>${n}</span></button>`;
  }).join('');
}

/* modal */
function openGame(id){
  const g = GAMES.find(x=>x.id===id); if(!g) return;
  const cat = CATNAME[g.cat] || 'ألعاب';
  $('#panel').innerHTML = `<button class="close" id="closeSheet" aria-label="إغلاق">✕</button>
    <div class="phead">
      <img src="${g.img}" alt="${escapeAttr(g.title)}">
      <div>
        <h3>${escapeHtml(g.title)}</h3>
        <span class="cat">${cat}</span>
        <p>${escapeHtml(g.desc||'')}</p>
      </div>
    </div>
    <a class="btn primary" href="https://wa.me/${WA}" target="_blank" rel="noopener">
      <svg viewBox="0 0 24 24"><path d="M12 2a10 10 0 0 0-8.5 15.2L2 22l4.9-1.4A10 10 0 1 0 12 2zm0 2a8 8 0 1 1-4.2 14.8l-.3-.2-2.6.7.7-2.5-.2-.3A8 8 0 0 1 12 4z"/></svg>
      اطلبها على واتساب
    </a>
    <p class="hint">الألعاب متاحة للتحميل من المحل — اسأل عن المتاح والتفاصيل.</p>`;
  $('#sheet').classList.add('open');
  document.body.style.overflow='hidden';
  $('#closeSheet').onclick = closeSheet;
}
function closeSheet(){
  $('#sheet').classList.remove('open');
  document.body.style.overflow='';
}

/* events */
document.addEventListener('click', e=>{
  const card = e.target.closest('.card');
  if(card){ openGame(card.dataset.id); return; }
  if(e.target.id==='sheet' || e.target.classList.contains('backdrop')) closeSheet();
  const chip = e.target.closest('.chip');
  if(chip){ activeCat = chip.dataset.cat; buildChips(); render(); window.scrollTo({top:0,behavior:'smooth'}); }
});
document.addEventListener('keydown', e=>{
  if(e.key==='Escape') closeSheet();
  if((e.key==='Enter'||e.key===' ') && document.activeElement.classList.contains('card')){
    e.preventDefault(); openGame(document.activeElement.dataset.id);
  }
});
$('#q').addEventListener('input', e=>{
  query = e.target.value.trim();
  $('#clearq').style.display = query ? 'block' : 'none';
  render();
});
$('#clearq').addEventListener('click', ()=>{ query=''; $('#q').value=''; $('#clearq').style.display='none'; render(); });

function openFromHash(){
  const m = location.hash.match(/^#game=([\w-]+)$/);
  if(m) openGame(m[1]);
}
/* init + refresh from json */
(function initFromUrl(){
  const p = new URLSearchParams(location.search);
  if(p.get('cat')) activeCat = p.get('cat');
  if(p.get('q')){ query = p.get('q'); const qi=$('#q'); if(qi) qi.value = query; const c=$('#clearq'); if(c&&query) c.style.display='block'; }
})();
setCats(); buildChips(); render(); openFromHash();
window.addEventListener('hashchange', openFromHash);
fetch('categories.json', {cache:'no-cache'})
  .then(r=>r.ok?r.json():Promise.reject())
  .then(data=>{ if(Array.isArray(data)&&data.length){ CATS=data; (function initFromUrl(){
  const p = new URLSearchParams(location.search);
  if(p.get('cat')) activeCat = p.get('cat');
  if(p.get('q')){ query = p.get('q'); const qi=$('#q'); if(qi) qi.value = query; const c=$('#clearq'); if(c&&query) c.style.display='block'; }
})();
setCats(); buildChips(); render(); openFromHash();
window.addEventListener('hashchange', openFromHash); } })
  .catch(()=>{});
fetch('games.json', {cache:'no-cache'})
  .then(r=>r.ok?r.json():Promise.reject())
  .then(data=>{ if(Array.isArray(data) && data.length){ GAMES=data; buildChips(); render(); } })
  .catch(()=>{});
