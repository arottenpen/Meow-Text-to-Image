import {reportNAIFailure} from './nai-diagnostics.js';
import {generationTimeoutSeconds} from '../generation/generation-timeout.js';
import {prepareGeneration,sendPrepared} from '../generation/generation-lifecycle.js';
import {importVibeData,resolveVibes,vibeSummary,vibeModelKeys,stripImage} from '../vibe/vibe.js';
import {randomId} from '../platform/browser-crypto.js';
import {hostFetch} from '../platform/host-fetch.js';
import {checkedFetch,stageError,redactErrorText} from '../platform/request-errors.js';
import {varietyBoostSigma} from '../core/core.js';
import {connectionSnapshot,assertConnection} from './nai-connection.js';
import {parseNAIImage,payloadSecrets,requestSummary} from './nai-response.js';
import {roleCaption} from '../prompts/character-prompts.js';

export function base64Bytes(bytes){let binary='';for(let i=0;i<bytes.length;i+=32768)binary+=String.fromCharCode(...bytes.subarray(i,i+32768));return btoa(binary);}
export function naiPayload(request,references={}){
    const characterPrompts=Array.isArray(request.character_prompts)?request.character_prompts:[];
    const negativeCharacterPrompts=Array.isArray(request.negative_character_prompts)?request.negative_character_prompts:[];
    if(negativeCharacterPrompts.length&&negativeCharacterPrompts.length!==characterPrompts.length)throw Error('正负面角色提示槽数量不一致');
    const centers=[{x:0.5,y:0.5}],positiveCaptions=characterPrompts.map(text=>roleCaption(text,centers)),negativeCaptions=characterPrompts.map((_,index)=>roleCaption(negativeCharacterPrompts[index]||'',centers)),wireCaptions=captions=>captions.map(({char_caption})=>({char_caption}));
    return {action:'generate',input:request.prompt,model:request.model,parameters:{params_version:3,width:request.width,height:request.height,steps:request.steps,scale:request.scale,seed:request.seed,sampler:request.sampler,noise_schedule:request.scheduler,n_samples:1,negative_prompt:request.negative_prompt,qualityToggle:false,ucPreset:0,sm:false,sm_dyn:false,dynamic_thresholding:false,legacy:false,legacy_v3_extend:false,add_original_image:false,controlnet_strength:1,deliberate_euler_ancestral_bug:false,prefer_brownian:true,cfg_rescale:0,uncond_scale:1,skip_cfg_above_sigma:varietyBoostSigma(request),use_coords:false,characterPrompts:characterPrompts.map((prompt,index)=>({prompt,uc:negativeCharacterPrompts[index]||'',enabled:true})),...references,v4_prompt:{caption:{base_caption:request.prompt,char_captions:wireCaptions(positiveCaptions)},use_coords:false,use_order:true},v4_negative_prompt:{caption:{base_caption:request.negative_prompt,char_captions:wireCaptions(negativeCaptions)}}}};
}
export function createDirectClient({settings,save,getHeaders,getKey,unzipPNG,fetchImpl=fetch,onDiagnostic=()=>{},runtime}){
    settings.vibeLibrary??=[];
    let importing=false;
    const filename=id=>{if(!/^[a-f0-9-]{36}$/i.test(id||''))throw Error('无效 Vibe ID');return `miao-vibe-${id}.json`;};
    const filePath=id=>'/user/files/'+filename(id);
    const st=async(endpoint,body)=>{
        return checkedFetch('vibe-file','/api/files/'+endpoint,{method:'POST',headers:getHeaders(),body:JSON.stringify(body)},{fetchImpl:(url,options)=>hostFetch(url,options,{fetchImpl})});
    };
    const read=async id=>{
        if(!settings.vibeLibrary.some(item=>item.id===id))throw Error('Vibe 已从列表删除');
        const response=await checkedFetch('vibe-file',filePath(id),{cache:'no-store'},{fetchImpl});
        const item=await response.json();if(item.id!==id)throw Error('Vibe 文件标识不匹配');return item;
    };
    const write=async item=>{
        const data=base64Bytes(new TextEncoder().encode(JSON.stringify(item)));
        const result=await (await st('upload',{name:filename(item.id),data})).json();
        if('/'+String(result.path).replace(/^\//,'')!==filePath(item.id))throw Error('酒馆返回了意外的 Vibe 文件路径');
        const summary=vibeSummary(item),index=settings.vibeLibrary.findIndex(v=>v.id===item.id);
        if(index<0)settings.vibeLibrary.push(summary);else settings.vibeLibrary[index]=summary;save();return summary;
    };
    const prepareNAI=async(endpoint,body,{expectedKeyHash,connection=connectionSnapshot(settings),summary=''}={})=>{
        connection={...connection};assertConnection(settings,connection);
        const custom=connection.naiConnection==='custom';
        if(custom&&connection.endpointError)throw Error(connection.endpointError);
        if(custom&&endpoint==='encode-vibe'&&!connection.encodeEnabled)throw Error(connection.encodeError||'自定义接口已禁用在线 Vibe 编码；仍可导入和使用已有编码的 Vibe 文件');
        const url=custom?(endpoint==='encode-vibe'?connection.resolvedEncodeURL:connection.resolvedGenerationURL):'https://image.novelai.net/ai/'+endpoint;
        if(custom&&!url)throw Error(endpoint==='encode-vibe'?'自定义接口未配置有效的 Vibe 编码地址':'请先设置有效的自定义生图 URL');
        const key=await getKey(expectedKeyHash,connection);if(!key){const roleCount=body.parameters?.v4_prompt?.caption?.char_captions?.length||0;throw Error(roleCount?(custom?'角色提示词需要直连。请在「生成 → 连接 NovelAI」中保存当前自定义连接的 API Key 后重试':'角色提示词需要喵喵插件直连 NovelAI。请在「生成 → 连接 NovelAI」中保存官方 Key 后重试'):'请先在「生成」页重新填写并保存当前连接的 API Key，用于当前浏览器直连');}
        const source=endpoint==='encode-vibe'?'nai-encode':'nai-generation',serialized=JSON.stringify(body);
        const secrets=[key,...payloadSecrets(body)];
        const options={method:'POST',credentials:'omit',referrerPolicy:'no-referrer',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},body:serialized};
        let phase='prepared',httpStatus;
        const onError=custom?error=>{error.message=redactErrorText(error.message,secrets);return reportNAIFailure(error,{phase,source,protocol:new URL(url).protocol,httpStatus,runtime,onDiagnostic});}:undefined;
        return {source,secrets,onError,send:signal=>{
            assertConnection(settings,connection);phase='fetch';httpStatus=undefined;
            return checkedFetch(source,url,{...options,signal,...(custom?{redirect:'error'}:{})},{fetchImpl,secrets,custom,summary:summary?requestSummary(summary,secrets):''}).then(async response=>{
                httpStatus=response.status;phase='body';let bytes;
                try{bytes=await response.arrayBuffer();}catch(error){if(!custom)throw error;throw stageError(source,Object.assign(Error('读取响应正文失败；结果尚不确定，不会自动重试'),{name:['TypeError','AbortError','TimeoutError'].includes(error?.name)?error.name:'Error'}));}
                phase='parse';return bytes;
            });
        }};
    };
    const prepareGenerate=async(request,scope={})=>{
        scope={...scope,connection:{...(scope.connection||connectionSnapshot(settings))}};
        assertConnection(settings,scope.connection);
        request=structuredClone(request);
        if(!Array.isArray(request.vibes)||request.vibes.length>4)throw Error('Vibe 列表格式错误，本插件最多启用 4 个');
        const library=[];for(const binding of request.vibes){const item=await read(binding.id);library.push({id:item.id,name:item.name,encodings:item.encodings});}
        const prepared=await prepareNAI('generate-image',naiPayload(request,resolveVibes(request.model,request.vibes,library)),{...scope,summary:request});
        return {...prepared,postprocess:bytes=>parseNAIImage(bytes,{unzipPNG,secrets:prepared.secrets})};
    };
    const prepareEncode=async({id,model,information},scope={})=>{
        const connection=scope.connection||connectionSnapshot(settings);
        assertConnection(settings,connection);
        if(connection.naiConnection==='custom'&&!connection.encodeEnabled)throw Error(connection.endpointError||connection.encodeError||'自定义接口已禁用在线 Vibe 编码；仍可导入和使用已有编码的 Vibe 文件');
        information=Number(information);const modelKey=vibeModelKeys[model];
        if(!modelKey||!Number.isFinite(information)||information<0||information>1)throw Error('请选择 V4/V4.5 模型，信息提取量为 0～1');
        const item=await read(id),key='miao-'+information;
        if(item.encodings?.[modelKey]?.[key])return {cached:true,value:vibeSummary(item)};
        if(!item.image)throw Error('这个 Vibe 没有原图，无法重新编码');
        const prepared=await prepareNAI('encode-vibe',{image:item.image,model,information_extracted:information},{...scope,connection});
        return {...prepared,postprocess:async bytes=>{
            const encoding=base64Bytes(new Uint8Array(bytes));if(!encoding)throw Error('NAI 未返回 Vibe 编码');
            const latest=await read(id);(latest.encodings[modelKey]??={})[key]={encoding,params:{information_extracted:information}};return write(latest);
        }};
    };
    return {
        async list(){return structuredClone(settings.vibeLibrary);},
        async export(ids){
            if(!Array.isArray(ids)||!ids.length||new Set(ids).size!==ids.length)throw Error('请勾选要导出的 Vibe');
            const items=[];for(const id of ids)items.push((importVibeData(await read(id)))[0]);
            return items;
        },
        async import({data,name,image}){
            if(importing)throw Error('已有 Vibe 正在导入，请等待完成后再试');
            const items=image?importVibeData({name,image:stripImage(image),encodings:{}},name):importVibeData(data,name);
            if(settings.vibeLibrary.length+items.length>128)throw Error('最多保存 128 个 Vibe，请先清理列表');
            const saved=[];importing=true;
            try{for(const item of items){item.id=randomId();saved.push(await write(item));}}
            catch(error){throw Error(`已导入 ${saved.length} / ${items.length} 个 Vibe，后续保存失败：${error.message}`);}
            finally{importing=false;}
            return saved;
        },
        async rename({id,name}){const item=await read(id);item.name=String(name||'Vibe').slice(0,100);return write(item);},
        async delete(id){await st('delete',{path:filePath(id)});settings.vibeLibrary=settings.vibeLibrary.filter(item=>item.id!==id);save();},
        prepareGenerate,prepareEncode,
        async encode(body,scope={}){
            const prepared=await prepareGeneration(()=>prepareEncode(body,scope),scope);
            if(prepared.cached)return prepared.value;
            return sendPrepared(prepared,{...scope,timeoutMs:180000});
        },
        async generate(request,scope={}){
            const prepared=await prepareGeneration(()=>prepareGenerate(request,scope),scope);
            return sendPrepared(prepared,{...scope,timeoutMs:scope.timeoutMs??generationTimeoutSeconds(settings.generationTimeoutSeconds)*1000});
        },
    };
}
