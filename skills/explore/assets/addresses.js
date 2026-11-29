// @ts-check
import { markdownText } from './text.js';

// Links to a map and an idea (H2): the copied reference, the address bar, and what is said when either is missing.
// A portable reference to one idea (H2): its map and node IDs first, so a title can never redirect it, then
// the title and the repo path of its view for people reading it elsewhere. It never carries answers,
// findings, absolute paths, ports or tokens.
export const nodeReference = (mapId, node) => `Explore idea ${mapId}/${node.id}: "${markdownText(node.title)}" (ideas/${mapId}/nodes/${node.id}.md)`;
const mapIdPattern = 'map-[a-f0-9]{8}', nodeIdPattern = 'node-[a-f0-9]{8}';
// The first `map-…/node-…` pair or `ideas/map-…/nodes/node-….md` path in some text. Each must stand on its
// own: not inside a longer path (`../`, `/extra`) and with IDs of exactly the generated length.
const referencePattern = new RegExp(String.raw`(?:^|[^\w./-])(?:(${mapIdPattern})\/(${nodeIdPattern})|ideas\/(${mapIdPattern})\/nodes\/(${nodeIdPattern})\.md)(?![\w/-])`);
export function parseNodeReference(text) {
  const match = String(text ?? '').match(referencePattern);
  return match ? { mapId: match[1] ?? match[3], nodeId: match[2] ?? match[4] } : null;
}
// The app's own address names a map, or one idea in it, exactly: map-… or map-…/node-….
const addressPattern = new RegExp(String.raw`^(${mapIdPattern})(?:\/(${nodeIdPattern}))?$`);
export const nodeAddress = (mapId, nodeId) => nodeId ? `${mapId}/${nodeId}` : mapId;
export function parseAddress(text) {
  const match = String(text ?? '').match(addressPattern);
  return match ? { mapId: match[1], nodeId: match[2] ?? null } : null;
}
export const missingMapMessage = "This map isn't in this workspace. It may be on another branch or not pulled yet.";
export const missingIdeaMessage = "That idea wasn't found in this map, so its starting idea is shown.";
