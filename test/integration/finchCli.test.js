import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, copyFile, writeFile, readFile, rm, readdir } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const execute = promisify(execFile);
const repository = fileURLToPath(new URL('../../', import.meta.url));
const imageId = `sha256:${'c'.repeat(64)}`;
const alternateId = `sha256:${'d'.repeat(64)}`;
const fakeFinch = `
const fs=require('node:fs'),path=require('node:path');
const args=process.argv.slice(2);
fs.appendFileSync(process.env.FAKE_FINCH_LOG,JSON.stringify({args,user:process.env.SING_ENGLISH_FINCH_USER??null})+'\\n');
let state={};try{state=JSON.parse(fs.readFileSync(process.env.FAKE_FINCH_STATE,'utf8'));}catch{}
const save=()=>fs.writeFileSync(process.env.FAKE_FINCH_STATE,JSON.stringify(state));
const fail=message=>{console.error(message);process.exit(1);};
if(args[0]==='vm'&&args[1]==='status')console.log(process.env.FAKE_VM_STATUS||'Running');
else if(args[0]==='--version')console.log('finch version v'+(process.env.FAKE_FINCH_VERSION||'1.19.0'));
else if(args[0]==='info')console.log('linux|'+(process.env.FAKE_ENGINE_ARCH||'amd64'));
else if(args[0]==='build'){state.id='${imageId}';state.arch=process.env.FAKE_ENGINE_ARCH||'amd64';save();}
else if(args[0]==='image'&&args[1]==='inspect'){
 // Actual nerdctl retries a template containing the legacy .Id alias after
 // partially writing Os/Architecture. Model that behavior so setup must use
 // a native identity format instead of accepting a duplicated field prefix.
 if(args.includes('--format')){
  const arch=state.arch||'amd64',format=args[args.indexOf('--format')+1];
  const prefix=format.includes('{{.Id}}')?'linux|'+arch+'|':'';
  console.log(prefix+'linux|'+arch+'|'+(state.id||'${imageId}'));
 }
 else console.log('[]');
}else if(args[0]==='load'){state.arch=process.env.FAKE_ARCHIVE_ARCH||'amd64';state.id='${imageId}';save();}
else if(args[0]==='save'){
 if(process.env.FAKE_SAVE_FAIL)fail('Disk full');
 const index=args.indexOf('--output');if(index<0)fail('Expected binary-safe --output');
 fs.writeFileSync(args[index+1],'local-finch-image-archive');
}else if(args[0]==='inspect')console.log(process.env.FAKE_HEALTH||'running|healthy');
else if(args[0]==='compose'){
 if(args.includes('ps')&&args.includes('--quiet'))console.log('fixture-trainer-container');
 else console.log('Local Finch Compose command complete');
}else if(args[0]==='run'){
 const mounts={};for(let i=0;i<args.length;i++)if(args[i]==='--mount'){
  const fields=Object.fromEntries(args[i+1].split(',').filter(x=>x.includes('=')).map(x=>[x.slice(0,x.indexOf('=')),x.slice(x.indexOf('=')+1)]));mounts[fields.target]=fields.source;
 }
 if(args.includes('check-source')&&process.env.FAKE_SOURCE_DRIFT)fail('Source differs from image');
 if(args.includes('-e')&&process.env.FAKE_UNSHARED_PARENT)fail('Directory is not shared');
 if(args.includes('scripts/export-portable.js')){
  if(process.env.FAKE_EXPORT_FAIL)fail('Data directory is in use');
  const target=path.join(mounts['/exports'],'Bundle');fs.mkdirSync(target);
  fs.writeFileSync(path.join(target,'portable-manifest.json'),'{}');
  fs.writeFileSync(path.join(target,'.env'),args.includes('--include-env')?'OPENAI_API_KEY=fake-key':'OPENAI_API_KEY=');
 }
 if(args.includes('finalize')){
  const crypto=require('node:crypto'),target=path.join(mounts['/exports'],'Bundle');
  fs.writeFileSync(path.join(target,'finch-image.sha256'),crypto.createHash('sha256').update(fs.readFileSync(path.join(target,'finch-image.tar'))).digest('hex')+'\\n');
  fs.writeFileSync(path.join(target,'finch-environment.json'),'{}');
 }
 if(args.includes('verify-finch')&&process.env.FAKE_VERIFY_FAIL)fail('Checksum mismatch');
 if(args.includes('init')&&process.env.FAKE_INIT_FAIL)fail('Data directory is in use');
}else fail('Unexpected Finch operation: '+JSON.stringify(args));
`;

