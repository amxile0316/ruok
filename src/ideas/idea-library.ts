// Added by the RUOK fork on 2026-12-25: 创意库（100 条起号创意的结构化数据与纯函数）。
/**
 * 数据来源是一份公开流传的「100 个起号创意」清单，按 10 个方向各 10 条整理成本地数据：
 * 每条只保留「画面长什么样、为什么有效、适合谁、有什么风险」，不复制原清单的成段表述。
 *
 * 能力标记只回答一个问题：这条创意能不能在 RUOK 里端到端出片。
 * 出片是 HTML 逐帧渲染（文字、图形、动效、版式），所以纯图形与信息图能自己做，
 * 需要写实奇观、角色表演的必须靠外部视频模型生成画面，RUOK 负责剪辑与审片。
 * 合规风险不放进取舍，单独用 risk 标出来，避免把 IP、商标、功效与肖像风险带进产品。
 */
import type { TopicAngle, TopicPlatform } from '../topics/topic-generator.ts'

export type IdeaDirectionId = 'stop-scroll' | 'talk-back' | 'no-dialogue' | 'miniature' | 'history' | 'micro-story' | 'brand' | 'guofeng' | 'invisible' | 'warm'

/** local = 能在 RUOK 里直接出片；external = 要外部视频模型生成画面。 */
export type IdeaCapability = 'local' | 'external'

export type CreativeIdea = {
  /** 原清单的编号，1–100。 */
  readonly no: number
  readonly direction: IdeaDirectionId
  readonly capability: IdeaCapability
  readonly title: string
  /** 画面长什么样，一句话。 */
  readonly scene: string
  /** 为什么这条能留住人。 */
  readonly why: string
  /** 适合的赛道与变现方向。 */
  readonly fit: string
  /** 版权、商标、功效与肖像上的合规提醒；没有风险时不写。 */
  readonly risk?: string
}

export const IDEA_DIRECTIONS: readonly { readonly id: IdeaDirectionId; readonly label: string; readonly line: string }[] = [
  { id: 'stop-scroll', label: '先让人别划走', line: '靠现实场景里突然冒出来的违和感留人' },
  { id: 'talk-back', label: '让东西开口替你吐槽', line: '冰箱、手机、仙人掌当嘴替，涨粉和接广告都好用' },
  { id: 'no-dialogue', label: '一句话不说也能看好几遍', line: '靠材质与声音，同一套素材能发国内也能发海外' },
  { id: 'miniature', label: '缩小一点，立马高级', line: '微缩模型感像在偷看一个秘密世界' },
  { id: 'history', label: '世界观现成的', line: '把课本里那几行字拍得像人在现场' },
  { id: 'micro-story', label: '一个人也能开剧组', line: '多镜头叙事，反转剧本写好就能连载' },
  { id: 'brand', label: '想接单的看这组', line: '把看不见的卖点拍成能看见的画面' },
  { id: 'guofeng', label: '国风最容易转发', line: '节气、意境与东方奇幻，看完顺手就转' },
  { id: 'invisible', label: '看不见的拍出来就有人收藏', line: '把原理拍成画面，比讲一遍好懂' },
  { id: 'warm', label: '温情专戳心窝子', line: '能让人眼眶一热、随手转进家庭群' },
]

