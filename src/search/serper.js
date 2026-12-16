import { clean, httpUrl, postSearch, SearchError } from './client.js';

const excluded = [
  'instagram.com', 'facebook.com', 'threads.com', 'threads.net', 'shutterstock.com',
  'gettyimages.com', 'istockphoto.com', 'alamy.com', 'dreamstime.com', '123rf.com',
  'depositphotos.com', 'stock.adobe.com', 'bigstockphoto.com', 'vectorstock.com', 'canstockphoto.com', 'pond5.com',
];
const watermark = /shutterstock|gettyimages|istockphoto|alamy|dreamstime|123rf|depositphotos|adobe\.stock|stock\.adobe|bigstockphoto|vectorstock|canstockphoto|pond5|fotolia|thinkstock|envato|graphicriver|freepik|vecteezy|rawpixel|pixta/i;

export async function searchImages({ url, key, limit }, query, signal) {
  const q = [query, ...excluded.map(d => '-site:' + d)].join(' ');
  const num = limit * 2;
  const body = await postSearch(url, { 'X-API-KEY': key }, [{ q, num }], signal);
  const images = body?.[0]?.images;
  if (!Array.isArray(images)) throw new SearchError('图片搜索返回格式异常');
  const results = [], seen = new Set();
  for (const item of images) {
    const image = httpUrl(item?.imageUrl);
    if (!image || seen.has(image) || watermark.test(image) || /\.(html?|php|aspx?|jsp|shtml)$/i.test(new URL(image).pathname)) continue;
    seen.add(image);
    results.push({
      title: clean(item.title, 160), url: image, source_url: httpUrl(item.link),
      width: Number.isSafeInteger(item.imageWidth) ? item.imageWidth : undefined,
      height: Number.isSafeInteger(item.imageHeight) ? item.imageHeight : undefined,
      thumbnail: httpUrl(item.thumbnailUrl),
    });
    if (results.length === num) break;
  }
  return results;
}
