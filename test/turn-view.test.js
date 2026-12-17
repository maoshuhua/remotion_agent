import { test } from 'node:test';
import assert from 'node:assert/strict';
import { turnView } from '../app/chat/turn-view.js';
import { formTool, waiting } from '../src/shared/info-form.js';

const tool = (name, fields) => ({ type: 'tool', name, status: 'done', ...fields });
const text = value => ({ type: 'text', text: value });
const view = (parts, status = 'done') => turnView({ parts, status });

test('groups adjacent commands by type without hiding errors or reordering progress', () => {
  const error = tool('bash', { status: 'error', output: 'failed' });
  const parts = [text('读取'), tool('read_file'), tool('read'), error, tool('read'), text('渲染'),
    tool('hyperframes'), tool('write'), text('完成'), tool('update_plan', { plan: [{}] })];
  const before = structuredClone(parts);
  const { sections, answer } = view(parts);
  const rows = sections[0].rows;
  assert.deepEqual(rows.map(r => r.type), ['text', 'commands', 'text', 'tool', 'commands', 'tool']);
  assert.equal(rows[1].count, 4);
  assert.deepEqual(rows[1].runs.map(run => run.length), [2, 1, 1]);
  assert.equal(rows[1].runs[1][0], error);
  assert.deepEqual(answer, [text('完成')]);
  assert.deepEqual(parts, before);
});

test('waiting and answered forms separate phases, keeping a live continuation open', () => {
  const form = tool(formTool, { status: waiting });
  const first = view([text('选择'), form], waiting);
  assert.equal(first.sections[0].status, 'done');
  assert.equal(first.sections[1], form);
  const receipt = tool(formTool, { answer: { action: 'confirm' } });
  const next = view([text('选择'), receipt, tool('bash'), text('处理中')], 'running');
  assert.equal(next.sections[1], receipt);
  assert.equal(next.sections[2].status, 'running');
  assert.deepEqual(next.answer, [text('处理中')]);
});

test('explicit receipts keep error positions and replace duplicate generated audio, keeping review frames in the process', () => {
  const song = { status: 'success', path: 'song.wav', preview: 'audio' };
  const voice = { ...song, path: 'voice.wav' };
  const review = tool('hyperframes', { files: [{ status: 'success', path: 'sheet.png', preview: 'image' }] });
  const files = [{ status: 'error', error: 'missing' }, song];
  const result = view([tool('generate_audio', { files: [song, voice] }), review,
    tool('await_audio', { files: [voice] }), tool('present_files', { files }), text('完成')]);
  assert.deepEqual(result.deliveries, [[voice], files]);
  assert.equal(result.sections[0].rows[1], review);
  assert.deepEqual([...result.delivered], ['song.wav']);
});

test('plain text, tool-only, stopped and failed turns stay readable', () => {
  assert.deepEqual(view([text('你好')]).sections, []);
  assert.deepEqual(view([text('你好')]).answer, [text('你好')]);
  for (const status of ['stopped', 'error', 'done']) {
    const result = view([tool('bash')], status);
    assert.equal(result.sections[0].status, status);
    assert.deepEqual(result.answer, []);
  }
});

test('reopening a stopped turn never shows a stale running tool', () => {
  const original = tool('bash', { status: 'running' });
  const { sections } = view([original], 'stopped');
  assert.equal(sections[0].rows[0].runs[0][0].status, 'stopped');
  assert.equal(original.status, 'running');
});

test('a retried, verified MP4 appears once even if delivered under two names', () => {
  const probe = {ok:true,sha256:'a'.repeat(64)};
  const original = {status:'success',path:'export.mp4',preview:'video',variant:{id:'',label:'薄荷气泡水'}};
  const renamed = {...original,path:'mint.mp4'};
  const failed = tool('present_files', {status:'error',args:{filepaths:[renamed.path,'missing']},
    files:[{status:'error',error:'retry'}, {status:'error',error:'missing'}]});
  const parts = [
    tool('hyperframes', {args:{action:'export'},output:JSON.stringify({path:original.path,probe})}),
    failed,
    tool('media_probe', {args:{path:renamed.path},output:JSON.stringify(probe)}),
    tool('present_files', {files:[renamed]}),
    tool('present_files', {files:[original]}),
  ];
  const result = view(parts);
  assert.deepEqual(result.deliveries, [[failed.files[1]],[renamed]]);
  assert.deepEqual([...result.delivered],[renamed.path,original.path]);
  assert.equal(result.sections[0].rows[1],failed);
  parts[2].output = JSON.stringify({ok:true,sha256:'b'.repeat(64)});
  assert.deepEqual(view(parts).deliveries, [[failed.files[1]],[renamed],[original]]);
});

test('a mixed receipt retried as a batch keeps only one card for each successful path', () => {
  const source = {status:'success',path:'index.html'};
  const movie = {status:'success',path:'movie.mp4',preview:'video'};
  const args = {filepaths:[movie.path,source.path]};
  const result = view([
    tool('present_files',{args,files:[{status:'error',error:'pending'},source]}),
    tool('present_files',{args,files:[movie,source]}),
  ]);
  assert.deepEqual(result.deliveries.flat(),[source,movie]);
});