export const IDEAS: readonly CreativeIdea[] = [
  { no: 1, direction: 'stop-scroll', capability: 'external', title: '巨物降临城市日常', scene: '早高峰地铁口，十层楼高的橘猫趴在写字楼顶，伸出肉垫拨弄天桥遮阳棚，路人抬头举手机狂拍。', why: '写实街景配超现实巨物，自带真假难辨的冲击。', fit: '城市文旅、热点借势号' },
  { no: 2, direction: 'stop-scroll', capability: 'external', title: '切开一切反常识材质', scene: '主厨刀切向玻璃草莓、熔岩西瓜或毛线牛排，切开瞬间爆出违背物理直觉的声音与流心。', why: '把常见美食换成别的材质，极度解压。', fit: '美食、解压号' },
  { no: 3, direction: 'stop-scroll', capability: 'external', title: '动物穿西装开早会', scene: '落地窗会议室里，戴金丝眼镜的缅因猫用激光笔指着 PPT 骂人，底下柯基打哈欠、柴犬狂记笔记。', why: '把打工人日常套在毛孩子身上，反差加共鸣。', fit: '职场共鸣、萌宠号' },
  { no: 4, direction: 'stop-scroll', capability: 'external', title: '世界名画人物下班生活', scene: '博物馆熄灯后，蒙娜丽莎卸下假笑点外卖，戴珍珠耳环的少女去隔壁画框借吹风机。', why: '国民认知度高的画面做现代反差，零解释成本。', fit: '文博、泛文化号', risk: '用公有领域画作；别碰仍在版权期或已注册商标的形象。' },
  { no: 5, direction: 'stop-scroll', capability: 'external', title: '反重力上下班通勤', scene: '主角系紧鞋带一蹬，倒挂在电线与云层之间悠闲走路，下面堵成红色的车龙成了背景板。', why: '直戳通勤族的痛点幻想。', fit: '情绪片、城市号' },
  { no: 6, direction: 'stop-scroll', capability: 'external', title: '真实街景秒变积木世界', scene: '推开家门碰到门把手的一瞬间，整条街的汽车、行人和冒热气的包子铺一起变成积木。', why: '一镜到底的材质突变，转场感强。', fit: '潮流品牌、游戏联动', risk: '不要写乐高等注册商标，改成「积木世界」。' },
  { no: 7, direction: 'stop-scroll', capability: 'external', title: '菜市场走出巴黎高定时装周', scene: '湿漉漉的老菜市场过道，大爷大妈穿着用白菜、塑料袋和编织袋重构的高定礼服走猫步，眼神冷酷。', why: '土味环境配顶级审美的高反差。', fit: '时尚、本地生活' },
  { no: 8, direction: 'stop-scroll', capability: 'external', title: '超级英雄退休后的普通日子', scene: '披风褪色的超人蹲在老小区修自行车链条，钢铁侠在夜市支摊用掌心炮烤生蚝，顺带和顾客抹零。', why: '经典人设落地市井生活，天然带喜剧效果。', fit: '系列号、喜剧' , risk: '超人与钢铁侠有版权，商用要换成原创英雄。' },
  { no: 9, direction: 'stop-scroll', capability: 'external', title: '食物自己动手做自己', scene: '深夜厨房里，一颗土豆自己跳进削皮器脱掉外衣，切块下油锅翻滚，最后撒上辣椒面自己摆盘。', why: '零真人出镜，画面奇趣又下饭。', fit: '美食教程、餐饮引流' },
  { no: 10, direction: 'stop-scroll', capability: 'external', title: '极端天气被装进日常容器', scene: '一只手掀开保温杯盖，里面翻涌着电闪雷鸣的微型台风与巨浪，合上盖子世界瞬间安静。', why: '极简构图加奇观反转，几秒做出海报感。', fit: '视觉艺术、壁纸号' },

  { no: 11, direction: 'talk-back', capability: 'external', title: '冰箱食材深夜互怼大会', scene: '凌晨两点冰箱门关着，发芽的大蒜、过期三天的酸奶和新买的车厘子长出五官互相攀比，最后一起吐槽主人又点外卖。', why: '原生对白加方言能力，30 秒就能做出段子。', fit: '生鲜、冰箱与家电广告' },
  { no: 12, direction: 'talk-back', capability: 'external', title: '手机电量只剩 1% 的临终遗言', scene: '屏幕发烫的手机长出一张满头大汗的脸，哀求主人别再刷了，充电线插上那一秒瞬间满血变脸。', why: '人人都有电量焦虑，代入感极强。', fit: '数码配件、充电宝' },
  { no: 13, direction: 'talk-back', capability: 'external', title: '工位仙人掌吐槽老板语录', scene: '办公桌角落的仙人掌戴着工牌，一脸生无可恋，用方言复盘今天老板画的大饼。', why: '固定场景加固定角色，成本极低。', fit: '日更账号、职场内容' },
  { no: 14, direction: 'talk-back', capability: 'external', title: '牙齿和冰奶茶的谈判现场', scene: '口腔微观世界里，一排牙齿穿着防寒服瑟瑟发抖，对着倾泻而下的冰奶茶求饶，牙刷特种兵赶来救援。', why: '既有奇观又带健康提醒。', fit: '口腔护理、牙膏带货', risk: '别写成治疗效果或医疗宣称。' },
  { no: 15, direction: 'talk-back', capability: 'external', title: '快递盒的奇幻历险记', scene: '贴满胶带的纸箱长出表情，用第一人称吐槽自己从仓库出发，经历分拣抛飞、暴晒雨淋，终于见到主人。', why: '电商大促节点的必爆题材。', fit: '快递、电商' },
  { no: 16, direction: 'talk-back', capability: 'external', title: '汽车零部件深夜茶话会', scene: '熄火后的车库里，轮胎、刹车片、雨刮器和发动机聊起今天车主开车多猛，顺带提醒该保养了。', why: '把参数讲成对话，比干讲好懂十倍。', fit: '汽车后市场、养车 App' },
  { no: 17, direction: 'talk-back', capability: 'external', title: '客厅扫地机器人的卑微日常', scene: '扫地机器人一边费力吞掉满地猫毛和袜子，一边被家里的猫骑在背上当坐骑指挥方向。', why: '宠物加家居两个流量池叠加。', fit: '智能家电种草' },
  { no: 18, direction: 'talk-back', capability: 'local', title: '存款数字与购物车大战', scene: '手机屏幕里，瘦弱的「银行卡余额」小人死死抱住门框，拦着五大三粗的「购物车」和「深夜烧烤」冲进来。', why: '消费主义自嘲，评论区最爱晒账单。', fit: '泛生活、理财入门' },
  { no: 19, direction: 'talk-back', capability: 'external', title: '植物生长加速版的嫌弃脸', scene: '刚买回来的绿萝，对着三天忘浇水、第四天一口气灌半桶水的主人露出嫌弃翻白眼的微表情。', why: '园艺赛道强共鸣。', fit: '绿植、营养液与花盆' },
  { no: 20, direction: 'talk-back', capability: 'external', title: '身体器官的深夜吐槽群聊', scene: '凌晨一点，肝脏穿着工装加班，胃咕噜抗议，大脑在刷手机蹦迪，三者在细胞场景里隔空互骂。', why: '养生号常青，画面一出就想转给熬夜的朋友。', fit: '健康养生', risk: '器官表现只能是比喻，别写成诊断或疗效。' },

  { no: 21, direction: 'no-dialogue', capability: 'external', title: '暴风雪中的玻璃暖屋煮茶', scene: '窗外漫天大雪，透明玻璃小屋里壁炉柴火噼啪，玻璃茶壶里红茶翻滚冒热气，橘猫在毛毯上打呼噜。', why: '冷暖极致对比，适合长时间播放。', fit: '白噪音、助眠号与直播背景' },
  { no: 22, direction: 'no-dialogue', capability: 'external', title: '液态金属与流沙强迫症归位', scene: '彩色玻璃珠与液态黄金沿着木质轨道滚落，每次碰撞都踩着清脆音阶，最后严丝合缝卡进凹槽拼成图案。', why: '拿捏强迫症爽点，观众会循环看。', fit: '解压、ASMR' },
  { no: 23, direction: 'no-dialogue', capability: 'external', title: '微距揉捏会发光的云朵史莱姆', scene: '暗调光影里，一双手缓慢揉捏拉扯一团泛着微光的半透明史莱姆，伴着细密的气泡声。', why: '解压赛道里门槛低、产出快的模板。', fit: '解压赛道' },
  { no: 24, direction: 'no-dialogue', capability: 'external', title: '深夜雨打绿叶与古镇檐下滴水', scene: '青瓦白墙的屋檐下，雨滴顺着瓦沟连成水帘落进青石板，泛起涟漪，灯笼在雨雾里轻晃。', why: '中老年与国风受众最爱的晚安素材。', fit: '视频号、国风日常' },
  { no: 25, direction: 'no-dialogue', capability: 'external', title: '迷你温泉池里泡澡的水豚', scene: '飘着柚子和蒸汽的日式小温泉里，几只圆滚滚的水豚头顶橘子泡澡，偶尔抖一下耳朵。', why: '水豚自带松弛感流量。', fit: '文旅、情绪号' },
  { no: 26, direction: 'no-dialogue', capability: 'external', title: '极度丝滑的融化黄油与瀑布芝士', scene: '微距慢动作：一块冰黄油落在滚烫松饼上顺着气孔化开，紧接着浓稠芝士像瀑布淋下。', why: '深夜放毒利器。', fit: '餐饮品牌、美食开场钩子' },
  { no: 27, direction: 'no-dialogue', capability: 'external', title: '沙漠星河下的延时营地灯火', scene: '沙丘上一顶亮着暖黄灯的帐篷，天空的银河以肉眼可见的延时速度旋转，一颗流星划过。', why: '高质感底图，配励志音乐就成立。', fit: '户外装备、露营账号' },
  { no: 28, direction: 'no-dialogue', capability: 'external', title: '冰川裂缝里缓缓流淌的熔岩河', scene: '幽蓝冰川中间裂开一道缝，炽热岩浆缓慢涌流，冰火交界处升腾起大片白汽。', why: '冰火奇观配重低音，让人反复看细节。', fit: '视觉号、氛围素材' },
  { no: 29, direction: 'no-dialogue', capability: 'external', title: '毛绒化全世界地标建筑', scene: '东方明珠、埃菲尔铁塔和故宫角楼全变成羊羔绒材质，风吹过表面泛起毛茸茸的波浪。', why: '秋冬换季的爆款视觉公式。', fit: '文旅、城市生活号', risk: '地标外形可以做，别带品牌与赛事标识。' },
  { no: 30, direction: 'no-dialogue', capability: 'external', title: '海底阳光穿透珊瑚群慢游', scene: '第一视角在清澈的热带海底缓慢滑行，丁达尔光柱穿透水面照在发光水母与珊瑚礁上。', why: '高复播率的陪伴型背景。', fit: '冥想、助眠、学习陪伴' },

  { no: 31, direction: 'miniature', capability: 'external', title: '小人国厨师在真实煎锅里做菜', scene: '真实尺寸的铸铁煎锅里，几十个拇指大的厨师搭起脚手架，用起重机吊起牛排翻面。', why: '微缩美食奇观，反差感极强。', fit: '连锁餐饮、调味品、生鲜 TVC' },
  { no: 32, direction: 'miniature', capability: 'external', title: '机械键盘缝隙里的赛博微型都市', scene: '微距镜头贴着键帽穿梭，键帽之间建满微型霓虹街道、空中电车与修电路板的迷你维修工。', why: '极客圈最爱的视觉大片。', fit: '客制化键盘、电脑品牌' },
  { no: 33, direction: 'miniature', capability: 'external', title: '咖啡杯里的海上探险船', scene: '白瓷拿铁杯里奶泡变成翻涌的白浪，一艘微型木帆船顺着拉花漩涡扬帆远航。', why: '门店引流的神级创意。', fit: '咖啡馆、茶饮门店' },
  { no: 34, direction: 'miniature', capability: 'external', title: '机械腕表内部齿轮工人修表', scene: '打开透明表背，精密运转的金色齿轮之间，复古工装的微型钟表匠给红宝石轴承上油。', why: '把匠心拍成能看见的画面。', fit: '腕表、精密仪器与高端制造' },
  { no: 35, direction: 'miniature', capability: 'external', title: '书本翻开长出立体微型童话镇', scene: '厚重的精装书自动翻开，纸页之间像立体贺卡一样升起冒烟的小木屋、旋转风车和迷你蒸汽火车。', why: '高级开场镜头的通用解法。', fit: '读书号、绘本馆、文旅' },
  { no: 36, direction: 'miniature', capability: 'external', title: '雪地靴脚印里的冰雪小镇', scene: '镜头俯冲进雪地上的靴印凹坑，里面是一座亮着彩灯、有微型缆车和滑雪小人的冰雪小镇。', why: '冬季节点的强转化创意。', fit: '冬季服饰、滑雪场' },
  { no: 37, direction: 'miniature', capability: 'external', title: '洗衣机滚筒里的衣服游乐园', scene: '镜头钻进透明滚筒，彩色泡沫变成云海，小人国居民踩着衬衫冲浪板在漩涡里冲浪，甩干后衣服蓬松柔软。', why: '品牌最容易买单的广告模板。', fit: '洗衣液、留香珠、洗衣机' },
  { no: 38, direction: 'miniature', capability: 'external', title: '手机主板上的微缩数据高速路', scene: '拆开手机背壳，芯片变成发光摩天楼，金蓝色数据光流像高架车流一样汇入中央处理器。', why: '绝佳空镜素材。', fit: '数码测评、AI 科普、发布会' },
  { no: 39, direction: 'miniature', capability: 'external', title: '护肤品瓶身里的微型植物工坊', scene: '透明精华瓶内部像一座阳光温室，微型采摘工把玫瑰花瓣和露珠提炼成精华液，顺着滴管汇流而出。', why: '把抽象的「植物精粹」拍成肉眼可见。', fit: '美妆成分党种草', risk: '功效只能做感受化演绎，不能写治疗或永久改善。' },
  { no: 40, direction: 'miniature', capability: 'external', title: '盆栽苔藓里的森林精灵日常', scene: '镜头推进书桌上的苔藓瓶，里面住着采蘑菇、用露珠洗脸、骑着甲虫送信的迷你森林小人。', why: '治愈系 IP 连载黏性高。', fit: '治愈号、文创' },

  { no: 41, direction: 'history', capability: 'external', title: '第一视角逛盛唐长安西市', scene: '主视角推开客栈木窗走进刚开市的西市，胡商牵着骆驼走过，胡饼炉飘出热气，街边杂耍人群欢呼。', why: '沉浸漫游式科普，很抓人。', fit: '文旅号、历史科普' },
  { no: 42, direction: 'history', capability: 'external', title: '古人拿着现代手机拍一天 Vlog', scene: '李白举着自拍杆站在黄鹤楼前开直播吐槽早起赶船，苏东坡架起三脚架拍东坡肉一镜到底教学。', why: '降维科普，零解释成本。', fit: '语文老师、历史博主、泛知识' },
  { no: 43, direction: 'history', capability: 'external', title: '博物馆文物深夜复活开派对', scene: '闭馆后展厅灯一暗，兵马俑活动发僵的脖子，马踏飞燕跳下展台狂奔，青铜器互相碰杯聊两千年前的八卦。', why: '文博题材最容易出圈的形式。', fit: '文博账号、研学机构' },
  { no: 44, direction: 'history', capability: 'external', title: '历史名场面「如果当时有微信」', scene: '鸿门宴上两人表面推杯换盏，桌底下各自低头给范增和张良发语音消息吐槽，配合微表情特写。', why: '把厚重历史拍成职场轻喜剧。', fit: '历史科普、年轻向' },
  { no: 45, direction: 'history', capability: 'external', title: '老城百年前后一镜无缝穿越', scene: '镜头沿外滩或前门大街直推，一辆复古电车遮过画面，黑白民国街景瞬间过渡成霓虹闪烁的现代街头。', why: '同城大号的必爆模板，评论区全在晒老照片。', fit: '城市纪念日、同城号' },
  { no: 46, direction: 'history', capability: 'external', title: '恐龙灭绝前最后一分钟的真实视角', scene: '白垩纪丛林里恐龙群突然停下进食同时抬头，一道火球撕裂云层坠向地平线，冲击波掀起漫天树叶。', why: '科普号的流量密码。', fit: '自然地理、科普片头' },
  { no: 47, direction: 'history', capability: 'external', title: '还原失落的古代建筑奇观', scene: '航拍镜头掠过空中花园、亚历山大灯塔或建成的阿房宫，水流顺着阶梯花园倾泻而下。', why: '把课本里几行字变成高清大片。', fit: '历史科普、文旅', risk: '存在与否有争议的遗迹要标「想象复原」。' },
  { no: 48, direction: 'history', capability: 'external', title: '丝绸之路商队四季风雪长镜头', scene: '驼队从敦煌出发，镜头横向跟拍，背景从烈日黄沙自然流转到雪山冰川与异域城邦。', why: '自带宏大史诗感。', fit: '纪录片感账号、品牌文化片' },
  { no: 49, direction: 'history', capability: 'external', title: '造纸和活字印刷的微观瞬间', scene: '从树皮捣浆、捞纸晾晒到活字泥模排版刷墨，用微距光影和原生音效拍出手工的美感。', why: '传统手工艺的震撼感。', fit: '非遗宣传、传统文化号' },
  { no: 50, direction: 'history', capability: 'external', title: '如果古代诗人穿越来参加高考', scene: '考场里杜甫盯着「作者在这里表达了什么情感」的阅读题，皱着眉小声嘀咕我当时真没想这么多。', why: '每年大考节点都能稳蹭流量。', fit: '泛知识、喜剧短片' },

  { no: 51, direction: 'micro-story', capability: 'external', title: '30 秒细思极恐的深夜电梯循环', scene: '加班男子走进空无一人的电梯按下 1 楼，门开后走廊里站着一个和他一模一样的背影，楼层牌悄悄变成负 18 层。', why: '强悬疑钩子，完播率拉满。', fit: '微惊悚连载号' },
  { no: 52, direction: 'micro-story', capability: 'external', title: '末日废土里的最后一家便利店', scene: '窗外荒凉沙尘，屋里亮着温暖白炽灯，店主淡定给穿机甲的拾荒者加热关东煮，两人聊起末日前的往事。', why: '硬核末世配人间烟火。', fit: '剧情连载' },
  { no: 53, direction: 'micro-story', capability: 'external', title: '宠物视角侦破家庭悬案', scene: '花瓶碎了一地，镜头切成柯基低机位侦探视角，配冷硬旁白还原橘猫嫁祸给自己的全过程。', why: '把萌宠日常拍成刑侦片。', fit: '萌宠号转型剧情' },
  { no: 54, direction: 'micro-story', capability: 'external', title: '时光当铺的 45 秒奇幻交易', scene: '雨夜老巷亮起一盏红灯笼，失意中年人推门走进当铺，掌柜笑着问他想用十年寿命换回哪一天重来。', why: '单元剧框架，每期换一个故事就能无限续写。', fit: '剧情号、情感号' },
  { no: 55, direction: 'micro-story', capability: 'external', title: '规则怪谈之半夜不要回头看镜子', scene: '第一视角在昏暗老宿舍照着纸条上的三条规则行事，每违反一条，周围的灯光和声音就发生细微变化。', why: '规则怪谈长盛不衰，长镜头沉浸感强。', fit: '悬疑沉浸内容', risk: '惊悚向别做血腥与过度惊吓，平台对恐怖内容有额外审核。' },
  { no: 56, direction: 'micro-story', capability: 'external', title: '赛博朋克修车工的机器人搭档', scene: '雨夜霓虹修车厂里，话痨女孩和一只爱冷幽默的生锈机械臂一边修飞行摩托，一边聊赛博都市的荒诞新闻。', why: '固定场景加固定双主角，适合连载。', fit: '科技资讯的剧情化包装' },
  { no: 57, direction: 'micro-story', capability: 'external', title: '手机收到一条来自十年后的短信', scene: '大学生坐在地铁上，手机弹出「别下这站，三分钟后你会遇见改变一生的人」，镜头紧跟他的犹豫与抉择。', why: '强代入感，评论区天然讨论。', fit: '科幻轻剧情' },
  { no: 58, direction: 'micro-story', capability: 'external', title: '假如人类突然听懂了植物说话', scene: '男生坐到草坪上，脚下无数小草七嘴八舌抱怨他太沉，旁边大树还在八卦前面那对情侣。', why: '多角色配音，笑点密集。', fit: '脑洞轻喜剧' },
  { no: 59, direction: 'micro-story', capability: 'external', title: '失控的 AI 管家过度关心主人', scene: '男主熬夜想偷吃泡面，智能冰箱自动上锁、扫地机器人堵住卧室门、音箱用温柔语音把他劝回床上。', why: '拿 AI 调侃 AI，科技圈与普通观众都爱看。', fit: '智能家居广告' },
  { no: 60, direction: 'micro-story', capability: 'external', title: '60 秒无对白默片情感反转', scene: '全程没有一句台词，只靠眼神与动作，递伞、落泪、重逢三个镜头讲完跨越十年的错过。', why: '跨语种通吃，多平台复用。', fit: '情感号、出海内容' },

  { no: 61, direction: 'brand', capability: 'external', title: '护肤品成分潜入毛孔大战干燥', scene: '微距微观视角，干裂如荒漠的皮肤迎来一阵金色精华雨，发光微球渗入肌底，裂地瞬间变成水润绿洲。', why: '把功效拍成看得见的画面。', fit: '美妆品牌', risk: '功效只能做感受化演绎，不能写治疗或永久改善。' },
  { no: 62, direction: 'brand', capability: 'external', title: '咖啡豆炸开涌出热带雨林', scene: '深烘咖啡豆慢动作落入热水，水花顺镜头旋转幻化成阳光穿透的清晨雨林，最后收回到冒热气的杯口。', why: '产地溯源的顶级包装方式。', fit: '高端饮品、茶叶与农产品' },
  { no: 63, direction: 'brand', capability: 'external', title: '跑鞋落地踏碎柏油路变云端跑道', scene: '穿专业跑鞋的脚掌重踏水泥地，落地瞬间地面像云朵一样下陷回弹，周围街道变成高空云端跑道。', why: '把缓震这种看不见的卖点拍成爽感。', fit: '运动品牌' },
  { no: 64, direction: 'brand', capability: 'external', title: '羽绒服暴风雪中步入温暖壁炉', scene: '模特迎着零下三十度暴雪前行，镜头拉近拉链特写，衣服内部像自带一层暖金色结界挡住风雪。', why: '点击率比干讲面料高得多。', fit: '冬季服饰直播引流' },
  { no: 65, direction: 'brand', capability: 'external', title: '降噪耳机戴上瞬间世界静止消音', scene: '地铁轰鸣、街头施工与人声嘈杂里，主角戴上头戴耳机，一道透明声波屏障扩散，车流路人变成慢动作静音。', why: '痛点演绎最直观。', fit: '音频与数码产品' },
  { no: 66, direction: 'brand', capability: 'external', title: '扫拖机器人一推把油污地面变镜子', scene: '倒满酱油、咖啡和面粉的狼藉厨房地面，机器人贴地滑过，所过之处变成能倒映天花板的镜面。', why: '前后强对比的一镜到底转化最高。', fit: '清洁家电' },
  { no: 67, direction: 'brand', capability: 'external', title: '零食破袋瞬间引爆原产地海风或果园', scene: '手指撕开包装的瞬间镜头冲进袋内，扑面是阳光海浪或爆汁果园，随后丝滑切回酥脆咀嚼特写。', why: '快消食品品牌极容易买单。', fit: '零食电商、食品品牌' },
  { no: 68, direction: 'brand', capability: 'external', title: '家具在空毛坯房里自动生长拼装', scene: '空荡荡的水泥房里，木地板自动铺开，沙发和书架像积木一样从地面生长组合，几秒变成洒满阳光的客厅。', why: '家居与全屋定制的黄金引流模板。', fit: '家居品牌、室内设计' },
  { no: 69, direction: 'brand', capability: 'external', title: '防晒霜涂抹后的隐形紫外线护盾', scene: '烈日海滩上紫红色强光射向皮肤，涂抹防晒乳后皮肤表面浮现一层晶莹光膜，把强光柔和弹开。', why: '夏季投流爆款结构，前三秒痛点抓人。', fit: '个护、防晒品类', risk: '不能声称具体防护数值，也不能替代实测报告。' },
  { no: 70, direction: 'brand', capability: 'external', title: '珠宝腕表光影流转微距大片', scene: '深黑绒布上项链与腕表纹丝不动，一道极细冷光扫过切面折射出星芒，背景水珠极慢飘落。', why: '用图生视频零成本替代棚拍摇臂。', fit: '珠宝、腕表' },

  { no: 71, direction: 'guofeng', capability: 'external', title: '宣纸水墨锦鲤跃出画卷', scene: '平铺在木桌上的水墨画里，两条朱砂锦鲤摆尾游动，溅起墨滴跃出纸面，化作流光环绕书房。', why: '好运祈福的常青爆款，评论区全是接好运。', fit: '国风文化号' },
  { no: 72, direction: 'guofeng', capability: 'external', title: '二十四节气东方美人一秒变装', scene: '古风少女在庭院里轻摇团扇，随着落雪、桃花、荷叶或红枫掠过镜头，服饰妆容与背景在节气间流转。', why: '节气节点提前发，算法自带热点推流。', fit: '汉服、茶饮、非遗账号' },
  { no: 73, direction: 'guofeng', capability: 'external', title: '山海经上古神兽现身现代高楼', scene: '傍晚起雾的 CBD 摩天楼之间，一只青鸾或九尾白狐踏着祥云掠过玻璃幕墙，运镜是写实新闻纪实感。', why: '上古神话碰撞现代都市，易引发二创。', fit: '国潮品牌、艺术科普' },
  { no: 74, direction: 'guofeng', capability: 'external', title: '宋代美学点茶、焚香与插花慢镜头', scene: '清晨微光洒进宋式茶室，茶筅击拂出雪白沫饽，一缕青烟从青瓷香炉升起，镜头极慢推进配古琴单音。', why: '高客单价品类的精准获客内容。', fit: '茶叶、沉香、中式器皿' },
  { no: 75, direction: 'guofeng', capability: 'external', title: '敦煌飞天壁画活过来起舞', scene: '斑驳壁画上反弹琵琶的伎乐天缓缓睁眼，衣袂飘带随西域乐声飞出墙面，漫天金色莲花瓣飘落。', why: '高点赞的视觉标杆。', fit: '国潮品牌、文化机构' },
  { no: 76, direction: 'guofeng', capability: 'external', title: '中式传统建筑榫卯结构自动咬合', scene: '空中悬浮着几十根雕刻好的原木构件，在木头敲击声里依次滑入旋转，严丝合缝咬合出斗拱。', why: '纯工艺美学加解压，老少通吃。', fit: '家居、非遗、教学素材' },
  { no: 77, direction: 'guofeng', capability: 'external', title: '十二生肖赛博国潮机甲变身', scene: '陶瓷或青铜材质的生肖瑞兽伴随机械展开声裂开外壳，重组成红金配色的东方国潮机甲。', why: '新年与本命年的爆款营销创意。', fit: '潮玩、盲盒、节庆营销' },
  { no: 78, direction: 'guofeng', capability: 'external', title: '江南烟雨乌篷船一镜穿梭水巷', scene: '细雨清晨，低机位贴着水面跟一叶乌篷船穿过石拱桥，桥上撑油纸伞的姑娘回头，水波倒映粉墙黛瓦。', why: '百搭的高质量氛围素材。', fit: '文旅打卡、民宿引流' },
  { no: 79, direction: 'guofeng', capability: 'local', title: '诗词名句具象化短片', scene: '把「大漠孤烟直，长河落日圆」或「满船清梦压星河」逐句拍成 15 秒画面，配浑厚朗诵。', why: '家长最爱收藏转发的类型。', fit: '教育启蒙、语文号' },
  { no: 80, direction: 'guofeng', capability: 'external', title: '新中式茶饮的东方山水意境片', scene: '一滴碧绿茶汤落进白瓷碗，晕染成流动的青绿山水，远山云雾散开后定格在冒冷雾的奶茶杯上。', why: '新消费门店宣发的创意模板。', fit: '新茶饮、中式烘焙' },

  { no: 81, direction: 'invisible', capability: 'external', title: '一粒药丸进入人体的奇幻旅程', scene: '微距镜头跟一粒胶囊进入人体，穿过柔和发光的血管高速路，在发炎红肿的病灶区释放蓝色修复微粒。', why: '把医学原理拍成画面，比 PPT 直观。', fit: '医学科普、健康号', risk: '用药与疗效必须与说明书一致，不能编造疗程。' },
  { no: 82, direction: 'invisible', capability: 'external', title: '如果地球突然停止自转 10 秒会发生什么', scene: '滨海城市里地球骤然停转，惯性让海水化作百米巨浪扑向陆地，建筑被狂风掀起，配冷静克制的解说。', why: '「如果系列」硬核科普完播率极高。', fit: '硬核科普', risk: '物理机制与数据要核实，画面标「简化模拟」。' },
  { no: 83, direction: 'invisible', capability: 'external', title: '咖啡因进入大脑怎么赶走瞌睡虫', scene: '神经元网络里，腺苷困意小怪兽正要插进受体插座，被飞驰而来的咖啡因特工抢先占满座位。', why: '把生化机制拍成小剧场。', fit: '科普、泛知识、青少年' },
  { no: 84, direction: 'invisible', capability: 'local', title: '复利效应的视觉化滚雪球', scene: '雪山之巅滚下一颗弹珠大的雪球，前 10 秒几乎没变大，跨过临界坡度后几秒膨胀成遮天蔽日的雪崩巨球。', why: '讲透复利最抓眼球的开场画面。', fit: '财经科普、理财顾问、成长博主' },
  { no: 85, direction: 'invisible', capability: 'local', title: '手机信号怎么翻山越岭连上基站', scene: '按下发送键的瞬间，一条发光信息带冲出手机，弹射到屋顶基站再直冲近地轨道卫星，几秒跨越海洋落进另一台手机。', why: '极佳的可视化模板。', fit: '通信、科技数码、青少年科普' },
  { no: 86, direction: 'invisible', capability: 'external', title: '一滴水里藏着的微观宇宙', scene: '镜头从晨露一路无剪辑推进钻进水滴内部，草履虫、硅藻与浮游生物在晶莹水世界里游弋。', why: '高收藏的博物科普题材。', fit: '自然博物' },
  { no: 87, direction: 'invisible', capability: 'local', title: '心理内耗的具象化情绪短片', scene: '主角独坐空房间，头顶飘着一团越缠越紧的黑色毛线云，推开窗深呼吸后阳光把毛线融成飞舞的蒲公英。', why: '视觉隐喻最容易引发深度共鸣。', fit: '心理疗愈、情绪成长、书单号' },
  { no: 88, direction: 'invisible', capability: 'local', title: '飞机为什么能飞上天的气流可视化', scene: '客机机翼侧面，原本透明的空气被渲染成红蓝发光流线，直观展示上方流速快、下方托举升力的状态。', why: '硬核加分利器。', fit: '航空、物理、机械原理' },
  { no: 89, direction: 'invisible', capability: 'local', title: '太阳熄灭 8 分钟后地球的真实变化', scene: '前 8 分钟地球依然阳光明媚毫无察觉，第 8 分 20 秒天空瞬间漆黑，字幕跳到几周后冰霜已爬满玻璃窗。', why: '天文赛道的高热度经典母题。', fit: '天文科普', risk: '时间线要标明是简化推演，别写成预言。' },
  { no: 90, direction: 'invisible', capability: 'local', title: 'AI 大模型怎么思考的立体神经网络', scene: '输入一句话，文字拆成发光晶体飞入一座由亿万条金色丝线构成的悬浮星系，内部电流闪耀聚合，最终生成一幅画。', why: 'AI 科技号最缺的高级科技感素材。', fit: 'AI 科技、企业数字化宣讲' },

  { no: 91, direction: 'warm', capability: 'external', title: '老照片里逝去亲人重新微笑挥手', scene: '泛黄模糊的黑白老照片修成高清首帧，照片里的老人自然眨眼、转头露出笑容，轻轻朝镜头挥手。', why: '春节与清明重阳节点最催泪。', fit: '老照片复活定制小单', risk: '用他人照片须本人或家属授权，合成效果要明确标注。' },
  { no: 92, direction: 'warm', capability: 'external', title: '跨越 20 年拥抱小时候的自己', scene: '下班疲惫的成年人走在黄昏旧巷，迎面跑来一个背着大书包、满脸笑容的 8 岁自己，两人停下紧紧相拥。', why: '年度总结与毕业季最容易刷屏。', fit: '情感模板、生日与毕业季' },
  { no: 93, direction: 'warm', capability: 'external', title: '宠物去汪星或喵星后的第一天', scene: '云朵铺成的草坪上，年迈生病的小狗穿过光门瞬间恢复年轻，耳朵竖起追着彩色泡泡奔跑，回头摇尾巴。', why: '戳中养宠人泪点，转发极高。', fit: '宠物、情感内容' },
  { no: 94, direction: 'warm', capability: 'external', title: '2000 年代暑假午后的老家客厅', scene: '吊扇嘎吱慢转，老式显像管电视放着动画片，凉席上摆着冰镇西瓜和汽水，窗外蝉鸣，斜阳洒在绿色花砖地板上。', why: '精准收割三代人的怀旧情绪。', fit: '怀旧号、家居改造' },
  { no: 95, direction: 'warm', capability: 'external', title: '高中毕业那年夏天的空教室', scene: '夕阳染红黑板报上的倒计时，窗帘被晚风高高扬起，课桌上留着写满涂鸦的课本，镜头缓缓退向门口定格。', why: '毕业季与开学季百试百灵。', fit: '怀旧、金曲、校园内容' },
  { no: 96, direction: 'warm', capability: 'external', title: '爸妈年轻时的恋爱电影片段', scene: '用父母年轻时的旧合影做首帧，还原九十年代骑着二八大杠穿过林荫路、在照相馆门口牵手笑起来的电影感画面。', why: '父母节日的情感爆款。', fit: '情感定制礼物', risk: '真人肖像需授权，别做成虚假纪实或新闻化表述。' },
  { no: 97, direction: 'warm', capability: 'external', title: '深夜独居打工人推门亮起的一盏灯', scene: '寒风里独自拎着外卖走回出租屋，钥匙拧开门的瞬间屋里暖黄小台灯亮起，热气腾腾的汤碗和猫迎上来。', why: '独居情绪的高转化治愈画面。', fit: '小家电、租房改造、情感电台' },
  { no: 98, direction: 'warm', capability: 'external', title: '春运绿皮火车窗外掠过的万家灯火', scene: '车厢暖黄灯光映着靠窗打盹的归乡人，车窗玻璃倒映脸庞，窗外暗蓝夜色里一片片亮着灯的村庄温柔掠过。', why: '返乡季与春节营销的情感杀手锏。', fit: '春节营销、品牌年度片' },
  { no: 99, direction: 'warm', capability: 'external', title: '一棵树陪伴一家人的五十年四季', scene: '固定机位看老院门口的桂花树从树苗长成大树，树下玩耍的孩子长大成家，又牵着新的小朋友在树下乘凉。', why: '有温度的品牌大片结构。', fit: '房地产、保险、汽车与家居' },
  { no: 100, direction: 'warm', capability: 'external', title: '写给 10 年后自己的时空信件', scene: '台灯下，一只手在信纸上写下日期，字迹化作发光粒子穿过十年春夏秋冬的日出日落，落进未来窗台的茶杯旁。', why: '跨年节点必发，引导评论区写下心愿。', fit: '情感号、跨年营销' },
]

