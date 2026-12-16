import { useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import IconButton from './icon-button';

export default function Modal({ title, close, children, wide = false }) {
  const dialog = useRef(null);
  useEffect(() => {
    const el = dialog.current;
    el.showModal();
    el.querySelector('input')?.focus();
    return () => el.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      className={wide ? 'wide' : ''}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
      aria-label={title}
    >
      <section>
        <header>
          <h2>{title}</h2>
          <IconButton label="关闭" onClick={close}>
            <X />
          </IconButton>
        </header>
        {children}
      </section>
    </dialog>
  );
}
