import {createRequire} from 'node:module';
import {homedir} from 'node:os';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const projectRoot=fileURLToPath(new URL('../../',import.meta.url));

// Resolve from the repository, even when Node is invoked from another directory.
// An explicit override is authoritative; broken installed modules must fail visibly.
export function loadPlaywright({root=projectRoot,env=process.env,home=homedir()}={}){
    const require=createRequire(resolve(root,'package.json'));
    const override=env.MIAO_PLAYWRIGHT_MODULE;
    const candidates=override?[override]:[
        resolve(root,'docs/local/playwright-nonroot.cjs'),
        resolve(root,'docs/local/browser-deps/node_modules/playwright'),
        'playwright',
        resolve(home,'.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright'),
    ];
    for(const candidate of candidates){
        let modulePath;
        try{modulePath=require.resolve(candidate);}
        catch(error){
            if(error.code==='MODULE_NOT_FOUND'&&!override)continue;
            throw new Error(`无法解析 Playwright：${candidate}。请检查 MIAO_PLAYWRIGHT_MODULE。`,{cause:error});
        }
        let playwright;
        try{playwright=require(modulePath);}
        catch(error){throw new Error(`无法加载 Playwright：${modulePath}。请检查该模块及其依赖。`,{cause:error});}
        if(typeof playwright?.chromium?.launch!=='function')throw new Error(`Playwright 模块缺少 chromium.launch：${modulePath}`);
        return playwright;
    }
    throw new Error(`未找到 Playwright。请安装 playwright，或设置 MIAO_PLAYWRIGHT_MODULE 指向模块或启动适配器。已尝试：\n${candidates.join('\n')}`);
}
