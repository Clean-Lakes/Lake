import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import type {AgentRun, Resource} from '../../shared/contracts';
import {revealTail,splitRevealTokens} from '../src/answerRevealTokens';
import {AssistantMarkdown, ObjectReferencesProvider} from '../src/AssistantMarkdown';
import type {FileChange} from '../src/file-changes-model';
import {extractAnswerSources, LakeAIAnswer} from '../src/LakeAIAnswer';
import {objectCatalog} from '../src/objectReferences';

const sshResource: Resource = {
  id: 'host-jdy-4c8g',
  projectId: 'project',
  kind: 'ssh',
  name: '京东云服务器',
  description: '',
  status: 'available',
  ssh: {host: '192.0.2.10', port: 22, username: 'ops', password: 'secret-should-never-appear'},
};

const dbResource: Resource = {
  id: 'db-lake-pg',
  projectId: 'project',
  kind: 'database',
  name: '主库 PostgreSQL',
  description: '',
  status: 'available',
  settings: {host: 'pg.internal', port: 5432, password: 'db-secret-never-appear'},
};

const files: FileChange[] = [
  {id: 'file-pg-hba', path: '/etc/postgresql/15/main/pg_hba.conf', target: '主库节点', status: 'completed', action: 'inspect', previewable: true},
];

const tasks: AgentRun[] = [
  {id: 'task-recheck', name: '京东云只读复测', status: 'completed', task: '核对 CPU 与 PostgreSQL 状态'},
];

test('extractAnswerSources collects deduplicated resources, files and tasks while skipping fenced code and secrets', () => {
  const catalog = objectCatalog([sshResource, dbResource], files, tasks);
  const prose = [
    '已完成对 京东云服务器 与 京东云服务器 的复测，并检查了 pg_hba.conf。',
    '',
    '```bash',
    'ssh 京东云服务器 # 主库 PostgreSQL 不应在代码块里重复提取',
    '```',
    '',
    '另外关联任务 京东云只读复测 也已记录，PostgreSQL 运行正常。',
  ].join('\n');

  const sources = extractAnswerSources(prose, catalog);
  assert.deepEqual(
    sources.map((s) => [s.id, s.title, s.snippet]),
    [
      ['resource:host-jdy-4c8g', '京东云服务器', '192.0.2.10:22'],
      ['file:file-pg-hba', 'pg_hba.conf', '主库节点 · /etc/postgresql/15/main/pg_hba.conf'],
      ['task:task-recheck', '京东云只读复测', '核对 CPU 与 PostgreSQL 状态'],
    ],
  );
  assert.ok(!JSON.stringify(sources).includes('secret-should-never-appear'));
  assert.ok(!JSON.stringify(sources).includes('db-secret-never-appear'));

  assert.deepEqual(extractAnswerSources('只是普通对话，没有引用任何资源或文件。', catalog), []);
});

test('LakeAIAnswer renders affectUI Clean shell without source cards by default, keeps GFM tables, inline references and localized actions', () => {
  const markdown = [
    '复测完成：**主机和业务正常**，已核对 京东云服务器 与 pg_hba.conf。',
    '',
    '| 项目 | 本次实测 | 上一轮 |',
    '| --- | --- | --- |',
    '| SSH | 实测连通 | 连通 |',
    '| CPU 负载 | `0.31/0.80/0.68` | `0.10/0.06/0.05` |',
  ].join('\n');

  const html = renderToStaticMarkup(
    createElement(ObjectReferencesProvider, {
      resources: [sshResource],
      files,
      children: createElement(LakeAIAnswer, {
        sessionId: 'sess-1',
        id: 'msg-1',
        text: markdown,
        createdAt: '2026-12-05T11:08:00+08:00',
        children: createElement(AssistantMarkdown, {children: markdown}),
      }),
    }),
  );

  assert.ok(html.includes('class="ui-ansc lake-ai-answer"'));
  assert.ok(!html.includes('class="ui-ansc__sources"') && !html.includes('aria-label="参考来源"'));
  assert.ok(html.includes('京东云服务器') && html.includes('pg_hba.conf'));
  assert.ok(html.includes('markdown-table-scroll') && html.includes('<td>SSH</td>'));
  assert.ok(html.includes('data-object-id="resource:host-jdy-4c8g"'));
  assert.ok(html.includes('aria-label="复制回复"'));
  assert.ok(html.includes('aria-label="反馈"') && html.includes('aria-label="有帮助"') && html.includes('aria-label="需要改进"'));
  assert.ok(html.includes('不准确') && html.includes('来源不对') && html.includes('太长') && html.includes('已过期'));
  assert.ok(html.includes('aria-label="朗读回复"') && html.includes('aria-label="更多回复操作"'));
  assert.ok(html.includes('<time '));

  const optedInHtml = renderToStaticMarkup(
    createElement(ObjectReferencesProvider, {
      resources: [sshResource],
      files,
      children: createElement(LakeAIAnswer, {
        sessionId: 'sess-1',
        id: 'msg-1b',
        text: markdown,
        showSources: true,
        children: createElement(AssistantMarkdown, {children: markdown}),
      }),
    }),
  );
  assert.ok(optedInHtml.includes('class="ui-ansc__sources"') && optedInHtml.includes('aria-label="参考来源"'));

  const animatedHtml = renderToStaticMarkup(
    createElement(ObjectReferencesProvider, {
      resources: [sshResource],
      files,
      children: createElement(LakeAIAnswer, {
        sessionId: 'sess-1',
        id: 'msg-1c',
        text: markdown,
        animate: true,
        showSources: true,
        children: createElement(AssistantMarkdown, {children: markdown}),
      }),
    }),
  );
  assert.ok(animatedHtml.includes('data-animate=""'));
  assert.ok(animatedHtml.includes('animation-delay:120ms'));
});

