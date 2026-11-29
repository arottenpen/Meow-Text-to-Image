import test from 'node:test';
import assert from 'node:assert/strict';
import {splitPromptParts,parseCharacterPrompt,parseNegativeCharacterPrompt} from '../src/prompts/character-prompts.js';
import {buildRequest,defaults} from '../src/core/core.js';
import {naiPayload} from '../src/novelai/direct-client.js';
import {usesDirectGeneration} from '../src/novelai/nai-connection.js';

const profile={...defaults,positive:'style',positiveSuffix:'global ending',negative:'bad anatomy',qualityPreset:'none',ucPreset:'none',seed:1};

test('NovelAI random bars remain intact while single bars split role groups',()=>{
 assert.deepEqual(splitPromptParts('scene ||red|blue|| | girl, 1.2::hair:: | boy'),['scene ||red|blue||','girl, 1.2::hair::','boy']);
 assert.throws(()=>splitPromptParts('scene ||red|blue'),/未闭合/);
});

test('V4, V4.5 and V5 use isolated role captions with ordered empty UC slots',()=>{
 for(const model of ['nai-diffusion-4-full','nai-diffusion-4-5-full','nai-diffusion-5-full']){
  const request=buildRequest({...profile,model},'two people in a room | girl, black hair, 1.2::blue eyes:: | boy, red hair');
  assert.equal(request.prompt,'style,\ntwo people in a room,\nglobal ending,');
  assert.deepEqual(request.character_prompts,['girl, black hair, 1.2::blue eyes::','boy, red hair']);
  assert.deepEqual(request.negative_character_prompts,['','']);
  const payload=naiPayload(request).parameters;
  assert.equal(payload.v4_prompt.caption.base_caption,request.prompt);
  assert.deepEqual(payload.v4_prompt.caption.char_captions.map(c=>c.char_caption),request.character_prompts);
  assert.deepEqual(payload.v4_negative_prompt.caption.char_captions.map(c=>c.char_caption),['','']);
  assert.deepEqual(payload.v4_prompt.caption.char_captions.map(Object.keys),[['char_caption'],['char_caption']]);
  assert.deepEqual(payload.v4_negative_prompt.caption.char_captions.map(Object.keys),[['char_caption'],['char_caption']]);
  assert.deepEqual(Object.keys(payload.characterPrompts[0]),['prompt','uc','enabled']);
  assert.equal(JSON.stringify(payload).includes('"x"'),false);
  assert.equal(JSON.stringify(payload).includes('"y"'),false);
  assert.equal(payload.v4_prompt.use_coords,false);
  assert.equal(payload.v4_prompt.use_order,true);
  assert.equal(payload.characterPrompts[0].uc,'');
 }
});

test('negative role prompts preserve blank positions and reject excess roles',()=>{
 assert.deepEqual(parseNegativeCharacterPrompt('bad image |  | extra',3),{base:'bad image',characters:['','extra','']});
 assert.throws(()=>parseNegativeCharacterPrompt('base | a | b',1),/正面只有/);
 assert.throws(()=>buildRequest({...profile,model:'nai-diffusion-4-full'},'scene | | person'),/不能为空/);
 assert.throws(()=>buildRequest({...profile,model:'nai-diffusion-4-full'},'scene | a | b | c | d | e | f | g'),/最多支持 6/);
 assert.deepEqual(parseCharacterPrompt('old (girlA:1.2, black hair)','nai-diffusion-3').characters,[]);
});

test('direct route is selected for grouped requests without changing ordinary ST routing',()=>{
 assert.equal(usesDirectGeneration({naiConnection:'official'},false,[],true),true);
 assert.equal(usesDirectGeneration({naiConnection:'official'},false,[],false),false);
});