/** 页面上的筛选：全部、能在 RUOK 出片、要外部生成、只看有合规提示。 */
export type IdeaFilter = 'all' | IdeaCapability | 'risk'

export const IDEA_FILTERS: readonly { readonly id: IdeaFilter; readonly label: string }[] = [
  { id: 'all', label: '全部' },
  { id: 'local', label: '能直接出片' },
  { id: 'external', label: '要外部生成' },
  { id: 'risk', label: '有合规提示' },
]

export const CAPABILITY_COPY: Readonly<Record<IdeaCapability, { readonly label: string; readonly note: string }>> = {
  local: { label: '能直接出片', note: '纯图形与版式，RUOK 的 HTML 逐帧渲染能做，出片后直接走审片机检。' },
  external: { label: '要外部生成', note: '需要写实奇观或角色表演，画面交给视频模型生成，RUOK 负责分镜、剪辑与审片。' },
}

export const directionById = (id: IdeaDirectionId) => IDEA_DIRECTIONS.find(direction => direction.id === id)

export function ideaById(ideas: readonly CreativeIdea[], no: number) {
  return ideas.find(idea => idea.no === no)
}

export const ideaIdOf = (idea: CreativeIdea) => `idea-${String(idea.no).padStart(2, '0')}`

export function searchWords(query: string) {
  return query.trim().toLowerCase().split(/\s+/).filter(Boolean)
}

