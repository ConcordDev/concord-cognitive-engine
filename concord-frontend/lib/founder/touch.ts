/**
 * The founder's fingerprint. The browser keeps the key inside the device's own secure chip and
 * only signs after a finger, a face or the device's own PIN. The server checks every signature.
 */
const toBytes = (s: string) => {
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
};
const toText = (b: ArrayBuffer | null | undefined) => {
  let s = '';
  for (const x of new Uint8Array(b ?? new ArrayBuffer(0))) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

/** What this device calls its own reader. */
export function readerName(agent = typeof navigator === 'undefined' ? '' : navigator.userAgent) {
  if (/iPhone|iPad/.test(agent)) return 'Face ID or Touch ID';
  if (/Macintosh/.test(agent)) return 'Touch ID';
  if (/Windows/.test(agent)) return 'Windows Hello';
  return 'your fingerprint';
}
/** The server always says Touch ID. On the Dell that's Windows Hello. */
export const onThisDevice = (text: string) => text.replace(/Touch ID/g, readerName());

export class TouchStopped extends Error {}
const stopped = (err: unknown): never => {
  const name = (err as { name?: string } | null)?.name;
  if (name === 'InvalidStateError') throw new TouchStopped('This device is already set up.');
  if (name === 'NotAllowedError' || name === 'AbortError') throw new TouchStopped('It was cancelled or took too long. Nothing was done.');
  throw new TouchStopped(`This browser couldn't use ${readerName()}. Nothing was done.`);
};
const ready = () => {
  if (typeof window === 'undefined' || !window.PublicKeyCredential || !navigator.credentials) throw new TouchStopped(`This browser can't use ${readerName()}.`);
};

export async function makeDevice({ challenge, user, known }: { challenge: string; user: { id: string; name: string }; known: string[] }) {
  ready();
  const made = await navigator.credentials.create({
    publicKey: {
      challenge: toBytes(challenge), rp: { name: 'Concord' }, user: { id: toBytes(user.id), name: user.name, displayName: user.name },
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
      authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'preferred' },
      excludeCredentials: known.map((id) => ({ type: 'public-key' as const, id: toBytes(id) })), attestation: 'none', timeout: 90_000,
    },
  }).catch(stopped) as PublicKeyCredential;
  const r = made.response as AuthenticatorAttestationResponse;
  return { id: made.id, response: { clientDataJSON: toText(r.clientDataJSON), authenticatorData: toText(r.getAuthenticatorData()), publicKey: toText(r.getPublicKey()), publicKeyAlgorithm: r.getPublicKeyAlgorithm() } };
}

export async function touch(challenge: string, devices: string[]) {
  ready();
  const got = await navigator.credentials.get({
    publicKey: { challenge: toBytes(challenge), allowCredentials: devices.map((id) => ({ type: 'public-key' as const, id: toBytes(id) })), userVerification: 'required', timeout: 90_000 },
  }).catch(stopped) as PublicKeyCredential;
  const r = got.response as AuthenticatorAssertionResponse;
  return { id: got.id, response: { clientDataJSON: toText(r.clientDataJSON), authenticatorData: toText(r.authenticatorData), signature: toText(r.signature) } };
}
