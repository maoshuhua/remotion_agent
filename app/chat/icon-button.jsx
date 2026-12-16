export default function IconButton({ label, children, ...props }) {
  return (
    <button type="button" className="icon" aria-label={label} title={label} {...props}>
      {children}
    </button>
  );
}
