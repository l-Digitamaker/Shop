/* =========================================================================
   التزامن بين الأجهزة (Firebase) — ملف مستقل عن البرنامج الأساسي
   لو مفيش إعدادات Firebase، الملف ده بيسكت والبرنامج بيفضل شغال على الجهاز لوحده.
   ========================================================================= */
(function(){
  var CFG = window.FIREBASE_CONFIG || null;
  var fb = window.firebase || null;
  var S = {on:false, ready:true, user:null, member:null, shopId:'', code:'', status:'', ok:false, err:'',
           view:'login', name:'', members:[], online:(navigator.onLine !== false), lastSync:0, busy:false,
           draining:false, pending:0, local:false, loggedOut:false};
  /* آخر مزامنة بتتحفظ على الجهاز عشان تفضل باينة بعد ما يقفل ويفتح */
  var LS_KEY = 'shop-lastsync-v1';
  var pendingDocs = {};
  /* تغييرات اتبعتت من الجهاز ولسه مستنية تأكيد السيرفر — بتتحسب حتى وانت أوفلاين */
  var localPending = {};
  function saveLastSync(){ try{ window.localStorage.setItem(LS_KEY, String(S.lastSync || 0)); }catch(e){} }
  try{ S.lastSync = num(window.localStorage.getItem(LS_KEY)) || 0; }catch(e){}
  /* «فاضل كام تغيير» = عدد السجلات اللي عندنا ولسه ما وصلتش للسيرفر بنفس النسخة.
     قبل كده كان بيتحسب من metadata بتاعة فايربيز (hasPendingWrites) وده كان بيفضل
     عالق بعد أي جلسة أوفلاين — العداد وقف على 766 والتزامن كان خلص فعلًا.
     المقارنة بالنسخة اللي وصلت من السيرفر بتصلّح نفسها لوحدها. */
  /* «فاضل كام تغيير» = اللي لسه ما وصلش للسيرفر من الجهاز ده:
     السجلات اللي لسه متعلّمة «مش مرفوعة» (dirty) أو بترفع دلوقتي (localPending).
     الرقم بيزيد لحظة ما الكتابة تتحط، وبيقل لحظة ما الـcommit يتأكد من السيرفر — من غير
     ما يستنى لقطة، لأن اللقطات بتوصل متأخرة وبتخلي الرقم عالق (وقفة 766 و22 قبل كده).
     قبل كده كان بيتقارن بـ remote، وremote بيتعبّى من اللقطات بس — فلو آخر لقطة جت في
     وقت غلط الرقم بيفضل عالق على قيمة قديمة (وقفة 766 و22 اللي حصلت قبل كده). */
  var repRO = {products:1, suppliers:1, supplies:1, costs:1};
  S.pendingCount = function(){
    var seen = {}, n = 0;
    function add(k){
      if(!k || seen[k]) return;
      var c = String(k).split(':')[0];
      if(S.blocked && S.blocked[c]) return;
      if(iAmRep() && repRO[c]) return;
      seen[k] = 1; n++;
    }
    Object.keys(localPending || {}).forEach(add);
    Object.keys(dirty || {}).forEach(add);
    return n;
  };
  window.SYNC = S;
  /* «فاضل كام تغيير» بيتحسب من remote، وremote بيتحدّث في اللقطات. لو آخر لقطة جت قبل
     ما الدفعة تتأكد، الرقم بيفضل قديم على الشاشة. التكّة دي بتعيد حسابه كل ثانيتين
     طول ما في حاجة معلّقة، فالرقم بيتطابق مع الحقيقة مهما كان ترتيب اللقطات. */
  try{
    setInterval(function(){
      try{
        if(!S.on || !S.shopId) return;
        if(!S.pending && !S.draining) return;
        var n = S.pendingCount();
        if(n !== S.pending){ S.pending = n; rBulk(); }
      }catch(e){}
    }, 2000);
  }catch(e){}
  if(!CFG || !CFG.apiKey || !fb) return;

  S.on = true; S.ready = false;
  /* البرنامج بيفتح فورًا من الداتا اللي على الجهاز. المزامنة في الخلفية بس،
     ومبتوقفش الرسم ولا البيع ولا الطباعة ولا مرة. */
  try{ hydrateLocal(); }catch(e){}
  setTimeout(function(){ if(!S.ready){ S.ready = true; r(); } }, 4000);

  fb.initializeApp(CFG);
  var auth = fb.auth();
  var store = fb.firestore();
  if(CFG.emulator){
    try{ auth.useEmulator('http://' + CFG.emulator.host + ':' + (CFG.emulator.authPort || 9099)); }catch(e){}
    try{ store.useEmulator(CFG.emulator.host, CFG.emulator.firestorePort || 8080); }catch(e){}
  }
  /* التزامن بيفضل على IndexedDB، بس من غير مدير التابات المتعددة.
     المدير ده (synchronizeTabs) بيحفظ فهرس الطابور في localStorage، ولما localStorage يمتلي
     كل كتابة بترمي QuotaExceededError جوه addPendingMutation والطابور كله بيقف
     (INTERNAL ASSERTION FAILED b815). من غير synchronizeTabs مفيش أي اعتماد على
     localStorage في مسار المزامنة خالص. الطابور نفسه في نفس قاعدة IndexedDB، فمفيش حاجة بتضيع. */
  S.persistMode = 'single';
  try{
    store.enablePersistence().catch(function(e){ S.persistErr = (e && e.code) || String(e); });
  }catch(e){ S.persistErr = String(e); }

  var unsubs = [], remote = {}, firsts = 0, pushedAll = false;

  function r(){ if(typeof render === 'function') render(); }
  /* رسم محدود أثناء رفع دفعة كبيرة: بدل ما نرسم 700 مرة ورا بعض */
  var _lastR = 0;
  function rBulk(){ var t = Date.now(); if(t - _lastR < 500) return; _lastR = t; r(); }
  function val(id){ var e = document.getElementById(id); return e ? String(e.value || '') : ''; }
  function nowMs(){ return Date.now(); }
  function isoNow(){ return new Date().toISOString(); }
  function saveShopId(id){ try{ window.localStorage.setItem('shop-sync-v1', id); }catch(e){} }
  function savedShopId(){ try{ return window.localStorage.getItem('shop-sync-v1') || ''; }catch(e){ return ''; } }
  /* محل كل حساب محفوظ على الجهاز، عشان الرجوع يدخل على طول من غير كود */
  function memAll(){
    try{ return JSON.parse(window.localStorage.getItem('shop-membership-v2') || '{}') || {}; }catch(e){ return {}; }
  }
  function remember(uid, shopId, code, name, role){
    if(!uid || !shopId) return;
    try{
      var all = memAll();
      all[uid] = {shopId:shopId, code:code || '', name:name || '', role:role || 'rep', at:nowMs()};
      window.localStorage.setItem('shop-membership-v2', JSON.stringify(all));
    }catch(e){}
    saveShopId(shopId);
  }
  function remembered(uid){
    var all = memAll();
    return (uid && all[uid]) ? all[uid] : null;
  }
  /* آخر جلسة محفوظة على الجهاز: منها البرنامج بيفتح على طول من غير ما يستنى الشبكة */
  function localSession(){
    var all = memAll(), best = null, uid = '';
    for(var k in all){
      if(!Object.prototype.hasOwnProperty.call(all, k)) continue;
      var m = all[k];
      if(m && m.shopId && (!best || num(m.at) > num(best.at))){ best = m; uid = k; }
    }
    if(!best){
      var sid = savedShopId();
      if(sid) best = {shopId:sid, role:'rep', name:'', code:'', at:0};
    }
    if(!best) return null;
    return {uid:uid, shopId:best.shopId, role:best.role || 'rep', name:best.name || '', code:best.code || ''};
  }
  function hydrateLocal(){
    try{ if(window.localStorage.getItem('shop-loggedout-v1') === '1') return false; }catch(e){}
    var ls = localSession();
    if(!ls) return false;
    S.local = true;
    if(!S.shopId) S.shopId = ls.shopId;
    if(!S.code) S.code = ls.code || '';
    if(!S.member) S.member = {name:ls.name, role:ls.role, email:'', code:ls.code || ''};
    if(!S.user && ls.uid) S.user = {uid:ls.uid, email:'', local:true};
    return true;
  }
  function forget(uid){
    try{
      var all = memAll();
      if(uid) delete all[uid];
      window.localStorage.setItem('shop-membership-v2', JSON.stringify(all));
    }catch(e){}
    try{ window.localStorage.removeItem('shop-sync-v1'); }catch(e){}
  }

  function arErr(e){
    var c = (e && e.code) || '';
    if(c.indexOf('invalid-credential') >= 0 || c.indexOf('wrong-password') >= 0 || c.indexOf('user-not-found') >= 0) return 'الإيميل أو الباسورد مش مظبوط.';
    if(c.indexOf('invalid-email') >= 0) return 'الإيميل مش مكتوب صح.';
    if(c.indexOf('email-already-in-use') >= 0) return 'الإيميل ده معمول له حساب قبل كده، دوس دخول.';
    if(c.indexOf('weak-password') >= 0) return 'الباسورد لازم ٦ حروف على الأقل.';
    if(c.indexOf('network') >= 0 || c.indexOf('unavailable') >= 0) return 'مفيش نت دلوقتي.';
    if(c.indexOf('too-many-requests') >= 0) return 'محاولات كتير. استنى شوية وجرب تاني.';
    if(c.indexOf('permission-denied') >= 0) return 'مش مسموح بالعملية دي. اتأكد من كود المحل أو من صلاحياتك.';
    if(c.indexOf('missing') >= 0 || c.indexOf('invalid-argument') >= 0) return 'في بيانات ناقصة.';
    return (e && e.message) ? e.message : 'حصل خطأ.';
  }

  /* ---------------- الشاشات ---------------- */
  function loadingScreen(){
    return '<div class="panel"><p class="note" style="margin:0">بنجهّز التزامن...</p></div>';
  }
  /* شاشة «مش قادرين نتأكد من صلاحيتك»: بتظهر بدل ما البرنامج يفتح بشاشات مندوب
     لصاحب محل عضويتـه ما وصلتش. مفيش أي بيانات بتتعرض وراها. */
  function verifyScreen(){
    return '<div class="panel"><div class="head"><b>مش قادرين نتأكد من صلاحيتك</b></div>' +
      '<p class="note" style="margin:0 0 10px">الجهاز متصل، لكن بيانات عضويتك في المحل ما وصلتش. ' +
      'البرنامج ما بيفتحش بشاشات أقل من صلاحيتك عشان ما تشوفش أقل من حقك.</p>' +
      '<div class="actions"><button class="primary" data-act="sync-retry">حاول تاني</button></div>' +
      '<p class="note" style="margin:10px 0 0">لو فضلت تظهر، اقفل البرنامج وافتحه والنت شغال.</p></div>';
  }
  function loginScreen(){
    var signup = S.view === 'signup';
    var out = '<div class="panel"><div class="head"><b>' + (signup ? 'حساب جديد' : 'دخول') + '</b></div>';
    out += '<p class="note" style="margin:0 0 12px">' + (signup
      ? 'اعمل حسابك الأول، وبعدها هتدخل كود المحل أو تنشئ محل جديد.'
      : 'دخول بحسابك عشان تشوف مخزون ومبيعات المحل من الجهاز ده.') + '</p>';
    if(signup) out += '<label class="field"><span>اسمك</span><input type="text" id="sx-name" value="' + esc(S.name || '') + '" placeholder="اسمك أو اسم المندوب"></label>';
    out += '<label class="field"><span>الإيميل</span><input type="text" class="num" inputmode="email" id="sx-email" placeholder="name@example.com"></label>';
    out += '<label class="field"><span>الباسورد</span><input type="password" id="sx-pass" placeholder="٦ حروف على الأقل"></label>';
    if(S.err) out += '<p class="err">' + esc(S.err) + '</p>';
    out += '<div class="actions"><button class="primary" data-sync="' + (signup ? 'signup' : 'login') + '"' + (S.busy ? ' disabled' : '') + '>' +
      (signup ? 'إنشاء الحساب' : 'دخول') + '</button></div>';
    out += '<div class="actions">' + (signup
      ? '<button class="ghost" data-sync="tologin">عندي حساب، دخول</button>'
      : '<button class="ghost" data-sync="tosignup">معنديش حساب، أعمل واحد</button>' +
        '<button class="ghost" data-sync="reset">نسيت الباسورد</button>') + '</div>';
    return out + '</div>';
  }
  function joinScreen(){
    var mem = S.user ? remembered(S.user.uid) : null;
    var out = '<div class="panel"><div class="head"><b>المحل</b></div>';
    if(mem && mem.shopId){
      out += '<p class="note" style="margin:0 0 10px">محل محفوظ على الجهاز ده' + (mem.name ? ': ' + esc(mem.name) : '') + '.</p>' +
        '<div class="actions"><button class="primary" data-sync="enterremembered">ادخل المحل</button></div>' +
        '<div class="sh-sep" style="margin:16px 0"></div>';
    }
    if(S.err && S.err.indexOf('مش مربوط') >= 0) out += '<p class="err" style="margin:0 0 10px">' + esc(S.err) + '</p>';
    out += '<p class="note" style="margin:0 0 12px">لو انت صاحب المحل: أنشئ محل جديد، وهيطلع لك كود تبعته للمناديب. لو انت مندوب: اكتب الكود اللي صاحب المحل بعته لك — مرة واحدة بس، وبعد كده الدخول بالإيميل والباسورد.</p>';
    out += '<label class="field"><span>اسم المحل (لو بتنشئ محل جديد)</span><input type="text" id="sx-shop" value="' + esc(db.shop && db.shop.name ? db.shop.name : '') + '" placeholder="اسم المحل"></label>';
    out += '<div class="actions"><button class="primary" data-sync="createshop"' + (S.busy ? ' disabled' : '') + '>أنشئ محل جديد</button></div>';
    out += '<div class="sh-sep" style="margin:16px 0"></div>';
    out += '<label class="field"><span>كود المحل (للمندوب)</span><input type="text" class="num" id="sx-code" placeholder="ABC123" style="text-transform:uppercase;letter-spacing:2px"></label>';
    out += '<div class="actions"><button class="secondary" data-sync="joincode"' + (S.busy ? ' disabled' : '') + '>دخول بالكود</button></div>';
    if(S.err) out += '<p class="err">' + esc(S.err) + '</p>';
    out += '<div class="actions"><button class="ghost" data-sync="logout">خروج من الحساب</button></div>';
    return out + '</div>';
  }

  S.gate = function(){
    if(!S.on) return null;
    var nav = document.getElementById('nav');
    var local = !!(S.shopId || S.local);
    var out = null;
    if(S.loggedOut && !S.user) out = loginScreen();      /* خروج صريح */
    else if(local){
      /* جلسة محفوظة: لو داخل بحساب ولسه ما اتأكدناش من العضوية، نستنى بدل ما نعرض شاشات المالك */
      if(!S.bootAt) S.bootAt = Date.now();
      var waited = Date.now() - S.bootAt;
      var online = navigator.onLine;
      if(S.user && !S.memberLoaded && online){
        /* لسه بنستنى العضوية */
        if(waited < 6000) out = loadingScreen();
        /* لو عندنا دور محفوظ على الجهاز من آخر مرة: بنفتح بيه (مالك يفضل مالك) */
        else out = S.member ? null : verifyScreen();
      } else {
        out = null;
      }
    }
    else if(!S.ready) out = loadingScreen();              /* أول فتح على الجهاز ولسه بنشوف مين صاحبه */
    else if(!S.user) out = loginScreen();
    else out = joinScreen();
    if(nav) nav.style.display = out ? 'none' : '';
    return out;
  };

  /* «متزامن» ماتتكتبش غير لما التطابور يخلص فعلاً */
  S.flush = function(){
    if(!S.on) return Promise.resolve();
    S.draining = true; r();
    return store.waitForPendingWrites().then(function(){
      S.draining = false; S.ok = true; S.err = ''; S.lastSync = nowMs(); saveLastSync();
      S.pending = S.pendingCount(); r();
    }).catch(function(e){
      /* بنسيب الخطأ المعلَّم بالمجموعة والمستند لو موجود، عشان ما يضيعش */
      S.draining = false; if(!S.err) S.err = arErr(e); S.ok = false; r();
    });
  };
  /* ===== تشخيص: آخر كتابة اترفضت، محفوظة على الجهاز عشان تفضل بعد قفل البرنامج ===== */
  var FAIL_KEY = 'shop-sync-lastfail-v1';
  function rememberFail(col, id, code, msg, path){
    var f = {col:col, id:id, code:code, msg:msg, path:(path || ''), at:new Date().toISOString()};
    S._lastFail = f;
    try{ window.localStorage.setItem(FAIL_KEY, JSON.stringify(f)); }catch(e){}
  }
  function lastFail(){
    if(S._lastFail) return S._lastFail;
    try{ S._lastFail = JSON.parse(window.localStorage.getItem(FAIL_KEY) || 'null'); }catch(e){ S._lastFail = null; }
    return S._lastFail;
  }
  S.lastFail = function(){ return lastFail(); };
  S.clearFail = function(){ S._lastFail = null; try{ window.localStorage.removeItem(FAIL_KEY); }catch(e){} };
  function pendText(n){
    if(n === 1) return 'تغيير واحد';
    if(n === 2) return 'تغييرين';
    if(n <= 10) return qty(n) + ' تغييرات';
    return qty(n) + ' تغيير';
  }
  S.QUEUE_WARN = 600;
  var QSINCE = 'shop-queue-since-v1';
  function queueWarnHTML(pend){
    try{
      if(pend > S.QUEUE_WARN){
        var since = num(window.localStorage.getItem(QSINCE)) || 0;
        if(!since){ try{ window.localStorage.setItem(QSINCE, String(nowMs())); }catch(e){} since = nowMs(); }
        if(nowMs() - since > 24 * 60 * 60 * 1000){
          return '<div class="banner wait">الرفع للسحابة واقف من أكتر من يوم · ' + pendText(pend) + ' لسه ما اترفعوش' +
            '<div style="margin-top:8px"><button class="primary" data-act="sync-retry">حاول تاني</button></div></div>';
        }
      } else {
        try{ window.localStorage.removeItem(QSINCE); }catch(e){}
      }
    }catch(e){}
    return '';
  }
  S.banner = function(){
    if(!S.on || !S.shopId) return '';
    var pend = num(S.pending) || 0;
    var last = S.lastSync ? timeLabel(new Date(S.lastSync).toISOString()) : '';
    if(!S.online) return '<div class="banner bad">مفيش نت · شغال على بيانات الموبايل' +
      (pend ? ' · ' + pendText(pend) + ' لسه ما اتبعتوش' : ' · كل حاجة محفوظة على الجهاز') +
      (last ? ' · آخر مزامنة ' + last : '') + '</div>';
    var lf = lastFail();
    var lfTxt = lf ? ('<div style="font-size:11px;opacity:.85;margin-top:3px">آخر كتابة اترفضت: ' +
      esc(lf.path || (lf.col + '/' + lf.id)) + ' · ' + esc(timeLabel(lf.at)) + '</div>') : '';
    if(S.err) return '<div class="banner bad">مشكلة في التزامن: ' + esc(S.err) + lfTxt +
      (S.persistErr ? '<div style="font-size:11px;opacity:.85;margin-top:3px">التخزين المحلي للمزامنة: ' + esc(S.persistErr) + '</div>' : '') + '</div>';
    if(S.draining || pend) return queueWarnHTML(pend) + '<div class="banner wait">بنزامن…' +
      (pend ? ' فاضل ' + pendText(pend) : '') + (last ? ' · آخر مزامنة ' + last : '') + '</div>';
    return '<div class="banner ok">متزامن مع المحل' + (last ? ' · آخر مزامنة ' + last : '') + lfTxt + '</div>';
  };

  S.summaryHTML = function(){
    if(!S.on || !S.shopId) return '';
    var iAmOwner = !!(S.member && S.member.role === 'owner');
    var out = '<h2>التزامن والمناديب</h2><div class="panel">';
    if(iAmOwner){
      out += '<p class="btstate">كود المحل: <b style="letter-spacing:3px;font-size:15px">' + esc(S.code || '—') + '</b></p>';
      out += '<p class="note">ابعت الكود ده لكل مندوب. بيعمل «حساب جديد» وبعدها «دخول بالكود». كل مندوب بحساب لوحده عشان تعرف مين باع ايه.</p>';
    } else {
      out += '<p class="btstate">انت داخل كمندوب: <b>' + esc((S.member && S.member.name) || '') + '</b></p>';
      out += '<p class="note">كل اللي بتسجله من الجهاز ده بيظهر لصاحب المحل على طول. الأسعار والأصناف والمخزن بتتظبط من عند صاحب المحل.</p>';
    }
    if(S.members && S.members.length){
      out += '<div style="margin-top:10px">';
      S.members.forEach(function(m){
        out += '<div class="line"><span class="m"><span class="t">' + esc(m.name || m.email) + '</span>' +
          '<span class="d">' + esc(m.email || '') + ' · ' + (m.role === 'owner' ? 'صاحب المحل' : 'مندوب') + '</span></span>' +
          (iAmOwner && m.role !== 'owner' ? '<button class="mini danger" data-sync="removemember" data-uid="' + esc(m.uid) + '">إزالة</button>' : '') +
          '</div>';
      });
      out += '</div>';
    }
    out += '<div class="actions"><button class="ghost" data-sync="changeshop">تغيير المحل</button>' +
      '<button class="ghost" data-sync="logout">خروج من الحساب</button></div>';
    return out + '</div>';
  };

  /* ---------------- البيانات ---------------- */
  function collArr(col){
    return col === 'products' ? db.products : col === 'customers' ? db.customers :
           col === 'sales' ? db.sales : col === 'payments' ? db.payments :
           col === 'allocs' ? (db.allocs || []) : col === 'expenses' ? (db.expenses || []) :
           col === 'suppliers' ? (db.suppliers || []) : col === 'supplies' ? (db.supplies || []) :
           col === 'costs' ? (db.costs || []) : db.moves;
  }
  function findRec(col, id){
    var a = collArr(col);
    for(var i = 0; i < a.length; i++) if(String(a[i].id) === String(id)) return a[i];
    return null;
  }
  function putRec(col, rec){
    var a = collArr(col);
    for(var i = 0; i < a.length; i++) if(String(a[i].id) === String(rec.id)){ a[i] = rec; return; }
    a.push(rec);
  }
  function dropRec(col, id){
    var a = collArr(col);
    for(var i = 0; i < a.length; i++) if(String(a[i].id) === String(id)){ a.splice(i, 1); return true; }
    return false;
  }
  /* سعر الشراء مش بينزل على جهاز المندوب: بيتشال من الأصناف بعد أي مزامنة */
  function iAmRep(){ return !!(S.member && S.member.role && S.member.role !== 'owner'); }
  function stripProductCosts(){
    if(!iAmRep()) return false;
    var ch = false;
    (db.products || []).forEach(function(pp){
      if(pp && Object.prototype.hasOwnProperty.call(pp, 'cost')){ delete pp.cost; ch = true; }
    });
    /* المندوب مايشوفش موردين ولا فواتير توريد ولا أسعار شراء */
    if((db.suppliers || []).length){ db.suppliers = []; ch = true; }
    if((db.supplies || []).length){ db.supplies = []; ch = true; }
    /* سجلات التكلفة المنفصلة مالهاش لازمة على جهاز المندوب */
    if((db.costs || []).length){ db.costs = []; ch = true; }
    /* توافق: فواتير قديمة فيها التكلفة جوه السطر — بتتشال من نسخة المندوب */
    (db.sales || []).forEach(function(sl){
      (sl.lines || []).forEach(function(l){
        if(l && (l.unitCostAtSale !== undefined && l.unitCostAtSale !== null)){ delete l.unitCostAtSale; ch = true; }
      });
    });
    return ch;
  }
  function mergeDoc(col, id, data){
    var rec = {};
    for(var k in data) if(Object.prototype.hasOwnProperty.call(data, k)) rec[k] = data[k];
    rec.id = String(id);
    if(iAmRep() && (col === 'suppliers' || col === 'supplies')) return false;
    if(col === 'products'){
      if(iAmRep()) delete rec.cost;
      /* مستند صنف جاي من جهاز مندوب (أو من غير سعر شراء) ما يمسحش السعر الموجود هنا */
      else if(!Object.prototype.hasOwnProperty.call(rec, 'cost')){
        var locP = findRec('products', id);
        if(locP && num(locP.cost) > 0) rec.cost = num(locP.cost);
      }
      rec.base = num(rec.base);
      rec.baseAt = String(rec.baseAt || '');
      rec.price = num(rec.price);
      rec.updatedAt = num(rec.updatedAt);
    }
    /* العميل: التسويات وسجل حد الأجل بيتدمجوا بالـid مش بالاستبدال،
       عشان جهاز بنسخة قديمة ما يمسحش تسوية عملها جهاز تاني. */
    if(col === 'customers'){
      var prevC = findRec('customers', id);
      if(prevC){
        var uAdj = (typeof unionById === 'function') ? unionById(prevC.adjusts, rec.adjusts, 300) : rec.adjusts;
        var uLim = (typeof unionById === 'function') ? unionById(prevC.limitLog, rec.limitLog, 30) : rec.limitLog;
        var grew = (uAdj.length > (Array.isArray(rec.adjusts) ? rec.adjusts.length : 0)) ||
                   (uLim.length > (Array.isArray(rec.limitLog) ? rec.limitLog.length : 0));
        rec.adjusts = uAdj; rec.limitLog = uLim;
        if(grew){ rec.updatedAt = Math.max(num(rec.updatedAt) || 0, num(prevC.updatedAt) || 0) + 1; }
      }
    }
    var loc = findRec(col, id);
    /* الفاتورة بترجع من السحابة من غير حقول اللقطة (مش بتتبعت أصلًا)، فبنرجّعها من النسخة
       المحلية عشان إعادة الطباعة تفضل شغالة على الجهاز اللي أصدر الفاتورة. */
    if(col === 'sales' && loc){
      ['balBefore','balInv','paidAtIssue'].forEach(function(k){
        if(loc[k] !== undefined && loc[k] !== null) rec[k] = loc[k];
      });
    }
    if(!loc){ putRec(col, rec); return true; }
    /* P1-2: عندنا تعديل محلي ما اتأكدش رفعه — بنحافظ عليه بدل ما نسحقه بنسخة السحابة.
       بنرفع updatedAt بتاعه عشان pushAll يرفعه حتى لو ساعة السحابة متقدمة. */
    if(dirty[col + ':' + String(id)]){
      /* تعديل محلي لسه ما اترفعش: بنحافظ عليه، وبنضم له تسويات السحابة كمان
         عشان ما يضيعش شغل جهاز تاني لما نرفع نسختنا. */
      if(col === 'customers' && typeof unionById === 'function'){
        loc.adjusts = unionById(loc.adjusts, rec.adjusts, 300);
        loc.limitLog = unionById(loc.limitLog, rec.limitLog, 30);
      }
      loc.updatedAt = Math.max(num(loc.updatedAt) || 0, num(rec.updatedAt) || 0) + 1;
      return false;
    }
    if(num(rec.updatedAt) > num(loc.updatedAt)){ putRec(col, rec); return true; }
    return false;
  }

  /* مجموعات السيرفر بيرفضها بالصلاحيات (suppliers/supplies حاليًا).
     بنعلّمها في الذاكرة بس — مش محفوظة على الجهاز — عشان أول ما الصلاحية تتظبط
     وتفتح البرنامج تاني، بيرجع يجرب يرفع لوحده من غير أي خطوة من المستخدم. */
  /* P1-2: تعديلات محلية لسه ما اتأكدش رفعها. محفوظة على الجهاز، عشان لو جهاز
     ساعته متأخرة ما يخسرش تعديله لما نسخة السحابة توصل. مفيش أي حقل جديد على السجلات
     (قواعد فايربيز بترفض أي حقل جديد على الفواتير)، فالحالة دي محلية بس. */
  var DIRTY_KEY = 'shop-sync-dirty-v1';
  var dirty = {};
  try{ dirty = JSON.parse(window.localStorage.getItem(DIRTY_KEY) || '{}') || {}; }catch(e){ dirty = {}; }
  function saveDirty(){ try{ window.localStorage.setItem(DIRTY_KEY, JSON.stringify(dirty)); }catch(e){} }

  S.blocked = {};
  try{ window.localStorage.removeItem('shop-sync-blocked-v1'); }catch(e){}
  function markBlocked(col){ S.blocked[col] = 1; }
  /* زر «حاول تاني»: بيمسح العلامة ويبدأ المزامنة من الأول بنفس اللحظة */
  S.retryBlocked = function(){
    if(!S.on || !S.shopId) return false;
    if(!Object.keys(S.blocked).length) return false;
    S.blocked = {}; S.err = ''; S.ok = false;
    try{ startSync(); }catch(e){}
    return true;
  };
  /* كتابة آمنة: أي رمي متزامن من SDK (زي INTERNAL ASSERTION وقت امتلاء المساحة)
     بيتحول لخطأ عادي على الشاشة بدل ما يطلع Uncaught ويقفل الشغل */
  function safeWrite(fn, label){
    try{
      var p = fn();
      return (p && typeof p.then === 'function') ? p : Promise.resolve();
    }catch(e){
      S.err = arErr(e) + (label ? (' — ' + label) : '');
      S.ok = false;
      try{ r(); }catch(_){}
      return Promise.reject(e);
    }
  }
  function safeListen(ref, onNext, onErr){
    try{ return ref.onSnapshot(onNext, onErr || function(){}); }
    catch(e){
      S.err = arErr(e); S.ok = false;
      try{ r(); }catch(_){}
      return function(){};
    }
  }

  /* تجهيز المستند اللي بيتبعت للسحابة (نسخة من السجل + قواعد الحقول) */
  function prepDoc(col, rec){
    var copy = JSON.parse(JSON.stringify(rec));
    copy.updatedAt = num(copy.updatedAt) || nowMs();
    /* الحقول اللي بتتسجل على الجهاز بس: قواعد فايربيز بترفض أي حقل جديد على الفواتير،
       فبنشيلها من اللي بيتبعت للسحابة. القيمة بتفضل على الجهاز وبنحافظ عليها وقت الدمج. */
    if(col === 'sales'){
      delete copy.balBefore; delete copy.balInv; delete copy.paidAtIssue;
    }
    var loc = findRec(col, rec.id);
    /* actor/rep ملك المستند اللي اتعمل أول مرة: لو موجودين عندنا من قبل بنسيبهم،
       ومش بنكتبهم من جديد إلا لو المستند جديد فعلًا — عشان قواعد فايربيز
       (request.resource.data.actor == resource.data.actor) متترفضش */
    if(!copy.actor) copy.actor = (loc && loc.actor) || (S.user ? S.user.uid : '');
    if(!copy.rep && (col === 'sales' || col === 'payments' || col === 'moves' || col === 'customers')){
      copy.rep = (loc && loc.rep) || (S.member && S.member.name) || '';
    }
    if(loc) loc.updatedAt = copy.updatedAt;
    return copy;
  }
  function docsOk(lkeys){
    lkeys.forEach(function(lkey){ delete localPending[lkey]; delete dirty[lkey]; });
    saveDirty();
    S.lastSync = nowMs(); S.ok = true; S.err = ''; saveLastSync();
    S.pending = S.pendingCount();
    if(S.online === false){ S.online = true; }
    rBulk();
  }
  function docsFail(lkeys, e, col, id){
    lkeys.forEach(function(lkey){ delete localPending[lkey]; });
    var c = (e && e.code) || '';
    /* لو الرفض من الصلاحيات، بنقول أي مجموعة وأي مستند بالظبط عشان المشكلة تتحدد من الشاشة نفسها */
    var m = arErr(e);
    if(c.indexOf('permission-denied') >= 0 && id){
      var fp = 'shops/' + S.shopId + '/' + col + '/' + String(id);
      m += ' — ' + fp;
      rememberFail(col, String(id), c, m, fp);
    }
    S.err = m;
    if(c.indexOf('permission-denied') >= 0 && (col === 'suppliers' || col === 'supplies')) markBlocked(col);
    S.ok = false; S.pending = S.pendingCount(); r();
  }

  S.push = function(col, rec){
    if(!S.on || !S.shopId || !rec || !rec.id) return;
    if(S.blocked[col]) return;
    /* المندوب مش بيكتب أصناف خالص — عشان ما يمسحش سعر الشراء من السيرفر */
    if(iAmRep() && (col === 'products' || col === 'suppliers' || col === 'supplies')) return;
    var copy = prepDoc(col, rec);
    var lkey = col + ':' + String(rec.id);
    localPending[lkey] = nowMs(); S.pending = S.pendingCount(); rBulk();
    dirty[lkey] = nowMs(); saveDirty();
    var p = safeWrite(function(){
      return store.collection('shops').doc(S.shopId).collection(col).doc(String(rec.id)).set(copy);
    }, col + '/' + rec.id);
    p.then(function(){ docsOk([lkey]); })
     .catch(function(e){ docsFail([lkey], e, col, rec.id); });
  };

  /* رفع دفعة كبيرة: مستند مستند كان بيعمل آلاف الحركات في الطابور دفعة واحدة.
     بنجمعهم في دفعات (٤٠٠ مستند لكل commit، وسقف فايربيز ٥٠٠). */
  function pushBulk(col, recs){
    var CHUNK = 400;
    for(var i = 0; i < recs.length; i += CHUNK){
      (function(chunk){
        var lkeys = [], copies = [];
        chunk.forEach(function(rec){
          copies.push({id: String(rec.id), data: prepDoc(col, rec)});
          lkeys.push(col + ':' + String(rec.id));
        });
        lkeys.forEach(function(lkey){ localPending[lkey] = nowMs(); dirty[lkey] = nowMs(); });
        saveDirty(); S.pending = S.pendingCount(); rBulk();
        var p = safeWrite(function(){
          var b = store.batch();
          copies.forEach(function(c){
            b.set(store.collection('shops').doc(S.shopId).collection(col).doc(c.id), c.data);
          });
          return b.commit();
        }, col + ' (' + copies.length + ')');
        p.then(function(){ docsOk(lkeys); })
         .catch(function(e){
           var c = (e && e.code) || '';
           docsFail(lkeys, e, col, '');
           /* دفعة atomic: مستند واحد مرفوض بيسقط الـ٤٠٠ معاه. بنعيدهم مستند مستند
              عشان المرفوض يتحدد لوحده والباقي يعدي. */
           if(c.indexOf('permission-denied') >= 0 && chunk.length > 1){
             chunk.forEach(function(rec){ S.push(col, rec); });
           }
         });
      })(recs.slice(i, i + CHUNK));
    }
  }
  function pushAll(){
    if(pushedAll) return;
    pushedAll = true;
    ['products','customers','sales','payments','moves','allocs','expenses','suppliers','supplies','costs'].forEach(function(col){
      if(S.blocked[col]) return;
      if(iAmRep() && (col === 'products' || col === 'suppliers' || col === 'supplies')) return;
      var todo = [];
      collArr(col).forEach(function(rec){
        if(!rec || !rec.id) return;
        var rem = remote[col] ? remote[col][String(rec.id)] : undefined;
        if(rem === undefined || num(rec.updatedAt) > num(rem) || dirty[col + ':' + String(rec.id)]) todo.push(rec);
      });
      if(todo.length > 40) pushBulk(col, todo);
      else todo.forEach(function(rec){ S.push(col, rec); });
    });
  }

  function watch(col, attempt){
    attempt = attempt || 0;
    if(S.blocked[col]) return;
    var ref = store.collection('shops').doc(S.shopId).collection(col);
    var un = safeListen(ref, function(snap){
      var changed = false;
      /* Firestore بيقول لنا أي مستند لسه بيتبعت للسيرفر — منه بنحسب «فاضل كام تغيير» */
      try{
        /* بنعيد حساب المعلّق من الصفر لكل مجموعة: قبل كده كان بيتزود وينقص بالمستندات
           اللي في اللقطة بس، فمستندات اتزامنت كان عدادها بيفضل عالق للأبد
           (ظهر بعد جلسة أوفلاين: العداد وقف على 230 والتزامن كان خلص فعلًا). */
        Object.keys(pendingDocs).forEach(function(k){ if(k.indexOf(col + ':') === 0) delete pendingDocs[k]; });
        snap.docs.forEach(function(d){
          var k = col + ':' + d.id;
          if(d.metadata && d.metadata.hasPendingWrites){ pendingDocs[k] = 1; }
          else { delete pendingDocs[k]; delete localPending[k]; }
        });
      }catch(e){}
      snap.docChanges().forEach(function(ch){
        remote[col] = remote[col] || {};
        if(ch.type === 'removed'){
          if(dropRec(col, ch.doc.id)) changed = true;
          delete remote[col][ch.doc.id];
          delete pendingDocs[col + ':' + ch.doc.id];
          return;
        }
        var data = ch.doc.data() || {};
        remote[col][ch.doc.id] = num(data.updatedAt);
        if(mergeDoc(col, ch.doc.id, data)) changed = true;
      });
      /* العدّاد بيتحسب بعد الدمج: قبل كده كان بيتحسب قبل ما remote يتحدّث،
         فكان بيفضل عالق على رقم قديم بعد ما كل حاجة تكون اتزامنت فعلًا. */
      S.pending = S.pendingCount();
      S.lastSync = nowMs(); S.ok = true; S.err = ''; saveLastSync();
      if(changed || stripProductCosts()){ saveDB(); r(); }
      firsts++;
      if(firsts >= 5) setTimeout(pushAll, 400);
    }, function(e){
      var wc = (e && e.code) || '';
      /* مجموعات جديدة السيرفر بيرفضها بالصلاحيات: بنسيبها محلية ونكمل باقي المزامنة */
      if(wc.indexOf('permission-denied') >= 0 && (col === 'suppliers' || col === 'supplies')){
        markBlocked(col);
        return;
      }
      S.err = arErr(e); S.ok = false; r();
      if(attempt < 3){
        setTimeout(function(){
          try{ un(); }catch(x){}
          watch(col, attempt + 1);
        }, 2500);
      }
    });
    unsubs.push(un);
  }

  function watchMembers(){
    var un = safeListen(store.collection('shops').doc(S.shopId).collection('members'), function(snap){
      S.members = snap.docs.map(function(d){
        var x = d.data() || {};
        return {uid:d.id, name:x.name || '', email:x.email || '', role:x.role || 'rep'};
      });
      r();
    }, function(e){});
    unsubs.push(un);
  }

  function unsubAll(){
    unsubs.forEach(function(u){ try{ u(); }catch(e){} });
    unsubs = []; firsts = 0; pushedAll = false; remote = {};
  }

  function startSync(){
    unsubAll();
    var shopRef = store.collection('shops').doc(S.shopId);
    unsubs.push(shopRef.onSnapshot(function(d){
      if(!d.exists) return;
      var x = d.data() || {};
      if(x.code) S.code = x.code;
      if(x.name && (!db.shop || !db.shop.name)){ db.shop.name = x.name; saveDB(); }
      r();
    }, function(e){}));
    setTimeout(function(){
      if(!S.shopId) return;
      var watchCols = ['products','customers','sales','payments','moves','allocs','expenses','suppliers','supplies'];
      if(!iAmRep()) watchCols.push('costs');
      watchCols.forEach(function(c){ watch(c, 0); });
      watchMembers();
    }, 400);
    if(S.member && S.member.role === 'owner' && S.user && S.user.uid && db.shop && db.shop.name){
      safeWrite(function(){ return shopRef.set({name:db.shop.name, phone:db.shop.phone || '', ownerUid:S.user.uid, code:S.code, updatedAt:nowMs()}, {merge:true}); }, 'shop').catch(function(){});
    }
  }

  /* حذف سجل من السحابة كمان، مش على الجهاز بس */
  S.del = function(col, id){
    if(!S.on || !S.shopId || !id) return;
    if(remote[col]) delete remote[col][String(id)];
    safeWrite(function(){ return store.collection('shops').doc(S.shopId).collection(col).doc(String(id)).delete(); }, col + '/' + id)
      .then(function(){ S.lastSync = nowMs(); S.ok = true; S.err = ''; })
      .catch(function(e){ S.err = arErr(e); S.ok = false; r(); });
  };

  /* أول ما النت يرجع: نعيد المستمعين ونرفع أي حاجة اتكتبت وهو أوفلاين */
  S.resync = function(){
    if(!S.on || !S.shopId) return;
    try{ startSync(); }catch(e){}
  };

  S.removeMember = function(uid){
    if(!S.shopId || !S.user || !uid) return;
    var shopRef = store.collection('shops').doc(S.shopId);
    /* الإزالة مش حظر: بنمسح العضوية بس. لو صاحب المحل رجّعله الكود تاني، بيدخل عادي.
       بنمسح كمان أي قائمة حظر قديمة عشان الحسابات اللي اتشالت قبل كده تقدر ترجع. */
    safeWrite(function(){ return shopRef.collection('members').doc(uid).delete(); }, 'members/' + uid)
      .then(function(){ return safeWrite(function(){ return shopRef.set({blocked:[]}, {merge:true}); }, 'members').catch(function(){}); })
      .then(function(){ S.err = ''; r(); })
      .catch(function(e){ S.err = arErr(e); r(); });
  };

  /* قراءة حد الأجل من السيرفر وقت البيع، عشان لو صاحب المحل عدّله لسه */
  S.freshCustomer = function(id){
    if(!S.on || !S.shopId || !id) return Promise.resolve(null);
    return store.collection('shops').doc(S.shopId).collection('customers').doc(id)
      .get({ source:'server' })
      .then(function(d){ return d.exists ? (d.data() || null) : null; })
      .catch(function(){ return null; });
  };

  S.changeShop = function(){
    if(!S.user) return;
    /* المحل بيفضل محفوظ للحساب ده، عشان يقدر يرجع له من غير كود */
    unsubAll();
    S.shopId = ''; S.member = null; S.code = ''; S.view = 'join'; S.err = ''; r();
  };

  S.saveShop = function(shop){
    if(!S.on || !S.shopId || !shop) return;
    safeWrite(function(){ return store.collection('shops').doc(S.shopId).set({name:shop.name || '', phone:shop.phone || '', updatedAt:nowMs()}, {merge:true}); }, 'shop').catch(function(){});
  };

  /* ---------------- الدخول والانضمام ---------------- */
  function waitServer(ref, tries){
    tries = tries || 0;
    return ref.get({ source:'server' }).then(function(d){
      if(d.exists) return true;
      if(tries >= 8) return false;
      return new Promise(function(r){ setTimeout(r, 400); }).then(function(){ return waitServer(ref, tries + 1); });
    }).catch(function(){
      if(tries >= 8) return false;
      return new Promise(function(r){ setTimeout(r, 400); }).then(function(){ return waitServer(ref, tries + 1); });
    });
  }
  function randCode(){
    var abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789', s = '';
    for(var i = 0; i < 6; i++) s += abc.charAt(Math.floor(Math.random() * abc.length));
    return s;
  }
  function myName(){
    return (S.name || '').trim() || (S.user && S.user.email ? S.user.email.split('@')[0] : 'مستخدم');
  }
  function createShop(name){
    if(!S.user) return;
    S.busy = true; S.err = ''; r();
    var code = randCode();
    var shopRef = store.collection('shops').doc();
    var shopId = shopRef.id;
    shopRef.set({name:name || 'محل', ownerUid:S.user.uid, code:code, createdAt:isoNow(), updatedAt:nowMs()})
      .then(function(){ return store.collection('codes').doc(code).set({shopId:shopId, at:nowMs()}); })
      .then(function(){
        return shopRef.collection('members').doc(S.user.uid).set({uid:S.user.uid, email:S.user.email || '', name:myName(),
          role:'owner', shopId:shopId, code:code, at:nowMs(), updatedAt:nowMs()});
      })
      .then(function(){ return waitServer(shopRef.collection('members').doc(S.user.uid)); })
      .then(function(){
        S.member = {name:myName(), role:'owner', email:S.user.email || ''}; S.memberLoaded = true;
        S.shopId = shopId; S.code = code; S.busy = false;
        saveShopId(shopId);
        remember(S.user.uid, shopId, code, S.member.name, 'owner');
        setBinding(shopId, code);
        if(name && (!db.shop || !db.shop.name)){ db.shop.name = name; saveDB(); }
        startSync(); r();
      })
      .catch(function(e){ S.busy = false; S.err = arErr(e); r(); });
  }
  function joinByCode(code){
    if(!S.user) return;
    code = String(code || '').trim().toUpperCase();
    if(code.length < 4){ S.err = 'اكتب كود المحل.'; r(); return; }
    S.busy = true; S.err = ''; r();
    store.collection('codes').doc(code).get().then(function(d){
      if(!d.exists) throw new Error('bad-code');
      var shopId = (d.data() || {}).shopId;
      if(!shopId) throw new Error('bad-code');
      return store.collection('shops').doc(shopId).collection('members').doc(S.user.uid)
        .set({uid:S.user.uid, email:S.user.email || '', name:myName(), role:'rep', shopId:shopId, code:code, at:nowMs(), updatedAt:nowMs()})
        .then(function(){ return waitServer(store.collection('shops').doc(shopId).collection('members').doc(S.user.uid)); })
        .then(function(){
          S.member = {name:myName(), role:'rep', email:S.user.email || ''}; S.memberLoaded = true;
          S.shopId = shopId; S.code = code; S.busy = false;
          saveShopId(shopId);
          remember(S.user.uid, shopId, code, S.member.name, 'rep');
          setBinding(shopId, code);
          startSync(); r();
        });
    }).catch(function(e){
      S.busy = false;
      S.err = (e && e.message === 'bad-code') ? 'الكود ده مش موجود. اتأكد منه مع صاحب المحل.' : arErr(e);
      r();
    });
  }

  /* ربط الحساب بالمحل بيتحفظ في بروفايل الحساب نفسه (سيرفر)، مش على الجهاز بس،
     عشان لو خرج ورجع من أي موبايل يدخل بالإيميل والباسورد من غير كود المحل. */
  function bindingOf(user){
    try{
      var u = String((user && user.photoURL) || '');
      if(u.indexOf('shop:v1:') !== 0) return null;
      var rest = u.slice(8).split(':');
      if(rest.length < 2 || !rest[0]) return null;
      return {shopId:rest[0], code:rest[1] || ''};
    }catch(e){ return null; }
  }
  function setBinding(shopId, code){
    if(!S.user || !S.user.updateProfile || !shopId) return Promise.resolve();
    return S.user.updateProfile({photoURL:'shop:v1:' + shopId + ':' + (code || '')}).catch(function(){});
  }
  function clearBinding(){
    if(!S.user || !S.user.updateProfile) return Promise.resolve();
    return S.user.updateProfile({photoURL:null}).catch(function(){});
  }
  function backToJoin(msg){
    S.member = null; S.shopId = ''; S.view = 'join'; S.err = msg || ''; r();
  }

  function enterShop(shopId, data, fallback){
    var m = data || {};
    S.memberLoaded = true;
    S.member = {name:m.name || (fallback && fallback.name) || '', role:m.role || (fallback && fallback.role) || 'rep',
                email:m.email || (S.user && S.user.email) || '', code:m.code || (fallback && fallback.code) || ''};
    S.shopId = shopId;
    S.code = S.member.code || '';
    if(stripProductCosts()){ try{ saveDB(); }catch(e){} }
    remember(S.user.uid, shopId, S.code, S.member.name, S.member.role);
    startSync(); r();
  }
  function loadMembership(){
    var uid = S.user.uid;
    var mem = remembered(uid);
    if(!mem){
      var old = savedShopId();
      if(old) mem = {shopId:old, code:'', name:'', role:'rep'};
    }
    if(mem && mem.shopId){
      /* بندخل بالمحل المحفوظ على طول، وبعدها بنتأكد من السيرفر في الخلفية.
         كده فتح البرنامج أوفلاين مش بيستنى أي طلب شبكة. */
      enterShop(mem.shopId, null, mem);
      store.collection('shops').doc(mem.shopId).collection('members').doc(uid).get()
        .then(function(d){
          if(d.exists){
            var dd = d.data() || {};
            if((dd.role || '') !== (S.member && S.member.role) || (dd.name || '') !== (S.member && S.member.name)) enterShop(mem.shopId, dd, mem);
            return;
          }
          /* العضو اتشال من المحل: ننسى المحفوظ والربط ونرجعه للكود */
          forget(uid); clearBinding();
          backToJoin('حسابك مش مربوط بمحل دلوقتي. لو انت مندوب اطلب كود المحل من صاحب المحل.');
        })
        .catch(function(e){
          var c = (e && e.code) || '';
          if(c.indexOf('permission-denied') >= 0){
            forget(uid); clearBinding();
            backToJoin('حسابك مش مربوط بمحل دلوقتي. لو انت مندوب اطلب كود المحل من صاحب المحل.');
            return;
          }
          /* مفيش نت أو لسه بنتأكد: ندخل بالمحل المحفوظ، والتزامن هيرجع لوحده */
          enterShop(mem.shopId, null, mem);
        });
      return;
    }
    /* مفيش محل محفوظ على الجهاز: نشوف الربط المحفوظ في حساب المستخدم نفسه */
    var bind = bindingOf(S.user);
    if(bind && bind.shopId){
      store.collection('shops').doc(bind.shopId).collection('members').doc(uid).get()
        .then(function(d){
          if(d.exists){ enterShop(bind.shopId, d.data() || {}, bind); return; }
          /* العضو اتشال من المحل: نمسح الربط ونرجعه للكود */
          clearBinding(); forget(uid);
          backToJoin('حسابك مش مربوط بمحل دلوقتي. لو انت مندوب اطلب كود المحل من صاحب المحل.');
        })
        .catch(function(e){
          var c = (e && e.code) || '';
          if(c.indexOf('permission-denied') >= 0){
            clearBinding(); forget(uid);
            backToJoin('حسابك مش مربوط بمحل دلوقتي. لو انت مندوب اطلب كود المحل من صاحب المحل.');
            return;
          }
          /* النت قطع: ندخل بالمحل المربوط، والتزامن هيرجع لوحده */
          enterShop(bind.shopId, null, bind);
        });
      return;
    }
    backToJoin('');
  }

  auth.onAuthStateChanged(function(u){
    S.user = u || null;
    S.ready = true;
    S.busy = false;
    if(!u){
      S.loggedOut = false;
      /* أوفلاين: مفيش تأكيد من السيرفر بس فيه جلسة محفوظة على الجهاز — نفضل شغالين عليها */
      if(S.local){ r(); return; }
      S.member = null; S.shopId = ''; S.members = []; unsubAll();
      S.view = 'login'; S.err = ''; r(); return;
    }
    S.loggedOut = false;
    try{ window.localStorage.removeItem('shop-loggedout-v1'); }catch(e){}
    S.err = '';
    loadMembership();
  });

  /* ---------------- الأحداث ---------------- */
  document.addEventListener('click', function(ev){
    var t = ev.target.closest ? ev.target.closest('[data-sync]') : null;
    if(!t) return;
    var a = t.getAttribute('data-sync');
    if(a === 'tologin'){ S.view = 'login'; S.err = ''; r(); }
    else if(a === 'tosignup'){ S.view = 'signup'; S.err = ''; r(); }
    else if(a === 'login'){
      var em = val('sx-email').trim(), pw = val('sx-pass');
      if(!em || !pw){ S.err = 'اكتب الإيميل والباسورد.'; r(); return; }
      S.busy = true; S.err = ''; r();
      auth.signInWithEmailAndPassword(em, pw).then(function(){ S.busy = false; }).catch(function(e){ S.busy = false; S.err = arErr(e); r(); });
    }
    else if(a === 'signup'){
      var em2 = val('sx-email').trim(), pw2 = val('sx-pass');
      S.name = val('sx-name').trim();
      if(!S.name){ S.err = 'اكتب اسمك.'; r(); return; }
      if(!em2 || !pw2){ S.err = 'اكتب الإيميل والباسورد.'; r(); return; }
      S.busy = true; S.err = ''; r();
      auth.createUserWithEmailAndPassword(em2, pw2).then(function(cred){
        if(cred.user && cred.user.updateProfile) cred.user.updateProfile({displayName:S.name}).catch(function(){});
        S.busy = false; S.view = 'join'; r();
      }).catch(function(e){ S.busy = false; S.err = arErr(e); r(); });
    }
    else if(a === 'reset'){
      var em3 = val('sx-email').trim();
      if(!em3){ S.err = 'اكتب الإيميل الأول، وبعدها اضغط نسيت الباسورد.'; r(); return; }
      auth.sendPasswordResetEmail(em3).then(function(){ S.err = ''; S.status = 'بعتنا لك إيميل فيه لينك تغيير الباسورد.'; r(); })
        .catch(function(e){ S.err = arErr(e); r(); });
    }
    else if(a === 'enterremembered'){
      var mem = S.user ? remembered(S.user.uid) : null;
      if(mem && mem.shopId){ S.err = ''; enterShop(mem.shopId, null, mem); }
    }
    else if(a === 'changeshop'){ S.changeShop(); }
    else if(a === 'createshop'){ createShop(val('sx-shop').trim()); }
    else if(a === 'joincode'){ joinByCode(val('sx-code')); }
    else if(a === 'removemember'){
      var uid = t.getAttribute('data-uid');
      if(!t.getAttribute('data-confirm')){
        t.setAttribute('data-confirm', '1');
        t.textContent = 'متأكد؟';
        return;
      }
      S.removeMember(uid);
    }
    else if(a === 'logout'){
      unsubAll();
      S.loggedOut = true; S.local = false; S.member = null; S.shopId = ''; S.members = [];
      try{ window.localStorage.setItem('shop-loggedout-v1', '1'); }catch(e){}
      /* الخروج مش بيمسح محل الحساب: الرجوع دخول بإيميل وباسورد يدخل على طول */
      try{ window.localStorage.removeItem('shop-sync-v1'); }catch(e){}
      auth.signOut(); r();
    }
  });

  window.addEventListener('online', function(){
    S.online = true; r();
    /* المزامنة لوحدها أول ما النت يرجع، وبعد ما المستمعين يرجعوا بنستنى التطابور يخلص */
    setTimeout(function(){
      if(!S.on || !S.shopId) return;
      S.resync();
      setTimeout(function(){ S.flush(); }, 900);
    }, 400);
  });
  window.addEventListener('offline', function(){ S.online = false; r(); });
})();
