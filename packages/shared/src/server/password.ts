import bcrypt from "bcryptjs";

const COST = 12;

export function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, COST);
}

export function verifyPassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

let dummyHash: Promise<string> | null = null;

/**
 * Runs a bcrypt comparison against a throwaway hash so that a login attempt
 * for a non-existent email takes as long as one for a real account
 * (prevents account enumeration through response timing).
 */
export async function burnPasswordCheck(password: string): Promise<false> {
  dummyHash ??= bcrypt.hash("timing-equalizer-not-a-real-password", COST);
  await bcrypt.compare(password, await dummyHash);
  return false;
}
