export const maxVideoMB = 200;
export const maxVideoBytes = maxVideoMB * 1024 ** 2;
export const maxVideoSeconds = 360;
export const videoAccept = '.mp4,.mov';
export const isVideoName = (name) => /\.(mp4|mov)$/i.test(name);

// Pending/failed uploads have a File. Saved turns (including older ones) have a name.
export const isVideoAttachment = (item) => isVideoName(item?.file?.name ?? item?.name);
