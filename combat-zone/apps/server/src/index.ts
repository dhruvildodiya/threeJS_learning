import { Server, WebSocketTransport } from "colyseus";
import { GAME_ROOM_NAME } from "@combat-zone/shared";
import { GameRoom } from "./rooms/GameRoom.js";

const port = Number(process.env.PORT ?? 2567);

const gameServer = new Server({
  transport: new WebSocketTransport(),
});

gameServer.define(GAME_ROOM_NAME, GameRoom);

void gameServer.listen(port).then(() => {
  console.log(`[CombatZone Server] Listening on ws://localhost:${port}`);
});
