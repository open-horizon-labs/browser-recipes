import test from 'node:test';
import assert from 'node:assert/strict';
import {focusPending} from '../extension/run-focus.js';

test('an auth handoff uses the bound run action and ignores stale requests',async () => {
  const calls=[];
  const service=async (cmd,args) => {
    calls.push([cmd,args]);
    return {status:'waiting',pending:{id:'current',tag:'auth'}};
  };
  const args={runId:'run',actionId:'current'};
  assert.deepEqual(await focusPending({},service,args),{focused:true});
  assert.deepEqual(calls[1],['runs.open',args]);
  assert.deepEqual(await focusPending({},service,{...args,actionId:'old'}),{focused:false});
  assert.equal(calls.length,3);
});

test('background-only steps activate the existing review in the target tab’s window',async () => {
  const url='chrome-extension://id/runs.html#run';
  const browser={runtime:{getURL:()=>url.split('#')[0]},tabs:{
    get:async id=>{assert.equal(id,17);return {windowId:4};},
    query:async spec=>{assert.deepEqual(spec,{windowId:4});return [{id:91,url}];},
    update:async (id,spec)=>{assert.equal(id,91);assert.deepEqual(spec,{active:true});return {windowId:4};},
  },windows:{update:async (id,spec)=>{assert.equal(id,4);assert.deepEqual(spec,{focused:true});}}};
  const service=async ()=>({status:'waiting',pending:{id:'a',tag:'background-tab',tabId:17}});
  assert.deepEqual(await focusPending(browser,service,{runId:'run',actionId:'a'}),{focused:true});
});
