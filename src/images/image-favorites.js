import {localImagePath} from './image-thumbnails.js';

// Keep origin-independent, encoded URLs: host changes and query strings must not
// change an image's identity, while #, %, spaces and non-ASCII names stay valid.
export function createImageFavorites({settings,persist,base=globalThis.location?.href,onChange=()=>{}}){
    const key=url=>localImagePath(url,base).split('/').map(encodeURIComponent).join('/');
    const pending=new Set(),removing=new Set(),jobs=new Map();
    const stored=()=>new Set((Array.isArray(settings.imageFavorites)?settings.imageFavorites:[]).flatMap(url=>{try{return [key(url)];}catch{return [];}}));
    const write=(path,enabled)=>{const paths=stored();if(enabled)paths.add(path);else paths.delete(path);settings.imageFavorites=[...paths];};
    const list=()=>[...new Set([...stored(),...removing])];
    const state=url=>{
        try{const path=key(url);return {supported:true,favorite:stored().has(path)||removing.has(path),pending:pending.has(path),busy:jobs.has(path)};}
        catch{return {supported:false,favorite:false,pending:false,busy:false};}
    };
    function set(url,enabled){
        const path=key(url);
        if(jobs.has(path))return jobs.get(path);
        if(!enabled&&stored().has(path))removing.add(path);
        write(path,enabled);pending.add(path);
        const job=Promise.resolve().then(persist).then(()=>{pending.delete(path);},()=>{
            // Fail closed: an unconfirmed cancellation must never unlock deletion.
            write(path,true);
            throw Error(enabled?'图片收藏保存未确认，当前页面已保护此图。请点击“重试保存收藏”，确认成功后再刷新。':'取消收藏保存未确认，仍保留图片保护。请重试保存收藏后再取消。');
        }).finally(()=>{removing.delete(path);jobs.delete(path);onChange();});
        jobs.set(path,job);onChange();return job;
    }
    return {list,state,protects:url=>state(url).favorite,set,toggle:url=>{const current=state(url);return set(url,current.pending||!current.favorite);}};
}
