let deviceId: string | null = null;

// For temporary local identifiers only.
// Do not use these IDs as authentication or security tokens.
function createLocalId(): string {
  const timestamp = Date.now().toString(36);
  const random1 = Math.random().toString(36).slice(2);
  const random2 = Math.random().toString(36).slice(2);

  return `${timestamp}-${random1}-${random2}`;
}

export function getDeviceId(): string {
  if (!deviceId) {
    deviceId = createLocalId();
  }
  return deviceId;
}

export function newRecordId(): string {
  return createLocalId();
}
