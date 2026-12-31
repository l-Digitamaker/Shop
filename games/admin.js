/* Add-a-game admin. Writes straight to the GitHub repo, so the game shows up for everyone. */
const FALLBACK_CATS = [
  {id:'action',name:'أكشن ومغامرة'},{id:'ac',name:'أساسنز كريد'},{id:'fighting',name:'قتال'},
  {id:'racing',name:'سباقات'},{id:'sports',name:'رياضة'},{id:'party',name:'جماعية وعائلية'},
  {id:'shooter',name:'شوتر وحروب'},{id:'indie',name:'مغامرات خفيفة'}
];
const $ = s => document.querySelector(s);
const LS = k => 'gamescat_' + k;

let CATS = FALLBACK_CATS.slice();
let lastPayload = null;

/* ---------- settings ---------- */
const fields = ['token','repo','branch','folder'];
fields.forEach(k=>{
  const el = $('#'+k);
  const v = localStorage.getItem(LS(k));
  if(v !== null && v !== '') el.value = v;
  el.addEventListener('change', ()=> localStorage.setItem(LS(k), el.value.trim()));
});
function cfg(){
  return {
    token: $('#token').value.trim(),
    repo: $('#repo').value.trim(),
    branch: ($('#branch').value.trim()||'gh-pages'),
    folder: $('#folder').value.trim().replace(/^\/+|\/+$/g,'')
  };
}
function apiPath(p){ const f = cfg().folder; return (f? f+'/' : '') + p; }
function log(msg, cls){
  const d = document.createElement('div');
  if(cls) d.className = cls;
  d.textContent = msg;
  $('#log').appendChild(d);
  d.scrollIntoView({block:'nearest', behavior:'smooth'});
}

/* ---------- categories ---------- */
function fillCats(){
  const sel = $('#cat');
  sel.innerHTML = CATS.map(c=>`<option value="${c.id}">${c.name}</option>`).join('')
    + '<option value="__new__">— تصنيف جديد —</option>';
}
fillCats();
fetch('categories.json',{cache:'no-cache'}).then(r=>r.ok?r.json():Promise.reject())
  .then(d=>{ if(Array.isArray(d)&&d.length){ CATS=d; fillCats(); } }).catch(()=>{});

/* ---------- image ---------- */
let imageData = null; // {base64, mime}
$('#img').addEventListener('change', e=>{
  const f = e.target.files[0];
  if(!f) return;
  const img = new Image();
  img.onload = ()=>{
    const TW=480, TH=640;
    const c = document.createElement('canvas'); c.width=TW; c.height=TH;
    const ctx = c.getContext('2d');
    const ar = img.width/img.height, target = TW/TH;
    let sw=img.width, sh=img.height, sx=0, sy=0;
    if(ar > target){ sw = img.height*target; sx = (img.width-sw)/2; }
    else { sh = img.width/target; sy = (img.height-sh)/2; }
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, TW, TH);
    const dataUrl = c.toDataURL('image/jpeg', 0.85);
    imageData = { base64: dataUrl.split(',')[1], mime:'image/jpeg' };
    $('#prev').innerHTML = `<img src="${dataUrl}" alt="preview">`;
  };
  img.src = URL.createObjectURL(f);
});

/* ---------- github ---------- */
function b64encode(str){
  const bytes = new TextEncoder().encode(str);
  let bin=''; const chunk=0x8000;
  for(let i=0;i<bytes.length;i+=chunk) bin += String.fromCharCode.apply(null, bytes.subarray(i,i+chunk));
  return btoa(bin);
}
function b64decode(b64){
  const bin = atob(b64.replace(/\s/g,''));
  const bytes = new Uint8Array(bin.length);
  for(let i=0;i<bin.length;i++) bytes[i]=bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}
async function ghGet(path){
  const {token,repo,branch} = cfg();
  const r = await fetch(`https://api.github.com/repos/${repo}/contents/${path}?ref=${encodeURIComponent(branch)}`,
    {headers:{Authorization:`Bearer ${token}`, Accept:'application/vnd.github+json'}, cache:'no-store'});
  if(r.status === 404) return null;
  if(!r.ok) throw new Error('قراءة الملف فشلت (' + r.status + '): ' + (await r.text()).slice(0,120));
  return r.json();
}
async function ghPut(path, contentBase64, message, sha){
  const {token,repo,branch} = cfg();
  const body = { message, content: contentBase64, branch };
  if(sha) body.sha = sha;
  const r = await fetch(`https://api.github.com/repos/${repo}/contents/${path}`, {
    method:'PUT',
    headers:{Authorization:`Bearer ${token}`, Accept:'application/vnd.github+json','Content-Type':'application/json'},
    body: JSON.stringify(body)
  });
  if(!r.ok) throw new Error('الحفظ فشل (' + r.status + '): ' + (await r.text()).slice(0,160));
  return r.json();
}
function slugify(s){
  return s.toString().toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g,'')
    .replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'').slice(0,60) || ('game-' + Date.now());
}

