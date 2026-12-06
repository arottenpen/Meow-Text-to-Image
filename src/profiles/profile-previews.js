import {buildRequest} from '../core/core.js';
import {randomId} from '../platform/browser-crypto.js';
import {selectVibes} from '../vibe/vibe.js';

export const SAMPLE_PROMPT=`a  girl, (16-year-old:1.1),(flat breasts:0.7)

(white hair:1.3),  (waist-length hair:1.1),
(slightly messy hair:0.5), (long uneven bangs:1.3),(split bangs:1.1),hair down,

(face-framing strands clearly separated from main hair:1.3),

(Grey-blue eyes:1.2), ​:3,

(gray-blue striped sweater:1.3), Loose-fitting sweater,black shorts,(horizontal stripes:1.2),​(dark blue ribbon choker:0.4),`;
export function ensureProfileIds(profiles){
    // IDs route pending jobs; assigning one must never discard a saved image.
    // Explicit UI copies clear their own preview before they reach this helper.
    const used=new Set();for(const profile of profiles){if(!profile.id||used.has(profile.id))profile.id=randomId();used.add(profile.id);}
}
export function moveProfile(settings,id,offset){
    const list=settings.profiles,from=list.findIndex(profile=>profile.id===id),to=from+offset;
    if(from<0||![-1,1].includes(offset)||to<0||to>=list.length)return false;
    const active=list[settings.active],[profile]=list.splice(from,1);list.splice(to,0,profile);settings.active=Math.max(0,list.indexOf(active));return true;
}
export function planProfileRemoval(settings,ids){
    const selected=new Set(ids),removed=settings.profiles.filter(profile=>selected.has(profile.id));
    if(!selected.size)throw Error('请先勾选需要删除的串');
    if(removed.length!==selected.size)throw Error('所选配置已变化，请重新选择');
    const profiles=settings.profiles.filter(profile=>!selected.has(profile.id));
    if(!profiles.length)throw Error('至少保留一个配置');
    const current=settings.profiles[settings.active],before=settings.profiles.slice(0,settings.active).filter(profile=>!selected.has(profile.id)).length;
    return {profiles,removed,active:profiles.includes(current)?profiles.indexOf(current):Math.min(before,profiles.length-1)};
}
export function sampleRequest(profile,library=[],prompt=SAMPLE_PROMPT){
    if(typeof prompt!=='string'||!prompt.trim())throw Error('请填写例图提示词');
    const request=buildRequest({...profile,width:512,height:512,seed:246813579},prompt);
    request.vibes=selectVibes(profile,library,()=>0);return request;
}
export function sampleSignature(profile,library=[],prompt=SAMPLE_PROMPT){const request=sampleRequest(profile,library,prompt);request.vibes=request.vibes.map(({id,key,strength})=>({id,key,strength}));return JSON.stringify(request);}
const unconfirmed=()=>Object.assign(Error('例图保存尚未确认；可点击“找回例图”重新检查图库，不会重新生成。'),{source:'image-save',saveUnconfirmed:true});
async function waitForImage(run,timeout){
    let timer;
    try{return await Promise.race([Promise.resolve().then(run),new Promise((_,reject)=>{timer=setTimeout(()=>reject(unconfirmed()),timeout);})]);}
    finally{clearTimeout(timer);}
}
export function createProfilePreviews({profiles,library,prompt=()=>SAMPLE_PROMPT,onQueued=()=>{},enqueue,generate,saveImage,findImage,persist,onChange=()=>{},onError=()=>{}}){
    const jobs=new Map();
    const current=(id,signature)=>{const p=profiles().find(item=>item.id===id);try{return p&&sampleSignature(p,library(),prompt())===signature?p:null;}catch{return null;}};
    const targetFor=job=>jobs.get(job.id)===job&&current(job.id,job.signature);
    // A settings-only retry may keep an outdated example, but never claim a replacement.
    const linkedFor=job=>{const p=profiles().find(item=>item.id===job.id);return jobs.get(job.id)===job&&job.preview?.url&&p?.preview===job.preview?p:null;};
    const attach=(job,url)=>{
        const target=targetFor(job);if(!target)return false;
        target.preview={url,signature:job.signature,request:structuredClone(job.request),created:Date.now()};
        job.preview=target.preview;job.pendingImage=false;job.status='配置保存中…';onChange();return true;
    };
    const persistPreview=async job=>{
        if(!linkedFor(job))return;
        job.pendingConfig=true;job.configUnconfirmed=false;job.status='配置保存中…';onChange();
        try{await persist();job.pendingConfig=false;job.error='';job.saveUnconfirmed=false;job.saveFailed=false;job.configUnconfirmed=false;}
        catch(error){
            if(error?.saveUnconfirmed){job.configUnconfirmed=true;throw Object.assign(Error('例图已关联，但配置保存尚未确认；请重试保存配置，无需重新生成。'),{saveUnconfirmed:true});}
            throw Error('例图已关联，但配置保存失败；请重试保存配置，无需重新生成。');
        }
    };
    const recover=async job=>{
        if(!findImage||!targetFor(job))return false;
        job.status='正在找回例图…';onChange();
        let url;
        try{url=await waitForImage(()=>findImage(job.storage),10000);}catch{throw unconfirmed();}
        if(!targetFor(job))return false;
        if(!url)throw unconfirmed();
        return attach(job,url);
    };
    const finish=(job,promise)=>promise.catch(error=>{job.saveUnconfirmed=error?.saveUnconfirmed===true;job.error=String(error.message||error);onError(error);}).finally(()=>{job.busy=false;onChange();});
    const retryRecovery=job=>{
        if(job.busy)return job.promise;
        job.busy=true;
        job.promise=finish(job,recover(job).then(stored=>stored?persistPreview(job):undefined));
        return job.promise;
    };
    const retryPersistence=job=>{
        if(job.busy)return job.promise;
        if(!job.pendingConfig||!linkedFor(job))return Promise.resolve();
        job.busy=true;
        job.promise=finish(job,persistPreview(job));
        return job.promise;
    };
    return {
        state(profile){
            let job=jobs.get(profile.id);if(job?.pendingConfig&&linkedFor(job)!==profile)job=undefined;
            let fresh=false;try{fresh=profile.preview?.signature===sampleSignature(profile,library(),prompt());}catch{}
            let status=profile.preview?.url?(fresh?'':'待更新'):'';
            if(job?.busy)status=job.status;
            else if(job?.error){
                if(job.pendingConfig)status=job.configUnconfirmed?'配置保存待确认':'配置保存失败';
                else status=job.saveUnconfirmed?'保存待确认':job.saveFailed?'例图未保存':'生成失败';
            }
            return {url:profile.preview?.url,busy:!!job?.busy,recoverable:!!(findImage&&job?.pendingImage&&targetFor(job)),persistenceRetryable:!!job?.pendingConfig,status};
        },
        refresh(profile,{ifChanged=false,recoverOnly=false,persistOnly=false,scope}={}){
            if(!profiles().includes(profile))return Promise.resolve();
            const previous=jobs.get(profile.id);
            if(persistOnly)return previous?.pendingConfig?retryPersistence(previous):Promise.resolve();
            let signature,request;try{signature=sampleSignature(profile,library(),prompt());request=sampleRequest(profile,library(),prompt());}catch(error){onError(error);return Promise.resolve();}
            if(previous?.busy&&previous.signature===signature)return previous.promise;
            if(recoverOnly)return previous?.pendingImage&&previous.signature===signature&&findImage?retryRecovery(previous):Promise.resolve();
            if(ifChanged&&previous?.signature===signature&&previous.pendingConfig&&linkedFor(previous)===profile)return retryPersistence(previous);
            // Saving unchanged settings retries only the lookup, never generation/upload.
            if(ifChanged&&previous?.signature===signature&&previous.pendingImage&&findImage)return retryRecovery(previous);
            if(ifChanged&&previous?.signature===signature&&!previous.pendingConfig&&(
                previous.saveUnconfirmed&&!previous.saveFailed||previous.saveFailed&&!profile.preview?.url
            ))return Promise.resolve();
            if(ifChanged&&profile.preview?.url&&profile.preview.signature===signature){if(previous?.error){jobs.delete(profile.id);onChange();}return Promise.resolve();}
            if(!ifChanged)request.seed=Math.floor(Math.random()*4294967296);
            const job={id:profile.id,busy:true,status:'排队中',signature,request,storage:{folder:scope?.folder,name:`sample-${Date.now()}-${randomId()}`}};jobs.set(profile.id,job);onChange();onQueued();
            const valid=()=>{if(!targetFor(job))throw Error('配置已变化，例图已取消');return true;};
            job.promise=finish(job,enqueue(async()=>{
                if(!targetFor(job))return;
                job.status='生成中…';onChange();
                const data=await generate(request,{...scope,onStatus:status=>{job.status=status;onChange();}},valid);
                if(!targetFor(job))return;
                job.status='保存图片…';onChange();
                let url;
                try{url=await waitForImage(()=>saveImage(data,scope,job.storage.name),30000);}
                catch(error){
                    if(!error?.saveUnconfirmed){job.saveFailed=true;throw error;}
                    job.pendingImage=true;
                    if(findImage)return 'recover';
                    throw error;
                }
                return attach(job,url);
            }).then(async stored=>{
                // Both lookup and settings persistence happen outside the shared queue.
                if(stored==='recover')stored=await recover(job);
                if(stored)await persistPreview(job);
            }));
            return job.promise;
        },
    };
}
