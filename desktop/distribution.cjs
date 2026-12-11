// Modified by the RUOK fork on 2026-11-17: rebrand and upstream/Pro cleanup.
const path=require('node:path');
const {bundledRuntimeEnvironment}=require('./bundled-runtimes.cjs');
const OFFLINE_CHANNEL='windows-offline';
function distributionIdentity(metadata={},platform=process.platform){
 return {APP_NAME:'RUOK',APP_ID:'top.ruok.app',IS_WINDOWS_OFFLINE:platform==='win32'&&metadata.opentakeDistribution===OFFLINE_CHANNEL};
}
function distributionEnvironment(env,{bundled,profile,videos,resources}){
 const result={...env};if(!bundled)return result;
 result.LINK_READER_PROJECTS_DIR ||= path.join(videos,'RUOK Projects');
 result.OPENSCREEN_USER_DATA_DIR ||= path.join(profile,'openscreen');
 return resources?bundledRuntimeEnvironment(result,resources):result;
}
function unsignedBuildEnvironment(env){
 const result={...env};
 for(const key of Object.keys(result))if(/^(?:WIN_)?CSC_/i.test(key))delete result[key];
 result.CSC_IDENTITY_AUTO_DISCOVERY='false';return result;
}
// Azure Trusted Signing：四项服务端参数 + 发布者名称齐全时才启用；缺任意一项都按未签名处理。
const AZURE_SIGNING_KEYS=['AZURE_TENANT_ID','AZURE_CLIENT_ID','AZURE_CLIENT_SECRET','RUOK_SIGN_ENDPOINT','RUOK_SIGN_ACCOUNT','RUOK_SIGN_PROFILE','RUOK_SIGN_PUBLISHER'];
function azureSigningOptions(env=process.env){
 if(!AZURE_SIGNING_KEYS.every(key=>env[key]))return null;
 return {publisherName:env.RUOK_SIGN_PUBLISHER,endpoint:env.RUOK_SIGN_ENDPOINT,certificateProfileName:env.RUOK_SIGN_PROFILE,codeSigningAccountName:env.RUOK_SIGN_ACCOUNT};
}
function buildEnvironment(env){
 return azureSigningOptions(env)?{...env}:unsignedBuildEnvironment(env);
}
module.exports={OFFLINE_CHANNEL,distributionIdentity,distributionEnvironment,unsignedBuildEnvironment,azureSigningOptions,buildEnvironment};
