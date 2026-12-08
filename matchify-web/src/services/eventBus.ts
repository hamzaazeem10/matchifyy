// A tiny in-process event bus, used only by the mock layer so one service can react to another without importing it
// (which would be a circular dependency). In production the database/back end does this: a cancelled booking
// cancels its match, and notification rows are created by `create_notification`.
type Handler<T> = (payload: T) => void;

const handlers = new Map<string, Handler<never>[]>();

export const eventBus = {
  on<T>(event: string, handler: Handler<T>): void {
    handlers.set(event, [...(handlers.get(event) ?? []), handler as Handler<never>]);
  },
  emit<T>(event: string, payload: T): void {
    (handlers.get(event) ?? []).forEach((h) => (h as Handler<T>)(payload));
  },
};
