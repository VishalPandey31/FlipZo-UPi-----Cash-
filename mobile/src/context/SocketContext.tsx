import React, { createContext, useContext, useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { io, Socket } from 'socket.io-client';
import { SERVER_ORIGIN } from '../config/env';
import { getAccessToken, refreshMobileAccessToken } from '../services/api';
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
      let token = await getAccessToken();
      if (!token) {
        token = await refreshMobileAccessToken();
      }
      if (!token || !active) return;

      // Polling-first ensures instant connection over mobile 4G CGNAT & Render proxies, upgrading seamlessly to WebSocket
      instance = io(SERVER_ORIGIN, {
        auth: { token },
        transports: ['polling', 'websocket'],
        reconnection: true,
        reconnectionAttempts: Infinity,
        reconnectionDelay: 1500,
        timeout: 20000,
      });

      instance.on('connect', () => {
        if (active) setConnected(true);
      });
      instance.on('disconnect', () => {
        if (active) setConnected(false);
      });
      instance.on('connect_error', async () => {
        const fresh = await refreshMobileAccessToken().catch(() => null);
        if (fresh && instance && active) {
          instance.auth = { token: fresh };
        }
      });

      if (active) setSocket(instance);
    })();

    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active' && instance && !instance.connected) {
        instance.connect();
      }
    });

    return () => {
      active = false;
      sub.remove();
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