test('reveal tail keeps a bounded set of stable words without skipping a partial word or the prefix', () => {
  const text = '响应时间 92.3ms 👩🏻‍💻 已完成。'.repeat(70);
  const tokens = splitRevealTokens(text);
  assert.deepEqual(revealTail(tokens,0), []);
  for (const length of [1,tokens[10]!.start,tokens[80]!.start+1,text.length]) {
    const tail = revealTail(tokens,length);
    const all = tokens.filter(token=>token.start<length);
    assert.deepEqual(tail,all.slice(-64));
    assert.equal(tail.at(-1),all.at(-1));
    const prefix = text.slice(0,tail[0]!.start);
    assert.equal(prefix+tail.map(t=>text.slice(t.start,Math.min(length,t.end))).join(''),text.slice(0,length));
  }
});

test('splitRevealTokens is lossless for CJK, mixed metrics, emoji ZWJ clusters, punctuation and newlines', () => {
  const samples = [
    '主机 jdy-4c8g-host 当前 MemAvailable 为 2.09 GiB (27.67%)，si/so 0/0。',
    'InnoDB buffer pool 命中率 99.2%，orders_pending 触发 920ms 行锁等待。\n\n结论：补充 (tenant_id, status) 联合索引！',
    '中文👩🏽‍💻 e\u0301 🇨🇳 测试完成。',
  ];
  for (const sample of samples) {
    const tokens = splitRevealTokens(sample);
    assert.ok(tokens.length > 0);
    assert.equal(tokens.map((t) => t.text).join(''), sample);
    for (const tok of tokens) {
      assert.equal(sample.slice(tok.start, tok.end), tok.text);
    }
  }
  const metricTokens = splitRevealTokens('jdy-4c8g-host 2.09 GiB 99.2% 920ms，已完成。').map((t) => t.text.trim());
  assert.ok(metricTokens.includes('jdy-4c8g-host'));
  assert.ok(metricTokens.includes('2.09'));
  assert.ok(metricTokens.includes('99.2%'));
  assert.ok(metricTokens.includes('920ms，'));
  assert.ok(metricTokens.includes('已完'));
  assert.ok(metricTokens.includes('成。'));
  assert.equal(splitRevealTokens('').length, 0);
});

test('ai-answer-clean and assistantProse expose height glide, card stagger and blur-fade animations', () => {
  const aiAnswerTsx = readFileSync(new URL('../src/components/ui/ai-answer-clean.tsx', import.meta.url), 'utf8');
  assert.match(aiAnswerTsx, /smoothHeight\s*=\s*true/);
  assert.match(aiAnswerTsx, /ResizeObserver/);
  assert.match(aiAnswerTsx, /closest\("\[data-busy\]"\)/);

  const aiAnswerCss = readFileSync(new URL('../src/components/ui/ai-answer-clean.css', import.meta.url), 'utf8');
  assert.match(aiAnswerCss, /\.ui-ansc\[data-animate\]\s+\.ui-ansc__source/);
  assert.match(aiAnswerCss, /ui-ansc-card/);

  const proseCss = readFileSync(new URL('../src/assistantProse.css', import.meta.url), 'utf8');
  assert.match(proseCss, /\.lake-reveal-word/);
  assert.match(proseCss, /@keyframes\s+lake-answer-word-in/);
  assert.match(proseCss, /blur\(3px\)/);
});

test('Lake answer actions skip entrance effects on history and release them after entry', () => {
  const styles = readFileSync(new URL('../src/lakeAIAnswer.css', import.meta.url), 'utf8');
  const citedStyles = readFileSync(new URL('../src/lakeUnifiedSpecialist.css', import.meta.url), 'utf8');
  assert.match(styles, /\.lake-ai-answer:not\(\[data-animate\]\)\s+:is\(\.ui-ansc__action, \.ui-ansc__status\)\s*\{\s*animation-name: none;/);
  assert.match(styles, /\.lake-ai-answer\s+:is\(\.ui-ansc__action, \.ui-ansc__status\)\s*\{\s*animation-fill-mode: backwards;/);
  assert.match(citedStyles, /\.lake-cited-answer\s+\.ui-cac__swap-item:not\(\[data-out\]\)\s*\{\s*animation-fill-mode: backwards;/);
});
