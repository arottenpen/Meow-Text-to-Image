import test from 'node:test';
import assert from 'node:assert/strict';
import {createImagePresentation} from '../src/images/image-presentation.js';
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const png=new Blob(['fixture PNG']),jpg=new Blob([new Uint8Array([255,216,255,217])],{type:'image/jpeg'});
class Image extends EventTarget{
    constructor(){super();this.dataset={};this.isConnected=true;this.complete=false;this.naturalWidth=0;}
    setAttribute(key,value){this[key]=value;}
    removeAttribute(key){delete this[key];}
    decode(){return Promise.resolve();}
}
function fixture(options={}){
    const nodes=new Set(),files=new Map(),reads=[],writes=[],observers=[];let format='png';
    class Observer{constructor(callback,options){observers.push({callback,options});}observe(){}unobserve(){}disconnect(){}}
    class TreeObserver{observe(){}disconnect(){}}
    const root={contains:image=>nodes.has(image),querySelectorAll:()=>[...nodes]};
    const presentation=createImagePresentation({getFormat:()=>format,Observer,TreeObserver,urlAPI:null,base:()=> 'https://fixture.test/',fetchImage:async url=>{reads.push(url);return files.has(url)?new Response(files.get(url)):url.startsWith('/user/images/')?new Response('',{status:404}):new Response(png);},convert:async()=>({blob:jpg}),saveJPEG:async(blob,folder,name)=>{const url=`/user/images/${folder}/${name}.jpg`;files.set(url,blob);writes.push(url);return url;},...options});
    presentation.setChatRoot(root);
    const bind=(url='/original.png')=>{const image=new Image();nodes.add(image);presentation.bind(image,url,{viewport:true,lazy:true,decode:true});return image;};
    const enter=image=>observers.find(item=>item.options.rootMargin==='800px 0px').callback([{target:image,isIntersecting:true}]);
    return {presentation,root,nodes,reads,writes,observers,bind,enter,setFormat:value=>format=value,detach:()=>presentation.setChatRoot(null),restore:()=>presentation.setChatRoot(root)};
}
for(const format of ['png','jpg'])test(`windowed ${format} loads only near chat, parks without error and restores the original durable source`,async()=>{
    const f=fixture();f.setFormat(format);const image=f.bind();
    assert.equal(image.src,undefined);assert.equal(image.dataset.miaoLoadState,'suspended');assert.deepEqual(f.reads,[]);
    f.presentation.activate(image);assert.equal(image.src,undefined);assert.deepEqual(f.reads,[]);
    f.enter(image);if(format==='jpg')await f.presentation.jpeg('/original.png');await tick();
    const src=image.src;assert.ok(src.endsWith('.'+format));image.complete=true;image.naturalWidth=512;image.dispatchEvent(new Event('load'));assert.equal(await f.presentation.whenReady(image),true);
    f.detach();assert.equal(image.src,undefined);assert.equal(image.dataset.miaoLoadState,'suspended');assert.equal(image['aria-busy'],undefined);
    f.presentation.bind(image,'/original.png',{viewport:true,lazy:true,decode:true});assert.equal(image.src,undefined,'ordinary rerender cannot wake a parked image');
    f.restore();f.enter(image);await tick();assert.equal(image.src,src);assert.equal(f.writes.length,format==='jpg'?1:0,'revisiting never converts a thumbnail or repeats JPG conversion');
});
test('parked format refresh and stale decode results never wake history; the separate viewer remains live',async()=>{
    let release;const f=fixture(),image=f.bind(),viewer=new Image();image.decode=()=>new Promise(resolve=>release=resolve);
    f.enter(image);image.complete=true;image.naturalWidth=512;image.dispatchEvent(new Event('load'));await tick();const ready=f.presentation.whenReady(image);
    f.presentation.bind(viewer,'/original.png',{decode:true});f.detach();assert.equal(await ready,false);release();await tick();
    assert.equal(image.src,undefined);assert.equal(viewer.src,'/original.png');assert.equal(image.dataset.miaoLoadState,'suspended');
    f.setFormat('jpg');f.presentation.refresh({querySelectorAll:()=>[image]});assert.equal(image.src,undefined);assert.deepEqual(f.reads,[]);
    f.restore();f.enter(image);await f.presentation.jpeg('/original.png');await tick();assert.ok(image.src.endsWith('.jpg'));
});
test('JPG already converting may cache its result, but cannot repopulate a detached card',async()=>{
    let release;const f=fixture({convert:async()=>{await new Promise(resolve=>release=resolve);return {blob:jpg};}});f.setFormat('jpg');const image=f.bind();f.enter(image);
    while(!release)await tick();f.detach();release();while(!f.writes.length)await tick();await tick();
    assert.equal(image.src,undefined);assert.equal(image.dataset.miaoLoadState,'suspended');
    f.restore();f.enter(image);await tick();assert.equal(image.src,f.writes[0]);assert.equal(f.writes.length,1);
});
test('queued JPG work for detached history is skipped before reads or conversion, while explicit exports retain shared work',async()=>{
    let release,started=0;const gate=new Promise(resolve=>release=resolve),f=fixture({convert:async()=>{started++;await gate;return {blob:jpg};}});f.setFormat('jpg');
    const first=f.bind('/first.png'),second=f.bind('/second.png'),third=f.bind('/third.png'),exported=f.bind('/export.png');
    f.enter(first);f.enter(second);while(started<2)await tick();f.enter(third);f.enter(exported);
    const file=f.presentation.file({url:'/export.png',name:'export.png'},'jpg');
    // Exports use the same pending preparation but have an independent consumer.
    f.detach();release();assert.equal((await file).name,'export.jpg');await tick();
    assert.ok(!f.reads.includes('/third.png'));assert.ok(f.reads.includes('/export.png'));assert.equal(started,3);
    assert.equal(third.src,undefined);assert.equal(exported.src,undefined);
});
test('no viewport observer support retains native lazy image behavior',()=>{
    const f=fixture({Observer:null}),image=f.bind();assert.equal(image.src,'/original.png');assert.equal(image.loading,'lazy');assert.equal(image.dataset.miaoChatViewport,undefined);
});
test('a gallery visibility callback cannot activate a parked chat JPG',async()=>{
    const f=fixture();f.setFormat('jpg');const image=f.bind();
    f.observers.find(item=>item.options.rootMargin==='240px').callback([{target:image,isIntersecting:true}]);
    await tick();assert.equal(image.src,undefined);assert.deepEqual(f.reads,[]);
});
test('an export joining an already skipped JPG job restarts preparation instead of receiving a null URL',async()=>{
    const f=fixture();f.setFormat('jpg');
    const retired=f.presentation.jpeg('/race.png',{needed:()=>false});
    const exported=f.presentation.file({url:'/race.png',name:'race.png'},'jpg');
    assert.equal(await retired,null);const file=await exported;
    assert.ok(file.url.endsWith('.jpg'));assert.equal(file.blob.type,'image/jpeg');assert.equal(f.writes.length,1);
});
