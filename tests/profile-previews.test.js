import test from 'node:test';import assert from 'node:assert/strict';
import {defaults} from '../src/core/core.js';
import {ensureProfileIds,moveProfile,planProfileRemoval,sampleRequest,sampleSignature,createProfilePreviews} from '../src/profiles/profile-previews.js';
import {createSettingsPersistence} from '../src/platform/settings-save.js';
const turn=()=>new Promise(resolve=>setImmediate(resolve));

test('a stored image with a stalled save response cannot block the next generation forever',async t=>{
    t.mock.timers.enable({apis:['setTimeout']});
    const p={...defaults,id:'a'},next={...defaults,id:'b'},errors=[];let queue=Promise.resolve(),releaseImage,generated=0,writes=0,stored=false;
    const enqueue=run=>{const job=queue.then(run);queue=job.catch(()=>{});return job;};
    const previews=createProfilePreviews({profiles:()=>[p,next],library:()=>[],enqueue,
        generate:async()=>{generated++;return 'png';},
        saveImage:()=>{writes++;if(writes===1){stored=true;return new Promise(resolve=>{releaseImage=resolve;});}return '/next.png';},
        persist:async()=>{},onError:error=>errors.push(error)});
    const first=previews.refresh(p),second=previews.refresh(next);await turn();
    assert.equal(stored,true);assert.equal(previews.state(p).status,'保存图片…');assert.equal(generated,1);
    assert.equal(previews.refresh(p),first);
    t.mock.timers.tick(30000);await turn();
    assert.equal(previews.state(p).busy,false);assert.equal(previews.state(p).status,'保存待确认');
    assert.equal(errors.length,1);assert.match(errors[0].message,/图库/);
    await Promise.all([first,second]);assert.equal(next.preview.url,'/next.png');assert.equal(generated,2);assert.equal(writes,2);
    releaseImage('/late.png');await turn();
    assert.equal(p.preview,undefined,'a late response cannot overwrite the finished job');
    await previews.refresh(p,{ifChanged:true});
    assert.equal(previews.state(p).status,'保存待确认');assert.equal(generated,2);assert.equal(writes,2);
    await previews.refresh(p);assert.equal(generated,3);assert.equal(writes,3);assert.equal(previews.state(p).status,'');
});
test('stalled settings persistence releases preview busy state and keeps the image available without regenerating',async t=>{
    t.mock.timers.enable({apis:['setTimeout']});
    const p={...defaults,id:'a'},errors=[];let queue=Promise.resolve(),generated=0,writes=0;
    const enqueue=run=>{const job=queue.then(run);queue=job.catch(()=>{});return job;};
    const persist=createSettingsPersistence({saveNow:()=>++writes===1?new Promise(()=>{}):true});
    const previews=createProfilePreviews({profiles:()=>[p],library:()=>[],enqueue,
        generate:async()=>{generated++;return 'png';},saveImage:async()=>'/preview.png',persist,onError:error=>errors.push(error)});
    const first=previews.refresh(p);await turn();
    assert.equal(previews.state(p).status,'例图已生成，保存中…');assert.equal(p.preview.url,'/preview.png');
    assert.equal(previews.refresh(p),first);
    let next=false;await enqueue(async()=>{next=true;});assert.equal(next,true);
    t.mock.timers.tick(30000);await turn();
    assert.equal(previews.state(p).busy,false);assert.equal(previews.state(p).status,'保存待确认');
    await first;assert.equal(p.preview.url,'/preview.png');assert.equal(errors.length,1);assert.match(errors[0].message,/无需重新生成/);
    await persist();await previews.refresh(p,{ifChanged:true});
    assert.equal(writes,2);assert.equal(generated,1);assert.equal(previews.state(p).status,'');
});
test('samples share editable prompt, square size and seed, without mutating the real profile',()=>{
 const p={...defaults,width:1216,height:832,seed:-1,positive:'front',positiveSuffix:'tail',vibeMode:'random',vibes:[{id:'a',key:'one',strength:.4},{id:'b',key:'two',strength:.5}]},before=JSON.stringify(p);
 const a=sampleRequest(p,[],'adult cat, flowers'),b=sampleRequest(p,[],'adult cat, flowers');
 assert.equal(a.width,512);assert.equal(a.height,512);assert.equal(a.seed,b.seed);assert.equal(a.prompt,'front,\nadult cat, flowers,\ntail, very aesthetic, masterpiece, no text, ');assert.equal(a.vibes[0].id,'a');assert.equal(JSON.stringify(p),before);
 assert.equal(sampleSignature(p),sampleSignature({...p,name:'renamed',width:512,height:512,seed:999}));assert.notEqual(sampleSignature(p,[],'one'),sampleSignature(p,[],'two'));assert.throws(()=>sampleRequest(p,[],''),/例图提示词/);
});
test('repairing missing or duplicate identities preserves existing previews without generating again',()=>{
 const p={...defaults,id:'same',preview:{url:'/a'}};const list=[p,structuredClone(p),{...defaults}];ensureProfileIds(list);
 assert.equal(new Set(list.map(p=>p.id)).size,3);assert.equal(list[0].preview.url,'/a');assert.equal(list[1].preview.url,'/a');
 const imported={...defaults,preview:{url:'/restored.png',signature:'saved',created:42}};ensureProfileIds([imported]);assert.equal(imported.preview.url,'/restored.png');assert.equal(imported.preview.signature,'saved');
});
test('unchanged saves do not regenerate; manual refresh and prompt changes do',async()=>{
 const p={...defaults,id:'a'},list=[p],calls=[],errors=[];let prompt='one';let queue=Promise.resolve();
 const previews=createProfilePreviews({profiles:()=>list,library:()=>[],prompt:()=>prompt,enqueue:run=>(queue=queue.then(run)),generate:async request=>{calls.push(request);return 'png';},saveImage:async()=>'/preview.png',persist:async()=>{},onError:e=>errors.push(e)});
 await previews.refresh(p,{ifChanged:true});await previews.refresh(p,{ifChanged:true});assert.equal(calls.length,1);p.name='new';await previews.refresh(p,{ifChanged:true});assert.equal(calls.length,1);
 await previews.refresh(p);assert.equal(calls.length,2);assert.deepEqual(p.preview.request,calls[1]);assert.notEqual(p.preview.request,calls[1]);assert.deepEqual(JSON.parse(JSON.stringify(p.preview)).request,calls[1]);prompt='two';assert.equal(previews.state(p).status,'待更新');await previews.refresh(p,{ifChanged:true});assert.equal(calls.length,3);assert.equal(errors.length,0);
});
test('queued edits and deleted profiles never receive stale results or extra generation',async()=>{
 const p={...defaults,id:'a'},list=[p],jobs=[],requests=[];let release;
 const previews=createProfilePreviews({profiles:()=>list,library:()=>[],enqueue:run=>new Promise((resolve,reject)=>jobs.push(()=>run().then(resolve,reject))),generate:async req=>{requests.push(req);await new Promise(r=>release=r);return 'png';},saveImage:async()=>'/old.png',persist:async()=>{}});
 const first=previews.refresh(p);const same=previews.refresh(p);assert.equal(first,same);const start=jobs.shift()();await Promise.resolve();p.positive='new';release();await start;await first;assert.equal(p.preview,undefined);
 const queued=previews.refresh(p);list.length=0;await jobs.shift()();await queued;assert.equal(requests.length,1);
});
test('save failures keep the generated sample visible and can be saved without charging again',async()=>{
 const p={...defaults,id:'a'},errors=[];let calls=0;
 const previews=createProfilePreviews({profiles:()=>[p],library:()=>[],enqueue:run=>Promise.resolve().then(run),generate:async()=>{calls++;return 'png';},saveImage:async()=>'/preview.png',persist:async()=>{throw Error('offline');},onError:e=>errors.push(e)});
 await previews.refresh(p);assert.equal(p.preview.url,'/preview.png');assert.match(errors[0].message,/例图已生成/);assert.equal(previews.state(p).status,'例图未保存');await previews.refresh(p,{ifChanged:true});assert.equal(calls,1);
});

