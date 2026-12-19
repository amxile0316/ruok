/** 两个版本共用的接入契约。这里不保存、返回或记录密钥。 */
export const CONNECTION_IDS = ['codex','claude','kimi','deepseek','minimax','codebuddy','copilot','cursor','opencode','qwen','doubao','dreamina','minimax-speech','hailuo'] as const;
export type ConnectionId = typeof CONNECTION_IDS[number];
export type ConnectionMode = 'cli'|'api';
export type CliAuthState='connected'|'needs-login'|'unknown'|'pending'|'disabled'|'missing';
export const AGENT_CONNECTION_IDS=['codex','claude','kimi','deepseek','minimax','codebuddy','copilot','cursor','opencode','qwen','doubao'] as const;
export type AgentConnectionId=typeof AGENT_CONNECTION_IDS[number];
export const LIGHT_AGENT_MODULES=['smallCard','captionTranslation','spokenScript','brollPrompt','publishCopy'] as const;
export type ConnectionModel = {id:string;name:string;isDefault?:boolean};
/** 任务级推理强度只开放这四档：OpenAI 兼容协议的请求体只认这几个值。 */
export const AGENT_TASK_EFFORTS = ['minimal','low','medium','high'] as const;
export type AgentTaskEffort = typeof AGENT_TASK_EFFORTS[number];
/** 一家接入里某个任务（工作模块）自己选的模型与推理强度。 */
export type ConnectionTaskChoice = {model:string;effort:AgentTaskEffort};
export type ConnectionTaskChoices = Partial<Record<string,ConnectionTaskChoice>>;
export type ConnectionConfig = {authRejectedAt?:string;revision?:number;mode:ConnectionMode;enabled:boolean;baseUrl:string;model:string;cliPath:string;hasKey:boolean;models:ConnectionModel[];tasks?:ConnectionTaskChoices;checkedAt?:string;connected?:boolean;message?:string};
export type ConnectionView = ConnectionConfig & {cliVersion?:string;filmMinimumVersion?:string;filmOutdated?:boolean;upgradeCommand?:string;acpModelSelection?:boolean;acpVerification?:'local'|'docs'|'pending';acpNote?:string;loginHint?:string;cliAuthState?:CliAuthState;cliAuthMessage?:string;cliLoginAvailable?:boolean;id:ConnectionId;name:string;kind:'agent'|'service';cliInstalled:boolean;executable?:string;relay:boolean;heavySupported:boolean;state:'connected'|'disabled'|'unconfigured'|'pending';protocol:string;cliReason?:string;apiReason?:string};
/** defaultModels：provider 级默认模型清单，给没有 /models 列表的接口（火山方舟）兜底；有远程列表时以远程为准。 */
export type ConnectionDefinition = {id:ConnectionId;name:string;kind:'agent'|'service';baseUrl:string;hosts:string[];protocol:'responses'|'anthropic'|'chat'|'voices'|'hailuo'|'ark'|'pending';cliNames:string[];heavySupported:boolean;defaultModels?:readonly ConnectionModel[];acpArgs?:readonly string[];loginArgs?:readonly string[];logoutArgs?:readonly string[];filmMinimumVersion?:string;upgradeCommand?:string;authStatusArgs?:readonly string[];installCommand?:string;acpVerification?:'local'|'docs'|'pending';acpNote?:string;loginHint?:string;cliReason?:string;apiReason?:string;page:string};
export const CONNECTION_DEFINITIONS:readonly ConnectionDefinition[] = [
 {id:'codex',name:'Codex',kind:'agent',baseUrl:'https://api.openai.com/v1',hosts:['api.openai.com'],protocol:'responses',cliNames:['codex'],heavySupported:true,loginArgs:['login'],logoutArgs:['logout'],authStatusArgs:['login','status'],page:'https://developers.openai.com/codex/cli/'},
 {id:'claude',name:'Claude Code',kind:'agent',baseUrl:'https://api.anthropic.com',hosts:['api.anthropic.com'],protocol:'anthropic',cliNames:['claude'],heavySupported:true,loginArgs:['auth','login'],logoutArgs:['auth','logout'],authStatusArgs:['auth','status','--json'],page:'https://code.claude.com/docs/en/overview'},
 {id:'kimi',name:'Kimi',kind:'agent',baseUrl:'https://api.moonshot.cn/v1',hosts:['api.moonshot.cn','api.moonshot.ai'],protocol:'chat',cliNames:['kimi'],heavySupported:true,acpArgs:['acp'],loginArgs:['login'],acpVerification:'local',acpNote:'本机 ACP 与登录参数已核实；真实出片待验收',page:'https://www.kimi.com/code/docs/en/kimi-code-cli/'},
 {id:'deepseek',name:'DeepSeek',kind:'agent',baseUrl:'https://api.deepseek.com',hosts:['api.deepseek.com'],protocol:'chat',cliNames:['dsh'],heavySupported:true,acpArgs:['--profile','acp'],acpVerification:'docs',acpNote:'官方文档已核实，未实机验证',installCommand:'npm install -g @deepseek-ai/dsh',page:'https://github.com/deepseek-ai/deepseek-harness'},
 {id:'minimax',name:'MiniMax Code',kind:'agent',baseUrl:'https://api.minimax.io/v1',hosts:['api.minimax.io','api.minimax.cn','api.minimaxi.com'],protocol:'chat',cliNames:['mcode','mmx-code'],heavySupported:true,acpArgs:['acp'],loginArgs:['login'],logoutArgs:['logout'],acpVerification:'docs',acpNote:'官方文档已核实；本机帮助被权限拦截，未实机验证',page:'https://platform.minimax.io/docs/api-reference/text-openai-api'},
 {id:'codebuddy',name:'CodeBuddy',kind:'agent',baseUrl:'',hosts:[],protocol:'pending',cliNames:['codebuddy','cbc'],heavySupported:true,acpArgs:['--acp'],loginArgs:[],loginHint:'终端打开后输入 /login',acpVerification:'docs',acpNote:'官方文档已核实，未实机验证',apiReason:'官方通用 API 接入格式待适配',page:'https://www.codebuddy.cn/docs/cli/installation'},
 {id:'copilot',filmMinimumVersion:'0.0.397',upgradeCommand:'npm install -g @github/copilot',name:'GitHub Copilot',kind:'agent',baseUrl:'',hosts:[],protocol:'pending',cliNames:['copilot'],heavySupported:true,acpArgs:['--acp','--stdio'],loginArgs:['login'],installCommand:'npm install -g @github/copilot',acpVerification:'docs',acpNote:'官方文档已核实，未实机验证',apiReason:'使用本机 Copilot 登录，通用 API 待适配',page:'https://docs.github.com/en/copilot/reference/copilot-cli-reference/acp-server'},
 {id:'cursor',name:'Cursor',kind:'agent',baseUrl:'',hosts:[],protocol:'pending',cliNames:['agent','cursor-agent'],heavySupported:true,acpArgs:['acp'],loginArgs:['login'],logoutArgs:['logout'],authStatusArgs:['status'],installCommand:'curl https://cursor.com/install -fsS | bash',acpVerification:'docs',acpNote:'官方文档已核实，未实机验证',apiReason:'使用本机 Cursor 登录，通用 API 待适配',page:'https://cursor.com/docs/cli/acp'},
 {id:'opencode',name:'OpenCode',kind:'agent',baseUrl:'',hosts:[],protocol:'pending',cliNames:['opencode'],heavySupported:true,acpArgs:['acp'],loginArgs:['auth','login'],logoutArgs:['auth','logout'],authStatusArgs:['auth','list'],installCommand:'curl -fsSL https://opencode.ai/install | bash',acpVerification:'docs',acpNote:'官方文档已核实，未实机验证',apiReason:'在 OpenCode 自己的终端配置服务商',page:'https://opencode.ai/docs/acp/'},
 {id:'qwen',filmMinimumVersion:'0.6.1',upgradeCommand:'npm install -g @qwen-code/qwen-code@latest',name:'Qwen Code',kind:'agent',baseUrl:'https://token-plan.maas.qianwenaiapi.com/compatible-mode/v1',hosts:['token-plan.maas.qianwenaiapi.com','maas.qianwenaiapi.com','cn-beijing.maas.qianwenaiapi.com','dashscope.aliyuncs.com'],protocol:'chat',cliNames:['qwen'],heavySupported:true,acpArgs:['--acp'],loginArgs:[],loginHint:'终端打开后输入 /auth',installCommand:'npm install -g @qwen-code/qwen-code@latest',acpVerification:'local',acpNote:'本机 ACP 与千问 Token Plan 对话已实机验证；真实出片待验收',defaultModels:[
  {id:'qwen4-max',name:'Qwen4 Max',isDefault:true},
  {id:'qwen3.8-max',name:'Qwen3.8 Max'},
  {id:'qwen3.8-flash',name:'Qwen3.8 Flash'},
  {id:'qwen3.7-plus',name:'Qwen3.7 Plus'},
  {id:'qwen3.7-max',name:'Qwen3.7 Max'},
  {id:'qwen3.6-flash',name:'Qwen3.6 Flash'},
 ],page:'https://platform.qianwenai.com/home/api-keys?region=cn-beijing'},
 /**
  * 豆包 · 火山方舟：官方只提供 HTTPS 接口，没有命令行，所以 heavySupported 为 false，只能填 API 密钥。
  * 方舟的 OpenAI 兼容接口不保证提供 /models 列表，这里按火山方舟文档（模型列表与对话 API 页）内置一份默认清单；
  * 清单里的模型 id 与“reasoning_effort 支持 minimal/low/medium/high 四档”都是文档核实，未实机验证。
  * 用户也可以直接填自己的推理接入点 id（ep-...）。
  */
 {id:'doubao',name:'豆包 · 火山方舟',kind:'agent',baseUrl:'https://ark.cn-beijing.volces.com/api/v3',hosts:['ark.cn-beijing.volces.com'],protocol:'chat',cliNames:[],heavySupported:false,cliReason:'官方没有提供命令行，只能填 API 密钥',defaultModels:[
  {id:'doubao-seed-1-6-251015',name:'豆包 Seed 1.6（251015）',isDefault:true},
  {id:'doubao-seed-1-6-250615',name:'豆包 Seed 1.6（250615）'},
  {id:'doubao-seed-1-6-flash-250615',name:'豆包 Seed 1.6 Flash'},
  {id:'doubao-1-5-pro-32k-250115',name:'豆包 1.5 Pro 32K'},
 ],page:'https://www.volcengine.com/docs/82379/1494384'},
 {id:'dreamina',name:'即梦 · Seedance 视频 / Seedream 图片',kind:'service',baseUrl:'https://ark.cn-beijing.volces.com/api/v3',hosts:['ark.cn-beijing.volces.com'],protocol:'ark',cliNames:['dreamina'],heavySupported:false,page:'https://www.volcengine.com/docs/82379'},
 {id:'minimax-speech',name:'MiniMax 语音',kind:'service',baseUrl:'https://api.minimax.io/v1',hosts:['api.minimax.io','api.minimax.cn','api.minimaxi.com'],protocol:'voices',cliNames:[],heavySupported:false,cliReason:'官方没有提供命令行，只能用 API 密钥',page:'https://platform.minimax.io/docs/api-reference/voice-management-get'},
 {id:'hailuo',name:'MiniMax 视频 · 海螺',kind:'service',baseUrl:'https://api.minimax.io/v2',hosts:['api.minimax.io','api.minimax.cn','api.minimaxi.com'],protocol:'hailuo',cliNames:[],heavySupported:false,cliReason:'官方没有提供命令行，只能用 API 密钥',page:'https://platform.minimax.io/docs/api-reference/video-generation-intro'},
];
export function connectionDefinition(id:ConnectionId){const definition=CONNECTION_DEFINITIONS.find(item=>item.id===id);if(!definition)throw Error('未知接入项');return definition;}
/** Users often paste a full endpoint from a relay's docs. The rest of the code expects the service root (Anthropic) or API root (others). */
export function normalizeConnectionBaseUrl(id:ConnectionId,value:string){
 const definition=connectionDefinition(id);
 if(definition.kind!=='agent'||!['responses','anthropic','chat'].includes(definition.protocol)||!value)return value;
 let url:URL;try{url=new URL(value.trim())}catch{return value}
 if(url.username||url.password||url.search||url.hash)return value;
 let route=url.pathname.replace(/\/+$/,'');
 for(;;){const next=route.replace(/\/(?:messages(?:\/count_tokens)?|responses(?:\/input_tokens)?|chat\/completions|completions|models)$/i,'').replace(/\/+$/,'');if(next===route)break;route=next;}
 if(definition.protocol==='anthropic')route=route.replace(/\/v1$/i,'');
 return url.origin+route;
}
export function isRelay(id:ConnectionId,baseUrl:string){try{return !connectionDefinition(id).hosts.includes(new URL(baseUrl).hostname)}catch{return false}}
/** 没有命令行的接入（豆包 · 火山方舟与语音/视频服务）只有 API 密钥这一种接法，默认就用 API 模式。 */
export function defaultConnection(id:ConnectionId):ConnectionConfig {const definition=connectionDefinition(id);return {mode:definition.cliNames.length?'cli':'api',enabled:id!=='claude',baseUrl:definition.baseUrl,model:'default',cliPath:'',hasKey:false,models:[]};}
/** 这家接入可选的模型：已读到的远程列表 + provider 声明的默认清单（同 id 只留一份，远程优先）。 */
export function connectionModelList(id:ConnectionId,models:ConnectionModel[]):ConnectionModel[]{
 const declared=connectionDefinition(id).defaultModels??[];
 return [...models,...declared.filter(item=>!models.some(model=>model.id===item.id))];
}
/** API film adapters only exist for Codex and Claude; native ACP providers require CLI login. */
export function connectionReadyForFilm(view:ConnectionView){return !!(view.enabled&&view.connected&&!view.filmOutdated&&view.cliInstalled&&view.heavySupported&&(view.mode==='cli'||view.id==='codex'||view.id==='claude'));}
export function connectionReadyForLight(view:ConnectionView){return !!(view.kind==='agent'&&view.enabled&&view.connected&&(view.mode==='api'?!view.apiReason:view.cliInstalled&&view.heavySupported));}
export function agentAcpArgs(id:ConnectionId):string[]|undefined {const args=connectionDefinition(id).acpArgs;return args?[...args]:undefined;}
export function agentCliLoginArgs(id:ConnectionId):string[]|undefined {const args=connectionDefinition(id).loginArgs;return args?[...args]:undefined;}

/** Only documented command-introduction releases are floors; unknown/malformed versions never imply obsolete. */
export function filmVersionOutdated(version:string|undefined,minimum:string|undefined){
 if(!version||!minimum)return false;
 const parse=(v:string)=>/^([0-9]+)\.([0-9]+)\.([0-9]+)(?:[-+].*)?$/.exec(v)?.slice(1,4).map(Number);
 const current=parse(version),floor=parse(minimum);if(!current||!floor)return false;
 for(let i=0;i<3;i++){if(current[i]!==floor[i])return current[i]<floor[i];}
 return /-/.test(version)&&!/-/.test(minimum);
}
