import React from 'react';

/** One text field. The label names the input, and the hint or the error describes it. */
export function CheckoutField(props: {
  readonly label: string;
  readonly value: string;
  readonly hint?: string;
  readonly error?: string;
  readonly placeholder?: string;
  readonly inputMode?: 'decimal' | 'numeric' | 'url';
  readonly maxLength?: number;
  /**
   * The value is hidden. It is not a password field, because a browser offers to store a password
   * and to make one.
   */
  readonly secret?: boolean;
  readonly disabled: boolean;
  readonly onChange: (value: string) => void;
}): React.JSX.Element {
  const id = React.useId();
  const note = props.error || props.hint;
  return (
    <div className="dashboard-form-field">
      <label className="checkout-label" htmlFor={id}>
        {props.label}
      </label>
      <input
        id={id}
        className={`dashboard-input${props.secret ? ' checkout-secret' : ''}`}
        type="text"
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        inputMode={props.inputMode}
        maxLength={props.maxLength}
        aria-invalid={Boolean(props.error)}
        aria-describedby={note ? `${id}-note` : undefined}
        value={props.value}
        placeholder={props.placeholder}
        disabled={props.disabled}
        onChange={(event) => props.onChange(event.target.value)}
      />
      {note ? (
        <p
          className={`dashboard-form-hint${props.error ? ' dashboard-form-hint--error' : ''}`}
          id={`${id}-note`}
        >
          {note}
        </p>
      ) : null}
    </div>
  );
}
