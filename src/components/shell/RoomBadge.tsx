import { Badge } from '@/components/ui';
import { roomName } from '@/lib/hosting';

/** The name of this installation (`HR_ROOM_NAME`), when it has one; server component. */
export function RoomBadge() {
  const name = roomName();
  return name ? <Badge tone="warning">{name}</Badge> : null;
}
