const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const source=fs.readFileSync(require.resolve('../js/map-settings.js'),'utf8');
function setup(data=new Map()){
  const listeners={},sent=[],events=[];
  const child={},parent={};
  const win={
    parent, FP:{Frames:{
      children:()=>[child],
      post:(target,message)=>sent.push({target,message}),
      isChildMessage:event=>event.source===child && event.origin==='https://app.example',
      isParentMessage:event=>event.source===parent && event.origin==='https://app.example'
    }},
    localStorage:{getItem:key=>data.get(key),setItem:(key,value)=>data.set(key,value),removeItem:key=>data.delete(key)},
    addEventListener:(type,handler)=>listeners[type]=handler,
    dispatchEvent:event=>events.push(event)
  };
  vm.runInNewContext(source,{window:win,URL,CustomEvent:class{constructor(type,options){this.type=type;Object.assign(this,options);}}});
  return {win,settings:win.FP.MapSettings,data,listeners,sent,events,child,parent};
}
test('keys persist separately, normalise pasted tile links and clear without a built-in fallback',()=>{
  const a=setup();
  assert.equal(a.settings.key,'');
  a.settings.save(' https://basemaps.cartocdn.com/dark_all/0/0/0.png?key=fixture-key ' );
  assert.equal(a.settings.key,'fixture-key');
  assert.equal(a.data.size,1);
  assert.equal(setup(a.data).settings.key,'fixture-key');
  assert.equal(a.events[0].detail.configured,true);
  assert.equal(Object.hasOwn(a.events[0].detail,'key'),false);
  a.settings.save('');
  assert.equal(a.data.size,0);
  assert.equal(a.settings.key,'');
});
test('invalid input and failed persistence keep the last working key and emit no false success',()=>{
  const a=setup();a.settings.save('fixture-key');
  const count=a.events.length;
  for(const value of ['two keys','x'.repeat(513),'https://example.com/no-key'])
    assert.throws(()=>a.settings.save(value),/有效/);
  a.win.localStorage.setItem=()=>{throw Error('quota');};
  assert.throws(()=>a.settings.save('replacement'),/未能保存/);
  assert.equal(a.settings.key,'fixture-key');
  assert.equal(a.events.length,count);
});
test('untrusted windows cannot request a key or overwrite it, and startup sends no secret upstream',()=>{
  const a=setup();a.settings.save('fixture-key');
  assert.equal(a.sent[0].message.type,'fp-map-settings-request');
  assert.equal(a.sent[0].message.key,undefined);
  const count=a.sent.length;
  for(const event of [
    {source:{},origin:'https://app.example'},
    {source:a.child,origin:'https://other.example'}
  ])a.listeners.message({...event,data:{type:'fp-map-settings-request'}});
  a.listeners.message({source:{},origin:'https://app.example',data:{type:'fp-map-settings-apply',key:'foreign'}});
  assert.equal(a.sent.length,count);
  assert.equal(a.settings.key,'fixture-key');
  a.listeners.message({source:a.child,origin:'https://app.example',data:{type:'fp-map-settings-request'}});
  assert.equal(a.sent.at(-1).message.key,'fixture-key');
  a.listeners.message({source:a.parent,origin:'https://app.example',data:{type:'fp-map-settings-apply',key:'parent-key'}});
  assert.equal(a.settings.key,'parent-key');
});
