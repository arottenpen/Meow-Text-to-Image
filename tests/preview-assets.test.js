import test from 'node:test';
import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {resolvePreviewAsset,assertPreviewAssets} from './support/preview-assets.mjs';

const root=resolve('fixture-repository');
test('preview assets resolve installed packages relative to the repository without host configuration',()=>{
    for(const [url,packagePath] of [
        ['/lib/jszip.min.js','jszip/dist/jszip.min.js'],
        ['/lib/showdown.js','showdown/dist/showdown.js'],
        ['/css/solid.min.css','@fortawesome/fontawesome-free/css/solid.min.css'],
        ['/webfonts/fa-solid-900.woff2','@fortawesome/fontawesome-free/webfonts/fa-solid-900.woff2'],
    ]){
        for(const directory of ['node_modules','docs/local/browser-fixtures/node_modules']){
            const expected=resolve(root,directory,packagePath);
            assert.equal(resolvePreviewAsset(url,{root,env:{},exists:path=>path===expected}),expected);
        }
    }
});
test('preview assets reuse local host fixtures without requiring exported environment variables',()=>{
    const expected=resolve(root,'docs/local/browser-host-assets/public/lib/jszip.min.js');
    assert.equal(resolvePreviewAsset('/lib/jszip.min.js',{root,env:{},exists:path=>path===expected}),expected);
});
test('explicit host and showdown paths take precedence and invalid overrides fail visibly',()=>{
    const host=resolve(root,'host'),zip=resolve(host,'public/lib/jszip.min.js'),showdown=resolve(root,'custom/showdown.js');
    assert.equal(resolvePreviewAsset('/lib/jszip.min.js',{root,env:{MIAO_ST_ROOT:host},exists:()=>true}),zip);
    assert.equal(resolvePreviewAsset('/lib/showdown.js',{root,env:{MIAO_ST_ROOT:host,MIAO_SHOWDOWN_PATH:showdown},exists:()=>true}),showdown);
    assert.throws(()=>resolvePreviewAsset('/lib/jszip.min.js',{root,env:{MIAO_ST_ROOT:host},exists:path=>path!==zip}),/jszip.*MIAO_ST_ROOT/);
    assert.throws(()=>resolvePreviewAsset('/lib/showdown.js',{root,env:{MIAO_SHOWDOWN_PATH:showdown},exists:path=>path!==showdown}),/MIAO_SHOWDOWN_PATH/);
});
test('missing assets and traversal requests cannot silently resolve to unrelated files',()=>{
    assert.throws(()=>resolvePreviewAsset('/lib/jszip.min.js',{root,env:{},exists:()=>false}),/资源缺失.*jszip/);
    assert.throws(()=>resolvePreviewAsset('/css/../../private.json',{root,env:{},exists:()=>true}),/未知/);
});
test('ZIP dependency preflight fails on the resource error before any UI generation wait',async()=>{
    let calls=0;
    await assert.rejects(assertPreviewAssets('http://127.0.0.1:1234',{fetchImpl:async(url,options)=>{
        calls++;assert.equal(url.pathname,'/lib/jszip.min.js');assert.ok(options.signal instanceof AbortSignal);
        return new Response('private fixture error body',{status:500});
    }}),error=>/jszip.*HTTP 500.*MIAO_ST_ROOT/.test(error.message)&&!error.message.includes('private fixture'));
    assert.equal(calls,1);
    await assertPreviewAssets('http://127.0.0.1:1234',{fetchImpl:async()=>new Response('fixture distribution')});
});
