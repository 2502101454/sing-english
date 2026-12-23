import test from 'node:test';
import assert from 'node:assert/strict';
import { parseTasks, parseTaskHeader, tasksToScript, validateTasks, MAX_TASKS } from '../../src/core/taskParser.js';

test('paragraphs stay intact across sentence punctuation and wrapped lines', () => {
  const tasks = parseTasks('Hello there. How are you?\nThis is the same paragraph.\n\nA second paragraph! Ready?');
  assert.equal(tasks.length, 2);
  assert.equal(tasks[0].text, 'Hello there. How are you?\nThis is the same paragraph.');
  assert.equal(tasks[1].text, 'A second paragraph! Ready?');
  assert.equal(parseTasks('An unsegmented script. Many sentences! Still one task?').length, 1);
  assert.deepEqual(parseTasks(' \n\n '), []);
});

test('explicit turns split without blank lines and labels do not enter spoken text', () => {
  const tasks = parseTasks('[00:18] Lindsay: Welcome back. Today we talk about travel.\nMichelle [00:42]: Yes! Let us start.\nHost: [01:10] One more thing.');
  assert.equal(tasks.length, 3);
  assert.deepEqual(tasks.map(({ speaker, timestamp }) => [speaker, timestamp]), [
    ['Lindsay', '00:18'], ['Michelle', '00:42'], ['Host', '01:10'],
  ]);
  assert.equal(tasks[0].text, 'Welcome back. Today we talk about travel.');
  for (const task of tasks) assert.equal(task.compareText, task.text);
  assert.equal(tasks[2].compareText, 'One more thing.');
});

test('standalone speaker and timestamp headings attach to the following paragraph', () => {
  const tasks = parseTasks('00:18\nLindsay:\n\nWelcome to the show.\nThis is still my turn.\n\n00:42\nMichelle:\nHello there.');
  assert.equal(tasks.length, 2);
  assert.equal(tasks[0].speaker, 'Lindsay');
  assert.equal(tasks[0].timestamp, '00:18');
  assert.equal(tasks[0].text, 'Welcome to the show.\nThis is still my turn.');
  assert.equal(tasks[1].speaker, 'Michelle');
  assert.equal(tasks[1].timestamp, '00:42');
  assert.deepEqual(parseTasks('Lindsay:\n[00:18]'), []);
});

test('time ranges, hour timestamps, Unicode names, and CRLF remain source labels', () => {
  const tasks = parseTasks('00:01:18 – 00:01:42 Dr. Smith: First paragraph.\r\n\r\n[01:42.500] José: Second paragraph.');
  assert.equal(tasks.length, 2);
  assert.equal(tasks[0].speaker, 'Dr. Smith');
  assert.equal(tasks[0].timestamp, '00:01:18 – 00:01:42');
  assert.equal(tasks[0].compareText, 'First paragraph.');
  assert.equal(tasks[1].speaker, 'José');
  assert.equal(tasks[1].timestamp, '01:42.500');
  assert.equal(parseTasks('We meet at 12:30. This is spoken text.')[0].speaker, '');
  assert.equal(parseTasks('The ratio is 3:2 and that is fine.')[0].timestamp, '');
  assert.equal(parseTasks('At noon\nwe will meet.')[0].text, 'At noon\nwe will meet.');
});

test('structured PDF tasks preserve paragraph content and validate untrusted provider data', () => {
  const input = [{ text: ' First sentence. Another one! ', speaker: 'Lindsay', timestamp: '[00:18]' }];
  const valid = validateTasks(input);
  assert.equal(valid.ok, true);
  assert.equal(valid.value[0].text, 'First sentence. Another one!');
  assert.equal(valid.value[0].timestamp, '00:18');
  assert.equal(valid.value[0].seq, 1);
  assert.equal(validateTasks([]).ok, false);
  assert.equal(validateTasks([{ text: '!!!' }]).ok, false);
  assert.equal(validateTasks([{ text: 'Hello.', speaker: 'a\nb' }]).ok, false);
  assert.equal(validateTasks([{ text: 'Hello.', timestamp: 123 }]).ok, false);
  assert.equal(validateTasks([{ text: 'a'.repeat(50_001) }]).ok, false);
  assert.equal(validateTasks(Array.from({ length: MAX_TASKS + 1 }, () => ({ text: 'Hello.' }))).ok, false);
});

test('task serialization preserves paragraphs and metadata on a round trip', () => {
  const original = parseTasks('[00:18] Lindsay: First sentence. Another one.\nA wrapped line.\n\nMichelle: A second paragraph.');
  assert.deepEqual(parseTasks(tasksToScript(original)), original);
  const plain = parseTaskHeader('Ordinary text without a header.');
  assert.equal(plain.found, false);
  assert.equal(plain.text, 'Ordinary text without a header.');
});

test('short timestamped utterances and ordinary prose are never swallowed as names', () => {
  const short = parseTasks('[00:18] Hello\n\n[00:20] Yes\n\n[00:22] No');
  assert.deepEqual(short.map(task => task.text), ['Hello', 'Yes', 'No']);
  assert.deepEqual(short.map(task => task.timestamp), ['00:18', '00:20', '00:22']);
  assert.ok(short.every(task => task.speaker === ''));
  for (const text of [
    'The important thing is this: listen carefully. Try it again.',
    'It takes 1:30 to get there. That is fine.',
    'For example: take a breath.',
    '3:2 is the ratio.',
    'At 12:30 we can meet.',
  ]) {
    assert.equal(parseTasks(text)[0].compareText, text);
    assert.equal(parseTasks(text)[0].speaker, '');
  }
  const compact = parseTasks('00:18: Lindsay:Hello there.\nSpeaker 1:Welcome back.');
  assert.equal(compact.length, 2);
  assert.equal(compact[0].text, 'Hello there.');
  assert.equal(compact[0].timestamp, '00:18');
  assert.equal(compact[1].speaker, 'Speaker 1');
});
