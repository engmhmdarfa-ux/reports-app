const V='reports-app-shell-v3';
const SHELL=['./','index.html','manifest.webmanifest','icon-192.png'];
self.addEventListener('install',e=>{
  e.waitUntil(caches.open(V).then(c=>Promise.all(SHELL.map(u=>c.add(u).catch(()=>{})))).then(()=>self.skipWaiting()));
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
    const nav=req.mode==='navigate'||/\/$|index\.html$/.test(u.pathname);
    if(nav){
      /* v3: التطبيق بيفتح من الكاش (cache-first) — مفيش تحديث تلقائي.
         التحديث بيحصل بس لما المستخدم يدوس «تحديث»: الزرار بيعمل reload برابط فيه ?v=… وهنا بنجيب من الشبكة ونحدّث الكاش. */
      if(u.search){
        e.respondWith(fetch(u.href,{cache:'no-store'}).then(r=>{
          const c=r.clone();caches.open(V).then(x=>x.put('index.html',c));return r;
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
