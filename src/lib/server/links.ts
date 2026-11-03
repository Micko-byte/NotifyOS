/** The token sits in the fragment so it never reaches server logs or a Referer header. */
export function inviteLink(token: string) {
  const base = (process.env.AUTH_URL ?? "").replace(/\/$/, "");
  return `${base}/invite#token=${token}`;
}
