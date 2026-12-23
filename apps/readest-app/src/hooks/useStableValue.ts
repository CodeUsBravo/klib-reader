import { useRef } from 'react';

/**
 * The same object for as long as its content stays the same, so what is worked
 * out from it isn't worked out again. For plain data such as settings, which
 * get new objects each time they are read from disk.
 */
export const useStableValue = <T>(value: T): T => {
  const stable = useRef(value);
  if (stable.current !== value && JSON.stringify(stable.current) !== JSON.stringify(value)) {
    stable.current = value;
  }
  return stable.current;
};