async function fixture(t) {
  const parent=await mkdtemp(path.join(os.tmpdir(),'sing-finch-cli-'));
  t.after(()=>rm(parent,{recursive:true,force:true}));
  const project=path.join(parent,'source app'),bin=path.join(parent,'bin');
  await mkdir(project);await mkdir(bin);
  await copyFile(path.join(repository,'sing-english-finch.sh'),path.join(project,'sing-english-finch.sh'));
  await writeFile(path.join(project,'finch-compose.yaml'),'services: {}\n');
  await writeFile(path.join(project,'.env.example'),'OPENAI_API_KEY=\n');
  await writeFile(path.join(project,'.env'),'OPENAI_API_KEY=keep-existing-fake-key\n');
  const finch=path.join(bin,'local finch');
  await writeFile(finch,`#!${process.execPath}\n${fakeFinch}`,{mode:0o755});
  await writeFile(path.join(bin,'uname'),'#!/bin/sh\nprintf "%s\\n" "${FAKE_OS:-Darwin}"\n',{mode:0o755});
  await writeFile(path.join(bin,'sleep'),'#!/bin/sh\nexit 0\n',{mode:0o755});
  const log=path.join(parent,'finch.jsonl'),state=path.join(parent,'image.json');
  const env={...process.env,PATH:`${bin}${path.delimiter}${process.env.PATH}`,FAKE_FINCH_LOG:log,FAKE_FINCH_STATE:state,SING_ENGLISH_FINCH_COMMAND:finch};
  for(const name of ['BUILDKIT_HOST','CONTAINERD_ADDRESS','NERDCTL_TOML','NERDCTL_CONFIG','SING_ENGLISH_FINCH_USER'])delete env[name];
  async function run(args,extra={}){
    try{return {code:0,...await execute('/bin/bash',[path.join(project,'sing-english-finch.sh'),...args],{cwd:parent,env:{...env,...extra},maxBuffer:1024*1024})};}
    catch(error){return {code:error.code,stdout:error.stdout,stderr:error.stderr};}
  }
  async function calls(){try{return (await readFile(log,'utf8')).trim().split('\n').filter(Boolean).map(line=>JSON.parse(line));}catch(error){if(error.code==='ENOENT')return [];throw error;}}
  async function setup(extra={}){const result=await run(['setup'],extra);assert.equal(result.code,0,result.stderr);}
  async function archive(){const bytes=Buffer.from('local-finch-image-archive'),hash=createHash('sha256').update(bytes).digest('hex');
    await writeFile(path.join(project,'finch-image.tar'),bytes);await writeFile(path.join(project,'finch-image.sha256'),hash+'\n');await writeFile(path.join(project,'finch-environment.json'),'{}');return hash;}
  return {parent,project,state,run,calls,setup,archive};
}

test('Finch setup uses native local build and offline initialization while preserving configuration',async t=>{
  const env=await fixture(t);await env.setup();
  assert.equal(await readFile(path.join(env.project,'.env'),'utf8'),'OPENAI_API_KEY=keep-existing-fake-key\n');
  assert.equal((await readFile(path.join(env.project,'.sing-english-finch-image-id'),'utf8')).trim(),imageId);
  const calls=await env.calls(),build=calls.find(call=>call.args[0]==='build'),init=calls.find(call=>call.args.includes('init'));
  assert.ok(build.args.includes('--platform')&&build.args.includes('linux/amd64'));
  assert.ok(!build.args.includes('--load')&&!build.args.includes('buildx'));
  assert.ok(init.args.includes('--network')&&init.args.includes('none')&&init.args.includes('--pull')&&init.args.includes('never'));
  assert.ok(!calls.some(call=>['push','login','vm'].includes(call.args[0])&&call.args[1]!=='status'));
});

test('start checks Finch health itself without unsupported Compose wait flags or downloads',async t=>{
  const env=await fixture(t);await env.setup();
  const result=await env.run(['start']);assert.equal(result.code,0,result.stderr);assert.match(result.stdout,/ready: http:\/\/127\.0\.0\.1:3000/u);
  const calls=await env.calls(),up=calls.find(call=>call.args.includes('up'));
  assert.ok(up.args.includes('--no-build')&&up.args.includes('--pull')&&up.args.includes('never'));
  assert.ok(!up.args.includes('--wait'));assert.ok(calls.some(call=>call.args[0]==='inspect'));
  assert.match(up.args[up.args.indexOf('--project-name')+1],/^sing-english-finch-[a-f0-9]{12}$/u);
});

test('unprepared Mac VM is rejected before info or Compose can implicitly initialize it',async t=>{
  for(const status of ['Nonexistent','Stopped']){const env=await fixture(t);const result=await env.run(['setup'],{FAKE_VM_STATUS:status});assert.notEqual(result.code,0);assert.match(result.stderr,/setup-finch/u);assert.deepEqual((await env.calls()).map(call=>call.args),[['vm','status']]);}
});

