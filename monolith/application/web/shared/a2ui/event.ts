/** A catalog event: the renderer's handler, which takes no arguments. */
export type EventHandler = ((...args: never[]) => unknown) | undefined;

/** Calls an event handler; a surface event carries no payload. */
export function fire(handler: EventHandler): void {
  void handler?.({} as never);
}
