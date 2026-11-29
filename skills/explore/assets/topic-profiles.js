// @ts-check
// Topic profiles: the research guidance a map can name, and their labels.
// The research guidance a result says it followed (C6), by its `topicProfile`.
export const topicProfiles = { general: 'General', 'software-versions': 'Software and versions', 'products-services': 'Products and services', 'concepts-tradeoffs': 'Concepts and design trade-offs' };
export const topicProfileLabel = value => (typeof value === 'string' && Object.hasOwn(topicProfiles, value) ? topicProfiles[value] : null);