test('custom ordering persists and keeps the selected config, previews and parameters attached to their IDs',()=>{
 const a={...defaults,id:'a',name:'A',positive:'style a',preview:{url:'/a.png'}},b={...defaults,id:'b',name:'B',positive:'style b'},c={...defaults,id:'c',name:'C'};
 const settings={profiles:[a,b,c],active:1};assert.equal(moveProfile(settings,'a',1),true);assert.deepEqual(settings.profiles.map(p=>p.id),['b','a','c']);assert.equal(settings.profiles[settings.active],b);
 assert.equal(moveProfile(settings,'c',-1),true);assert.deepEqual(settings.profiles.map(p=>p.id),['b','c','a']);assert.equal(settings.profiles[settings.active],b);assert.equal(settings.profiles[2].preview.url,'/a.png');assert.equal(settings.profiles[2].positive,'style a');
 const restored=JSON.parse(JSON.stringify(settings));assert.deepEqual(restored.profiles.map(p=>p.id),['b','c','a']);assert.equal(restored.profiles[restored.active].id,'b');
 const before=JSON.stringify(settings);assert.equal(moveProfile(settings,'b',-1),false);assert.equal(moveProfile(settings,'a',1),false);assert.equal(moveProfile(settings,'unknown',1),false);assert.equal(JSON.stringify(settings),before);
});

