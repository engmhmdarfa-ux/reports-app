const V='reports-app-shell-v8';
const SHELL=['./','index.html','manifest.webmanifest','icon-192.png','logo-bw.png',
  'audio/wird.mp3','audio/adh-morning.mp3','audio/adh-evening.mp3','audio/adh-remind.mp3','audio/adh-done.mp3','quran/surahs.json'];
self.addEventListener('install',e=>{
  /* 2026-12-29.062000: تحديث الـSW مينفعش يجيب نسخة جديدة من التطبيق لوحده —
     بنحفظ index.html بس لو الكاش لسه فاضي (أول تثبيت)، وغير كده الكاش بيفضل زي ما هو لحد ما المستخدم يدوس «تحديث». */
  e.waitUntil(caches.open(V).then(async c=>{
    const has=await c.match('index.html');
    for(const u of SHELL){
      if((u==='index.html'||u==='./')&&has) continue;
      await c.add(u).catch(()=>{});
    }
  }).then(()=>self.skipWaiting()));
});
self.addEventListener('activate',e=>{
  e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k!==V).map(k=>caches.delete(k)))).then(()=>self.clients.claim()));
});
self.addEventListener('notificationclick',e=>{
  e.notification.close();
  e.waitUntil(self.clients.matchAll({type:'window',includeUncontrolled:true}).then(cs=>{
    for(let i=0;i<cs.length;i++){const c=cs[i];if(c&&c.url&&'focus' in c)return c.focus()}
    if(self.clients.openWindow)return self.clients.openWindow('./');
  }).catch(()=>{}));
});
const DATA=/firestore\.googleapis\.com|identitytoolkit\.googleapis\.com|securetoken\.googleapis\.com|firebaseio\.com|firebaseinstallations/;
const BYPASS=/version\.json$/;
self.addEventListener('fetch',e=>{
  const req=e.request;
  if(req.method!=='GET')return;
  const u=new URL(req.url);
  if(DATA.test(u.hostname+u.pathname))return;
  if(u.origin===self.location.origin){
    if(BYPASS.test(u.pathname)){e.respondWith(fetch(req,{cache:'no-store'}));return;}
    /* 2026-12-30: ملفات OCR لازم تيجي من الشبكة عشان أي تحديث ليها يوصل فورًا */
    if(/\/ocr\//.test(u.pathname)){e.respondWith(fetch(req,{cache:'no-store'}).catch(()=>caches.match(req)));return;}
    /* 2026-12-30: سكربتات فايربيز بقت من نفس الدومين — تيجي من الشبكة */
    if(/\/vendor\//.test(u.pathname)){e.respondWith(fetch(req,{cache:'no-store'}).catch(()=>caches.match(req)));return;}
    /* 2026-12-29.110000: ملفات المراجع PDF لازم تتجاب من الشبكة — من غير ما الـSW يرجّع index.html مكانها */
    if(/\.pdf$/i.test(u.pathname)){return;}
    const nav=req.mode==='navigate'||/\/$|index\.html$/.test(u.pathname);
    if(nav){
      /* v4 (2026-12-29.062000): كل فتحة للتطبيق بتيجي من الكاش — حتى لو الرابط فيه ?v=… أو أي باراميتر.
         الشبكة بتتجاب بس لما الزرار بتاع «تحديث» يطلب صراحةً ?upd=1، وساعتها بنستبدل الكاش بالنسخة الجديدة. */
      /* بندعم كمان ?v=… القديم: النسخ القديمة من التطبيق (اللي لسه بتستخدم ?v=) تقدر تاخد التحديث برضه */
      const UPD=/[?&](upd=1|v=\d+)(&|$)/.test(u.search);
      if(UPD){
        e.respondWith(fetch(u.href,{cache:'no-store'}).then(r=>{
          /* 2026-12-31.225000: الكاش ميتكتبش غير لما الرد سليم وفيه التطبيق نفسه —
             عشان مفيش صفحة خطأ أو نسخة ناقصة تتحفظ مكان index.html */
          try{
            if(r&&r.ok){
              const c1=r.clone(),c2=r.clone();
              c2.text().then(t=>{
                if(t&&t.indexOf("const BUILD=")>=0)caches.open(V).then(x=>x.put('index.html',c1));
              }).catch(()=>{});
            }
          }catch(e){}
          return r;
        }).catch(()=>caches.match('index.html').then(r=>r||caches.match('./'))));
        return;
      }
      e.respondWith(caches.match('index.html').then(r=>{
        if(r)return r;
        return fetch(u.href,{cache:'no-store'}).then(r2=>{
          const c=r2.clone();caches.open(V).then(x=>x.put('index.html',c));return r2;
        }).catch(()=>caches.match('./'));
      }));
      return;
    }
    e.respondWith(caches.match(req).then(r=>r||fetch(req).then(r2=>{
      const c=r2.clone();caches.open(V).then(x=>x.put(req,c));return r2;
    })));
    return;
  }
  if(/gstatic\.com$/.test(u.hostname)&&(/firebasejs/.test(u.pathname)||/fonts/.test(u.pathname))){
    e.respondWith(caches.match(req).then(r=>r||fetch(req).then(r2=>{
      const c=r2.clone();caches.open(V).then(x=>x.put(req,c));return r2;
    }).catch(()=>r)));
    return;
  }
  if(/fonts\.googleapis\.com$/.test(u.hostname)){
    e.respondWith(caches.match(req).then(r=>r||fetch(req).then(r2=>{
      const c=r2.clone();caches.open(V).then(x=>x.put(req,c));return r2;
    }).catch(()=>r)));
  }
});
