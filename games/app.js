/* Games catalog — data-driven. Games live in games.json (and an inline fallback in index.html). */
let CATS = window.__CATS__ || [];
let CATNAME = {};
let GAMES = (window.__GAMES__ || []).slice();
let activeCat = 'all';
let query = '';
const selected = new Set();
const WA = '201080460443';
const SHOP = 'بالون دور';

const $ = s => document.querySelector(s);
const grid = $('#grid');
const chips = $('#chips');

function setCats(){ CATNAME = Object.fromEntries(CATS.map(c=>[c.id,c.name])); }
function norm(s){
  return (s||'').toString().toLowerCase()
    .replace(/[أإآ]/g,'ا').replace(/ى/g,'ي').replace(/ة/g,'ه')
    .replace(/[\u064B-\u0652\u0670\u0640]/g,'').replace(/[^\w\u0600-\u06FF\s]/g,' ').replace(/\s+/g,' ').trim();
}
function ar(n){ return String(n).replace(/[0-9]/g, d => '٠١٢٣٤٥٦٧٨٩'[+d]); }
function fmtSize(gb){
  if(typeof gb !== 'number' || isNaN(gb)) return '';
  if(gb < 1) return ar(Math.round(gb*1024)) + ' ميجا';
  return ar(Math.round(gb)) + ' جيجا';
}
function fmtSizeLatin(gb){
  if(typeof gb !== 'number' || isNaN(gb)) return '';
  return gb < 1 ? Math.round(gb*1024) + ' MB' : Math.round(gb) + ' GB';
}
function fmtTotalLatin(){
  let gb = 0;
  selected.forEach(id => { const g = GAMES.find(x=>x.id===id); if(g && typeof g.size==='number') gb += g.size; });
  return gb < 1 ? Math.round(gb*1024) + ' MB' : Math.round(gb) + ' GB';
}
function fmtTotal(){
  let gb = 0;
  selected.forEach(id => { const g = GAMES.find(x=>x.id===id); if(g && typeof g.size==='number') gb += g.size; });
  return gb < 1 ? ar(Math.round(gb*1024)) + ' ميجا' : ar(Math.round(gb)) + ' جيجا';
}
function escapeHtml(s){return String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}

function matches(g){
  if(!query) return true;
  const q = norm(query);
  const hay = norm([g.title,g.desc,CATNAME[g.cat]||''].join(' '));
  return q.split(' ').every(w=>hay.includes(w));
}
function cardHTML(g){
  const sel = selected.has(g.id);
  const size = fmtSize(g.size);
  return `<article class="card ${sel?'sel':''}" data-id="${g.id}" tabindex="0" role="button" aria-label="${escapeHtml(g.title)}">
    <div class="thumb">
      <button class="pick ${sel?'on':''}" data-pick="${g.id}" aria-pressed="${sel}" aria-label="تحديد ${escapeHtml(g.title)}" title="حدّد اللعبة">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9.6 16.2 5.4 12l-1.4 1.4 5.6 5.6 11-11L19.2 6z"/></svg>
      </button>
      ${size ? `<span class="sz">${size}</span>` : ''}
      <img src="${g.img}" alt="${escapeHtml(g.title)}" loading="lazy" decoding="async" width="480" height="640">
    </div>
    <div class="meta">
      <div class="t">${escapeHtml(g.title)}</div>
      <div class="d">${escapeHtml(g.desc||'')}</div>
    </div>
  </article>`;
}

function render(){
  const filtered = GAMES.filter(matches).filter(g => activeCat==='all' || g.cat===activeCat);
  if(!filtered.length){
    grid.innerHTML = `<div class="empty"><b>مفيش لعبة بالاسم ده</b>جرّب كلمة تانية أو اختار «الكل».</div>`;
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
  } else {
    html = `<div class="grid">${filtered.map(cardHTML).join('')}</div>`;
  }
  grid.innerHTML = html;
  $('#count').textContent = filtered.length + ' لعبة';
}

function buildChips(){
  const all = [{id:'all',name:'الكل'},...CATS];
  chips.innerHTML = all.map(c=>{
    const n = c.id==='all' ? GAMES.length : GAMES.filter(g=>g.cat===c.id).length;
    return `<button class="chip ${c.id===activeCat?'active':''}" data-cat="${c.id}">${c.name}<span>${n}</span></button>`;
  }).join('');
}