test('reordering while an example is queued still attaches the result to the same profile without another generation',async()=>{
 const a={...defaults,id:'a'},b={...defaults,id:'b'},settings={profiles:[a,b],active:0},jobs=[];let calls=0;
 const previews=createProfilePreviews({profiles:()=>settings.profiles,library:()=>[],enqueue:run=>new Promise((resolve,reject)=>jobs.push(()=>run().then(resolve,reject))),generate:async()=>{calls++;return 'png';},saveImage:async()=>'/a.png',persist:async()=>{}});
 const pending=previews.refresh(a);moveProfile(settings,'a',1);await jobs.shift()();await pending;assert.equal(calls,1);assert.equal(a.preview.url,'/a.png');assert.equal(b.preview,undefined);assert.equal(settings.profiles[settings.active],a);
});

test('bulk removal preserves survivor previews and selection, and chooses the next neighbour if current is removed',()=>{
 const profiles=['a','b','c','d'].map(id=>({...defaults,id,name:id,preview:{url:'/'+id+'.png'}})),settings={profiles,active:2},before=JSON.stringify(settings);
 const plan=planProfileRemoval(settings,['a','d']);assert.deepEqual(plan.profiles.map(p=>p.id),['b','c']);assert.equal(plan.profiles[plan.active],profiles[2]);assert.equal(plan.profiles[0].preview.url,'/b.png');assert.equal(JSON.stringify(settings),before);
 const next=planProfileRemoval(settings,['b','c']);assert.equal(next.profiles[next.active].id,'d');assert.equal(planProfileRemoval({...settings,active:3},['d']).profiles[2].id,'c');
 for(const ids of [[],['missing'],['a','b','c','d']])assert.throws(()=>planProfileRemoval(settings,ids));assert.equal(JSON.stringify(settings),before);
});

test('slow preview persistence releases the generation queue and deduplicates until confirmed',async()=>{
    const p={...defaults,id:'a'};let queue=Promise.resolve(),release,started,generated=0;
    const saving=new Promise(resolve=>started=resolve),gate=new Promise(resolve=>release=resolve);
    const enqueue=run=>{const job=queue.then(run);queue=job.catch(()=>{});return job;};
    const previews=createProfilePreviews({profiles:()=>[p],library:()=>[],enqueue,
        generate:async()=>{generated++;return 'png';},saveImage:async()=>'/preview.png',persist:async()=>{started();await gate;}});
    const first=previews.refresh(p);await saving;
    assert.equal(previews.state(p).status,'例图已生成，保存中…');assert.equal(previews.state(p).busy,true);
    assert.equal(previews.refresh(p),first);assert.equal(previews.refresh(p,{ifChanged:true}),first);
    let next=false;await enqueue(async()=>{next=true;});assert.equal(next,true);assert.equal(generated,1);
    release();await first;assert.equal(previews.state(p).busy,false);assert.equal(previews.state(p).status,'');
});
test('preview generation and image storage have distinct progress and failures do not persist',async()=>{
    const p={...defaults,id:'a'},statuses=[],errors=[];let previews,writes=0;
    previews=createProfilePreviews({profiles:()=>[p],library:()=>[],enqueue:run=>Promise.resolve().then(run),
        generate:async()=>{statuses.push(previews.state(p).status);return 'png';},
        saveImage:async()=>{statuses.push(previews.state(p).status);throw Error('storage offline');},
        persist:async()=>writes++,onError:error=>errors.push(error)});
    await previews.refresh(p);assert.deepEqual(statuses,['生成中…','保存图片…']);assert.equal(writes,0);
    assert.equal(p.preview,undefined);assert.equal(previews.state(p).status,'例图未保存');assert.equal(errors.length,1);
});
test('a definite preview storage rejection is not retried automatically but can be explicitly retried',async()=>{
    const p={...defaults,id:'a'};let calls=0,generated=0;
    const previews=createProfilePreviews({profiles:()=>[p],library:()=>[],enqueue:run=>Promise.resolve().then(run),
        generate:async()=>{generated++;return 'png';},saveImage:async()=>{if(++calls===1)throw Error('storage unavailable');return '/retry.png';},persist:async()=>{}});
    await previews.refresh(p);assert.equal(previews.state(p).status,'例图未保存');
    await previews.refresh(p,{ifChanged:true});assert.equal(generated,1);assert.equal(calls,1);
    await previews.refresh(p);assert.equal(p.preview.url,'/retry.png');assert.equal(generated,2);assert.equal(calls,2);
});
