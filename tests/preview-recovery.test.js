import test from 'node:test';
import assert from 'node:assert/strict';
import {findSavedPreview} from '../src/images/preview-recovery.js';
import {createProfilePreviews} from '../src/profiles/profile-previews.js';
import {defaults} from '../src/core/core.js';

const turn=()=>new Promise(resolve=>setImmediate(resolve));
const name='sample-1730000000000-00000000-0000-4000-8000-000000000001';
test('recovery requires the exact PNG filename and encodes the original folder',async()=>{
    const storage={folder:'例图 空间',name};let reads=0;
    assert.equal(await findSavedPreview(storage,async folder=>{reads++;assert.equal(folder,storage.folder);return ['other.png',name+'.png'];}),'/user/images/'+encodeURIComponent(storage.folder)+'/'+name+'.png');
    assert.equal(reads,1);
    for(const names of [[name+'.jpg'],[name+'-copy.png'],['prefix-'+name+'.png'],[],[{name:name+'.png'}]])assert.equal(await findSavedPreview(storage,async()=>names),null);
    await assert.rejects(findSavedPreview(storage,async()=>({files:[name+'.png']})),/格式/);
    await assert.rejects(findSavedPreview({...storage,name:'../other'},async()=>{throw Error('must not query');}),/标识/);
});
function fixture(t,findImage){
    t.mock.timers.enable({apis:['setTimeout']});
    const a={...defaults,id:'a'},b={...defaults,id:'b'},profiles=[a,b],writes=[],errors=[];let queue=Promise.resolve(),generated=0,persisted=0,releaseUpload;
    const previews=createProfilePreviews({profiles:()=>profiles,library:()=>[],enqueue:run=>{const job=queue.then(run);queue=job.catch(()=>{});return job;},
        generate:async()=>{generated++;return 'png';},
        saveImage:(data,scope,name)=>{writes.push({folder:scope.folder,name});if(writes.length===1)return new Promise(resolve=>{releaseUpload=resolve;});return '/next.png';},
        findImage,persist:async()=>{persisted++;},onError:error=>errors.push(error)});
    return {a,b,profiles,writes,errors,previews,start:()=>previews.refresh(a,{scope:{folder:'original'}}),get generated(){return generated;},get persisted(){return persisted;},releaseUpload:url=>releaseUpload(url)};
}
test('stored file is recovered and persisted while the next generation proceeds',async t=>{
    let releaseLookup,query;
    const f=fixture(t,storage=>{query=storage;return new Promise(resolve=>{releaseLookup=resolve;});});
    const first=f.start(),next=f.previews.refresh(f.b,{scope:{folder:'next'}});await turn();
    t.mock.timers.tick(30000);await turn();await next;
    assert.equal(f.b.preview.url,'/next.png');assert.equal(f.generated,2);assert.equal(f.previews.state(f.a).status,'正在找回例图…');
    assert.deepEqual(query,f.writes[0]);assert.notEqual(f.writes[0].name,f.writes[1].name);
    releaseLookup('/recovered.png');await first;
    assert.equal(f.a.preview.url,'/recovered.png');assert.equal(f.persisted,2);assert.equal(f.previews.state(f.a).status,'');assert.equal(f.errors.length,0);
    assert.equal(f.a.preview.request.width,512);
    f.releaseUpload('/late.png');await turn();assert.equal(f.a.preview.url,'/recovered.png');
});
test('missing files can be looked up again without generation, upload or losing an old preview',async t=>{
    let found=false,queries=0;
    const f=fixture(t,async storage=>{queries++;assert.equal(storage.folder,'original');return found?'/found.png':null;});
    f.a.preview={url:'/old.png'};const first=f.start();await turn();t.mock.timers.tick(30000);await first;
    assert.equal(f.a.preview.url,'/old.png');assert.equal(f.previews.state(f.a).recoverable,true);assert.equal(f.previews.state(f.a).status,'保存待确认');
    found=true;await f.previews.refresh(f.a,{recoverOnly:true,scope:{folder:'changed-folder'}});
    assert.equal(f.a.preview.url,'/found.png');assert.equal(f.previews.state(f.a).recoverable,false);assert.equal(queries,2);assert.equal(f.generated,1);assert.equal(f.writes.length,1);
});
test('a hanging lookup times out, ignores its late result, and unchanged save retries lookup only',async t=>{
    let release,queries=0;
    const f=fixture(t,()=>++queries===1?new Promise(resolve=>release=resolve):'/found.png');
    const first=f.start();await turn();t.mock.timers.tick(30000);await turn();t.mock.timers.tick(10000);await first;
    assert.equal(f.previews.state(f.a).busy,false);assert.equal(f.previews.state(f.a).status,'保存待确认');
    release('/late-lookup.png');await turn();assert.equal(f.a.preview,undefined);
    await f.previews.refresh(f.a,{ifChanged:true});assert.equal(f.a.preview.url,'/found.png');assert.equal(f.generated,1);assert.equal(f.writes.length,1);
});
for(const change of ['edit','delete','replace'])test('recovery never overwrites a stale profile: '+change,async t=>{
    let release;
    const f=fixture(t,()=>new Promise(resolve=>release=resolve));const first=f.start();await turn();t.mock.timers.tick(30000);await turn();
    if(change==='delete')f.profiles.splice(0,1);
    else{f.a.positive='new request';if(change==='replace')await f.previews.refresh(f.a,{scope:{folder:'new'}});}
    release('/stale.png');await first;
    assert.equal(f.a.preview?.url,change==='replace'?'/next.png':undefined);
    assert.equal(f.previews.state(f.a).recoverable,false);
    await f.previews.refresh(f.a,{recoverOnly:true});assert.equal(f.generated,change==='replace'?2:1);
});
test('lookup errors stay unconfirmed, are not exposed verbatim and never trigger a second upload',async t=>{
    const f=fixture(t,async()=>{throw Error('private response body');});const first=f.start();await turn();t.mock.timers.tick(30000);await first;
    assert.equal(f.previews.state(f.a).status,'保存待确认');assert.doesNotMatch(f.errors[0].message,/private/);assert.equal(f.writes.length,1);
});