test('Finch versions outside the verified health-check flow fail before application changes',async t=>{
  const env=await fixture(t);
  const result=await env.run(['setup'],{FAKE_FINCH_VERSION:'1.18.0'});
  assert.notEqual(result.code,0);
  assert.match(result.stderr,/Finch 1\.19 or later/u);
  assert.ok(!(await env.calls()).some(call=>['build','run','load','save','compose'].includes(call.args[0])));
});

test('remote runtime overrides fail before build, transfer, or application changes',async t=>{
  for(const key of ['BUILDKIT_HOST','CONTAINERD_ADDRESS','NERDCTL_TOML','NERDCTL_CONFIG']){
    const env=await fixture(t),result=await env.run(['setup'],{[key]:'tcp://remote.invalid:1234'});assert.notEqual(result.code,0);assert.ok(!(await env.calls()).some(call=>['build','run','save','load'].includes(call.args[0])));
  }
  const native=await fixture(t);await native.setup({DOCKER_HOST:'ssh://unrelated-docker-host',DOCKER_CONTEXT:'other-docker-context'});
  assert.ok(!(await native.calls()).some(call=>call.args.includes('context')),'Native Finch must not contact the unrelated Docker context');
});

async function inspectLinuxConfig(t, contents) {
  const parent=await mkdtemp(path.join(os.tmpdir(),'sing-finch-config-'));
  t.after(()=>rm(parent,{recursive:true,force:true}));
  const config=path.join(parent,'nerdctl.toml');
  if(contents!==null)await writeFile(config,contents);
  const script=await readFile(path.join(repository,'sing-english-finch.sh'),'utf8');
  const guard=script.slice(script.indexOf('check_linux_finch_config() {'),script.indexOf('connect_local_finch() {'));
  const command=`fail() { printf 'Error: %s\\n' "$*" >&2; exit 1; }\n${guard}\ncheck_linux_finch_config "$1"\n`;
  try{return {code:0,...await execute('/bin/bash',['-c',command,'config-check',config])};}
  catch(error){return {code:error.code,stdout:error.stdout,stderr:error.stderr};}
}

test('Linux Finch configuration accepts its default and explicit local Unix sockets',async t=>{
  for(const contents of [
    null,
    'data_root = "/var/lib/finch/nerdctl"\nnamespace = "finch"\n',
    'address = "/run/containerd/containerd.sock" # local socket\n',
    '"address" = \'unix:///run/finch/containerd.sock\'\n',
  ]){
    const result=await inspectLinuxConfig(t,contents);assert.equal(result.code,0,result.stderr);
  }
});

test('Linux Finch configuration rejects remote or ambiguous addresses without exposing contents',async t=>{
  for(const contents of [
    'address = "tcp://private-config-sentinel:1234"\n',
    'address = "ssh://private-config-sentinel"\n',
    'address = "/run/first.sock"\naddress = "/run/second.sock"\n',
    '"addr\\u0065ss" = "tcp://private-config-sentinel:1234"\n',
    '[runtime]\naddress = "/run/finch.sock"\n',
    'address = """unix:///run/finch.sock"""\n',
    'address = "/run/finch\\u002esock"\n',
    'address = false\n',
  ]){
    const result=await inspectLinuxConfig(t,contents);assert.notEqual(result.code,0);assert.match(result.stderr,/local Unix-socket/u);assert.doesNotMatch(result.stderr,/private-config-sentinel/u);
  }
});

test('export writes a local Finch image with spaced paths and preflights shared-directory access',async t=>{
  const env=await fixture(t);await env.setup();const destination=path.join(env.parent,'portable app');
  const result=await env.run(['export',destination]);assert.equal(result.code,0,result.stderr);
  assert.equal(await readFile(path.join(destination,'finch-image.tar'),'utf8'),'local-finch-image-archive');
  assert.equal(await readFile(path.join(destination,'.env'),'utf8'),'OPENAI_API_KEY=');
  const calls=await env.calls(),probe=calls.findIndex(call=>call.args.includes('-e')),stop=calls.findIndex(call=>call.args.includes('stop'));
  assert.ok(probe>=0&&stop>probe);
  for(const call of calls.filter(call=>call.args[0]==='run')){assert.ok(call.args.includes('--network')&&call.args.includes('none'));assert.ok(call.args.includes('--pull')&&call.args.includes('never'));}
  assert.ok(!calls.some(call=>call.args.includes('push')||call.args.includes('--push')));
  assert.ok(!result.stdout.includes('keep-existing-fake-key'));
  assert.deepEqual((await readdir(env.parent)).filter(name=>name.startsWith('.sing-english-finch-export.')),[]);
});

