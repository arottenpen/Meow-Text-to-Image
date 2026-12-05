// Explicit saves must each receive their own host acknowledgement.
export function createSettingsPersistence(options){
    let pending=Promise.resolve();
    return ()=>{
        const job=pending.then(()=>{
            options.cancelPending?.();
            return persistHostSettings(options);
        });
        pending=job.catch(()=>{});return job;
    };
}
// SillyTavern reports success by event; TT also returns false on failure.
export async function persistHostSettings({saveNow,source,event,timeoutMs=30000}){
    let confirmed=false,timer,resolveEvent;
    const saved=()=>{confirmed=true;resolveEvent?.({kind:'event'});};
    if(event)source.on(event,saved);
    try{
        const outcome=await Promise.race([
            Promise.resolve().then(()=>saveNow()).then(result=>({kind:'result',result})),
            event?new Promise(resolve=>{resolveEvent=resolve;if(confirmed)resolve({kind:'event'});}):new Promise(()=>{}),
            new Promise((_,reject)=>{timer=setTimeout(()=>reject(Object.assign(Error('配置保存确认超时，结果尚未确认，请再次保存配置'),{saveUnconfirmed:true})),timeoutMs);}),
        ]);
        if(outcome.kind==='event')return;
        if(outcome.result===false||(!confirmed&&outcome.result!==true))throw Error('保存失败，请重试');
    }finally{clearTimeout(timer);if(event)source.removeListener(event,saved);}
}
