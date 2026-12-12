/**
 * Tells the host when a resource editor gains or loses unsaved changes, with a
 * `dialstack:<component>:dirty-change` event (detail `{ dirty }`). The host
 * decides what to do with it, such as warning before the user leaves the page:
 * only it sees its own navigation.
 */
export class DirtyState {
  private dirty = false;

  constructor(
    private readonly host: HTMLElement,
    private readonly eventName: string
  ) {}

  update(dirty: boolean): void {
    if (dirty === this.dirty) return;
    this.dirty = dirty;
    this.host.dispatchEvent(new CustomEvent(this.eventName, { detail: { dirty }, bubbles: true }));
  }
}
