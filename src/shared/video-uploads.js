export const videoModes = {
  recreate: '复刻视频',
  generalize: '泛化复刻',
  ab: 'A/B 裂变',
  style: '参考风格',
};

export const videoModeDescriptions = {
  recreate: '保留构图、动作和时间轴，构建参数化图层并按要求替换内容',
  generalize: '继承原片分镜节奏与动效骨架，自适应适配上传图片、新文案或目标画幅',
  ab: '基于原片动效母版一次裂变导出 A/B 双版本（差异化钩子、主图、文案或配色）同屏对比',
  style: '借鉴视觉配色和动效规律，围绕新主题重新编排内容',
};

export const maxVideoMB = 200;
export const maxVideoBytes = maxVideoMB * 1024 ** 2;
export const maxVideoSeconds = 360;
export const videoAccept = '.mp4,.mov';
export const isVideoName = (name) => /\.(mp4|mov)$/i.test(name);
