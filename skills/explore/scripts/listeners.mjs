// @ts-check
import { listenStatus } from '../assets/listening.js';

// The agents polling `next` for work, by map (null for every map) and worker. Presence (who is listening now)
// expires 40 seconds after a listener's last poll. Activity is kept apart from presence, so a slow poll never
// restarts a listening window (K1): it counts from the last saved change to a map the listener covers, which
// includes a job handed to it.
const presenceMs = 40000, forgetMs = 3 * 60 * 60 * 1000; // Activity outlasts the longest window.
export function createListeners() {
  const records = new Map();
  // Listeners silent for hours are forgotten, on every poll as well as every status read (#151), so a script cycling
  // worker names cannot grow this map while no browser asks for status. One still inside a poll is never forgotten.
  const forget = now => { for (const [key, record] of records) if (!record.polls && now - record.lastSeen >= forgetMs) records.delete(key); };
  return {
    // A poll. Returns the listener, with its window starting now if it is new, or if it comes back after its
    // presence lapsed and its window had closed: that is a new agent session, often under the same worker name.
    seen(mapId, worker, windowMinutes, now = Date.now()) {
      forget(now);
      const key = JSON.stringify([mapId, worker]);
      const record = records.get(key) ?? { mapId, worker, lastActivity: now, lastSeen: now };
      if (now - record.lastSeen >= presenceMs && now - record.lastActivity >= windowMinutes * 60000) record.lastActivity = now;
      record.lastSeen = now; records.set(key, record);
      return record;
    },
    // A poll that waits for work: the listener counts as present until the returned function ends the poll,
    // however long it sleeps between checks (#151).
    polling(record) {
      record.polls = (record.polls ?? 0) + 1;
      return (now = Date.now()) => { record.polls--; record.lastSeen = now; };
    },
    // A saved change to `mapId` restarts the window of every listener covering it.
    noteActivity(mapId, now = Date.now()) { for (const record of records.values()) if (!record.mapId || record.mapId === mapId) record.lastActivity = now; },
    // Who is listening now. Given the listening window, each also says how many minutes of it are left (#165), which
    // Connect your agent shows; it only says how long the agent keeps asking, never that work will run.
    status(now = Date.now(), windowMinutes = null) {
      forget(now);
      const live = [...records.values()].filter(record => record.polls || now - record.lastSeen < presenceMs);
      const left = record => Math.max(0, Math.ceil((windowMinutes * 60000 - (now - record.lastActivity)) / 60000));
      return { listening: live.length > 0, scopes: live.map(record => ({ mapId: record.mapId, worker: record.worker, listening: true, ...(windowMinutes ? { minutesLeft: left(record) } : {}) })) };
    },
    listen: (record, windowMinutes, now = Date.now()) => listenStatus({ windowMinutes, lastActivity: record.lastActivity, now }),
  };
}
