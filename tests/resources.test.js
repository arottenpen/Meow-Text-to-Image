import test from 'node:test';
import assert from 'node:assert/strict';
import {mergeRegexRules} from '../src/resources/resources.js';

test('regex import updates plugin rule families and preserves unrelated user rules',()=>{
 const existing=[{id:'user',scriptName:'用户规则',findRegex:'x',replaceString:'keep'},{id:'old',scriptName:'喵喵文生图1-去标签-0820',findRegex:'old',replaceString:''}];
 const result=mergeRegexRules(existing,{scriptName:'喵喵文生图1-去标签-1101',findRegex:'new',replaceString:''},()=> 'new-id');
 assert.equal(result.length,2);assert.equal(result[0].id,'user');assert.equal(result[1].id,'old');assert.equal(result[1].findRegex,'new');
 assert.throws(()=>mergeRegexRules([],{findRegex:'',replaceString:''}),/正则/);
});