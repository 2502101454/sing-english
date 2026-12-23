import { EventEmitter } from 'node:events';

export function createEventBus() {
  const events = new EventEmitter();
  events.setMaxListeners(100);
  return events;
}

export function eventStream(events) {
  return (req, res) => {
    res.set({
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    });
    res.flushHeaders();
    res.write(': connected\n\n');
    const listener = (data) => res.write(`event: chapter.changed\ndata: ${JSON.stringify(data)}\n\n`);
    events.on('chapter.changed', listener);
    const timer = setInterval(() => res.write(': keep-alive\n\n'), 25_000);
    timer.unref();
    req.on('close', () => {
      clearInterval(timer);
      events.off('chapter.changed', listener);
    });
  };
}
