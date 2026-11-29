import {applyNovelAIPresets,resolvePresetId} from '../novelai/novelai-presets.js';
import {parseCharacterPrompt,parseNegativeCharacterPrompt,splitPromptParts,supportsCharacterPrompts} from '../prompts/character-prompts.js';
export const defaults = {name:'默认',positive:'best quality, masterpiece',positiveSuffix:'',negative:'lowres, bad anatomy, text, watermark',qualityPreset:'standard',ucPreset:'heavy',model:'nai-diffusion-4-5-full',sampler:'k_euler_ancestral',scheduler:'karras',width:512,height:512,steps:20,scale:5,seed:-1,varietyBoost:false,vibeMode:'multiple',vibeEnabled:true};
export function supportsVarietyBoost(model){return ['nai-diffusion-3','nai-diffusion-furry-3','nai-diffusion-4-full','nai-diffusion-4-curated-preview','nai-diffusion-4-5-full','nai-diffusion-4-5-curated'].includes(model);}
export function varietyBoostSigma(request){
    if(request.variety_boost!==true||!supportsVarietyBoost(request.model))return null;
    // Match SillyTavern's NovelAI endpoint, including its resolution scaling.
    return Math.sqrt(request.width*request.height/1011712)*(request.model.includes('nai-diffusion-4-5')?58:19);
}
export function normalizeProfile(profile) {
    const merged={...defaults,...profile};
    merged.positive=[merged.positive,merged.artists].filter(v=>typeof v==='string'&&v.trim()).map(v=>v.trim()).join(',\n');
    merged.positiveSuffix=typeof merged.positiveSuffix==='string'?merged.positiveSuffix:'';
    merged.qualityPreset=resolvePresetId(merged.model,'quality',merged.qualityPreset);
    merged.ucPreset=resolvePresetId(merged.model,'uc',merged.ucPreset);
    delete merged.artists;
    return merged;
}
export function imageURL(folder,name) {
    validateFolder(folder);
    if(!imageDay(name))throw new Error('不是可管理的生成图片');
    return `/user/images/${encodeURIComponent(folder)}/${encodeURIComponent(name)}`;
}
// The last floor must itself be an assistant reply. Never fall back to older tags.
export function latestImageMessage(chat) {
    const message = chat.at(-1);
    return message && !message.is_user && !message.is_system ? message : null;
}
export function canAutoGenerate(chat, message, mode, streaming = false) {
    return latestImageMessage(chat) === message && (mode === 'stream' || (mode === 'auto' && !streaming));
}
export function validateFolder(value) {
    if(typeof value!=='string'||!value.trim()||value.length>64||!/^[\p{L}\p{N}_ -]+$/u.test(value))throw new Error('目录名可用中英文、数字、空格、短横线和下划线，最多 64 字；不支持绝对路径');
    return value.trim();
}
export function imageTimestamp(filename) {
    const match=/^(?:miao|test|sample|favorite)-(\d{13})(?:-[\da-f-]+)?\.(?:png|jpg|webp)$/i.exec(filename);
    if(!match)return null;
    return Number(match[1]);
}
export function compareImagesNewest(a,b){return (imageTimestamp(b.name)??0)-(imageTimestamp(a.name)??0)||b.name.localeCompare(a.name);}
export function imageDay(filename) {
    const timestamp=imageTimestamp(filename);if(timestamp===null)return null;
    const date=new Date(timestamp);
    if(!Number.isFinite(date.getTime()))return null;
    return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`;
}
export function parseBlocks(text, pattern = delimiterPattern('image###','###')) {
    const regex = new RegExp(pattern, 'gi');
    return [...String(text).matchAll(regex)].filter(m => m[1]?.trim()).map((m, index) => ({index, raw:m[0], prompt:m[1].trim(), start:m.index}));
}
// Markdown may split lines into paragraphs, or consume a hash-only closing line.
// Keep offsets into the rendered text so a DOM Range replaces the original spot.
export function renderedBlockRange(text,raw,startTag,endTag){
    const exact=text.indexOf(raw);if(exact>=0)return {start:exact,end:exact+raw.length};
    const offsets=[];let compact='';
    for(let i=0;i<text.length;i++)if(!/\s/.test(text[i])){compact+=text[i];offsets.push(i);}
    const stripMarkdown=value=>String(value)
        .replace(/!\[([^\]]*)\]\([^)]*\)/g,'$1')
        .replace(/\[([^\]]+)\]\([^)]*\)/g,'$1')
        .replace(/<!--[\s\S]*?-->/g,'')
        .replace(/<\/?[A-Za-z][^>]*>/g,'')
        .replace(/`{1,3}|\*{2}|_{2}|~~/g,'');
    const find=value=>{
        const candidates=[String(value),stripMarkdown(value)];
        for(const candidate of candidates){
            const needle=candidate.replace(/\s/g,'');if(!needle)continue;
            const at=compact.indexOf(needle);if(at>=0)return {start:offsets[at],end:offsets[at+needle.length-1]+1};
        }
        return null;
    };
    const full=find(raw);if(full)return full;
    if(/^#{1,6}$/.test(endTag)&&raw.startsWith(startTag)&&raw.endsWith(endTag)){
        const body=find(raw.slice(0,-endTag.length));
        if(body){
            // Markdown may leave one or two hashes from a longer closing line.
            const tail=text.slice(body.end).match(/^\s*(#{1,6})(?=\s|$)/);
            if(tail&&tail[1].length<=endTag.length)body.end+=tail[0].length;
            return body;
        }
    }
    return null;
}
// Mask rather than remove: offsets still point into the original message.
export function maskReasoning(text, configured={}) {
    let value=String(text??'');
    // Instructions in comments can mention an opening reasoning tag literally.
    value=value.replace(/<!--[\s\S]*?(?:-->|$)/g,match=>match.replace(/[^\r\n]/g,' '));
    const maskPair=(prefix,suffix)=>{
        let cursor=0;
        while(cursor<value.length){
            const start=value.indexOf(prefix,cursor);if(start<0)break;
            let end=value.length;
            if(suffix){
                let position=start+prefix.length,depth=1;
                while(position<value.length){
                    const close=value.indexOf(suffix,position),nested=prefix===suffix?-1:value.indexOf(prefix,position);
                    if(close<0)break;
                    if(nested>=0&&nested<close){depth++;position=nested+prefix.length;}
                    else{position=close+suffix.length;if(--depth===0){end=position;break;}}
                }
            }
            value=value.slice(0,start)+value.slice(start,end).replace(/[^\r\n]/g,' ')+value.slice(end);
            cursor=end;
        }
    };
    // Mask outer reasoning first so tags inside it cannot open a second range.
    const outerPairs=[['<think>','</think>'],['<thinking>','</thinking>'],['<analysis>','</analysis>'],['<reasoning>','</reasoning>']];
    if(configured.prefix?.trim())outerPairs.unshift([configured.prefix,configured.suffix||'']);
    for(const [prefix,suffix] of outerPairs)maskPair(prefix,suffix);
    // imgthink tags are reasoning too, but only when they remain visible.
    maskPair('<imgthink>','</imgthink>');
    maskPair('<imagethink>','</imagethink>');
    return value;
}
export function pageItems(items,page=0,size=24){
    const pages=Math.max(1,Math.ceil(items.length/size)),current=Math.max(0,Math.min(pages-1,page));
    return {items:items.slice(current*size,(current+1)*size),page:current,pages,total:items.length};
}
export function parseBodyBlocks(text,pattern,format={}){
    const original=String(text??''),previous=parseBlocks(original,pattern);
    return parseBlocks(maskReasoning(original,format),pattern)
        .filter(b=>original.slice(b.start,b.start+b.raw.length)===b.raw)
        .map((b,bodyIndex)=>({...b,bodyIndex,index:previous.find(old=>old.start===b.start)?.index??b.index}));
}
export const sizePresets=[{name:'方图',width:1024,height:1024},{name:'竖图',width:832,height:1216},{name:'横图',width:1216,height:832}];
export function delimiterPattern(start,end) {
    if(typeof start!=='string'||typeof end!=='string'||!start||!end)throw new Error('起始标签和结束标签都要填写喵');
    const escape=value=>value.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
    // Never use the closing portion of a NEW opening tag to close an older one.
    return `${escape(start)}((?:(?!${escape(start)})[\\s\\S])*?)${escape(end)}`;
}
export function buildRequest(profile, prompt) {
    const p = normalizeProfile(profile);
    for (const key of ['width','height']) if (!Number.isInteger(+p[key]) || +p[key]<64 || +p[key]>2048 || +p[key]%64) throw new Error('宽高须为 64～2048 的 64 倍数');
    if (+p.width * +p.height > 2097152) throw new Error('画布总像素不能超过 2097152');
    if (!Number.isInteger(+p.steps) || +p.steps<1 || +p.steps>50) throw new Error('步数须为 1～50');
    if (!Number.isFinite(+p.scale) || +p.scale<0 || +p.scale>10) throw new Error('Guidance 须为 0～10');
    if (!Number.isInteger(+p.seed) || +p.seed < -1 || +p.seed > 4294967295) throw new Error('种子须为 -1 或 0～4294967295');
    if(supportsCharacterPrompts(p.model)){
        for(const [label,text] of [['前置',p.positive],['后置',p.positiveSuffix]])if(splitPromptParts(text).length>1)throw Error(`${label}提示词只支持全局描述，请把角色分组写在场景中`);
    }
    const scene=parseCharacterPrompt(prompt,p.model),negativeScene=supportsCharacterPrompts(p.model)?parseNegativeCharacterPrompt(p.negative,scene.characters.length):{base:p.negative,characters:[]},positive=[p.positive,scene.base,p.positiveSuffix].map(s=>s.trim()).filter(Boolean).map(s=>s.endsWith(',')?s:`${s},`).join('\n');
    const prepared=applyNovelAIPresets(p,positive,negativeScene.base,[positive,...scene.characters].join("\n"));
    return {prompt:prepared.prompt,negative_prompt:prepared.negative,character_prompts:scene.characters,negative_character_prompts:negativeScene.characters,model:p.model,sampler:p.sampler,scheduler:p.scheduler,width:+p.width,height:+p.height,steps:+p.steps,scale:+p.scale,seed:+p.seed<0?Math.floor(Math.random()*4294967296):+p.seed,sm:false,sm_dyn:false,upscale_ratio:1,decrisper:false,variety_boost:p.varietyBoost===true&&supportsVarietyBoost(p.model)};
}
