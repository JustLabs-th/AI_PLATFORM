// hooks/useSocketIO.ts
"use client";

import { useEffect, useRef, useState, useCallback } from 'react';
import { io, Socket } from 'socket.io-client';

interface UseSocketIOReturn {
  isConnected: boolean;
  data: any[];
  error: string | null;
  setDate: (date: string) => void;
  startStream: (date: string) => void;
  stopStream: () => void;
}

export const useSocketIO = (): UseSocketIOReturn => {
  const [isConnected, setIsConnected] = useState(false);
  const [data, setData] = useState<any[]>([]);
  const [error, setError] = useState<string | null>(null);
  const socketRef = useRef<Socket | null>(null);
  const currentStreamDateRef = useRef<string | null>(null); 
  const HOST_SOCKET = process.env.NEXT_PUBLIC_HOST_SOCKET;
  useEffect(() => {
    const socketUrl = HOST_SOCKET;
    const socket = io(socketUrl, {
      path: '/api/socket',
      transports: ['polling', 'websocket'],
      reconnection: true,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 5000,
      reconnectionAttempts: 5,
      timeout: 20000,
      autoConnect: true,
      forceNew: true,
    });

    socketRef.current = socket;

    socket.on('connect', () => {
      setIsConnected(true);
      setError(null);
    });

    socket.on('CONNECTED', (msg) => {
      //console.log('Server acknowledged:', msg.message);
    });

    socket.on('DATA_UPDATE', (payload) => {
      setData(payload.data || []);
      setError(null);
    });

    socket.on('ERROR', (payload) => {
      setError(payload.message);
    });

    socket.on('STREAM_STARTED', (payload) => {
      currentStreamDateRef.current = payload.date; 
    });

    socket.on('STREAM_STOPPED', () => {
      currentStreamDateRef.current = null;
    });

    socket.on('disconnect', (reason) => {
      setIsConnected(false);
      currentStreamDateRef.current = null;
    });

    socket.on('connect_error', (err) => {
      setError('Connection error: ' + err.message);
    });

    socket.on('connect_timeout', () => {
      setError('Connection timeout');
    });

    return () => {
      console.log('🔌 Disconnecting socket...');
      socket.disconnect();
    };
  }, []); 

  const setDate = useCallback((date: string) => {
    if (socketRef.current) {
      socketRef.current.emit('SET_DATE', date);
    }
  }, []);

  const startStream = useCallback((date: string) => {
    if (socketRef.current) {
      if (currentStreamDateRef.current === date) {
        return;
      }
      setData([]);
      setError(null);
      if (currentStreamDateRef.current) {
        socketRef.current.emit('STOP_STREAM');
      }
      socketRef.current.emit('START_STREAM', date);
      currentStreamDateRef.current = date;
    }
  }, []);

  const stopStream = useCallback(() => {
    if (socketRef.current && currentStreamDateRef.current) {
      socketRef.current.emit('STOP_STREAM');
      currentStreamDateRef.current = null;
    }
  }, []);

  return {
    isConnected,
    data,
    error,
    setDate,
    startStream,
    stopStream,
  };
};