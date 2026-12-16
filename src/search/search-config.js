import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseEnv } from 'node:util';

export async function readSearchConfig(projectDir, env = process.env) {
  const file = parseEnv(await readFile(join(projectDir, '.env'), 'utf8').catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return '';
  }));

  function service(prefix, provider, endpoint, count) {
    const field = suffix => prefix + '_SEARCH_' + suffix;
    const option = suffix => (env[field(suffix)] ?? file[field(suffix)])?.trim();
    const enabled = option('ENABLED') || 'true';
    if (enabled === 'false') return;
    // Never send a file credential to an endpoint supplied by a different environment.
    const source = ['API_KEY', 'BASE_URL', 'PROVIDER'].some(k => env[field(k)] !== undefined) ? env : file;
    const key = source[field('API_KEY')]?.trim();
    if (!key) return;
    const url = source[field('BASE_URL')]?.trim() || endpoint;
    const engine = source[field('PROVIDER')]?.trim() || provider;
    if (enabled !== 'true' || engine !== provider || !URL.canParse(url)) throw Error(prefix + '_SEARCH 配置无效');
    const { protocol, username, password, search, hash } = new URL(url);
    if (protocol !== 'https:' || username || password || search || hash) throw Error(field('BASE_URL') + ' 需要 HTTPS 接口地址');
    function number(name, fallback, max) {
      const value = Number(option(name) || fallback);
      if (!Number.isInteger(value) || value < 1 || value > max) throw Error(field(name) + ' 超出范围');
      return value;
    }
    const tuning = prefix === 'WEB'
      ? { topK: number('MODEL_TOP_K', 3, 12), snippetChars: number('SNIPPET_CHARS', 240, 800) }
      : { topK: number('TOP_K', 3, 12), attempts: number('MAX_ATTEMPTS', 2, 2) };
    return { ...tuning, provider, url, key, limit: number('MAX_RESULTS', count, 12), timeout: number('TIMEOUT_MS', 15000, 60000) };
  }

  return {
    web: service('WEB', 'tencent-wsa', 'https://api.wsa.cloud.tencent.com/SearchPro', 5),
    image: service('IMAGE', 'serper', 'https://google.serper.dev/images', 6),
  };
}
