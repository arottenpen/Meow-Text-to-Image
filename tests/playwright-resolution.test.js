import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {loadPlaywright} from './support/playwright.mjs';

async function writeFixtureModule(file,marker){
    await mkdir(resolve(file,'..'),{recursive:true});
    await writeFile(file,`module.exports={marker:${JSON.stringify(marker)},chromium:{launch(){}}};\n`);
}

test('Playwright resolution prefers the repository adapter path',async()=>{
    const root=await mkdtemp(join(tmpdir(),'miao-playwright-root-'));
    try{
        await writeFile(join(root,'package.json'),'{}');
        await writeFixtureModule(join(root,'docs/local/playwright-nonroot.cjs'),'adapter');
        await writeFixtureModule(join(root,'docs/local/browser-deps/node_modules/playwright/index.js'),'local');
        await writeFixtureModule(join(root,'node_modules/playwright/index.js'),'installed');
        assert.equal(loadPlaywright({root,env:{},home:root}).marker,'adapter');
    }finally{await rm(root,{recursive:true,force:true});}
});

test('Playwright resolution falls back to a project-local package when no adapter exists',async()=>{
    const root=await mkdtemp(join(tmpdir(),'miao-playwright-local-'));
    try{
        await writeFile(join(root,'package.json'),'{}');
        await writeFixtureModule(join(root,'docs/local/browser-deps/node_modules/playwright/index.js'),'local');
        assert.equal(loadPlaywright({root,env:{},home:root}).marker,'local');
    }finally{await rm(root,{recursive:true,force:true});}
});

test('MIAO_PLAYWRIGHT_MODULE explicitly selects one adapter and does not silently fall back',async()=>{
    const root=await mkdtemp(join(tmpdir(),'miao-playwright-override-'));
    try{
        await writeFile(join(root,'package.json'),'{}');
        const adapter=join(root,'custom-adapter.cjs');
        await writeFixtureModule(adapter,'override');
        assert.equal(loadPlaywright({root,env:{MIAO_PLAYWRIGHT_MODULE:adapter},home:root}).marker,'override');
        assert.throws(()=>loadPlaywright({root,env:{MIAO_PLAYWRIGHT_MODULE:join(root,'missing.cjs')},home:root}),/无法解析 Playwright/);
    }finally{await rm(root,{recursive:true,force:true});}
});