/* ---------- submit ---------- */
$('#form').addEventListener('submit', async e=>{
  e.preventDefault();
  const btn = $('#submitBtn');
  const title = $('#title').value.trim();
  const desc = $('#desc').value.trim();
  const newcat = $('#newcat').value.trim();
  let cat = $('#cat').value;
  if(!title){ log('اكتب اسم اللعبة الأول','err'); return; }
  if(!imageData){ log('اختار صورة للعبة','err'); return; }
  const c = cfg();
  if(!c.token){ log('محتاج تحط التوكن في «إعدادات الاتصال» الأول (أو استخدم «نسخ بيانات اللعبة» تحت)','err'); $('#settings').open = true; return; }
  btn.disabled = true; btn.textContent = 'بيضيف…';
  $('#log').innerHTML = '';
  try{
    const id = slugify(title);
    /* 1. category */
    let cats = CATS;
    if(newcat){
      const nid = 'c' + Date.now().toString(36);
      cats = CATS.concat([{id:nid, name:newcat}]);
      cat = nid;
      const cur = await ghGet(apiPath('categories.json'));
      const payload = JSON.stringify(cats, null, 1);
      if(!cur || b64decode(cur.content) !== payload){
        await ghPut(apiPath('categories.json'), b64encode(payload), 'add category: ' + newcat, cur && cur.sha);
        log('✓ التصنيف الجديد اتضاف: ' + newcat, 'ok');
      }
    }
    /* 2. image */
    log('بيبعت الصورة…');
    const imgPath = apiPath('img/games/' + id + '.jpg');
    const existingImg = await ghGet(imgPath);
    await ghPut(imgPath, imageData.base64, 'add cover: ' + title, existingImg && existingImg.sha);
    log('✓ الصورة اتحفظت', 'ok');
    /* 3. data */
    const sizeVal = parseFloat($('#size').value.replace(/[^0-9.]/g,''));
    const entry = { id, title, cat, desc, img:'img/games/' + id + '.jpg' };
    if(!isNaN(sizeVal)) entry.size = sizeVal;
    let games = [];
    let sha = null;
    const cur = await ghGet(apiPath('games.json'));
    if(cur){ games = JSON.parse(b64decode(cur.content)); sha = cur.sha; }
    games = games.filter(g=>g.id !== id).concat([entry]);
    await ghPut(apiPath('games.json'), b64encode(JSON.stringify(games, null, 1)), 'add game: ' + title, sha);
    log('✓ بيانات اللعبة اتحدثت — إجمالي ' + games.length + ' لعبة', 'ok');
    log('الموقع هيتحدّث خلال دقيقة تقريبًا. اعمل تحديث للصفحة بعدها.', 'ok');
    const link = document.createElement('div');
    link.innerHTML = '<a href="index.html" style="color:#7cb0ff;font-weight:700">افتح القائمة</a>';
    $('#log').appendChild(link);
    $('#form').reset(); imageData=null; $('#prev').textContent='مفيش صورة';
  }catch(err){
    log('✗ ' + err.message, 'err');
  }finally{
    btn.disabled = false; btn.textContent = 'أضف اللعبة';
  }
});

/* ---------- fallback: copy payload ---------- */
$('#copyBtn').addEventListener('click', async ()=>{
  const title = $('#title').value.trim();
  if(!title || !imageData){ log('اكتب الاسم واختار الصورة الأول','err'); return; }
  const id = slugify(title);
  const catSel = $('#cat').value;
  const newcat = $('#newcat').value.trim();
  const payload = {
    game: { id, title, cat: (catSel==='__new__' ? newcat : (CATS.find(c=>c.id===catSel)||{}).name) || newcat, desc: $('#desc').value.trim(), size: parseFloat($('#size').value) || null, img:'img/games/'+id+'.jpg' },
    imageBase64: imageData.base64.slice(0,80) + '… (' + Math.round(imageData.base64.length*0.75/1024) + ' KB)'
  };
  lastPayload = payload;
  try{
    await navigator.clipboard.writeText(JSON.stringify(payload, null, 1));
    log('✓ البيانات اتنسخت — ابعتها للمساعد', 'ok');
  }catch(e){
    log('مش قادر أنسخ تلقائيًا. البيانات: ' + JSON.stringify(payload.game), 'err');
  }
});
