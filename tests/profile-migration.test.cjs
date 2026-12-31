const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
test('retired memos are removed from stored and exported profiles while other settings survive',()=>{
  const data=new Map([['fp_studio_user_profile_v1',JSON.stringify({
    schemaVersion:2,ownerName:'fixture owner',photoCutoffDate:'2024-07-01',minStayHours:2,
    homeCities:['杭州'],notes:[{date:'2026-01-01',text:'fixture memo'}]
  })]]);
  const window={localStorage:{getItem:key=>data.get(key),setItem:(key,value)=>data.set(key,value)}};
  vm.runInNewContext(fs.readFileSync(require.resolve('../js/user-profile.js'),'utf8'),{window,console});
  const p=window.FP.Profile.load();
  assert.equal(p.ownerName,'fixture owner');assert.equal(p.minStayHours,2);
  assert.equal(p.photoCutoffDate,'2024-07-01');assert.equal(p.homeCities[0],'杭州');
  assert.equal(Object.hasOwn(p,'notes'),false);
  assert.equal(Object.hasOwn(JSON.parse(data.get('fp_studio_user_profile_v1')),'notes'),false);
  assert.equal(window.FP.Profile.serializeAsJs(p).includes('fixture memo'),false);
});