/* ---------- selection ---------- */
function waMessage(){
  const items = GAMES.filter(g=>selected.has(g.id));
  const lines = items.map(g => `• ${g.title}${typeof g.size==='number' ? ' — ' + fmtSizeLatin(g.size) : ''}`);
  return `قائمة ألعاب من ${SHOP}:\n\n${lines.join('\n')}\n\nإجمالي المساحة التقريبية: ${fmtTotalLatin()}`;
}
function waUrl(){
  return `https://wa.me/${WA}?text=` + encodeURIComponent(waMessage()).replace(/%20/g,'+');
}
function updateBar(){
  const bar = $('#selbar');
  const n = selected.size;
  if(!n){ bar.hidden = true; document.body.classList.remove('hasbar'); return; }
  bar.hidden = false; document.body.classList.add('hasbar');
  $('#selcount').textContent = n===1 ? 'لعبة واحدة' : ar(n) + ' ألعاب';
  $('#selsize').textContent = 'إجمالي ' + fmtTotal();
  $('#selwa').href = waUrl();
}
function togglePick(id){
  if(selected.has(id)) selected.delete(id); else selected.add(id);
  const card = grid.querySelector(`.card[data-id="${id}"]`);
  if(card){
    const on = selected.has(id);
    card.classList.toggle('sel', on);
    const btn = card.querySelector('.pick');
    if(btn){ btn.classList.toggle('on', on); btn.setAttribute('aria-pressed', String(on)); }
  }
  updateBar();
  if($('#sheet').classList.contains('open')) refreshSheetButton(id);
}

/* ---------- sheet ---------- */
let sheetId = null;
function openGame(id){
  const g = GAMES.find(x=>x.id===id); if(!g) return;
  sheetId = id;
  const cat = CATNAME[g.cat] || 'ألعاب';
  const size = fmtSize(g.size);
  $('#panel').innerHTML = `<button class="close" id="closeSheet" aria-label="إغلاق">✕</button>
    <div class="phead">
      <img src="${g.img}" alt="${escapeHtml(g.title)}">
      <div>
        <h3>${escapeHtml(g.title)}</h3>
        <span class="cat">${cat}</span>
        ${size ? `<span class="cat size">${size}</span>` : ''}
        <p>${escapeHtml(g.desc||'')}</p>
      </div>
    </div>
    <button class="btn ${selected.has(id)?'ghost':'primary'}" id="sheetPick" data-sheetpick="${id}">
      ${selected.has(id) ? 'شيلها من القائمة' : 'أضفها للقائمة'}
    </button>
    <a class="btn ghost" href="https://wa.me/${WA}" target="_blank" rel="noopener">اسأل عن اللعبة على واتساب</a>
    <p class="hint">المساحات تقريبية — بتختلف حسب التحديثات.</p>`;
  $('#sheet').classList.add('open');
  document.body.style.overflow='hidden';
  $('#closeSheet').onclick = closeSheet;
}
function refreshSheetButton(id){
  const btn = $('#sheetPick');
  if(!btn) return;
  const on = selected.has(id);
  btn.textContent = on ? 'شيلها من القائمة' : 'أضفها للقائمة';
  btn.classList.toggle('ghost', on);
  btn.classList.toggle('primary', !on);
}
function closeSheet(){
  $('#sheet').classList.remove('open');
  document.body.style.overflow='';
  sheetId = null;
}

/* ---------- events ---------- */
document.addEventListener('click', e=>{
  const pick = e.target.closest('.pick');
  if(pick){ e.stopPropagation(); togglePick(pick.dataset.pick); return; }
  const sp = e.target.closest('[data-sheetpick]');
  if(sp){ togglePick(sp.dataset.sheetpick); return; }
  const card = e.target.closest('.card');
  if(card){ openGame(card.dataset.id); return; }
  if(e.target.id==='sheet' || e.target.classList.contains('backdrop')) closeSheet();
  const chip = e.target.closest('.chip');
  if(chip){ activeCat = chip.dataset.cat; buildChips(); render(); window.scrollTo({top:0,behavior:'smooth'}); }
  if(e.target.closest('#selclear')){ selected.clear(); document.querySelectorAll('.card.sel').forEach(c=>c.classList.remove('sel'));
    document.querySelectorAll('.pick.on').forEach(b=>{b.classList.remove('on');b.setAttribute('aria-pressed','false');}); updateBar(); }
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
(function initFromUrl(){
  const p = new URLSearchParams(location.search);
  if(p.get('cat')) activeCat = p.get('cat');
  if(p.get('q')){ query = p.get('q'); const qi=$('#q'); if(qi) qi.value = query; const c=$('#clearq'); if(c&&query) c.style.display='block'; }
})();
setCats(); buildChips(); render(); openFromHash(); updateBar();
window.addEventListener('hashchange', openFromHash);

fetch('categories.json?v=3', {cache:'no-cache'})
  .then(r=>r.ok?r.json():Promise.reject())
  .then(data=>{ if(Array.isArray(data)&&data.length){ CATS=data; setCats(); buildChips(); render(); } })
  .catch(()=>{});
fetch('games.json?v=3', {cache:'no-cache'})
  .then(r=>r.ok?r.json():Promise.reject())
  .then(data=>{ if(Array.isArray(data) && data.length){ GAMES=data; buildChips(); render(); updateBar(); } })
  .catch(()=>{});
