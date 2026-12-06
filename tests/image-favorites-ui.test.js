import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {loadPlaywright} from './support/playwright.mjs';

test('standalone image favorites protect all deletion entrances on ST and TT mobile',{timeout:120000},async()=>{
    const {chromium}=loadPlaywright();
    const server=spawn(process.execPath,['tests/preview-server.mjs'],{env:{...process.env,MIAO_PREVIEW_PORT:'0'},stdio:['ignore','pipe','pipe']});let browser;
    try{
        const url=await new Promise((resolve,reject)=>{
            const timer=setTimeout(()=>reject(Error('隔离预览启动超时')),10000);
            server.stdout.on('data',data=>{const match=String(data).match(/http:\/\/[^\s]+/);if(match){clearTimeout(timer);resolve(match[0]);}});
            server.on('exit',()=>{clearTimeout(timer);reject(Error('隔离预览启动失败'));});
        });
        browser=await chromium.launch({channel:process.env.MIAO_BROWSER_CHANNEL||'chrome',headless:true});
        for(const tt of [false,true]){
            const page=await browser.newPage({viewport:{width:375,height:800}}),errors=[];
            page.on('pageerror',error=>errors.push(error.message));
            if(!tt)await page.route('**/scripts/popup.js',async route=>{
                const response=await route.fetch(),source=await response.text();
                assert.ok(source.includes('return window.preview.confirmResult??1;'));
                await route.fulfill({response,body:source.replace('return window.preview.confirmResult??1;','return new Promise(resolve=>{window.preview.nativeConfirmText=content.textContent;window.preview.resolveNativeConfirm=resolve;});')});
            });
            await page.goto(url+'/?settings-smoke&manual-delete'+(tt?'&tt':''));await page.locator('#miao-nai-menu').waitFor();
            const names=await page.evaluate(()=>{
                const p=window.preview,old=Date.now()-10*86400000;
                const names={chat:'miao-1792737847709.png',favorite:`miao-${old}-aa.png`,retry:`miao-${old}-bb.png`,normal:`miao-${old}-cc.png`};
                p.files=Object.values(names);p.imageWrites=[];p.settings.promptFavoritesEnabled=false;return names;
            });
            const waitForConfirm=()=>tt?page.locator('.miao-confirmation-layer').waitFor():page.waitForFunction(()=>typeof window.preview.resolveNativeConfirm==='function');
            const confirm=()=>tt?page.locator('[data-action=confirm]').click():page.evaluate(()=>{window.preview.resolveNativeConfirm(1);delete window.preview.resolveNativeConfirm;});
            const chat=page.locator('.miao-image-card').first();await chat.locator(':scope > img').press('Enter');
            await chat.locator('.miao-image-favorite').click();await chat.getByRole('button',{name:'★ 取消收藏',exact:true}).waitFor();
            assert.equal(await page.evaluate(()=>window.preview.settings.promptFavorites?.length||0),0);
            // Chat deletion must be refused without opening a destructive confirmation.
            const protectedAttempt=async click=>{
                const before=await page.evaluate(()=>window.miaoTestToasts.length),confirms=await page.evaluate(()=>window.preview.nativeConfirms||0);await click();
                await page.waitForFunction(count=>window.miaoTestToasts.length>count,before);
                assert.equal(await page.locator('.miao-confirmation-layer').count(),0);
                assert.equal(await page.evaluate(()=>window.preview.nativeConfirms||0),confirms);
            };
            await protectedAttempt(()=>chat.getByRole('button',{name:'删除当前图',exact:true}).click());
            await page.locator('#miao-nai-menu').click();await page.locator('.miao-overview').getByRole('button',{name:'图库',exact:true}).click();
            const tile=name=>page.locator('.miao-history-tile').filter({has:page.getByAltText(name,{exact:true})});
            await tile(names.favorite).waitFor();assert.equal(await tile(names.chat).locator('.miao-image-favorite').textContent(),'★ 取消收藏');
            assert.equal(await page.getByRole('button',{name:'收藏提示词',exact:true}).count(),0);
            await tile(names.favorite).locator('.miao-image-favorite').click();await tile(names.favorite).getByRole('button',{name:'★ 取消收藏',exact:true}).waitFor();
            // Failed persistence keeps protection and an actionable retry, even after reopening the panel.
            await page.evaluate(()=>window.preview.failSettingsSave=true);
            await tile(names.retry).locator('.miao-image-favorite').click();await tile(names.retry).getByRole('button',{name:'重试保存收藏',exact:true}).waitFor();
            if(!tt)await page.getByRole('button',{name:'完成',exact:true}).click();
            await page.getByRole('button',{name:'关闭设置',exact:true}).click();await page.locator('#miao-nai-menu').click();
            await page.locator('.miao-overview').getByRole('button',{name:'图库',exact:true}).click();
            await tile(names.retry).getByRole('button',{name:'重试保存收藏',exact:true}).waitFor();
            await page.evaluate(()=>window.preview.failSettingsSave=false);
            await tile(names.retry).locator('.miao-image-favorite').click();await tile(names.retry).getByRole('button',{name:'★ 取消收藏',exact:true}).waitFor();
            for(const width of [320,375,1280]){
                await page.setViewportSize({width,height:800});
                assert.ok(await page.locator('.miao-panel-body').evaluate(n=>n.scrollWidth-n.clientWidth)<=1);
                const metrics=await tile(names.favorite).locator('.miao-image-favorite').evaluate(n=>({width:n.clientWidth,scroll:n.scrollWidth,height:n.getBoundingClientRect().height}));
                assert.ok(metrics.scroll<=metrics.width+1&&metrics.height>=44,JSON.stringify(metrics));
            }
            await page.setViewportSize({width:375,height:800});
            await page.getByRole('button',{name:'清理 3 天外',exact:true}).click();await waitForConfirm();
            assert.match(tt?await page.locator('.miao-confirmation-message').textContent():await page.evaluate(()=>window.preview.nativeConfirmText),/删除 1 张图片/);
            await confirm();await page.waitForFunction(name=>!window.preview.files.includes(name),names.normal);
            await tile(names.normal).waitFor({state:'detached'});
            await page.waitForFunction(()=>[...document.querySelectorAll('button')].some(b=>b.textContent==='清理 3 天外'&&!b.disabled));
            // Per-date cleanup and multi-select share the same protection, not just retention.
            await protectedAttempt(()=>tile(names.favorite).locator('xpath=ancestor::section[contains(@class,"miao-date-group")]').getByRole('button',{name:'清理',exact:true}).click());
            await page.getByRole('button',{name:'多选',exact:true}).click();
            await tile(names.favorite).locator('.miao-history-pick input').check();await tile(names.chat).locator('.miao-history-pick input').check();
            await protectedAttempt(()=>page.getByRole('button',{name:'删除选中图片',exact:true}).click());
            await page.getByRole('button',{name:'取消选择',exact:true}).click();
            // Viewer navigates between independent states and must target the currently displayed URL.
            await tile(names.favorite).locator('a').click();const viewer=page.locator('.miao-image-viewer-dialog');await viewer.waitFor();
            await viewer.locator('.miao-image-viewer>img').click();await viewer.getByRole('button',{name:'★ 取消收藏',exact:true}).waitFor({state:'visible'});
            await protectedAttempt(()=>viewer.getByRole('button',{name:'删除图片',exact:true}).click());
            await viewer.locator('.miao-image-favorite').click();await viewer.getByRole('button',{name:'☆ 收藏图片',exact:true}).waitFor();
            await viewer.getByRole('button',{name:'删除图片',exact:true}).click();await waitForConfirm();
            await confirm();await page.waitForFunction(name=>!window.preview.files.includes(name),names.favorite);
            await viewer.locator('.miao-image-favorite[aria-pressed=true]').waitFor();
            assert.equal(await viewer.locator('.miao-image-favorite').getAttribute('aria-pressed'),'true');
            assert.deepEqual((await page.evaluate(()=>window.preview.files)).sort(),[names.chat,names.retry].sort());
            assert.equal(await page.evaluate(()=>window.preview.calls.length),0);assert.equal(await page.evaluate(()=>window.preview.imageWrites.length),0);
            assert.deepEqual(errors,[]);await page.close();
        }
    }finally{await browser?.close();server.kill('SIGTERM');}
});