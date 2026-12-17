export default {
  devIndicators: false,
  poweredByHeader: false,
  reactStrictMode: true,
  distDir: process.env.MOTION_DIST_DIR || (process.env.MOTION_DEV ? '.next-dev' : '.next'),
};
