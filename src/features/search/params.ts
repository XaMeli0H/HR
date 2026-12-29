/* Reading the address of a list: what comes in it is anybody's input. Client-safe. */

export type Params = Record<string, string | string[] | undefined>;

/** The value of a parameter; the first one when it is written more than once. */
export function one(params: Params, name: string): string | undefined {
  const value = params[name];
  return Array.isArray(value) ? value[0] : value;
}

/** A positive whole number written plainly; anything else is no number. */
export const positive = (value: string | undefined) => (value && /^[1-9]\d{0,8}$/.test(value) ? Number(value) : undefined);
