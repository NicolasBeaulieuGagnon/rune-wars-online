import { MATCH_UPDATED_EVENT, matchChannel, matchUpdatedEventSchema } from "@rune-wars/shared";
import Ably from "ably";
import { useEffect, useRef, useState } from "react";
import type { LiveStatus } from "../lobby/useLobbyChannel.ts";

export function useMatchChannel(code: string, onVersion: (version: number) => void): LiveStatus {
  const onVersionRef = useRef(onVersion);
  onVersionRef.current = onVersion;
  const [status, setStatus] = useState<LiveStatus>("connecting");

  useEffect(() => {
    const realtime = new Ably.Realtime({
      authUrl: `/api/lobbies/${encodeURIComponent(code)}/match/token`,
      authMethod: "GET",
    });
    const channel = realtime.channels.get(matchChannel(code), {
      params: { rewind: "1" },
    });

    const markLive = () => setStatus("live");
    const markOffline = () => setStatus("offline");
    realtime.connection.on("connected", markLive);
    realtime.connection.on("disconnected", markOffline);
    realtime.connection.on("suspended", markOffline);
    realtime.connection.on("failed", markOffline);

    void channel.subscribe(MATCH_UPDATED_EVENT, (message) => {
      const parsed = matchUpdatedEventSchema.safeParse(message.data);
      if (parsed.success) onVersionRef.current(parsed.data.version);
    }).catch(() => {
      // Closing the client rejects the in-flight attach.
    });

    return () => {
      void Promise.resolve(realtime.close()).catch(() => {});
    };
  }, [code]);

  return status;
}
