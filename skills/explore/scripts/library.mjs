// @ts-check
// Pin and archive (I1). The state lives in each map's own map.json as `library`, so it is shared through Git, travels
// with exports, and two people pinning different maps never conflict. Like positions, these saves record no event
// and so no version. Nothing is ever deleted.
import { need } from './problem.mjs';

const flag = (value, name) => { need(typeof value === 'boolean', `Say whether the map is ${name}: true or false.`); return value; };
const libraryOf = map => ({ pinned: !!map.library?.pinned, archived: !!map.library?.archived, ...(map.library?.archivedAt ? { archivedAt: map.library.archivedAt } : {}) });

export const libraryActions = {
  pin: { target: 'map', apply: ({ map, input }) => {
    const pinned = flag(input.pinned, 'pinned');
    need(pinned !== libraryOf(map).pinned, pinned ? 'This map is already pinned.' : 'This map is not pinned.', 409);
    map.library = { ...libraryOf(map), pinned };
  } },
  archive: { target: 'map', apply: ({ map, input }) => {
    const archived = flag(input.archived, 'archived'), { archivedAt, ...rest } = libraryOf(map);
    need(archived !== rest.archived, archived ? 'This map is already archived.' : 'This map is not archived.', 409);
    map.library = { ...rest, archived, ...(archived ? { archivedAt: new Date().toISOString() } : {}) };
  } },
};
