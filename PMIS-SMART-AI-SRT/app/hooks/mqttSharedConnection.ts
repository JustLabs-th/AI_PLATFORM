// mqttSharedConnection.ts - แก้ไขให้ครบ
type Listener = (data: any) => void;
type MsgRateListener = (rate: number) => void;

const connections = new Map<string, {
  es: EventSource;
  listeners: Set<Listener>;
  rateListeners: Set<MsgRateListener>;
  msgCount: number;
  rateInterval: ReturnType<typeof setInterval>;
}>();

export function subscribeMqtt(ip: string, onMessage: Listener, onMsgRate?: MsgRateListener) {
  if (!connections.has(ip)) {
    const es = new EventSource(`http://${ip}:8000/mqtt/stream/ALL`);
    
    // แยก declare ก่อน เพื่อให้ rateInterval reference entry ได้ถูกต้อง
    const entry: {
      es: EventSource;
      listeners: Set<Listener>;
      rateListeners: Set<MsgRateListener>;
      msgCount: number;
      rateInterval: ReturnType<typeof setInterval>;
    } = {
      es,
      listeners: new Set<Listener>(),
      rateListeners: new Set<MsgRateListener>(),
      msgCount: 0,
      rateInterval: setInterval(() => {
        const rate = entry.msgCount;
        entry.msgCount = 0;
        entry.rateListeners.forEach(fn => fn(rate));
      }, 1000),
    };

    let lastDispatch = 0;
    es.onmessage = (event) => {
      try {
        const d = JSON.parse(event.data);
        if (d.event === "connected") return;
        entry.msgCount++;
        const now = Date.now();
        if (now - lastDispatch > 33) {
          lastDispatch = now;
          entry.listeners.forEach(fn => fn(d));
        }
      } catch {}
    };

    es.onerror = () => {};

    connections.set(ip, entry);
  }

  const entry = connections.get(ip)!;
  entry.listeners.add(onMessage);
  if (onMsgRate) entry.rateListeners.add(onMsgRate);

  return () => {
    entry.listeners.delete(onMessage);
    if (onMsgRate) entry.rateListeners.delete(onMsgRate);
    if (entry.listeners.size === 0) {
      entry.es.close();
      clearInterval(entry.rateInterval);
      connections.delete(ip);
    }
  };
}