import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {persistHostSettings,createSettingsPersistence} from '../src/platform/settings-save.js';
const turn=()=>new Promise(resolve=>setImmediate(resolve));

test('a host save that never settles times out, detaches its listener and allows the next save',async t=>{
    t.mock.timers.enable({apis:['setTimeout']});
    const source=new EventEmitter();let writes=0,rejectLate,outcome='pending';
    const persist=createSettingsPersistence({source,event:'saved',saveNow:()=>{
        writes++;
        if(writes===1)return new Promise((_,reject)=>{rejectLate=reject;});
        source.emit('saved');return Promise.resolve();
    }});
    const first=persist().then(()=>{outcome='saved';},error=>{outcome=error;});
    const second=persist();await turn();
    assert.equal(writes,1);assert.equal(source.listenerCount('saved'),1);
    t.mock.timers.tick(30000);await turn();
    assert.equal(outcome.saveUnconfirmed,true);assert.match(outcome.message,/确认超时/);
    await Promise.all([first,second]);assert.equal(writes,2);assert.equal(source.listenerCount('saved'),0);
    // Timing out stops waiting, not the underlying host call. Its late rejection is handled.
    rejectLate(Error('late fixture failure'));await turn();
});
test('a host confirmation event releases the save even when an async listener never settles',async t=>{
    t.mock.timers.enable({apis:['setTimeout']});
    const source=new EventEmitter();let outcome='pending',release;
    const pending=persistHostSettings({source,event:'saved',saveNow:()=>new Promise(resolve=>{release=resolve;})})
        .then(()=>{outcome='saved';},error=>{outcome=error;});
    await turn();source.emit('saved');await turn();
    assert.equal(outcome,'saved');assert.equal(source.listenerCount('saved'),0);
    release(true);await pending;await turn();assert.equal(outcome,'saved');
});
test('explicit host success works without an event; host false reports failure',async()=>{
    await persistHostSettings({saveNow:async()=>true});
    const source=new EventEmitter();
    await assert.rejects(persistHostSettings({source,event:'saved',saveNow:async()=>false}),/保存失败/);
    assert.equal(source.listenerCount('saved'),0);
});
test('save waits for host confirmation and releases its listener',async()=>{
    const source=new EventEmitter();let completed=false;
    await persistHostSettings({source,event:'saved',saveNow:async()=>{await Promise.resolve();source.emit('saved');completed=true;}});
    assert.ok(completed);assert.equal(source.listenerCount('saved'),0);
});
test('a swallowed host error never reports a successful save',async()=>{
    const source=new EventEmitter();
    for(const saveNow of [async()=>{},async()=>false,async()=>{throw Error('offline');}]){
        await assert.rejects(persistHostSettings({source,event:'saved',saveNow}));
        assert.equal(source.listenerCount('saved'),0);
    }
});

test('concurrent explicit saves receive separate confirmations and failure does not block retries',async()=>{
    const source=new EventEmitter(),releases=[];let writes=0,cancelled=0,fail=false;
    const persist=createSettingsPersistence({source,event:'saved',cancelPending:()=>cancelled++,saveNow:async()=>{
        writes++;await new Promise(resolve=>releases.push(resolve));
        if(fail)return false;source.emit('saved');
    }});
    const first=persist(),second=persist();await new Promise(resolve=>setImmediate(resolve));
    assert.equal(writes,1);assert.equal(cancelled,1);assert.equal(source.listenerCount('saved'),1);
    releases.shift()();await first;await new Promise(resolve=>setImmediate(resolve));
    assert.equal(writes,2);assert.equal(cancelled,2);assert.equal(source.listenerCount('saved'),1);
    fail=true;releases.shift()();await assert.rejects(second,/保存失败/);
    assert.equal(source.listenerCount('saved'),0);
    fail=false;const retry=persist();await new Promise(resolve=>setImmediate(resolve));
    releases.shift()();await retry;assert.equal(writes,3);assert.equal(source.listenerCount('saved'),0);
});
