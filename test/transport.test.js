import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CodexServer } from "../dist/rpc.js";
import { runCodex } from "../dist/codex.js";

// Exercise actual child pipes, including a server request whose ID collides
// with a client call. No installed Codex executable or provider is used.
const fixture = `#!/usr/bin/env node
const lines = require("node:readline").createInterface({input:process.stdin});
const send = msg => console.log(JSON.stringify(msg));
const model = "gpt-6-luna";
const data = {
  initialize:{},
  "account/read":{account:{type:"chatgpt",planType:"pro"},userId:"person"},
  "config/read":{config:{}},
  "configRequirements/read":{requirements:null},
  "account/rateLimits/read":{ordinaryUsageAllowed:true,accountId:"acct",rateLimits:{}},
  "modelProvider/capabilities/read":{webSearch:false},
  "model/list":{data:[{model,hidden:false,isDefault:true,inputModalities:["text"]}],nextCursor:null},
  "thread/start":{thread:{id:"thread"},model,modelProvider:"openai",sandbox:{type:"readOnly"}}
};
let turnId;
lines.on("line", line=>{
  const {method,params,id,result}=JSON.parse(line);
  if(method==="initialized")return;
  if(method==="malformed")return console.log("invalid json");
  if(method==="turn/start"){
    if(turnId || params.input[0].text!=="Draft a note" || params.model!==model) process.exit(2);
    turnId=id;
    return send({id, method:"item/commandExecution/requestApproval",params:{}});
  }
  if(!method && id===turnId){
    if(result?.decision!=="decline") process.exit(3);
    send({id,result:{turn:{id:"turn",status:"inProgress"}}});
    const context={threadId:"thread",turnId:"turn"};
    send({method:"item/completed",params:{...context,item:{type:"agentMessage",text:"Safe answer"}}});
    return send({method:"turn/completed",params:{...context,turn:{id:"turn",status:"completed"}}});
  }
  if(!(method in data)) process.exit(4);
  send({id,result:data[method]});
});
`;

function fakeCodex(t) {
  const dir = mkdtempSync(join(tmpdir(), "smr-"));
  t.after(() => rmSync(dir, {recursive:true, force:true}));
  writeFileSync(join(dir,"codex"), fixture, {mode:0o700});
  const path = process.env.PATH;
  try {
    process.env.PATH = dir + ":" + path;
    const server = new CodexServer();
    t.after(() => server.close());
    return server;
  } finally {
    process.env.PATH = path;
  }
}

test("stdio pilot accepts matching results and declines approval requests", {timeout:5000}, async t=>{
  const server = fakeCodex(t);
  await server.initialize();
  const answers=["included","Draft a note","1","send"];
  const output=[];
  await runCodex(server, async()=>answers.shift(), value=>output.push(value));
  assert.equal(output.at(-1),"Safe answer");
});

test("malformed server output closes the channel without a replay", {timeout:5000}, async t=>{
  const server=fakeCodex(t);
  await server.initialize();
  await assert.rejects(server.call("malformed"),/disconnected/);
  await assert.rejects(server.call("account/read"),/disconnected/);
});