test('invalid destinations, unshared paths, and changed source do not stop the existing trainer',async t=>{
  const env=await fixture(t);await env.setup();const existing=path.join(env.parent,'keep');await mkdir(existing);await writeFile(path.join(existing,'owned.txt'),'Keep');
  assert.notEqual((await env.run(['export',existing])).code,0);assert.equal(await readFile(path.join(existing,'owned.txt'),'utf8'),'Keep');
  assert.notEqual((await env.run(['export',path.join(env.parent,'unshared')],{FAKE_UNSHARED_PARENT:'1'})).code,0);
  assert.notEqual((await env.run(['export',path.join(env.parent,'changed')],{FAKE_SOURCE_DRIFT:'1'})).code,0);
  assert.ok(!(await env.calls()).some(call=>call.args.includes('stop')));
  assert.deepEqual((await readdir(env.parent)).filter(name=>name.startsWith('.sing-english-finch-export.')),[]);
});

test('a failed local image save cleans only its own staging files and preserves original data',async t=>{
  const env=await fixture(t);await env.setup();await writeFile(path.join(env.project,'data','keep.txt'),'Original');
  const result=await env.run(['export',path.join(env.parent,'new')],{FAKE_SAVE_FAIL:'1'});assert.notEqual(result.code,0);
  assert.equal(await readFile(path.join(env.project,'data','keep.txt'),'utf8'),'Original');assert.ok(!(await readdir(env.parent)).includes('new'));
  assert.deepEqual((await readdir(env.parent)).filter(name=>name.startsWith('.sing-english-finch-export.')),[]);
});

test('offline restore is repeatable after ordinary user configuration and database changes',async t=>{
  const env=await fixture(t),hash=await env.archive();await env.setup();
  assert.equal((await readFile(path.join(env.project,'.sing-english-finch-installed'),'utf8')).trim(),hash);
  await writeFile(path.join(env.project,'.env'),'OPENAI_API_KEY=changed-fake-key\n');await writeFile(path.join(env.project,'data','trainer.sqlite'),'New data');await env.setup();
  const calls=await env.calls(),checks=calls.filter(call=>call.args.includes('verify-finch'));
  assert.equal(calls.filter(call=>call.args[0]==='load').length,1);assert.equal(checks.length,2);assert.ok(!checks[0].args.includes('--installed'));assert.ok(checks[1].args.includes('--installed'));
  assert.equal(await readFile(path.join(env.project,'data','trainer.sqlite'),'utf8'),'New data');
});

test('corrupt or cross-CPU images never trigger an implicit rebuild',async t=>{
  const corrupt=await fixture(t);await corrupt.archive();await writeFile(path.join(corrupt.project,'finch-image.tar'),'Corrupt');assert.notEqual((await corrupt.run(['setup'])).code,0);assert.ok(!(await corrupt.calls()).some(call=>['load','build'].includes(call.args[0])));
  const cross=await fixture(t);await cross.archive();const result=await cross.run(['setup'],{FAKE_ARCHIVE_ARCH:'arm64'});assert.notEqual(result.code,0);assert.match(result.stderr,/--rebuild/u);assert.ok(!(await cross.calls()).some(call=>call.args[0]==='build'));
  assert.equal((await cross.run(['setup','--rebuild'],{FAKE_ARCHIVE_ARCH:'arm64'})).code,0);
});

test('a Finch image tag changed by another directory cannot silently start or export',async t=>{
  const env=await fixture(t);await env.setup();await writeFile(env.state,JSON.stringify({id:alternateId,arch:'amd64'}));
  assert.notEqual((await env.run(['start'])).code,0);assert.notEqual((await env.run(['export',path.join(env.parent,'new')])).code,0);assert.ok(!(await env.calls()).some(call=>call.args.includes('up')||call.args.includes('stop')));
});

test('unhealthy and timed-out Finch containers do not report startup success',async t=>{
  const env=await fixture(t);await env.setup();
  const unhealthy=await env.run(['start'],{FAKE_HEALTH:'running|unhealthy'});assert.notEqual(unhealthy.code,0);assert.ok(!unhealthy.stdout.includes('Sing English is ready'));
  const timeout=await env.run(['start'],{FAKE_HEALTH:'running|starting',SING_ENGLISH_FINCH_HEALTH_SECONDS:'1'});assert.notEqual(timeout.code,0);assert.match(timeout.stderr,/timed out/u);
});

test('Linux Finch initialization and Compose use the same explicit uid and gid',async t=>{
  const env=await fixture(t);await env.setup({FAKE_OS:'Linux'});await env.run(['start'],{FAKE_OS:'Linux'});
  const calls=await env.calls(),init=calls.find(call=>call.args.includes('init')),expected=`${process.getuid()}:${process.getgid()}`;
  assert.ok(init.args.includes('--user')&&init.args.includes(expected));const up=calls.find(call=>call.args.includes('up'));assert.equal(up.user,expected);
});
