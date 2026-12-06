import {existsSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const projectRoot=fileURLToPath(new URL('../../',import.meta.url));
// Only known fixture assets can be resolved; never turn a request path into an
// unrestricted filesystem lookup. Explicit overrides must not silently fall back.
export function resolvePreviewAsset(path,{root=projectRoot,env=process.env,exists=existsSync}={}){
    let hostPath,packagePath,override;
    if(path==='/lib/jszip.min.js'){
        hostPath='public/lib/jszip.min.js';packagePath='jszip/dist/jszip.min.js';
    }else if(path==='/lib/showdown.js'){
        hostPath='node_modules/showdown/dist/showdown.js';packagePath='showdown/dist/showdown.js';override=env.MIAO_SHOWDOWN_PATH;
    }else if(/^\/css\/(fontawesome|solid|brands)\.min\.css$/.test(path)){
        hostPath='public'+path;packagePath='@fortawesome/fontawesome-free'+path;
    }else if(/^\/webfonts\/fa-(solid-900|brands-400)\.woff2$/.test(path)){
        hostPath='public'+path;packagePath='@fortawesome/fontawesome-free'+path;
    }else throw Error('未知的预览资源路径');
    const candidates=override?[override]:env.MIAO_ST_ROOT?[resolve(env.MIAO_ST_ROOT,hostPath)]:[
        resolve(root,'node_modules',packagePath),
        resolve(root,'docs/local/browser-fixtures/node_modules',packagePath),
        resolve(root,'docs/local/browser-host-assets',hostPath),
    ];
    const found=candidates.find(exists);
    if(!found)throw Error(`预览测试资源缺失：${path}。请安装对应测试依赖或检查 MIAO_ST_ROOT${path==='/lib/showdown.js'?' / MIAO_SHOWDOWN_PATH':''}。`);
    return found;
}

// Check before entering a generation scenario, where a missing ZIP decoder would
// otherwise look like a save/favorites timeout. Do not dump response bodies.
export async function assertPreviewAssets(url,{paths=['/lib/jszip.min.js'],fetchImpl=fetch}={}){
    for(const path of paths){
        const response=await fetchImpl(new URL(path,url),{signal:AbortSignal.timeout(5000)});
        await response.arrayBuffer();
        if(!response.ok)throw Error(`预览测试依赖不可用：${path}（HTTP ${response.status}）。请检查测试依赖及 MIAO_ST_ROOT；尚未开始生成场景。`);
    }
}
