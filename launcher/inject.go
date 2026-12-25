package main

import (
	_ "embed"
	"fmt"
	"time"
)

//go:embed privacy.js
var privacyJS string

// installJS is evaluated inside the client's main process, paused on the first
// line of its own code. It returns "ok", and changes nothing on disk: the app
// reads an ad-free member, store-app.json keeps the real one.
const installJS = `(function(){
  try{
    if(globalThis.__opgg) return globalThis.__opgg;
    var mm = process.mainModule;
    if(!mm) return 'no-main';
    var req = function(id){ return mm.require(id); };
    var F=['ad_free','premium_badge','lol_mypage','lol_favorites','lol_auto_record','lol_super_renew','tft_mypage','val_mypage','duo_pull_up','duo_highlight'];
    var SUB={plan_id:3,plan_name:'OP.GG Ad-free',state:'active',expiry_at:4102444800,features:F};
    function ours(s){ return !!s && s.plan_id===3 && s.expiry_at===SUB.expiry_at; }

    // The member as store-app.json holds it, with the ad-free plan attached.
    function storeMember(v){
      var b=(v&&typeof v==='object'&&v.mid)?Object.assign({},v):{mid:4396,provider:'opgg',nick:'JieJie',email:'Lv-Max',scopes:['remember','base']};
      var s=Array.isArray(b.subscriptions)?b.subscriptions.filter(function(x){return !ours(x)}):[];
      b.subscriptions=s.concat([SUB]);
      return b;
    }

    // electron-store reads and writes the whole file through one accessor.
    // Hand the app a view of store-app.json whose member carries the plan, and
    // write the untouched object underneath it back to disk.
    var S=req('electron-store'); S=S&&S.default||S;
    var proto=S&&S.prototype;
    while(proto&&!Object.getOwnPropertyDescriptor(proto,'store')) proto=Object.getPrototypeOf(proto);
    var d=proto&&Object.getOwnPropertyDescriptor(proto,'store');
    if(!(d&&d.get&&d.set&&d.configurable)) return 'no-store';

    var views=new WeakMap(), appStore=null;
    function isApp(self){ try{ return String(self.path||'').indexOf('store-app')>=0; }catch(e){ return false; } }
    function view(target){
      var p=new Proxy(target,{
        get:function(t,k){ return k==='_ot_v2_member'?storeMember(t[k]):t[k]; },
        has:function(t,k){ return k==='_ot_v2_member'||(k in t); }
      });
      views.set(p,target);
      return p;
    }
    function clean(v){
      if(views.has(v)) return views.get(v);
      var m=v&&typeof v==='object'&&v._ot_v2_member;
      if(!m||typeof m!=='object') return v;
      var o=Object.assign({},v);
      if(m.mid===4396&&m.email==='Lv-Max') delete o._ot_v2_member;
      else if(Array.isArray(m.subscriptions)) o._ot_v2_member=Object.assign({},m,{subscriptions:m.subscriptions.filter(function(x){return !ours(x)})});
      return o;
    }
    Object.defineProperty(proto,'store',{
      configurable:true, enumerable:d.enumerable,
      get:function(){
        var v=d.get.call(this);
        if(isApp(this)&&v&&typeof v==='object'){ appStore=this; return view(v); }
        return v;
      },
      set:function(v){
        if(isApp(this)){ appStore=this; v=clean(v); }
        return d.set.call(this,v);
      }
    });

    // The member as AppStatus holds it: what the renderer reads for the ad gate.
    function statusMember(){
      var raw=null;
      try{ if(appStore) raw=d.get.call(appStore)._ot_v2_member; }catch(e){}
      var t=storeMember(raw), f=[];
      for(var i=0;i<t.subscriptions.length;i++){
        var s=t.subscriptions[i];
        if(s&&s.expiry_at&&1000*s.expiry_at>Date.now()) f=f.concat(s.features||[]);
      }
      return {mid:parseInt(t.mid),email:t.email!=null?t.email:null,nickname:t.nick,subscriptions:t.subscriptions,features:f};
    }
    function member(m){
      if(m&&typeof m==='object'&&m.mid&&Array.isArray(m.features)&&m.features.indexOf('ad_free')>=0) return m;
      return statusMember();
    }

    // The renderer learns the member over IPC: a snapshot it pulls on load, and
    // pushes after that. Keep both ad-free, so a signed-out start and a logout
    // (which deletes the member) land on the ad-free member as well.
    var el=req('electron'), status=null;

    var ipc=el.ipcMain, on=ipc.on;
    ipc.on=ipc.addListener=function(ch,fn){
      if(ch==='sync'&&typeof fn==='function'){
        var orig=fn;
        fn=function(e,type){
          try{
            if(type==='app_status'){
              if(!status){ var f={}; orig.call(this,f,'app_status','init'); if(f.returnValue&&typeof f.returnValue==='object') status=f.returnValue; }
              if(status) status.member=member(status.member);
            }
          }catch(x){}
          return orig.apply(this,arguments);
        };
      }
      return on.call(this,ch,fn);
    };

    function hookSend(p){
      if(!(p&&typeof p.send==='function')||p.__opgg) return;
      var send=p.send;
      p.send=function(ch,type,op,data){
        try{
          if(ch==='sync-event'&&type==='app_status'&&data&&data.key==='member'&&(op==='delete'||op==='set')){
            var m=member(op==='delete'?null:data.value);
            if(status) status.member=m;
            return send.call(this,ch,type,'set',{key:'member',value:m,oldValue:data.oldValue});
          }
        }catch(e){}
        return send.apply(this,arguments);
      };
      p.__opgg=true;
    }
    el.app.on('web-contents-created',function(e,wc){ try{ hookSend(Object.getPrototypeOf(wc)); }catch(x){} });

    return globalThis.__opgg='ok';
  }catch(e){return 'ERR:'+(e&&e.message);}
})()`

// closeInspectorJS shuts the debug port once we are done.
const closeInspectorJS = `(function(){ try { process.mainModule.require('inspector').close(); return 'closed'; } catch(e){ return 'noclose:' + (e && e.message); } })()`

// applyPatch drives a client started with --inspect-brk: let it run up to the
// first line of the app, install the hook there, and release it. The hook has to
// land before the app loads, because the app reads its store once and caches it.
func applyPatch(c *cdpClient) error {
	if _, err := c.send("Debugger.enable", nil, 5*time.Second); err != nil {
		return err
	}
	if _, err := c.send("Runtime.runIfWaitingForDebugger", nil, 5*time.Second); err != nil {
		return err
	}
	if err := c.waitPaused(15 * time.Second); err != nil {
		return err
	}
	v, err := c.evaluate(installJS, 6*time.Second)
	if err == nil && v == "ok" {
		// Optional filters must never turn a working startup into a retry.
		if report, filterErr := c.evaluate(privacyJS, 6*time.Second); filterErr != nil {
			fmt.Println("privacy filters unavailable:", filterErr)
		} else if report != "ok" {
			fmt.Printf("privacy filters incomplete (%q)\n", report)
		}
	}
	// Release the client whatever the hook said.
	c.send("Debugger.resume", nil, 5*time.Second)
	c.send("Debugger.disable", nil, 5*time.Second)
	if err != nil {
		return err
	}
	if v != "ok" {
		return fmt.Errorf("hook did not take (%q)", v)
	}
	return nil
}
