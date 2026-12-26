import { useEffect, useState } from 'react';

const RESET_MS = 1_600;

export function InviteLink({ url }: { url: string }) {
  const [result, setResult] = useState<'Copied' | 'Copy failed' | null>(null);
  // The clipboard API exists only in secure contexts; over plain HTTP the link is selectable.
  const canCopy = 'clipboard' in navigator;

  useEffect(() => {
    if (!result) return;
    const timer = window.setTimeout(() => setResult(null), RESET_MS);
    return () => window.clearTimeout(timer);
  }, [result]);

  const copy = () => {
    navigator.clipboard.writeText(url).then(
      () => setResult('Copied'),
      () => setResult('Copy failed'),
    );
  };

  return (
    <div className="invite">
      <div className="invite-text">
        Invite link
        <code>{url}</code>
      </div>
      {canCopy && (
        <button type="button" className="btn" onClick={copy}>
          <span aria-live="polite">{result ?? 'Copy'}</span>
        </button>
      )}
    </div>
  );
}
