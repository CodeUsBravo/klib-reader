import { md5, md5Fingerprint } from './md5';

const idByName = new Map<string, string>();
const nameById = new Map<string, string>();

/**
 * The id of a library group: the fingerprint of its name. With thousands of
 * folders two names can have the same one, and opening one folder would show
 * the other, so the name asked for later gets more digits of its hash.
 */
export const groupFingerprint = (name: string): string => {
  let id = idByName.get(name);
  if (!id) {
    id = md5Fingerprint(name);
    for (let digits = id.length + 1; nameById.has(id); digits++) id = md5(name).slice(0, digits);
    idByName.set(name, id);
    nameById.set(id, name);
  }
  return id;
};
