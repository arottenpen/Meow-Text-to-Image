import {randomId} from '../platform/browser-crypto.js';
const regexFamily=name=>/^喵喵文生图[1-4]-/.test(name||'')?name.replace(/-\d{4}$/,''):null;
export function mergeRegexRules(existing,incoming,makeId=randomId){
    const list=Array.isArray(incoming)?incoming:[incoming];
    for(const rule of list)if(!rule||typeof rule.findRegex!=='string'||!rule.findRegex||typeof rule.replaceString!=='string')throw Error('不是有效的酒馆正则文件');
    let merged=structuredClone(existing);
    for(const rule of list){
        const family=regexFamily(rule.scriptName);
        const matches=merged.map((item,index)=>({item,index})).filter(({item})=>rule.id&&item.id===rule.id||rule.scriptName&&item.scriptName===rule.scriptName||family&&regexFamily(item.scriptName)===family);
        const replacement={...structuredClone(rule),id:matches[0]?.item.id||rule.id||makeId()};
        if(!matches.length){merged.push(replacement);continue;}
        const first=matches[0].index,duplicates=new Set(matches.slice(1).map(({index})=>index));
        merged=merged.map((item,index)=>index===first?replacement:item).filter((_,index)=>!duplicates.has(index));
    }
    return merged;
}