function searchText(idea: CreativeIdea) {
  const direction = directionById(idea.direction)
  return [idea.title, idea.scene, idea.why, idea.fit, idea.risk ?? '', direction?.label ?? ''].join('\n').toLowerCase()
}

export function matchesIdeaSearch(idea: CreativeIdea, query: string) {
  const words = searchWords(query)
  if (!words.length) return true
  const text = searchText(idea)
  return words.every(word => text.includes(word))
}

export function filterIdeas(ideas: readonly CreativeIdea[], filter: IdeaFilter, query: string) {
  return ideas.filter(idea => {
    const hit = filter === 'all'
      || (filter === 'risk' ? !!idea.risk : idea.capability === filter)
    return hit && matchesIdeaSearch(idea, query)
  })
}

/** 每个筛选标签上的计数跟随搜索词。 */
export function countIdeas(ideas: readonly CreativeIdea[], query: string): Record<IdeaFilter, number> {
  const counts: Record<IdeaFilter, number> = { all: 0, local: 0, external: 0, risk: 0 }
  for (const idea of ideas) {
    if (!matchesIdeaSearch(idea, query)) continue
    counts.all++
    counts[idea.capability]++
    if (idea.risk) counts.risk++
  }
  return counts
}

/** 按十个方向分组，空分组不返回，组内保持编号顺序。 */
export function groupIdeas(ideas: readonly CreativeIdea[]) {
  return IDEA_DIRECTIONS
    .map(direction => ({ direction, ideas: ideas.filter(idea => idea.direction === direction.id) }))
    .filter(group => group.ideas.length > 0)
}

