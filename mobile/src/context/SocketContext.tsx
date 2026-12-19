import React, { createContext, useContext, useEffect, useState } from 'react';
import { io, Socket } from 'socket.io-client';
import { SERVER_ORIGIN } from '../config/env';
import { getAccessToken } from '../services/api';
import { useAuth } from './AuthContext';

interface SocketContextValue {
  socket: Socket | null;
  connected: boolean;
}

const SocketContext = createContext<SocketContextValue>({ socket: null, connected: false });

export function SocketProvider({ children }: { children: React.ReactNode }) {
  const { isAuthenticated, user } = useAuth();
  const [socket, setSocket] = useState<Socket | null>(null);
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    let instance: Socket | null = null;
    let active = true;

    if (!isAuthenticated || !user) {
      setSocket(null);
      setConnected(false);
      return;
    }

    (async () => {
      // Pre-warm Render backend immediately so Socket handshake completes cleanly
      await fetch(`${SERVER_ORIGIN}/api/health`).catch(() => undefined);
      const token = await getAccessToken();
      if (!token || !active) return;

      instance = io(SERVER_ORIGIN, {
        auth: { token },
        transports: ['polling', 'websocket'],
        reconnection: true,
        reconnectionDelay: 1200,
        timeout: 15000,
      });

      instance.on('connect', () => {
        if (active) setConnected(true);
      });
      instance.on('disconnect', () => {
        if (active) setConnected(false);
      });

      if (active) setSocket(instance);
    })();

    return () => {
      active = false;
      instance?.disconnect();
      setSocket(null);
      setConnected(false);
    };
  }, [isAuthenticated, user?.id]);

  return (
    <SocketContext.Provider value={{ socket, connected }}>{children}</SocketContext.Provider>
  );
}

export function useSocket() {
  return useContext(SocketContext);
}
