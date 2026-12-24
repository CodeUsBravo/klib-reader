/**
 * SystemSettings dot-paths excluded from backups. Each is either tied to
 * this device (and meaningless to restore elsewhere) or sync/migration
 * bookkeeping that would corrupt state if restored stale. Restore keeps
 * the current device's value for every path here — see issue #4098.
 */
export const BACKUP_SETTINGS_BLACKLIST = [
  // Device filesystem paths — invalid on another device / OS.
  'localBooksDir',
  'customRootDir',
  'externalLibraryFolders',
  'autoImportFolders',
  'autoImportFlattenFolders',
  'klibCopyFolder',
  'klibFolderPlaces',
  'klibContainers',
  'autoImportFolderFormats',
  'savedBookCoverForLockScreenPath',
  'obsidian',
  // Per-device identity — restoring causes sync identity / HLC collisions.
  'replicaDeviceId',
  'kosync.deviceId',
  'bookorbit.deviceId',
  'deviceAnchor',
  // Sync cursors — stale values make sync skip pulls or re-push everything.
  'lastSyncedAtBooks',
  'lastSyncedAtConfigs',
  'lastSyncedAtNotes',
  'lastSyncedAtReplicas',
  'readwise.lastSyncedAt',
  'hardcover.lastSyncedAt',
  'pagebound.lastSyncedAt',
  'neodb.lastSyncedAt',
  'notion.lastSyncedAt',
  'googleDrive.deviceId',
  'googleDrive.lastSyncedAt',
  'webdav.deviceId',
  'webdav.lastSyncedAt',
  'webdav.providerSelectedAt',
  'googleDrive.providerSelectedAt',
  'onedrive.deviceId',
  'onedrive.lastSyncedAt',
  'onedrive.providerSelectedAt',
  's3.deviceId',
  's3.lastSyncedAt',
  's3.providerSelectedAt',
  'icloud.deviceId',
  'icloud.lastSyncedAt',
  'icloud.providerSelectedAt',
  'dropbox.deviceId',
  'dropbox.lastSyncedAt',
  'dropbox.providerSelectedAt',
  // Sign-ins kept in this device's keychain (or the web tab), never in a
  // backup: restored on, the provider reads as connected and can't sync.
  'googleDrive.enabled',
  'googleDrive.accountLabel',
  'onedrive.enabled',
  'onedrive.accountLabel',
  'dropbox.enabled',
  'dropbox.accountLabel',
  'readestCloud.disabledAt',
  // Transient runtime state — book keys may not exist post-restore; screen
  // brightness is live device state.
  'lastOpenBooks',
  'screenBrightness',
  // Schema versioning — restore keeps the current device's value so its
  // migrations are not skipped.
  'version',
  'migrationVersion',
] as const;

/**
 * Each server's connection (address, custom headers, which can carry access
 * secrets such as CF-Access-Client-Secret) with the credentials sent to it.
 * A backup without credentials leaves out the connection too. On restore, a
 * backup that has the credentials replaces the device's whole group; one
 * without them, which before this list existed still kept the address,
 * leaves it alone. Either way this device's credentials never go to a
 * server from the backup. Whether the account is switched on goes with its
 * credentials: on without them it reads as connected and can't sync.
 */
export const BACKUP_SETTINGS_SERVER_CREDENTIALS = [
  {
    connection: ['kosync.enabled', 'kosync.serverUrl', 'kosync.customHeaders'],
    credentials: ['kosync.username', 'kosync.userkey', 'kosync.password'],
  },
  {
    connection: ['bookorbit.enabled', 'bookorbit.serverUrl', 'bookorbit.customHeaders'],
    credentials: [
      'bookorbit.username',
      'bookorbit.userkey',
      'bookorbit.password',
      'bookorbit.apiKey',
    ],
  },
  {
    connection: ['grimmory.enabled', 'grimmory.serverUrl', 'grimmory.customHeaders'],
    credentials: ['grimmory.username', 'grimmory.password'],
  },
  {
    connection: ['readwise.enabled', 'readwise.baseUrl'],
    credentials: ['readwise.accessToken'],
  },
  {
    connection: ['hardcover.enabled'],
    credentials: ['hardcover.accessToken', 'hardcover.oauth'],
  },
  {
    connection: ['pagebound.enabled', 'pagebound.email'],
    credentials: ['pagebound.refreshToken', 'pagebound.apiToken'],
  },
  {
    connection: ['notion.enabled', 'notion.databaseId'],
    credentials: ['notion.accessToken'],
  },
  // S3 access keys are strong, long-lived cloud credentials — strip them from
  // unencrypted backup zips unless the user opts into including credentials.
  {
    connection: ['s3.enabled', 's3.endpoint', 's3.region', 's3.bucket'],
    credentials: ['s3.accessKeyId', 's3.secretAccessKey'],
  },
  // Switched on without its sign-in, WebDAV would take over the library sync
  // from Readest Cloud and sync nothing, so `enabled` goes with them.
  {
    connection: ['webdav.enabled', 'webdav.serverUrl', 'webdav.rootPath'],
    credentials: ['webdav.username', 'webdav.password'],
  },
  {
    connection: ['aiSettings.openrouterBaseUrl'],
    credentials: ['aiSettings.openrouterApiKey'],
  },
  // The app (client) is registered on the server, so it goes with the token.
  {
    connection: ['neodb.enabled', 'neodb.server', 'neodb.username'],
    credentials: ['neodb.accessToken', 'neodb.client'],
  },
] as const;

/**
 * Credential dot-paths stripped from backups unless `includeCredentials`
 * is set. OPDS catalog, Audiobookshelf server, custom translator and custom
 * TTS credentials live inside the `opdsCatalogs` / `absServers` /
 * `customTranslators` / `customTTSServices` arrays and are handled separately in
 * `sanitizeSettingsForBackup`.
 */
export const BACKUP_SETTINGS_CREDENTIAL_FIELDS = [
  ...BACKUP_SETTINGS_SERVER_CREDENTIALS.flatMap((group) => [
    ...group.connection,
    ...group.credentials,
  ]),
  'aiSettings.aiGatewayApiKey',
] as const;
