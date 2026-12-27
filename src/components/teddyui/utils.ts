/** `className` as Base UI accepts it: a string, or a function of the part's state. */
type ClassName<State> = string | ((state: State) => string | undefined) | undefined;

/** Joins a component's own class with the caller's `className`. */
export function cx(base: string, className?: string): string;
export function cx<State>(base: string, className: ClassName<State>): string | ((state: State) => string);
export function cx<State>(base: string, className?: ClassName<State>) {
  if (typeof className === "function") {
    return (state: State) => `${base} ${className(state) ?? ""}`;
  }
  return className ? `${base} ${className}` : base;
}
