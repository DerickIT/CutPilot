import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('../../', import.meta.url));
const readJson = async (relative) => JSON.parse(await readFile(path.join(root, relative), 'utf8'));
const readText = async (relative) => readFile(path.join(root, relative), 'utf8');

const manifestPath = 'assets/templates/chapter-title/manifest.json';
const propsPath = 'assets/templates/chapter-title/props.schema.json';
const directorPath = 'worker/src/agent/prompts/cutpilot-video-director.zh-CN.v1.md';
const manifest = await readJson(manifestPath);
const props = await readJson(propsPath);
const manifestContract = await readJson('docs/contracts/template-manifest.schema.json');
const editPlan = await readJson('docs/contracts/edit-plan.schema.json');
const director = await readText(directorPath);

function validateManifest(value) {
  const required = manifestContract.required;
  const allowed = Object.keys(manifestContract.properties);
  assert.ok(required.every((key) => Object.hasOwn(value, key)));
  assert.ok(Object.keys(value).every((key) => allowed.includes(key)));
  assert.equal(path.resolve(root, path.dirname(manifestPath), value.props_schema_ref), path.resolve(root, propsPath));
  assert.equal(value.id, 'chapter-title@1');
  assert.equal(value.runtime, 'remotion');
  assert.equal(Number.isInteger(value.version) && value.version >= 1, true);
  assert.equal(typeof value.composition_id, 'string');
  assert.equal(typeof value.description, 'string');
  assert.equal(value.props_schema_ref, 'props.schema.json');
  assert.match(value.description, /不是可执行 Composition/);
}

function validateTitleProps(value) {
  assert.deepEqual(Object.keys(value).sort(), ['title']);
  assert.equal(typeof value.title, 'string');
  const cpLength = [...value.title].length;
  assert.ok(cpLength >= 1 && cpLength <= 40, 'title must contain 1–40 Unicode code points');
}

test('manifest follows the repository template manifest contract', () => {
  validateManifest(manifest);
  assert.throws(() => validateManifest({ ...manifest, $schema: 'unknown' }));
  assert.equal(manifestContract.properties.runtime.const, 'remotion');
  assert.equal(manifestContract.properties.version.minimum, 1);
});

test('the documented example resolves to the same local title schema', async () => {
  const example = 'docs/contracts/examples/template-manifest.json';
  const sample = await readJson(example);
  assert.equal(path.resolve(root, path.dirname(example), sample.props_schema_ref), path.resolve(root, propsPath));
});

test('local props schema matches EditPlan title constraints and is closed', () => {
  const planProps = editPlan.properties.scenes.items.properties.props;
  const planTitle = planProps.properties.title;
  assert.equal(props.type, planProps.type);
  assert.equal(props.additionalProperties, planProps.additionalProperties);
  assert.deepEqual(props.required, planProps.required);
  assert.equal(props.properties.title.type, planTitle.type);
  assert.equal(props.properties.title.minLength, planTitle.minLength);
  assert.equal(props.properties.title.maxLength, planTitle.maxLength);
  assert.deepEqual(Object.keys(props.properties), ['title']);
});

test('parameter checks reject empty, overlong, and extra props', () => {
  assert.throws(() => validateTitleProps({ title: '' }));
  assert.throws(() => validateTitleProps({ title: '字'.repeat(41) }));
  assert.throws(() => validateTitleProps({ title: '章节', url: 'https://invalid.example' }));
  assert.doesNotThrow(() => validateTitleProps({ title: '章节标题 30%' }));
});

test('director knowledge keeps security, evidence, review, and plan limits explicit', () => {
  for (const phrase of [
    '唯一写操作是受控 `plan.submit`',
    '全局零基 `segment_index`',
    '不可据此推断场景内容、人物身份、表情、动作、构图或人物在画面哪一侧',
    '不等于批准或渲染',
    'duration_ms`（300–15000ms）',
    'fps=30',
    '不超过 40 个 Unicode 码点',
    '每个且仅每个场景对应一条 evidence',
  ]) assert.ok(director.includes(phrase), `missing director rule: ${phrase}`);
});

test('resources state design intent without claiming installation or render proof', () => {
  assert.match(manifest.description, /不是可执行 Composition/);
  assert.match(props.description, /does not imply installation or render support/);
  assert.match(director, /不证明模板已安装或渲染/);
});
