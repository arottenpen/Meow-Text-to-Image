const MODERN_MODEL=/^nai-diffusion-(?:4|5)(?:-|$)/;
const V5_MODEL=/^nai-diffusion-5(?:-|$)/;
const V4_MODEL=/^nai-diffusion-4(?:-|$)/;

export function characterPromptLimit(model){
    if(V5_MODEL.test(String(model||'')))return 22;
    if(V4_MODEL.test(String(model||'')))return 6;
    return 0;
}
export function supportsCharacterPrompts(model){return MODERN_MODEL.test(String(model||''));}

// NovelAI uses ||...|| for a random prompt expression. A single | inside
// that expression is text, while a single | outside it separates characters.
export function splitPromptParts(text){
    const value=String(text??''),parts=[],buffer=[];let random=false;
    for(let index=0;index<value.length;index++){
        const char=value[index];
        if(char==='|'&&value[index+1]==='|'){
            if(random){random=false;buffer.push('||');index++;continue;}
            if(value.indexOf('||',index+2)>=0){random=true;buffer.push('||');index++;continue;}
        }
        if(char==='|'&&value[index+1]==='|'&&!random)throw Error('随机提示词的双竖线未闭合，请补齐 ||...||');
        if(char==='|'&&!random){parts.push(buffer.join('').trim());buffer.length=0;continue;}
        buffer.push(char);
    }
    parts.push(buffer.join('').trim());return parts;
}

export function parseCharacterPrompt(text,model){
    const value=String(text??'').trim(),parts=splitPromptParts(value),characters=parts.slice(1);
    if(!supportsCharacterPrompts(model)||parts.length===1)return {base:value,characters:[],hasGroups:false,parts:[value]};
    if(characters.some(part=>!part))throw Error('角色提示槽不能为空，请删除多余分隔符或填写角色描述');
    const limit=characterPromptLimit(model);
    if(characters.length>limit)throw Error(`${model} 最多支持 ${limit} 个角色提示槽，当前有 ${characters.length} 个`);
    return {base:parts[0],characters,hasGroups:true,parts:[parts[0],...characters]};
}
export function hasCharacterPromptGroups(text,model){return parseCharacterPrompt(text,model).hasGroups;}
export function parseNegativeCharacterPrompt(text,characterCount){
    const parts=splitPromptParts(text);
    if(parts.length===1)return {base:parts[0],characters:Array(characterCount).fill('')};
    if(!characterCount)throw Error('负面提示词包含角色分隔符，但正面提示词没有角色槽');
    const characters=parts.slice(1);
    if(characters.length>characterCount)throw Error(`负面角色槽有 ${characters.length} 个，正面只有 ${characterCount} 个`);
    return {base:parts[0],characters:Array.from({length:characterCount},(_,index)=>characters[index]||'')};
}
export function roleCaption(text,centers=[{x:0.5,y:0.5}]){return {char_caption:String(text??''),centers:structuredClone(centers)};}
