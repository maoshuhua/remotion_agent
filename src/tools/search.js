import { Type } from 'typebox';
import { SearchError } from '../search/client.js';
import { lookupImages } from '../search/image-lookup.js';
import { excerpt } from '../search/selection.js';
import { searchWeb } from '../search/tencent-wsa.js';
import { limiter } from '../shared/concurrency.js';

const slot = limiter(6);
function parameters(image) {
  return Type.Object({
    query: Type.String({ minLength: 1, maxLength: 400, pattern: '\\S', description: image
      ? '单个主体专名，1–6 词，优先用户或网页中的准确名称。例：上海中心大厦。避免多个主体、时间、运镜和画面描述。'
      : '单一主题的公开关键词，3–8 词，不含私有信息' }),
    for_file: Type.Optional(Type.String({ minLength: 1, maxLength: 240, description: '顺序写多个镜头时，填此参考对应的脚本路径。仅用于本地分组。' })),
    ...(image ? { alias: Type.Optional(Type.String({ minLength: 1, maxLength: 80, description: '可选的同主体公开外文别名，仅低质量时重试' })) } : {}),
  }, { additionalProperties: false });
}

function modelText(details, config) {
  const { results, query, sheet } = details;
  if (!results.length) return query + '：未找到可靠参考，勿推断图像细节。';
  if (sheet) return [query + ' ' + sheet.path, ...results.map(r => '图' + r.ref + ' ' + r.title.slice(0, 36))].join('\n');
  return results.slice(0, config.topK ?? 3).map(r =>
    '文' + r.ref + ' ' + r.title.slice(0, 52) + ' (' + new URL(r.url).hostname + ') ' +
    excerpt(r, query, config.snippetChars ?? 240)).join('\n');
}

async function lookup(root, name, config, query, alias, signal) {
  const timer = AbortSignal.timeout(config.timeout);
  const deadline = signal ? AbortSignal.any([signal, timer]) : timer;
  const start = Date.now();
  const details = { query, engine: config.provider, results: [] };
  try {
    let inline;
    if (name === 'web_search') details.results = await searchWeb(config, query, deadline);
    else inline = await lookupImages(root, config, details, alias, deadline);
    deadline.throwIfAborted();
    details.outcome ??= details.results.length ? 'ok' : 'empty';
    const content = [{ type: 'text', text: modelText(details, config) }];
    if (inline) content.push(inline);
    return { content, details };
  } catch (error) {
    signal?.throwIfAborted();
    details.outcome = timer.aborted ? 'timeout' : 'error';
    const reason = timer.aborted ? '搜索超时' : error instanceof SearchError ? error.message : '搜索服务或预览处理异常';
    return { isError: true, content: [{ type: 'text', text: reason + '，请勿重复请求。' }], details };
  } finally {
    details.elapsedMs = Date.now() - start;
  }
}

export function searchTools(root, { web, image }, cache = new Map()) {
  function tool(name, label, description, config) {
    const images = name === 'image_search';
    return {
      name, label, description, parameters: parameters(images), executionMode: 'parallel',
      async execute(_id, args, signal) {
        signal?.throwIfAborted();
        const query = args.query.trim().replace(/\s+/g, ' ');
        if (!query || query.length > 400) throw Error('请输入 1–400 个字符的搜索词');
        const alias = images ? args.alias?.trim() : undefined;
        const key = JSON.stringify([name, query, alias]);
        const prior = cache.get(key);
        if (!prior) cache.set(key, slot(() => lookup(root, name, config, query, alias, signal), signal));
        const result = await (prior ?? cache.get(key));
        signal?.throwIfAborted();
        return { ...result, details: { ...result.details, ...(prior && { cached: true }),
          ...(args.for_file && { forFile: args.for_file }) } };
      },
    };
  }
  return [
    web && tool('web_search', '搜索网页', '查证事实、技术或尺寸。每次一个主题，独立查询并行。', web),
    image && tool('image_search', '搜索参考图', '搜索单个实名主体的建模参考，返回编号拼图。多个主体分别并行。只用于观察与评审。', image),
  ].filter(Boolean);
}
