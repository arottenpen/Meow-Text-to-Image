import test from 'node:test';
import assert from 'node:assert/strict';
import {createImageFavorites} from '../src/images/image-favorites.js';
import {planHistoryCleanup,isProtectedHistoryImage} from '../src/images/image-cleanup.js';

const base='https://fixture.test/chat',url='/user/images/miao-nai/miao-1700000000000-aa.png';
const setup=(extra={})=>{const settings=extra.settings??{promptFavoritesEnabled:false},writes=[];const store=createImageFavorites({settings,base,persist:async()=>writes.push(structuredClone(settings)),...extra});return {settings,writes,store};};

test('image favorites persist independently, normalize URLs and survive reconstruction on another host',async()=>{
    const {settings,writes,store}=setup();
    await store.set(base.replace('/chat','')+url+'?cache=1#view',true);
    await store.set(url,true);
    assert.deepEqual(settings.imageFavorites,[url]);assert.equal(writes.length,2);
    assert.equal(settings.promptFavorites,undefined);assert.equal(settings.promptFavoritesEnabled,false);
    const restored=createImageFavorites({settings:structuredClone(writes.at(-1)),base:'http://localhost:8000/chat',persist:async()=>{}});
    assert.equal(restored.protects('http://localhost:8000'+url+'?v=2'),true);
    await restored.toggle(url);assert.equal(restored.protects(url),false);
});
test('special characters and same names in different folders retain exact identity',async()=>{
    const {store,settings}=setup(),special='/user/images/'+encodeURIComponent('图 # % ?')+'/'+encodeURIComponent('a#% ?.png');
    await store.set(special,true);assert.equal(store.protects(special+'?v=1'),true);
    const restored=setup({settings:structuredClone(settings)}).store;assert.equal(restored.protects(special),true);
    await store.set(url,true);assert.equal(store.protects(url.replace('miao-nai/','other/')),false);
    assert.equal(store.state('https://external.test'+url).supported,false);
    assert.throws(()=>store.set('https://external.test'+url,true));
});
test('failed addition keeps protection and explicit retry, without claiming persistence',async()=>{
    let fail=true;const {store}=setup({persist:async()=>{if(fail)throw Error('private response');}});
    await assert.rejects(store.toggle(url),error=>/保存未确认/.test(error.message)&&!error.message.includes('private'));
    assert.deepEqual(store.state(url),{supported:true,favorite:true,pending:true,busy:false});
    fail=false;await store.toggle(url);assert.equal(store.state(url).pending,false);assert.equal(store.protects(url),true);
});
test('cancellation remains protected while saving and on failure; retry must confirm before unlocking',async()=>{
    let release,fail=false;const {store}=setup({settings:{imageFavorites:[url]},persist:()=>new Promise((resolve,reject)=>{release=()=>fail?reject(Error('timeout')):resolve();})});
    const removing=store.toggle(url);assert.equal(store.protects(url),true);assert.ok(store.list().includes(url));
    await Promise.resolve();fail=true;release();await assert.rejects(removing,/取消收藏保存未确认/);
    assert.equal(store.protects(url),true);assert.equal(store.state(url).pending,true);
    fail=false;const retry=store.toggle(url);await Promise.resolve();release();await retry;
    const cancel=store.toggle(url);await Promise.resolve();release();await cancel;
    assert.equal(store.protects(url),false);assert.deepEqual(store.list(),[]);
});
test('duplicate taps share a write and concurrent different images do not overwrite each other',async()=>{
    let calls=0;const releases=[];const {store,settings}=setup({persist:()=>{calls++;return new Promise(resolve=>releases.push(resolve));}});
    const first=store.toggle(url),duplicate=store.toggle(url),other=store.toggle(url.replace('-aa','-bb'));
    assert.equal(first,duplicate);assert.equal(store.state(url).busy,true);await Promise.resolve();assert.equal(calls,2);
    releases.forEach(release=>release());await Promise.all([first,other]);assert.equal(settings.imageFavorites.length,2);
});
test('cleanup excludes standalone favorites for 1/3/7 days and cancellation does not override other protections',async()=>{
    const {store}=setup();await store.set(url,true);
    const image={name:url.split('/').at(-1),url,folder:'miao-nai'},normal={...image,url:url.replace('-aa','-bb'),name:image.name.replace('-aa','-bb')};
    const context={base,now:1701000000000,profiles:[],favorites:[]};
    for(const days of [1,3,7]){
        const plan=planHistoryCleanup([image,normal],{...context,days,imageFavorites:store.list()});
        assert.deepEqual(plan.images,[normal]);assert.equal(plan.protectedCount,1);
    }
    assert.equal(isProtectedHistoryImage(image,{...context,imageFavorites:store.list()}),true);
    await store.toggle(url);assert.equal(isProtectedHistoryImage(image,{...context,imageFavorites:store.list()}),false);
    for(const protection of [{profiles:[{preview:{url}}]},{favorites:[{images:[url]}]}])assert.equal(isProtectedHistoryImage(image,{...context,...protection,imageFavorites:store.list()}),true);
});
test('legacy settings and malformed entries are tolerated without creating prompt favorites',async()=>{
    for(const imageFavorites of [undefined,null,{},['https://external.test/image.png',null,url,url+'?v=1']]){
        const {store,settings}=setup({settings:{imageFavorites}});await store.set(url,true);
        assert.deepEqual(settings.imageFavorites,[url]);assert.equal(settings.promptFavorites,undefined);
    }
});
