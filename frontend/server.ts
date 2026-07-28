// server.ts
import { createServer } from 'http';
import { parse } from 'url';
import next from 'next';
import { Server as SocketIOServer } from 'socket.io';
import { attachWorkerLogRelay } from './lib/workerLogRelay';

const dev = process.env.NODE_ENV !== 'production';
const hostname = process.env.NEXT_PUBLIC_HOST_SERVER_IP || '192.168.97.79';
const port = parseInt(process.env.NEXT_PUBLIC_HOST_SERVER_PORT || '6789');

const app = next({
  dev, 
  hostname, 
  port,
  customServer: true
});
const handle = app.getRequestHandler();

interface ClientData {
  selectedDate: string;
  intervalId?: NodeJS.Timeout;
}
const clients = new Map<string, ClientData>();

app.prepare().then(async () => {
  const server = createServer(async (req, res) => {
    try {
      // 1. ย้ายการแก้ CORS มาไว้บนสุด และครอบคลุมทุก Request
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

      if (req.method === 'OPTIONS') {
        res.writeHead(200);
        res.end();
        return;
      }

      if (req.url?.startsWith('/api/socket')) {
        return;
      }

      const parsedUrl = parse(req.url!, true);
      await handle(req, res, parsedUrl);
    } catch (err) {
      console.error('Error occurred handling', req.url, err);
      res.statusCode = 500;
      res.end('internal server error');
    }
  });

  // 2. แก้ปัญหา 504 Gateway Timeout โดยการขยายเวลา Timeout ของ HTTP Server
  // ตั้งไว้ 60 วินาที เพื่อให้ FFmpeg มีเวลาทำงานจนเสร็จ
  server.timeout = 60000;
  server.keepAliveTimeout = 61000;

  const io = new SocketIOServer(server, {
    path: '/api/socket',
    cors: {
      origin: '*',
      methods: ['GET', 'POST'],
      credentials: true,
    },
    transports: ['polling', 'websocket'],
    allowEIO3: true,
    pingTimeout: 60000,
    pingInterval: 25000,
    allowUpgrades: true,
    perMessageDeflate: false,
    httpCompression: false,
  });

  // Log engine errors
  io.engine.on("connection_error", (err: any) => {
    console.log('Engine connection error:', {
      code: err.code,
      message: err.message,
      context: err.context,
      url: err.req?.url
    });
  });

  attachWorkerLogRelay(io);

  io.on('connection', (socket) => {
    const clientData: ClientData = {
      selectedDate: new Date().toISOString().split('T')[0],
    };
    
    clients.set(socket.id, clientData);
    socket.emit('CONNECTED', { message: 'Connected successfully' });
    
    socket.on('SET_DATE', (date: string) => {
      const client = clients.get(socket.id);
      if (client) {
        client.selectedDate = date;
        socket.emit('DATE_SET', { date });
      }
    });

    socket.on('START_STREAM', async (date: string) => {
      const client = clients.get(socket.id);
      if (!client) return;
      
      if (client.intervalId) {
        clearInterval(client.intervalId);
      }
      
      client.selectedDate = date;
      
      // 20s, not 5s: this re-runs a SELECT * over every detection row for the
      // whole day (thousands of rows, unbounded — see getReportNonStop in
      // common.sql) and re-serializes/re-emits the full result set to this
      // socket every tick, for as long as the dashboard tab stays open. At
      // 5s this was the confirmed cause of two JS-heap-OOM crashes in one
      // session (repeated large allocations outpacing GC). 20s cuts that
      // load 4x; the real fix is to only fetch rows newer than the last
      // poll instead of the whole day each time, but that needs a matching
      // client-side change (append instead of replace) — left as a
      // follow-up rather than risking it under time pressure right now.
      await fetchAndSendData(socket, date);
      client.intervalId = setInterval(async () => {
        await fetchAndSendData(socket, client.selectedDate);
      }, 20000);

      socket.emit('STREAM_STARTED', { date, interval: 20000 });
    });

    socket.on('STOP_STREAM', () => {
      const client = clients.get(socket.id);
      if (client?.intervalId) {
        clearInterval(client.intervalId);
        client.intervalId = undefined;
        socket.emit('STREAM_STOPPED');
      }
    });

    socket.on('disconnect', (reason) => {
      console.log('Client disconnected:', socket.id, 'Reason:', reason);
      const client = clients.get(socket.id);
      if (client?.intervalId) {
        clearInterval(client.intervalId);
      }
      clients.delete(socket.id);
    });

    socket.on('error', (error) => {
      console.error('Socket error:', socket.id, error);
    });
  });

  async function fetchAndSendData(socket: any, date: string) {
    try {
      socket.emit('ERROR', {
        message: 'Dashboard report streaming has moved to the external backend',
        date
      });
    } catch (error) {
      console.error('Fetch data error:', error);
      socket.emit('ERROR', { 
        message: 'Failed to fetch data',
        error: error instanceof Error ? error.message : 'Unknown error'
      });
    }
  }

  server.listen(port, hostname, () => {
    console.log(`
╔════════════════════════════════════════════════════════════╗
║  🚀 Server running                                         ║
╠════════════════════════════════════════════════════════════╣
║  📍 HTTP:       http://${hostname}:${port}${' '.repeat(Math.max(0, 29 - hostname.length))} ║
║  📡 Socket.IO:  http://${hostname}:${port}/api/socket${' '.repeat(Math.max(0, 18 - hostname.length))} ║
║  🌍 Environment: ${process.env.NODE_ENV || 'development'}${' '.repeat(Math.max(0, 44 - (process.env.NODE_ENV || 'development').length))} ║
╚════════════════════════════════════════════════════════════╝
    `);
  });
}).catch((err: any) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
