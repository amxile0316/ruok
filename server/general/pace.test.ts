import test from 'node:test';
import assert from 'node:assert/strict';
import { parseFreeze, parseSceneCuts, paceSummary, paceChecksFrom, colorTagCheck } from './pace.ts';

// Added by the RUOK fork on 2026-12-25: 节奏机检的解析与判定规则。

test('freezedetect 输出解析成静止段落，片尾未闭合的静止按时长收尾', () => {
  const stderr = [
    '[freezedetect @ 000001] freeze_start: 1.25',
    '[freezedetect @ 000001] freeze_end: 3.75',
    '[freezedetect @ 000001] freeze_duration: 2.5',
    'frame= 100 pts=3200',
    '[freezedetect @ 000001] freeze_start: 8.5',
    '[freezedetect @ 000001] freeze_end: 9.0',
    '[freezedetect @ 000001] freeze_start: 12.0',
  ].join('\n');
  assert.deepEqual(parseFreeze(stderr), [{ start: 1.25, end: 3.75 }, { start: 8.5, end: 9 }]);
  assert.deepEqual(parseFreeze(stderr, 14), [{ start: 1.25, end: 3.75 }, { start: 8.5, end: 9 }, { start: 12, end: 14 }]);
  assert.deepEqual(parseFreeze(''), []);
});

test('场景切换输出解析成递增秒数，乱序与非法值被丢掉', () => {
  const stderr = 'showinfo] n:0 pts:320 pts_time:3.2\nshowinfo] n:1 pts:100 pts_time:1.0\nshowinfo] pts_time:abc\n';
  assert.deepEqual(parseSceneCuts(stderr), [1, 3.2]);
});

test('静止超过 1.2 秒才算弱段落，间隔取 0 与片尾之间的真实空档', () => {
  const summary = paceSummary(12, [{ start: 1, end: 2 }, { start: 5, end: 7.5 }], [2.5, 4]);
  assert.deepEqual(summary.weak, [{ start: 5, end: 7.5 }]);
  assert.equal(summary.cuts, 2);
  assert.equal(summary.longestGap, 8, '4 秒到片尾 12 秒是最长无变化间隔');
  assert.equal(summary.gapStart, 4);
  assert.equal(summary.gapStill, 2.5, '这段间隔里只有 2.5 秒是真静止');
});

test('短于阈值的呼吸不报告，长静止给出具体秒数与改法', () => {
  const good = paceChecksFrom(paceSummary(10, [{ start: 1, end: 1.8 }], [2, 4, 6, 8]), 10);
  assert.ok(good.every(c => c.ok), JSON.stringify(good));
  const bad = paceChecksFrom(paceSummary(12, [{ start: 5, end: 7.5 }], [2]), 12);
  assert.equal(bad[0].ok, false);
  assert.match(bad[0].text, /5\.0–7\.5 秒（2\.5 秒）/);
  assert.match(bad[0].text, /切镜|动效/);
  assert.equal(bad[1].ok, true, '只有一个镜头但画面都在动，不判成没有变化');
  assert.match(bad[1].text, /10\.0 秒/);
  assert.match(bad[1].text, /一直在动/);
});

test('间隔里大半时间停着才算没有变化，全程在动只是没有硬切的不误报', () => {
  const stalled = paceChecksFrom(paceSummary(12, [{ start: 5, end: 12 }], [2]), 12);
  assert.equal(stalled[1].ok, false, '5 秒到片尾一直停着');
  assert.match(stalled[1].text, /超过 4 秒没有变化/);
  const moving = paceChecksFrom(paceSummary(12, [], []), 12);
  assert.ok(moving.every(c => c.ok), JSON.stringify(moving));
  assert.match(moving[1].text, /一直在动/);
});

test('短片不因为总时长短就被判节奏不合格', () => {
  const checks = paceChecksFrom(paceSummary(5, [], []), 5);
  assert.ok(checks.every(c => c.ok), JSON.stringify(checks));
});

test('色彩标签：bt709 与未标注通过，bt2020/ntsc 必须改', () => {
  assert.equal(colorTagCheck(undefined), null);
  assert.equal(colorTagCheck({ codec_name: 'hevc' }), null);
  assert.equal(colorTagCheck({ codec_name: 'h264', pix_fmt: 'yuv420p', color_space: 'bt709' })?.ok, true);
  const untagged = colorTagCheck({ codec_name: 'h264', pix_fmt: 'yuv420p' });
  assert.equal(untagged?.ok, true);
  assert.match(untagged!.text, /按 bt709 处理/);
  const wrong = colorTagCheck({ codec_name: 'h264', pix_fmt: 'yuv420p', color_space: 'bt2020nc' });
  assert.equal(wrong?.ok, false);
  assert.match(wrong!.text, /color_primaries bt709/);
});
