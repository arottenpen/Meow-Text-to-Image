import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {loadPlaywright} from './support/playwright.mjs';

// Real browser scrolling with fixture images only; no NAI or encoding requests.
test('48 image floors stay windowed without thumbnails or scroll jumps on ST/TT and document/nested scrolling',{timeout:150000},async()=>{
    const {chromium}=loadPlaywright(),server=spawn(process.execPath,['tests/preview-server.mjs'],{env:{...process.env,MIAO_PREVIEW_PORT:'0'},stdio:['ignore','pipe','pipe']});let browser;
    try{
        const url=await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('preview timeout')),10000);server.stdout.on('data',data=>{const match=String(data).match(/http:\/\/[^\s]+/);if(match){clearTimeout(timer);resolve(match[0]);}});server.on('exit',()=>{clearTimeout(timer);reject(Error('preview failed'));});});
        browser=await chromium.launch({channel:process.env.MIAO_BROWSER_CHANNEL||'chrome',headless:true});
        for(const [format,tt,nested] of [['png',false,false],['jpg',false,true],['png',true,true],['jpg',true,false]]){
            const page=await browser.newPage({viewport:{width:390,height:844},hasTouch:true,isMobile:true});page.setDefaultTimeout(10000);
            const errors=[],requests=[];page.on('pageerror',error=>errors.push(error.message));page.on('request',req=>{if(req.url().includes('/user/images/'))requests.push(req.url());});
            await page.goto(url+'/?settings-smoke'+(tt?'&tt':''));await page.locator('#miao-nai-menu').waitFor();
            await page.evaluate(async({format,nested})=>{
                const p=window.preview;p.settings.exportFormat=format;
                document.getElementById('report').hidden=true;
                const chat=document.getElementById('chat');if(nested)chat.style.cssText='height:600px;overflow:auto;';
                p.chat.splice(0,p.chat.length,...Array.from({length:48},(_,i)=>{
                    const [width,height,suffix]=[[1216,832,''],[832,1216,'-bbbb'],[1024,1024,'-aaaa']][i%3],prompt='window fixture '+i;
                    return {name:'Window fixture',mes:'<p>Fixture floor '+i+'</p>image###'+prompt+'###',miao_nai_image_swipes:{0:{['body:0:'+prompt]:{url:'/user/images/miao-nai/miao-'+(1792737847709-i*3600000)+suffix+'.png',request:{width,height},profileName:'Fixture'}}}};
                }));
                chat.innerHTML=p.chat.map((m,i)=>'<div class="mes" mesid="'+i+'"><div class="mes_text">'+m.mes+'</div></div>').join('');
                await p.emit('CHAT_CHANGED');
            },{format,nested});
            const first=page.locator('[mesid="0"] .miao-image-card>img'),middle=page.locator('[mesid="24"] .miao-image-card>img');
            await page.waitForFunction(()=>document.querySelector('[mesid="0"] .miao-image-card>img')?.dataset.miaoLoadState==='ready');
            assert.equal(await page.locator('.miao-image-card>img').count(),48);
            const sourceCount=()=>page.locator('.miao-image-card>img[src]').count();
            assert.ok(await sourceCount()<=12,'initial history must not fetch all floors');
            assert.equal(await middle.getAttribute('src'),null);assert.ok(!requests.some(value=>value.includes('miao-'+(1792737847709-24*3600000))));
            const heights=await page.locator('.miao-image-card>img').evaluateAll(images=>images.map(image=>image.getBoundingClientRect().height));
            assert.ok(heights.every(height=>height>100),'unloaded floors must reserve image height');
            const originalSrc=await first.getAttribute('src');assert.ok(originalSrc.endsWith('.'+format));
            await middle.evaluate(image=>image.scrollIntoView({block:'center'}));
            const top=await middle.evaluate(image=>image.getBoundingClientRect().top);
            await page.waitForFunction(()=>document.querySelector('[mesid="24"] .miao-image-card>img')?.dataset.miaoLoadState==='ready'&&document.querySelector('[mesid="0"] .miao-image-card>img')?.dataset.miaoLoadState==='suspended');
            assert.equal(await first.getAttribute('src'),null);assert.ok(await sourceCount()<=12,'old image sources are removed after scrolling away');
            assert.ok(Math.abs((await middle.evaluate(image=>image.getBoundingClientRect().top))-top)<2,'decoding/parking must not shift the reading position');
            const nextHeights=await page.locator('.miao-image-card>img').evaluateAll(images=>images.map(image=>image.getBoundingClientRect().height));
            heights.forEach((height,i)=>assert.ok(Math.abs(height-nextHeights[i])<2,'stable floor '+i));
            await first.evaluate(image=>image.scrollIntoView({block:'center'}));
            await page.waitForFunction(()=>document.querySelector('[mesid="0"] .miao-image-card>img')?.dataset.miaoLoadState==='ready');
            assert.equal(await first.getAttribute('src'),originalSrc,'returning restores the same full-resolution source');
            // A detached chat must not keep images loaded or receive stale completions.
            await page.evaluate(()=>{window.oldChat=document.getElementById('chat');window.oldChat.replaceWith(window.oldChat.cloneNode(true));});
            await page.waitForFunction(()=>[...window.oldChat.querySelectorAll('img[data-miao-chat-viewport]')].every(image=>!image.hasAttribute('src')));
            await page.waitForFunction(()=>document.querySelector('[mesid="0"] .miao-image-card>img')?.dataset.miaoLoadState==='ready');
            assert.ok(!requests.some(value=>value.includes('thumbnails')));assert.equal(await page.evaluate(()=>window.preview.calls.length),0);
            assert.ok(await page.evaluate(()=>(window.preview.imageWrites||[]).every(item=>item.folder==='miao-nai-jpg')),'no thumbnail output');
            if(format==='png')assert.equal(await page.evaluate(()=>(window.preview.imageWrites||[]).length),0,'PNG browsing must not encode or save anything');
            assert.deepEqual(errors,[]);await page.close();
        }
    }finally{await browser?.close();server.kill();}
});