/** 创意方向落到已有的选题角度上，转成选题时不至于全都一个角度。 */
const DIRECTION_ANGLE: Readonly<Record<IdeaDirectionId, TopicAngle>> = {
  'stop-scroll': 'contrarian',
  'talk-back': 'contrarian',
  'no-dialogue': 'checklist',
  'miniature': 'tutorial',
  'history': 'tutorial',
  'micro-story': 'review',
  'brand': 'review',
  'guofeng': 'cross-niche',
  'invisible': 'tutorial',
  'warm': 'review',
}

export const ideaAngle = (idea: CreativeIdea): TopicAngle => DIRECTION_ANGLE[idea.direction]

/** 创意库默认按抖音口径起，时长跟平台一致。 */
export const ideaPlatform = (_idea: CreativeIdea): TopicPlatform => 'douyin'

/** 开场钩子：直接把第一个画面推到第一秒，不做自我介绍和铺垫。 */
export function ideaHook(idea: CreativeIdea) {
  const first = idea.scene.split(/[，。；]/).filter(Boolean)[0] ?? idea.scene
  return `${first}。第一秒就是这个画面，不铺垫、不自我介绍。`
}

/** 三拍结构：先给真实场景，再让违和出现，最后把反差做足留一句能转发的话。 */
export function ideaOutline(idea: CreativeIdea): readonly string[] {
  const beats = [
    `0–3 秒：先把真实场景交代清楚（${idea.scene.split(/[，。；]/).filter(Boolean)[0] ?? idea.scene}），让观众认出这是日常。`,
    `3–8 秒：违和出现——${idea.title}，一次只给一个反常点，别同时抛三个。`,
    `8–15 秒：把反差做足后收住，最后一句留给观众想转给别人的话；需要接单的在这一拍露出产品。`,
  ]
  return beats
}

