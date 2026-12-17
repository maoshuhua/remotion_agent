// The same verified export can be delivered under a user-friendly filename.
// Never infer equivalence from filenames, dimensions, or file sizes.
export function recordVideoProbe(hashes, name, input, details) {
  const single = name === 'media_probe';
  if (!single && !(name === 'hyperframes' && input?.action === 'export')) return;
  const path = single ? input?.path : details?.path;
  const probe = single ? details : details?.probe;
  if (!path) return;
  if (probe?.ok && /^[a-f0-9]{64}$/.test(probe.sha256)) hashes.set(path, probe.sha256);
  else hashes.delete(path);
}
