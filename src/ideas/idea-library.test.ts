import test from 'node:test';
import assert from 'node:assert/strict';
import {
  IDEAS, IDEA_DIRECTIONS, IDEA_FILTERS, CAPABILITY_COPY, basketTopicFromIdea, countIdeas, directionById,
  filterIdeas, groupIdeas, ideaAngle, ideaById, ideaHook, ideaIdOf, ideaOutline, ideaScript, matchesIdeaSearch,
  mergeBasketTopic,
} from './idea-library.ts';

// Added by the RUOK fork on 2026-12-25: 创意库的数据与筛选规则。

test('100 条创意编号连续不重复，十个方向各 10 条', () => {
  assert.equal(IDEAS.length, 100);
  assert.deepEqual(IDEAS.map(idea => idea.no), Array.from({ length: 100 }, (_, index) => index + 1));
  assert.equal(IDEA_DIRECTIONS.length, 10);
  for (const direction of IDEA_DIRECTIONS) {
    assert.equal(IDEAS.filter(idea => idea.direction === direction.id).length, 10, direction.label);
  }
  assert.equal(groupIdeas(IDEAS).length, 10);
  assert.equal(groupIdeas(IDEAS).flatMap(group => group.ideas).length, 100);
});

test('每条都有画面、为什么有效与适合谁，编号 6 与 91 带合规提示', () => {
  for (const idea of IDEAS) {
    assert.ok(idea.title.trim(), `#${idea.no} 缺标题`);
    assert.ok(idea.scene.trim().length >= 12, `#${idea.no} 画面太短`);
    assert.ok(idea.why.trim(), `#${idea.no} 缺为什么有效`);
    assert.ok(idea.fit.trim(), `#${idea.no} 缺适合谁`);
    assert.ok(['local', 'external'].includes(idea.capability));
  }
  assert.match(ideaById(IDEAS, 6)!.risk ?? '', /商标/);
  assert.match(ideaById(IDEAS, 91)!.risk ?? '', /授权/);
  assert.ok(IDEAS.filter(idea => idea.risk).length >= 8, '有合规提示的条目不能太少');
});

test('能在 RUOK 里直接出片的只有纯图形那几条', () => {
  const local = IDEAS.filter(idea => idea.capability === 'local');
  assert.deepEqual(local.map(idea => idea.no), [18, 79, 84, 85, 87, 88, 89, 90]);
  for (const idea of local) assert.match(CAPABILITY_COPY[idea.capability].note, /RUOK/);
  assert.match(CAPABILITY_COPY.external.note, /视频模型/);
});

test('搜索按词命中标题、画面与赛道，全部词都要命中', () => {
  assert.equal(filterIdeas(IDEAS, 'all', '锦鲤').length, 1);
  assert.ok(filterIdeas(IDEAS, 'all', '复利').some(idea => idea.no === 84));
  assert.ok(filterIdeas(IDEAS, 'all', '美妆').some(idea => idea.no === 61));
  assert.equal(filterIdeas(IDEAS, 'all', '锦鲤 复利').length, 0, '两个词要同时命中同一条');
  assert.equal(filterIdeas(IDEAS, 'all', '').length, 100);
  assert.equal(matchesIdeaSearch(ideaById(IDEAS, 71)!, '国风'), true, '方向名也算在搜索范围里');
});

test('筛选与计数：能力两档加合规一档，计数跟随搜索词', () => {
  const all = countIdeas(IDEAS, '');
  assert.deepEqual(all, { all: 100, local: 8, external: 92, risk: IDEAS.filter(idea => idea.risk).length });
  assert.ok(filterIdeas(IDEAS, 'local', '').every(idea => idea.capability === 'local'));
  assert.ok(filterIdeas(IDEAS, 'external', '').every(idea => idea.capability === 'external'));
  assert.ok(filterIdeas(IDEAS, 'risk', '').every(idea => !!idea.risk));
  const searched = countIdeas(IDEAS, '国风');
  assert.equal(searched.all, searched.local + searched.external);
  assert.ok(searched.all < 100);
  assert.deepEqual(IDEA_FILTERS.map(item => item.id), ['all', 'local', 'external', 'risk']);
});

test('转选题：方向对应角度，钩子把第一个画面推到第一秒', () => {
  const warm = ideaById(IDEAS, 91)!;
  assert.equal(ideaAngle(warm), 'review');
  assert.equal(ideaAngle(ideaById(IDEAS, 71)!), 'cross-niche');
  const hook = ideaHook(warm);
  assert.ok(hook.startsWith('泛黄模糊的黑白老照片修成高清首帧'), hook);
  assert.match(hook, /第一秒/);
  assert.ok(directionById(warm.direction)?.label);
  const outline = ideaOutline(warm);
  assert.equal(outline.length, 3);
  assert.match(outline[0], /0–3 秒/);
  assert.match(outline[2], /收住/);
});

test('开拍脚本把画面、依据、能力、合规与结构拼成可直接照着做的一页', () => {
  const script = ideaScript(ideaById(IDEAS, 6)!);
  assert.match(script, /^#06 真实街景秒变积木世界（先让人别划走）/);
  assert.match(script, /画面：/);
  assert.match(script, /为什么有效：/);
  assert.match(script, /适合：/);
  assert.match(script, /能力：要外部生成/);
  assert.match(script, /合规：不要写乐高等注册商标/);
  assert.match(script, /1\. 0–3 秒/);
  const localScript = ideaScript(ideaById(IDEAS, 84)!);
  assert.match(localScript, /能力：能直接出片/);
  assert.doesNotMatch(localScript, /合规：/, '没有风险时不写合规一行');
});

test('存进选题篮：字段对齐智能选题页，同标题不重复，最多 60 条', () => {
  const idea = ideaById(IDEAS, 84)!;
  const topic = basketTopicFromIdea(idea, 1_700_000_000_000);
  assert.equal(topic.id, 'idea-84');
  assert.equal(ideaIdOf(idea), 'idea-84');
  assert.equal(topic.platform, 'douyin');
  assert.equal(topic.format, '图文动效');
  assert.equal(topic.savedAt, 1_700_000_000_000);
  assert.match(topic.evidence, /创意库 #84/);
  const first = mergeBasketTopic([], idea, 2);
  assert.equal(first.list.length, 1);
  assert.equal(first.duplicate, false);
  const again = mergeBasketTopic(first.list, idea, 3);
  assert.equal(again.list.length, 1, '同标题不重复存');
  assert.equal(again.duplicate, true);
  assert.equal(again.entry.savedAt, 3, '重复时以新时间戳覆盖');
  const sixty = Array.from({ length: 60 }, (_, index) => ({ title: `旧选题 ${index}` }));
  const pushed = mergeBasketTopic(sixty, idea, 4);
  assert.equal(pushed.list.length, 60);
  assert.equal(pushed.list[0].title, idea.title);
  assert.equal(mergeBasketTopic([], ideaById(IDEAS, 1)!, 5).entry.format, '视频模型生成 + 剪辑');
});