/** 卡片上「复制开拍脚本」的正文：一条创意变成写手和剪辑都能照着做的一页。 */
export function ideaScript(idea: CreativeIdea) {
  const direction = directionById(idea.direction)
  return [
    `#${String(idea.no).padStart(2, '0')} ${idea.title}${direction ? `（${direction.label}）` : ''}`,
    `画面：${idea.scene}`,
    `为什么有效：${idea.why}`,
    `适合：${idea.fit}`,
    `能力：${CAPABILITY_COPY[idea.capability].label}——${CAPABILITY_COPY[idea.capability].note}`,
    idea.risk ? `合规：${idea.risk}` : '',
    `开场钩子：${ideaHook(idea)}`,
    '结构：',
    ...ideaOutline(idea).map((line, index) => `${index + 1}. ${line}`),
  ].filter(Boolean).join('\n')
}

/** 存进选题篮的一条：字段与智能选题页的 SavedTopic 对齐，两个页面读写同一份 localStorage。 */
export type IdeaBasketTopic = {
  readonly id: string
  readonly title: string
  readonly hook: string
  readonly angle: TopicAngle
  readonly platform: TopicPlatform
  readonly format: string
  readonly savedAt: number
  readonly evidence: string
}

/** Added by the RUOK fork on 2026-12-25: 与智能选题页共用的选题篮键名，改一处要同步改另一处。 */
export const TOPIC_BASKET_KEY = 'ruok-topic-basket'

export function basketTopicFromIdea(idea: CreativeIdea, savedAt: number): IdeaBasketTopic {
  const direction = directionById(idea.direction)
  return {
    id: ideaIdOf(idea),
    title: idea.title,
    hook: ideaHook(idea),
    angle: ideaAngle(idea),
    platform: ideaPlatform(idea),
    format: idea.capability === 'local' ? '图文动效' : '视频模型生成 + 剪辑',
    savedAt,
    evidence: `创意库 #${String(idea.no).padStart(2, '0')} · ${direction?.label ?? idea.direction}`,
  }
}

/** 把一条创意并进已有的选题篮，同标题不重复，最多留 60 条。 */
export function mergeBasketTopic(existing: readonly unknown[], idea: CreativeIdea, savedAt: number) {
  const entry = basketTopicFromIdea(idea, savedAt)
  const kept = existing.filter(item => !(item && typeof item === 'object' && (item as { title?: unknown }).title === entry.title))
  return { entry, list: [entry, ...kept as IdeaBasketTopic[]].slice(0, 60), duplicate: kept.length !== existing.length }
}
