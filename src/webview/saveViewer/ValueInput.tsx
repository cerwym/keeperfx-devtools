import React, { useEffect, useState } from 'react';

/** A value edited in place: Enter or leaving the box sends it, Escape puts it back. */
export function ValueInput({ value, onCommit }: { value: string; onCommit: (value: string) => void }): React.ReactElement {
    const [text, setText] = useState(value);
    useEffect(() => setText(value), [value]);
    const commit = (): void => {
        if (text !== value) {
            onCommit(text);
            setText(value);
        }
    };
    return (
        <input className="value-input" value={text} size={Math.max(6, text.length + 1)}
            onChange={event => setText(event.target.value)}
            onBlur={commit}
            onKeyDown={event => {
                if (event.key === 'Enter') {
                    commit();
                } else if (event.key === 'Escape') {
                    setText(value);
                }
            }} />
    );
}
