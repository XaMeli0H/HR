'use client';

import { useRouter } from 'next/navigation';
import { createContext, useContext, useEffect, type ReactNode } from 'react';
import { currentRoomIdAction } from '@/features/rooms/actions';

const RoomContext = createContext<number | undefined>(undefined);

/** The room the page was shown for; undefined outside a room (sign-in, the rooms page). */
export function useRoomId(): number | undefined {
  return useContext(RoomContext);
}

/**
 * Gives forms the room of the page, and brings a tab back in line when it is shown again
 * after the host entered another room elsewhere (the session holds one room for all tabs).
 */
export function RoomProvider({ roomId, children }: { roomId: number; children: ReactNode }) {
  const router = useRouter();
  useEffect(() => {
    async function check() {
      if (document.visibilityState !== 'visible') return;
      const now = await currentRoomIdAction().catch(() => roomId);
      if (now !== roomId) router.refresh();
    }
    document.addEventListener('visibilitychange', check);
    window.addEventListener('focus', check);
    return () => {
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('focus', check);
    };
  }, [roomId, router]);
  return <RoomContext.Provider value={roomId}>{children}</RoomContext.Provider>;
}
