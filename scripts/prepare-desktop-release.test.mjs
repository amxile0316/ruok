import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {prepareDesktopRelease} from './prepare-desktop-release.mjs';
import release from '../desktop/release-contract.cjs';
const metadata=JSON.parse(fs.readFileSync(new URL('../desktop/windows-version.json',import.meta.url),'utf8'));
const pkg=JSON.parse(fs.readFileSync(new URL('../package.json',import.meta.url),'utf8'));
const sha=value=>crypto.createHash('sha256').update(value).digest('hex');
function fixture(){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'opentake-desktop-release-')),source=path.join(root,'source'),artifacts=path.join(root,'artifacts'),out=path.join(root,'bundle');
 fs.mkdirSync(source);fs.mkdirSync(artifacts);
 const commit='a'.repeat(40),version=pkg.version,tag=release.desktopTag(version,metadata.windowsBuild),zip=Buffer.from('source zip fixture'),filename=release.SOURCE_ZIP_NAME;
 fs.writeFileSync(path.join(source,filename),zip);fs.writeFileSync(path.join(source,filename+'.sha256'),`${sha(zip)}  ${filename}\n`);
 fs.writeFileSync(path.join(source,'source-release.json'),JSON.stringify({repository:release.REPOSITORY,commit,version,tag,filename,bytes:zip.length,sha256:sha(zip)}));
 fs.writeFileSync(path.join(source,'upgrade.json'),'{}');
 const receipts=[];
 for(const [platform,arch,name] of [['win32','x64',`RUOK-Setup-${version}-x64.exe`]]){
  const bytes=Buffer.from(platform+' fixture'),receipt={schemaVersion:1,repository:release.REPOSITORY,commit,version,tag,desktopBuild:metadata.windowsBuild,modified:false,platform,arch,filename:name,bytes:bytes.length,sha256:sha(bytes)};
  fs.writeFileSync(path.join(artifacts,name),bytes);fs.writeFileSync(path.join(artifacts,name+'.build.json'),JSON.stringify(receipt));receipts.push(receipt);
 }
 return {root,source,artifacts,out,commit,receipts,cleanup:()=>fs.rmSync(root,{recursive:true,force:true})};
}
test('release contains the Windows installer, source, update feed and checksums',async()=>{
 const f=fixture(),version=pkg.version;try{
  const result=await prepareDesktopRelease(f);assert.equal(result.tag,release.desktopTag(version,metadata.windowsBuild));
  const feed=JSON.parse(fs.readFileSync(path.join(f.out,'windows-update.json'),'utf8'));
  assert.equal(feed.url,`https://github.com/${release.REPOSITORY}/releases/download/${result.tag}/RUOK-Setup-${version}-x64.exe`);
  assert.equal(feed.windowsBuild,metadata.windowsBuild);
  assert.match(feed.notes,/仍要运行/);assert.match(feed.notes,/未签名/);assert.doesNotMatch(feed.notes,/mac-arm64|mac-x64|OpenTake/);
  assert.equal(fs.existsSync(path.join(f.out,'mac-update.json')),false);
  for(const line of fs.readFileSync(path.join(f.out,'SHA256SUMS.txt'),'utf8').trim().split('\n')){const [hash,name]=line.split('  ');assert.equal(sha(fs.readFileSync(path.join(f.out,name))),hash,name)}
  await assert.rejects(prepareDesktopRelease(f),/replace/);
 }finally{f.cleanup();}
});
test('mixed commits, dirty builds, foreign repositories, wrong platforms and tampered installers cannot form a release',async()=>{
 for(const mutation of [{commit:'b'.repeat(40)},{modified:true},{repository:'steven90s/opentake-standard'},{platform:'darwin'},{arch:'arm64'},{desktopBuild:1}]){
  const f=fixture();try{const receipt={...f.receipts[0],...mutation};fs.writeFileSync(path.join(f.artifacts,receipt.filename+'.build.json'),JSON.stringify(receipt));await assert.rejects(prepareDesktopRelease(f),/Installer identity/);assert.equal(fs.existsSync(f.out),false)}finally{f.cleanup()}
 }
 const f=fixture();try{fs.writeFileSync(path.join(f.artifacts,f.receipts[0].filename),'different');await assert.rejects(prepareDesktopRelease(f),/checksum/);assert.equal(fs.existsSync(f.out),false)}finally{f.cleanup()}
});
test('release tags reject malformed versions and builds',()=>{
 assert.throws(()=>release.desktopTag('1.1.2-beta',1),/Invalid/);assert.throws(()=>release.desktopTag('1.1.3',1.5),/Invalid/);
});
