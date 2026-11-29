// @ts-check
// The workspace's runtime folder, .explore/ (the connection, the server lock and the CLI's claim copies), and its name
// before the rename, .grill-my-mind/, which held the same credentials. Neither is ever read as project data. Nothing
// imported, so the server, the file rules and map validation all share these names.
export const runtimeFolder = '.explore', legacyRuntimeFolder = '.grill-my-mind', runtimeFolders = [runtimeFolder, legacyRuntimeFolder];
