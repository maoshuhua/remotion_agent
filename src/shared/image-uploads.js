export const maxImages = 30;
export const maxImageMB = 30;
export const maxImageBytes = maxImageMB * 1024 * 1024;
export const imageExtensions = {
  jpg: 'jpeg', jpeg: 'jpeg', png: 'png', webp: 'webp', gif: 'gif',
  bmp: 'bmp', heic: 'heic', heif: 'heif', tif: 'tiff', tiff: 'tiff',
};
export const imageAccept = Object.keys(imageExtensions).map((ext) => '.' + ext).join(',');
export const imageFormats = 'JPG、PNG、WebP、GIF、BMP、HEIC、HEIF、TIFF';

export function imageFormat(name) {
  const ext = /\.([a-z]+)$/i.exec(name)?.[1].toLowerCase();
  return Object.hasOwn(imageExtensions, ext) ? imageExtensions[ext] : null;
}
