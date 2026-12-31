import { useEffect, useState } from "react";

export type SubscribePing = (
  listener: (ping: number | null) => void
) => () => void;

const SLOW_PING_MS = 120;
const BAD_PING_MS = 200;

export function pingClass(ping: number | null): string {
  if (ping === null || ping < SLOW_PING_MS) {
    return "ping";
  }
  return ping < BAD_PING_MS ? "ping ping-slow" : "ping ping-bad";
}

/** Milliseconds to the server and back, on the connection the match uses. */
export function PingHud({ subscribe }: { readonly subscribe: SubscribePing }) {
  const [ping, setPing] = useState<number | null>(null);
  useEffect(() => subscribe(setPing), [subscribe]);
  return (
    <small className={pingClass(ping)} aria-label="Ping">
      {ping ?? "–"} ms
    </small>
  );
}
