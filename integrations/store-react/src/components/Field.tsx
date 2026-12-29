import type { InputHTMLAttributes } from 'react';
import type { Refusal } from 'store-client/client';

interface Props extends InputHTMLAttributes<HTMLInputElement> {
  label: string;
  name: string;
  hint?: string;
  /** What is wrong with the value. */
  problem?: string;
}

/** A field of the account's pages. */
export function Field({ label, name, hint, problem, ...attributes }: Props) {
  const described = [hint && `${name}-hint`, problem && `${name}-problem`].filter(Boolean).join(' ');
  return (
    <div className="field">
      <label htmlFor={name}>{label}</label>
      <input
        {...attributes}
        id={name}
        name={name}
        aria-invalid={problem ? true : undefined}
        aria-describedby={described || undefined}
      />
      {hint && <small id={`${name}-hint`}>{hint}</small>}
      {problem && (
        <span className="problem" id={`${name}-problem`}>
          {problem}
        </span>
      )}
    </div>
  );
}

/** What was refused, above a form of the shop. */
export function Refused({ refusal }: { refusal: Refusal | undefined }) {
  if (!refusal) return null;
  return (
    <div className="problem" role="alert">
      <p>{refusal.message}</p>
      {refusal.issues.map((issue) => (
        <p key={issue.path}>{issue.message}</p>
      ))}
    </div>
  );
}
