import test from 'node:test';
import assert from 'node:assert/strict';
import {createChatImageViewport} from '../src/images/chat-image-viewport.js';

function fixture(){
    let intersect,mutate,options,serial=0;const observed=new Set(),timers=new Map(),resumed=[],suspended=[],nodes=new Set();
    class Observer{constructor(callback,opts){intersect=callback;options=opts;}observe(image){observed.add(image);}unobserve(image){observed.delete(image);}}
    class TreeObserver{constructor(callback){mutate=callback;}observe(){}disconnect(){}}
    const root={contains:image=>nodes.has(image),querySelectorAll:()=>[...nodes]};
    const controller=createChatImageViewport({Observer,TreeObserver,resume:image=>resumed.push(image),suspend:image=>suspended.push(image),setTimer:fn=>{timers.set(++serial,fn);return serial;},clearTimer:id=>timers.delete(id)});
    controller.setRoot(root);
    const image=()=>({dataset:{},isConnected:false,nodeType:1,matches:()=>true,querySelectorAll:()=>[]});
    const add=element=>{nodes.add(element);element.isConnected=true;mutate([{addedNodes:[element],removedNodes:[]}]);};
    const remove=element=>{nodes.delete(element);element.isConnected=false;mutate([{addedNodes:[],removedNodes:[element]}]);};
    return {controller,root,nodes,observed,timers,resumed,suspended,image,add,remove,options:()=>options,enter:element=>intersect([{target:element,isIntersecting:true}]),leave:element=>intersect([{target:element,isIntersecting:false}]),flush:()=>{const jobs=[...timers.values()];timers.clear();jobs.forEach(fn=>fn());}};
}
test('chat images only attach after insertion, preload near the viewport and delay parking during small scrolls',()=>{
    const f=fixture(),image=f.image();f.controller.watch(image);assert.equal(f.observed.size,0);
    f.add(image);assert.equal(f.observed.size,1);assert.equal(f.options().rootMargin,'800px 0px');assert.equal(f.resumed.length,0);
    f.controller.activate(image);assert.equal(f.resumed.length,0,'generation completion must not activate distant images');
    f.enter(image);assert.deepEqual(f.resumed,[image]);f.leave(image);assert.equal(f.timers.size,1);assert.equal(f.suspended.length,0);
    f.enter(image);assert.equal(f.timers.size,0);f.flush();assert.equal(f.suspended.length,0);
    f.leave(image);f.flush();assert.deepEqual(f.suspended,[image]);f.enter(image);assert.equal(f.resumed.length,3);
});
test('removing cards and replacing the chat root release observations and pending timers; reinserted images recover',()=>{
    const f=fixture(),image=f.image();f.controller.watch(image);f.add(image);f.enter(image);f.leave(image);
    f.remove(image);assert.equal(f.observed.size,0);assert.equal(f.timers.size,0);assert.equal(f.suspended.length,1);
    f.enter(image);assert.equal(f.resumed.length,1,'queued intersection records for detached images are ignored');
    f.add(image);f.enter(image);assert.equal(f.resumed.length,2);
    f.controller.setRoot(null);assert.equal(f.observed.size,0);assert.equal(f.suspended.length,2);
    f.controller.setRoot(f.root);assert.equal(f.observed.size,1);f.enter(image);assert.equal(f.resumed.length,3);
});
test('without both observer APIs the viewport policy is disabled for native lazy-loading fallback',()=>{
    assert.equal(createChatImageViewport({Observer:null,TreeObserver:class{}}).enabled,false);
    const f=createChatImageViewport({Observer:class{},TreeObserver:null});assert.equal(f.enabled,false);f.setRoot({});f.watch({});
});
