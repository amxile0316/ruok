import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  MODEL_FILE,asrActiveModel,asrModelDir,asrModelPath,asrStatus,chunkPlan,CHUNK_SECONDS,segmentsToSentences,startModelDownload,whisperBinary,whisperBinaryCandidates,
} from './talk-asr.ts';

test('引擎候选按 环境变量 → 安装包运行库 的顺序排，且去重', () => {
  const candidates = whisperBinaryCandidates({RUOK_WHISPER_BIN: 'D:/custom/whisper-stt-server.exe',OPENSCREEN_BIN: 'D:/app/resources/runtimes/openscreen/Openscreen.exe'});
  assert.equal(candidates[0],'D:/custom/whisper-stt-server.exe');
  assert.ok(candidates[1].endsWith(path.join('resources','electron','native','bin','win32-x64','whisper-stt-server.exe')));
  assert.deepEqual([...new Set(candidates)],candidates);
});

test('没装引擎时返回 null，不会抛错', () => {
  assert.equal(whisperBinary({RUOK_WHISPER_BIN: path.join(os.tmpdir(),'no-such-whisper.exe'),OPENSCREEN_BIN: ''}),null);
});

test('模型目录跟着 OpenScreen 的 profile 走，可用 RUOK_ASR_DIR 覆盖', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'ruok-asr-dir-'));
  try {
    const profile = path.join(dir,'openscreen');
    assert.equal(asrModelDir({OPENSCREEN_USER_DATA_DIR: profile}),path.join(profile,'stt-models'));
    assert.equal(asrModelPath({OPENSCREEN_USER_DATA_DIR: profile}),path.join(profile,'stt-models','whisper-ggml',MODEL_FILE));
    assert.equal(asrModelDir({RUOK_ASR_DIR: path.join(dir,'custom')}),path.join(dir,'custom'));
  } finally { fs.rmSync(dir,{recursive: true,force: true}) }
});

test('状态把「引擎在不在」「模型下没下」分开报，模型没下时给出总量', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'ruok-asr-status-'));
  try {
    const status = asrStatus({RUOK_ASR_DIR: dir,RUOK_WHISPER_BIN: path.join(dir,'missing.exe'),RUOK_WHISPER_MODEL: path.join(dir,'missing.bin')});
    assert.equal(status.engine,false);
    assert.equal(status.model,false);
    assert.equal(status.modelSource,'none');
    assert.equal(status.modelBytes,0);
    assert.ok(status.modelTotal > 0);
    assert.equal(status.download.state,'idle');
  } finally { fs.rmSync(dir,{recursive: true,force: true}) }
});

test('内置模型优先于下载缓存，缺失时回落到缓存路径', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'ruok-asr-bundled-'));
  try {
    const bundled = path.join(dir,'bundled.bin');
    fs.writeFileSync(bundled,'ggml');
    const env = {RUOK_ASR_DIR: path.join(dir,'cache'),RUOK_WHISPER_MODEL: bundled};
    const active = asrActiveModel(env);
    assert.equal(active.source,'bundled');
    assert.equal(active.path,bundled);
    assert.equal(asrStatus(env).modelSource,'bundled');
    // 内置模型在，下载直接被跳过
    assert.equal(startModelDownload(env).state,'ready');
    // 内置文件被删掉后回落到缓存目录，且还没下载时是 none
    fs.rmSync(bundled);
    assert.equal(asrActiveModel(env).source,'none');
    assert.equal(asrActiveModel(env).path,path.join(dir,'cache','whisper-ggml',MODEL_FILE));
  } finally { fs.rmSync(dir,{recursive: true,force: true}) }
});

test('引擎分段转句子：保留偏移、丢掉空文本、时长至少 0.2 秒', () => {
  const sentences = segmentsToSentences([
    {text: ' 今天讲一个方法。 ',start: 0,end: 1.5},
    {text: '   ',start: 1.5,end: 2},
    {text: '先说结论。',start: '2',end: '3'},
    {text: '最后一句。'},
  ],60);
  assert.deepEqual(sentences.map(sentence => sentence.text),['今天讲一个方法。','先说结论。','最后一句。']);
  assert.equal(sentences[0].start,60);
  assert.equal(sentences[1].start,62);
  assert.equal(sentences[1].end,63);
  assert.ok(sentences[2].end - sentences[2].start >= 0.2);
  assert.ok(sentences.every(sentence => sentence.keep));
});

test('长素材按固定长度切块，时间起点按块累加', () => {
  assert.deepEqual(chunkPlan(30),[0]);
  assert.deepEqual(chunkPlan(CHUNK_SECONDS),[0]);
  assert.deepEqual(chunkPlan(CHUNK_SECONDS + 1),[0,CHUNK_SECONDS]);
  assert.deepEqual(chunkPlan(CHUNK_SECONDS * 3),[0,CHUNK_SECONDS,CHUNK_SECONDS * 2]);
});