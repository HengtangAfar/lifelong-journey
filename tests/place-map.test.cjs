const {test}=require('node:test');
const assert=require('node:assert/strict');
global.window={FP:{}};
require('../js/place-map');
const {points,colors}=window.FP.PlaceMap;
const part=(a,b,activity,extra={})=>({a,b,activity,id:'one',lat:30,lng:120,place:'甲',date:'2025-01-01',...extra});
test('journal map uses IDs, clipped activity duration, distinct days and usable coordinates',()=>{
  const parts=[part(0,60,'阅读'),part(60,90,'餐饮',{date:'2025-01-02'}),part(90,120,'',{id:'two',lng:120.4}),
    part(120,130,'其他',{id:'three',lat:null}),part(130,180,'其他',{id:'four',conflict:true})];
  const all=points(parts);
  assert.equal(all.length,2);assert.equal(all[0].type,'未填写');
  assert.equal(all[1].type,'阅读');assert.equal(all[1].days,2);
  assert.equal(points(parts,50,90)[0].type,'餐饮');assert.equal(points(parts,50,90)[0].seconds,40);
  assert.equal(points(parts,60,90).length,1);
  assert.equal(points(parts,120,180).length,0);
  assert.deepEqual(points(parts.slice().reverse()),all);
});
test('activity palette remains distinct beyond the first twelve colors and stable across filters',()=>{
  const parts=Array.from({length:48},(_,i)=>part(i,i+1,'活动'+i));
  const palette=colors(parts);assert.equal(new Set(palette.values()).size,48);
  assert.deepEqual(colors(parts.reverse()),palette);
});
test('legend ranks distinct places by primary activity, not dwell time or visits',()=>{
 const data=[part(0,900,'咖啡'),part(900,1800,'咖啡'),part(1800,1900,'公园'),
   part(1900,2000,'公园',{id:'two'}),part(2000,2100,'公园',{id:'three'}),part(2100,2200,'医院',{id:'four',lat:null})];
 assert.deepEqual(window.FP.PlaceMap.typeCounts(points(data)),[['公园',2],['咖啡',1]]);
});
